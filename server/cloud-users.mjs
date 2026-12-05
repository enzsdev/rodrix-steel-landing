import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { hashPassword, matchesPassword, validUsername, validateUser } from './users.mjs';
import { one, writeTransaction } from './cloud-store.mjs';

const reject = (status, message) => { throw Object.assign(new Error(message), { status }); };
const publicUser = user => user && ({ id: user.id, username: user.username, role: user.role, createdAt: user.created_at });
const tokenHash = token => createHash('sha256').update(token).digest('hex');
export const sessionMs = 8 * 60 * 60 * 1000;

export function cloudUsers(db) {
    async function session(req, executor = db) {
        const token = req.headers.cookie?.match(/(?:^|;\s*)rodrix_admin=([a-f0-9]{64})(?:;|$)/)?.[1];
        if (!token) return null;
        return publicUser(await one(executor,
            'SELECT users.* FROM admin_sessions JOIN users ON users.id = user_id WHERE token = ? AND expires > ?',
            [tokenHash(token), Date.now()]));
    }
    async function revoke(req, executor = db) {
        const token = req.headers.cookie?.match(/(?:^|;\s*)rodrix_admin=([a-f0-9]{64})(?:;|$)/)?.[1];
        if (token) await executor.execute({ sql: 'DELETE FROM admin_sessions WHERE token = ?', args: [tokenHash(token)] });
    }
    async function start(req, res, user, executor = db) {
        await revoke(req, executor);
        const token = randomBytes(32).toString('hex');
        await executor.execute({ sql: 'DELETE FROM admin_sessions WHERE expires <= ?', args: [Date.now()] });
        await executor.execute({ sql: 'INSERT INTO admin_sessions VALUES (?,?,?)', args: [tokenHash(token), user.id, Date.now() + sessionMs] });
        res.setHeader('Set-Cookie', 'rodrix_admin=' + token + '; Path=/; HttpOnly; SameSite=Strict; Secure; Max-Age=' + sessionMs / 1000);
    }
    return {
        session,
        async login(req, res, username, password) {
            const now = Date.now();
            const address = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
            const account = address + '/' + (validUsername(username) ? username.toLowerCase() : '');
            const result = await writeTransaction(db, async tx => {
                await tx.execute({ sql: 'DELETE FROM login_limits WHERE expires <= ?', args: [now] });
                const limits = await tx.execute({ sql: 'SELECT count,key FROM login_limits WHERE key IN (?,?)', args: [account, address] });
                if (limits.rows.some(row => row.count >= (row.key === address ? 90 : 8))) return { limited: true };
                const record = validUsername(username) ? await one(tx, 'SELECT * FROM users WHERE username = ?', [username]) : null;
                if (!matchesPassword(record, password)) {
                    for (const key of [account, address]) await tx.execute({
                        sql: 'INSERT INTO login_limits VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1',
                        args: [key, now + 15 * 60 * 1000],
                    });
                    return {};
                }
                await tx.execute({ sql: 'DELETE FROM login_limits WHERE key = ?', args: [account] });
                const user = publicUser(record);
                await start(req, res, user, tx);
                return { user };
            });
            if (result.limited) reject(429, 'Demasiados intentos. Vuelve a probar en unos minutos.');
            if (!result.user) reject(401, 'El usuario o la contraseña no coinciden.');
            return result.user;
        },
        async logout(req, res) {
            await revoke(req);
            res.setHeader('Set-Cookie', 'rodrix_admin=; Path=/; HttpOnly; SameSite=Strict; Secure; Max-Age=0');
        },
        async list() {
            const result = await db.execute('SELECT id,username,role,created_at AS createdAt FROM users ORDER BY role DESC,username');
            return result.rows;
        },
        async create(req, username, password, role) {
            validateUser(username, password, role);
            const { salt, hash } = hashPassword(password);
            return writeTransaction(db, async tx => {
                if ((await session(req, tx))?.role !== 'superadmin') reject(403, 'La sesión de superadministración ya no está activa.');
                if (await one(tx, 'SELECT id FROM users WHERE username = ?', [username])) reject(409, 'Ese nombre de usuario ya existe.');
                const user = { id: randomUUID(), username, role, created_at: new Date().toISOString() };
                await tx.execute({ sql: 'INSERT INTO users VALUES (?,?,?,?,?,?)', args: [user.id, username, role, salt, hash, user.created_at] });
                return publicUser(user);
            });
        },
        async remove(req, id) {
            return writeTransaction(db, async tx => {
                const actor = await session(req, tx);
                if (actor?.role !== 'superadmin') reject(403, 'La sesión de superadministración ya no está activa.');
                if (actor.id === id) reject(400, 'No puedes eliminar tu propia cuenta.');
                if (typeof id !== 'string' || !await one(tx, 'SELECT id FROM users WHERE id=?', [id])) reject(404, 'El usuario ya no existe.');
                await tx.execute({ sql: 'DELETE FROM admin_sessions WHERE user_id=?', args: [id] });
                await tx.execute({ sql: 'DELETE FROM users WHERE id=?', args: [id] });
            });
        },
        async password(req, res, current, next) {
            validateUser('Usuario', next, 'editor');
            return writeTransaction(db, async tx => {
                const user = await session(req, tx);
                if (!user) reject(401, 'La sesión ya no está activa.');
                const record = await one(tx, 'SELECT * FROM users WHERE id=?', [user.id]);
                if (!matchesPassword(record, current)) reject(400, 'La contraseña actual no coincide.');
                const { salt, hash } = hashPassword(next);
                await tx.execute({ sql: 'UPDATE users SET salt=?,hash=? WHERE id=?', args: [salt, hash, user.id] });
                await tx.execute({ sql: 'DELETE FROM admin_sessions WHERE user_id=?', args: [user.id] });
                await start(req, res, user, tx);
            });
        },
    };
}
