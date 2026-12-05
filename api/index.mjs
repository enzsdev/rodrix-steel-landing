import { createClient } from '@libsql/client/web';
import { createCloudHandler } from '../server/cloud.mjs';

let handler;
export default async function handle(req, res) {
    if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) {
        res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ error: 'El catálogo se está configurando. Vuelve a intentarlo más tarde.' }));
    }
    handler ??= createCloudHandler(createClient({
        url: process.env.TURSO_DATABASE_URL,
        authToken: process.env.TURSO_AUTH_TOKEN,
    }));
    return handler(req, res);
}
