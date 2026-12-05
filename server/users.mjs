import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';

function reject(status, message) {
    throw Object.assign(new Error(message), { status });
}

export function validUsername(value) {
    return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{2,31}$/.test(value);
}

const dummySalt = randomBytes(16).toString('hex');
const dummyHash = randomBytes(64);

export function hashPassword(password) {
    const salt = randomBytes(16).toString('hex');
    return { salt, hash: scryptSync(password, salt, 64).toString('hex') };
}

export function matchesPassword(user, password) {
    if (typeof password !== 'string' || password.length > 128) return false;
    const guess = scryptSync(password, user?.salt ?? dummySalt, 64);
    return timingSafeEqual(guess, user ? Buffer.from(user.hash, 'hex') : dummyHash) && Boolean(user);
}

export function validateUser(username, password, role, minimum = 12) {
    if (!validUsername(username)) reject(400, 'Usa de 3 a 32 caracteres con letras, números, puntos, guiones o guiones bajos.');
    if (!['superadmin', 'editor'].includes(role)) reject(400, 'Selecciona un rol válido.');
    if (typeof password !== 'string' || password.length < minimum || password.length > 128) {
        reject(400, 'Usa una contraseña de ' + minimum + ' a 128 caracteres.');
    }
}

export function openUsers(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            username TEXT NOT NULL COLLATE NOCASE UNIQUE,
            role TEXT NOT NULL CHECK(role IN ('superadmin', 'editor')),
            salt TEXT NOT NULL,
            hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS metadata (name TEXT PRIMARY KEY);
    `);
    db.exec('BEGIN IMMEDIATE');
    try {
        const firstRun = db.prepare("INSERT OR IGNORE INTO metadata VALUES ('named-users-v1')").run().changes;
        if (firstRun && db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'admin'").get()) {
            const legacy = db.prepare('SELECT salt, hash FROM admin WHERE id = 1').get();
            if (legacy) {
                db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?)')
                    .run(randomUUID(), 'Administrador', 'editor', legacy.salt, legacy.hash, new Date().toISOString());
            }
            db.exec('DROP TABLE admin');
        }
        db.exec('COMMIT');
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }

    const byName = db.prepare('SELECT * FROM users WHERE username = ?');
    const byId = db.prepare('SELECT * FROM users WHERE id = ?');
    const list = db.prepare('SELECT id, username, role, created_at AS createdAt FROM users ORDER BY role DESC, username');
    const add = db.prepare('INSERT OR IGNORE INTO users VALUES (?, ?, ?, ?, ?, ?)');
    const remove = db.prepare('DELETE FROM users WHERE id = ?');
    const change = db.prepare('UPDATE users SET salt = ?, hash = ? WHERE id = ?');

    function publicUser(user) {
        return user && { id: user.id, username: user.username, role: user.role, createdAt: user.created_at };
    }

    function matches(user, password) {
        return matchesPassword(user, password);
    }

    function create(username, password, role, minimum = 12) {
        validateUser(username, password, role, minimum);
        const id = randomUUID();
        const { salt, hash } = hashPassword(password);
        if (!add.run(id, username, role, salt, hash, new Date().toISOString()).changes) reject(409, 'Ese nombre de usuario ya existe.');
        return publicUser(byId.get(id));
    }

    return {
        get(id) { return publicUser(byId.get(id)); },
        list() { return list.all(); },
        verify(username, password) {
            const user = validUsername(username) ? byName.get(username) : null;
            return matches(user, password) ? publicUser(user) : null;
        },
        create,
        provision(username, password) {
            const existing = byName.get(username);
            if (!existing) return create(username, password, 'superadmin', 8);
            if (existing.role !== 'superadmin' || !matches(existing, password)) reject(409, 'El usuario ya existe con otra configuración.');
            return publicUser(existing);
        },
        remove(id, actor) {
            if (typeof id !== 'string' || !byId.get(id)) reject(404, 'El usuario ya no existe.');
            if (actor.id === id) reject(400, 'No puedes eliminar tu propia cuenta.');
            remove.run(id);
        },
        changePassword(id, current, next) {
            if (!matches(byId.get(id), current)) reject(400, 'La contraseña actual no coincide.');
            if (typeof next !== 'string' || next.length < 12 || next.length > 128) reject(400, 'Usa una nueva contraseña de 12 a 128 caracteres.');
            const { salt, hash } = hashPassword(next);
            change.run(salt, hash, id);
        },
    };
}
