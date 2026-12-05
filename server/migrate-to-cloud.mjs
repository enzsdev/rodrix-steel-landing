import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { createClient } from '@libsql/client/web';
import { initializeCloud, one, writeTransaction } from './cloud-store.mjs';
import { chunkBytes } from './cloud-uploads.mjs';

if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) throw new Error('Faltan las credenciales de Turso.');
const source = new DatabaseSync(resolve(process.argv[2] || '.rodrix/catalog.sqlite'), { readOnly: true });
const target = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
try {
    source.exec('BEGIN');
    const products = source.prepare('SELECT id,data FROM products ORDER BY rowid').all();
    const users = source.prepare('SELECT * FROM users ORDER BY rowid').all();
    const uploads = source.prepare('SELECT * FROM uploads').all();
    source.exec('COMMIT');
    if (!users.some(user => user.role === 'superadmin')) throw new Error('La copia exige al menos un superadministrador.');
    await initializeCloud(target);
    await writeTransaction(target, async tx => {
        if (await one(tx, "SELECT name FROM metadata WHERE name='local-import-v1'")) {
            console.log('La migración inicial ya fue realizada.');
            return;
        }
        if ((await one(tx, 'SELECT COUNT(*) AS n FROM products')).n || (await one(tx, 'SELECT COUNT(*) AS n FROM users')).n) {
            throw new Error('La base de destino contiene datos. No se sobrescribieron.');
        }
        const statements = [];
        for (const product of products) statements.push({ sql: 'INSERT INTO products VALUES (?,?)', args: [product.id, product.data] });
        for (const user of users) statements.push({
            sql: 'INSERT INTO users VALUES (?,?,?,?,?,?)',
            args: [user.id, user.username, user.role, user.salt, user.hash, user.created_at],
        });
        for (const file of uploads) {
            const data = Buffer.from(file.data);
            const parts = Math.ceil(data.length / chunkBytes);
            statements.push({ sql: 'INSERT INTO cloud_uploads VALUES (?,?,?,?,?,?,0)',
                args: [file.id, users[0].id, file.mime === 'application/pdf' ? 'pdf' : 'image', data.length, parts, file.mime] });
            for (let part = 0; part < parts; part++) statements.push({
                sql: 'INSERT INTO cloud_upload_parts VALUES (?,?,?)',
                args: [file.id, part, data.subarray(part * chunkBytes, (part + 1) * chunkBytes)],
            });
        }
        statements.push({ sql: "INSERT INTO metadata VALUES ('local-import-v1')", args: [] });
        await tx.batch(statements);
        console.log('Migración inicial completada.');
    });
    const counts = {
        products: (await one(target, 'SELECT COUNT(*) AS n FROM products')).n,
        users: (await one(target, 'SELECT COUNT(*) AS n FROM users')).n,
        files: (await one(target, 'SELECT COUNT(*) AS n FROM cloud_uploads')).n,
    };
    if (counts.products < products.length || counts.users < users.length || counts.files < uploads.length) throw new Error('La verificación de conteos falló.');
    console.log(JSON.stringify(counts));
} finally {
    source.close();
    target.close();
}
