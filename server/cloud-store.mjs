export async function one(db, sql, args = []) {
    return (await db.execute({ sql, args })).rows[0];
}

export async function writeTransaction(db, run) {
    const tx = await db.transaction('write');
    try {
        const result = await run(tx);
        await tx.commit();
        return result;
    } finally {
        if (!tx.closed) await tx.rollback();
        tx.close();
    }
}

export async function initializeCloud(db) {
    await db.batch([
        'CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, data TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS metadata (name TEXT PRIMARY KEY)',
        `CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE,
            role TEXT NOT NULL CHECK(role IN ('superadmin','editor')),
            salt TEXT NOT NULL, hash TEXT NOT NULL, created_at TEXT NOT NULL
        )`,
        'CREATE TABLE IF NOT EXISTS admin_sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL)',
        'CREATE INDEX IF NOT EXISTS admin_sessions_user ON admin_sessions(user_id)',
        'CREATE TABLE IF NOT EXISTS login_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL)',
        `CREATE TABLE IF NOT EXISTS cloud_uploads (
            id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, kind TEXT NOT NULL,
            size INTEGER NOT NULL, parts INTEGER NOT NULL, mime TEXT, expires INTEGER NOT NULL
        )`,
        'CREATE TABLE IF NOT EXISTS cloud_upload_parts (id TEXT NOT NULL, part INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(id,part))',
    ], 'write');
}
