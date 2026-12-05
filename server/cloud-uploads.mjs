import { randomUUID } from 'node:crypto';
import { one, writeTransaction } from './cloud-store.mjs';
import { fileMime } from './uploads.mjs';

export const chunkBytes = 384 * 1024;
const invalid = message => { throw Object.assign(new Error(message), { status: 400 }); };

export function cloudUploads(db) {
    return {
        async receive(user, input) {
            if (!input.id) {
                const limit = (input.kind === 'pdf' ? 5 : 3) * 1024 * 1024;
                if (!['image', 'pdf'].includes(input.kind) || !Number.isInteger(input.size) || input.size < 1 || input.size > limit) {
                    invalid('La imagen admite hasta 3 MB y la ficha PDF hasta 5 MB.');
                }
                const id = randomUUID();
                await writeTransaction(db, async tx => {
                    const now = Date.now();
                    await tx.execute({ sql: 'DELETE FROM cloud_upload_parts WHERE id IN (SELECT id FROM cloud_uploads WHERE expires > 0 AND expires < ?)', args: [now] });
                    await tx.execute({ sql: 'DELETE FROM cloud_uploads WHERE expires > 0 AND expires < ?', args: [now] });
                    const staged = await one(tx, 'SELECT COUNT(*) AS n FROM cloud_uploads WHERE owner_id=? AND expires>0', [user.id]);
                    if (staged.n >= 20) invalid('Hay varias cargas pendientes. Guarda el producto o vuelve a intentarlo más tarde.');
                    await tx.execute({
                        sql: 'INSERT INTO cloud_uploads (id,owner_id,kind,size,parts,expires) VALUES (?,?,?,?,?,?)',
                        args: [id, user.id, input.kind, input.size, Math.ceil(input.size / chunkBytes), now + 24 * 60 * 60 * 1000],
                    });
                });
                return { id };
            }
            if (typeof input.id !== 'string' || !Number.isInteger(input.part) || typeof input.base64 !== 'string'
                || input.base64.length > chunkBytes * 4 / 3 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.base64)) invalid('La carga no es válida.');
            const data = Buffer.from(input.base64, 'base64');
            return writeTransaction(db, async tx => {
                const file = await one(tx, 'SELECT * FROM cloud_uploads WHERE id=? AND owner_id=? AND expires>?', [input.id, user.id, Date.now()]);
                if (!file || input.part < 0 || input.part >= file.parts) invalid('La carga ha caducado. Selecciona el archivo de nuevo.');
                const expected = input.part === file.parts - 1 ? file.size - input.part * chunkBytes : chunkBytes;
                if (data.length !== expected) invalid('El archivo se recibió incompleto.');
                if (input.part === 0) {
                    const mime = fileMime(data, file.kind);
                    await tx.execute({ sql: 'UPDATE cloud_uploads SET mime=? WHERE id=?', args: [mime, file.id] });
                }
                const previous = await one(tx, 'SELECT data FROM cloud_upload_parts WHERE id=? AND part=?', [file.id, input.part]);
                if (previous && !Buffer.from(previous.data).equals(data)) invalid('Ese fragmento ya se recibió con otros datos.');
                await tx.execute({ sql: 'INSERT OR IGNORE INTO cloud_upload_parts VALUES (?,?,?)', args: [file.id, input.part, data] });
                return { id: file.id };
            });
        },
        async attach(tx, reference, kind, user) {
            if (!reference) return null;
            if (typeof reference.uploadId !== 'string') invalid('Actualiza el panel y vuelve a seleccionar el archivo.');
            const file = await one(tx, 'SELECT * FROM cloud_uploads WHERE id=? AND owner_id=? AND kind=? AND expires>?', [reference.uploadId, user.id, kind, Date.now()]);
            const chunks = file && await one(tx, 'SELECT COUNT(*) AS n, SUM(length(data)) AS size FROM cloud_upload_parts WHERE id=?', [file.id]);
            if (!file?.mime || chunks.n !== file.parts || chunks.size !== file.size) invalid('La carga está incompleta. Vuelve a seleccionar el archivo.');
            await tx.execute({ sql: 'UPDATE cloud_uploads SET expires=0 WHERE id=?', args: [file.id] });
            return { url: '/media/' + file.id };
        },
        async remove(tx, path) {
            if (!path?.startsWith('/media/')) return;
            const id = path.slice(7);
            await tx.execute({ sql: 'DELETE FROM cloud_upload_parts WHERE id=?', args: [id] });
            await tx.execute({ sql: 'DELETE FROM cloud_uploads WHERE id=?', args: [id] });
        },
        async read(id) {
            const file = await one(db, 'SELECT mime,size FROM cloud_uploads WHERE id=? AND expires=0', [id]);
            return file;
        },
        async part(id, part) {
            const row = await one(db, 'SELECT data FROM cloud_upload_parts WHERE id=? AND part=?', [id, part]);
            return row && Buffer.from(row.data);
        },
    };
}
