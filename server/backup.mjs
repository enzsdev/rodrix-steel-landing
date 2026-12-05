import { DatabaseSync, backup } from 'node:sqlite';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const dataDir = resolve(process.env.RODRIX_DATA_DIR || '.rodrix');
const backupDir = resolve(process.argv[2] || join(dataDir, 'backups'));
const source = new DatabaseSync(join(dataDir, 'catalog.sqlite'), { readOnly: true });
await mkdir(backupDir, { recursive: true });
const temporary = await mkdtemp(join(backupDir, '.copia-'));
try {
    const file = join(temporary, 'catalog.sqlite');
    await backup(source, file);
    const copy = new DatabaseSync(file, { readOnly: true });
    try {
        if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('La copia no superó la verificación.');
    } finally {
        copy.close();
    }
    const name = new Date().toISOString().replaceAll(':', '-') + '-' + temporary.slice(-6) + '.sqlite';
    await rename(file, join(backupDir, name));
    console.log('Copia verificada en ' + join(backupDir, name));
} finally {
    source.close();
    await rm(temporary, { recursive: true, force: true });
}
