import { createServer } from 'node:http';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { categories, currentPromotion, seedProducts, validateProduct } from './catalog.mjs';

const port = Number(process.env.RODRIX_PORT || 4180);
const origin = 'http://127.0.0.1:' + port;
const dist = resolve('dist');
if (!existsSync(resolve(dist, 'index.html'))) throw new Error('Ejecuta npm run build primero.');
const dataDir = resolve(process.env.RODRIX_DATA_DIR || '.rodrix');
mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(resolve(dataDir, 'catalog.sqlite'));
db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS admin (id INTEGER PRIMARY KEY CHECK(id = 1), salt TEXT NOT NULL, hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS metadata (name TEXT PRIMARY KEY);
`);

const readProduct = db.prepare('SELECT data FROM products WHERE id = ?');
const writeProduct = db.prepare('INSERT INTO products (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data');
const listProducts = db.prepare('SELECT data FROM products ORDER BY rowid');
const readAdmin = db.prepare('SELECT salt, hash FROM admin WHERE id = 1');
const addUpload = db.prepare('INSERT INTO uploads VALUES (?, ?, ?)');
const readUpload = db.prepare('SELECT mime, data FROM uploads WHERE id = ?');

function transaction(run) {
    db.exec('BEGIN IMMEDIATE');
    try {
        const result = run();
        db.exec('COMMIT');
        return result;
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}
transaction(() => {
    if (!db.prepare("INSERT OR IGNORE INTO metadata VALUES ('seed-v1')").run().changes) return;
    for (const product of seedProducts) writeProduct.run(product.id, JSON.stringify(product));
});

const sessions = new Map();
const sessionMs = 8 * 60 * 60 * 1000;
let failedLogins = [];
const mimeTypes = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png',
    '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8',
};

function failure(status, message) {
    throw Object.assign(new Error(message), { status });
}

function json(res, data, status = 200) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
}

async function body(req) {
    const maxBytes = 13 * 1024 * 1024;
    if (!req.headers['content-type']?.startsWith('application/json')) failure(415, 'Se esperaba una solicitud JSON.');
    if (Number(req.headers['content-length']) > maxBytes) failure(413, 'Los archivos superan el límite permitido.');
    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > maxBytes) failure(413, 'Los archivos superan el límite permitido.');
        chunks.push(chunk);
    }
    try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
        return value;
    } catch {
        failure(400, 'Los datos tienen un formato inválido.');
    }
}

function cookieToken(req) {
    return req.headers.cookie?.match(/(?:^|;\s*)rodrix_admin=([a-f0-9]{64})(?:;|$)/)?.[1];
}

function authenticated(req) {
    const token = cookieToken(req);
    const expires = sessions.get(token);
    if (!expires) return false;
    if (expires > Date.now()) return true;
    sessions.delete(token);
    return false;
}

function createSession(res) {
    const token = randomBytes(32).toString('hex');
    for (const [key, expiry] of sessions) if (expiry <= Date.now()) sessions.delete(key);
    sessions.set(token, Date.now() + sessionMs);
    res.setHeader('Set-Cookie', 'rodrix_admin=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + sessionMs / 1000);
}

function allProducts() {
    return listProducts.all().map(row => JSON.parse(row.data));
}

function decodeUpload(file, type) {
    if (!file) return null;
    if (typeof file.base64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(file.base64)) failure(400, 'El archivo no es válido.');
    const data = Buffer.from(file.base64, 'base64');
    const limit = (type === 'pdf' ? 5 : 3) * 1024 * 1024;
    if (!data.length || data.length > limit) failure(400, type === 'pdf' ? 'La ficha debe pesar hasta 5 MB.' : 'La imagen debe pesar hasta 3 MB.');
    const ascii = (start, end) => data.toString('ascii', start, end);
    const pdf = type === 'pdf';
    let mime;
    if (pdf && ascii(0, 5) === '%PDF-') mime = 'application/pdf';
    if (!pdf && data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') mime = 'image/png';
    if (!pdf && data.subarray(0, 3).toString('hex') === 'ffd8ff') mime = 'image/jpeg';
    if (!pdf && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') mime = 'image/webp';
    if (!mime) failure(400, pdf ? 'La ficha debe ser un PDF.' : 'Selecciona una imagen JPG, PNG o WebP.');
    const id = randomUUID();
    return { id, data, mime, url: '/media/' + id };
}

async function handleApi(req, res, path) {
    const method = req.method;
    if (method !== 'GET' && req.headers.origin !== origin) failure(403, 'Abre el panel desde su dirección local.');
    if (method === 'GET' && path === '/api/catalog') {
        return json(res, { products: allProducts().filter(product => product.state === 'published').map(product => ({
            ...product, promotion: currentPromotion(product),
        })) });
    }
    if (method === 'GET' && path === '/api/admin/session') {
        return json(res, { setup: !readAdmin.get(), authenticated: authenticated(req), categories });
    }
    if (method === 'POST' && ['/api/admin/setup', '/api/admin/login'].includes(path)) {
        const { password } = await body(req);
        const admin = readAdmin.get();
        if (path.endsWith('/setup')) {
            if (admin) failure(409, 'El panel ya tiene una contraseña.');
            if (typeof password !== 'string' || password.length < 12 || password.length > 128) failure(400, 'Usa una contraseña de 12 a 128 caracteres.');
            const salt = randomBytes(16).toString('hex');
            db.prepare('INSERT INTO admin VALUES (1, ?, ?)').run(salt, scryptSync(password, salt, 64).toString('hex'));
        } else {
            const now = Date.now();
            failedLogins = failedLogins.filter(attempt => attempt > now - 15 * 60 * 1000);
            if (failedLogins.length >= 8) failure(429, 'Demasiados intentos. Vuelve a probar en unos minutos.');
            if (!admin || typeof password !== 'string' || password.length > 128 ||
                !timingSafeEqual(scryptSync(password, admin.salt, 64), Buffer.from(admin.hash, 'hex'))) {
                failedLogins.push(now);
                failure(401, 'La contraseña no coincide.');
            }
            failedLogins = [];
        }
        createSession(res);
        return json(res, { authenticated: true });
    }
    if (!authenticated(req)) failure(401, 'Inicia sesión para administrar el catálogo.');
    if (method === 'POST' && path === '/api/admin/logout') {
        sessions.delete(cookieToken(req));
        res.setHeader('Set-Cookie', 'rodrix_admin=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
        return json(res, {});
    }
    if (method === 'GET' && path === '/api/admin/products') return json(res, { products: allProducts() });
    if (method === 'POST' && path === '/api/admin/products') {
        const data = await body(req);
        const row = typeof data.id === 'string' ? readProduct.get(data.id) : null;
        if (data.id && !row) failure(404, 'No se encontró el producto.');
        const previous = row && JSON.parse(row.data);
        const media = { image: decodeUpload(data.image, 'image'), pdf: decodeUpload(data.pdf, 'pdf') };
        const product = { id: previous?.id ?? randomUUID(), ...validateProduct(data, previous, media) };
        transaction(() => {
            for (const file of Object.values(media)) if (file) addUpload.run(file.id, file.mime, file.data);
            writeProduct.run(product.id, JSON.stringify(product));
            for (const key of ['image', 'pdf']) {
                const oldUrl = previous?.[key];
                if (oldUrl?.startsWith('/media/') && oldUrl !== product[key]) {
                    db.prepare('DELETE FROM uploads WHERE id = ?').run(oldUrl.slice(7));
                }
            }
        });
        return json(res, { product });
    }
    failure(404, 'La acción solicitada no existe.');
}

const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    try {
        if (req.headers.host !== '127.0.0.1:' + port) failure(403, 'Esta vista previa solo acepta la dirección local indicada.');
        const path = decodeURIComponent(new URL(req.url, origin).pathname);
        if (path.startsWith('/api/')) return await handleApi(req, res, path);
        if (!['GET', 'HEAD'].includes(req.method)) failure(405, 'Método no admitido.');
        if (path.startsWith('/media/')) {
            const visible = authenticated(req) || allProducts().some(p => p.state === 'published' && [p.image, p.pdf].includes(path));
            const file = visible && readUpload.get(path.slice(7));
            if (!file) failure(404, 'Archivo no disponible.');
            res.writeHead(200, {
                'Content-Type': file.mime,
                'Content-Security-Policy': "default-src 'none'; sandbox",
                'Content-Disposition': file.mime === 'application/pdf' ? 'attachment; filename="ficha-tecnica.pdf"' : 'inline',
                'Cache-Control': 'no-store',
            });
            return res.end(req.method === 'HEAD' ? undefined : file.data);
        }
        const route = path === '/' ? '/index.html' : ['/admin', '/admin/'].includes(path) ? '/admin/index.html' : path;
        const file = resolve(dist, '.' + route);
        const type = mimeTypes[extname(file)];
        if (!file.startsWith(dist + sep) || !type || !existsSync(file) || !statSync(file).isFile()) failure(404, 'Página no encontrada.');
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
        if (req.method === 'HEAD') return res.end();
        createReadStream(file).on('error', () => res.destroy()).pipe(res);
    } catch (error) {
        if (res.headersSent) return res.destroy();
        if (!error.status) console.error(error);
        json(res, { error: error.status ? error.message : 'No se pudo completar la operación.' }, error.status ?? 500);
    }
});
server.listen(port, '127.0.0.1', () => console.log('Catálogo: ' + origin + '/   Panel: ' + origin + '/admin/'));
