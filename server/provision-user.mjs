import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openUsers, validUsername } from './users.mjs';

async function readPassword() {
    const input = process.stdin;
    const chunks = [];
    if (input.isTTY) {
        process.stdout.write('Contraseña (entrada oculta): ');
        input.setRawMode(true);
    }
    input.setEncoding('utf8');
    try {
        for await (const chunk of input) {
            if (chunk.includes('\u0003')) throw new Error('Operación cancelada.');
            const end = chunk.search(/[\r\n]/);
            chunks.push(end === -1 ? chunk : chunk.slice(0, end));
            if (end !== -1) break;
        }
    } finally {
        if (input.isTTY) {
            input.setRawMode(false);
            process.stdout.write('\n');
        }
    }
    return chunks.join('');
}

try {
    const username = process.argv[2];
    if (!validUsername(username)) throw new Error('Indica un nombre de usuario válido.');
    const dataDir = resolve(process.env.RODRIX_DATA_DIR || '.rodrix');
    mkdirSync(dataDir, { recursive: true });
    const db = new DatabaseSync(resolve(dataDir, 'catalog.sqlite'));
    try {
        db.exec('PRAGMA busy_timeout = 3000');
        const users = openUsers(db);
        const password = await readPassword();
        const user = users.provision(username, password);
        if (process.env.RODRIX_VERIFY_URL) {
            const origin = new URL(process.env.RODRIX_VERIFY_URL);
            if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1') throw new Error('La verificación exige una URL local.');
            const response = await fetch(new URL('/api/admin/login', origin), {
                method: 'POST', headers: { Origin: origin.origin, 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, password }),
            });
            if (!response.ok || (await response.json()).user?.role !== 'superadmin') throw new Error('La cuenta se guardó, pero el acceso local no pudo verificarse.');
        }
        console.log('Cuenta configurada: ' + user.username + ' (' + user.role + ').');
    } finally {
        db.close();
    }
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
