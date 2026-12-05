import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { categories, currentPromotion, limaDate, parseStoredProduct, seedProducts, validateProduct } from './catalog.mjs';
import { openUsers } from './users.mjs';
import { homePage, missingPage, officialOrigin, productPage, siteMap } from './pages.mjs';

const development = process.argv.includes('--dev');
const production = process.env.NODE_ENV === 'production';
if (development && production) throw new Error('En producción inicia con npm start.');
const port = Number(process.env.RODRIX_PORT || process.env.PORT || (development ? 3000 : 4180));
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('El puerto no es válido.');
if (production && !process.env.RODRIX_DATA_DIR) throw new Error('Configura RODRIX_DATA_DIR en un volumen persistente.');
const localOrigin = 'http://127.0.0.1:' + port;
const site = new URL(production ? process.env.RODRIX_ORIGIN || officialOrigin : localOrigin);
if (production && (site.protocol !== 'https:' || site.href !== site.origin + '/')) throw new Error('RODRIX_ORIGIN debe ser un origen HTTPS sin ruta.');
const origin = site.origin;
const indexable = production && origin === officialOrigin;
const dist = resolve('dist');
if (!development && !existsSync(resolve(dist, 'index.html'))) throw new Error('Ejecuta npm run build primero.');
const homeTemplate = production ? readFileSync(resolve(dist, 'index.html'), 'utf8') : null;
const dataDir = resolve(process.env.RODRIX_DATA_DIR || '.rodrix');
mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(resolve(dataDir, 'catalog.sqlite'));
db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS metadata (name TEXT PRIMARY KEY);
`);

const readProduct = db.prepare('SELECT data FROM products WHERE id = ?');
const writeProduct = db.prepare('INSERT INTO products (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data');
const listProducts = db.prepare('SELECT data FROM products ORDER BY rowid');
const users = openUsers(db);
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
const failedLogins = new Map();
const loginWindow = 15 * 60 * 1000;
const cookieFlags = '; Path=/; HttpOnly; SameSite=Strict' + (production ? '; Secure' : '');
const mimeTypes = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png',
    '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8',
    '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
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

function sessionUser(req) {
    const token = cookieToken(req);
    const session = sessions.get(token);
    if (!session) return null;
    const user = session.expires > Date.now() && users.get(session.userId);
    if (user) return user;
    sessions.delete(token);
    return null;
}

function invalidateSessions(userId) {
    for (const [key, session] of sessions) if (session.userId === userId) sessions.delete(key);
}

function createSession(res, user) {
    const token = randomBytes(32).toString('hex');
    for (const [key, session] of sessions) if (session.expires <= Date.now()) sessions.delete(key);
    sessions.set(token, { userId: user.id, expires: Date.now() + sessionMs });
    res.setHeader('Set-Cookie', 'rodrix_admin=' + token + cookieFlags + '; Max-Age=' + sessionMs / 1000);
}

function allProducts() {
    return listProducts.all().map(row => parseStoredProduct(row.data));
}

function publishedProducts() {
    return allProducts().filter(product => product.state === 'published');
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
    if (method !== 'GET' && req.headers.origin !== origin) failure(403, 'Abre el panel desde la dirección del sitio.');
    if (method === 'GET' && path === '/api/catalog') {
        const today = limaDate();
        return json(res, { products: publishedProducts().map(product => ({
            ...product, promotion: currentPromotion(product, today),
        })) });
    }
    if (method === 'GET' && path === '/api/admin/session') {
        return json(res, { user: sessionUser(req), categories });
    }
    if (method === 'POST' && path === '/api/admin/login') {
        const { username, password } = await body(req);
        const now = Date.now();
        for (const [key, entry] of failedLogins) if (entry.until <= now) failedLogins.delete(key);
        const address = req.socket.remoteAddress;
        const account = address + '/' + (typeof username === 'string' ? username.toLowerCase().slice(0, 32) : '');
        if (failedLogins.get(account)?.count >= 8 || failedLogins.get(address)?.count >= 90) {
            failure(429, 'Demasiados intentos. Vuelve a probar en unos minutos.');
        }
        const user = users.verify(username, password);
        if (!user) {
            for (const key of [address, account]) {
                const entry = failedLogins.get(key) ?? { count: 0, until: now + loginWindow };
                entry.count++;
                failedLogins.set(key, entry);
            }
            failure(401, 'El usuario o la contraseña no coinciden.');
        }
        failedLogins.delete(account);
        sessions.delete(cookieToken(req));
        createSession(res, user);
        return json(res, { user });
    }
    const user = sessionUser(req);
    if (!user) failure(401, 'Inicia sesión para administrar el catálogo.');
    if (method === 'POST' && path === '/api/admin/logout') {
        sessions.delete(cookieToken(req));
        res.setHeader('Set-Cookie', 'rodrix_admin=' + cookieFlags + '; Max-Age=0');
        return json(res, {});
    }
    if (method === 'POST' && path === '/api/admin/password') {
        const { current, next } = await body(req);
        if (!sessionUser(req)) failure(401, 'La sesión ya no está activa.');
        users.changePassword(user.id, current, next);
        invalidateSessions(user.id);
        createSession(res, user);
        return json(res, {});
    }
    if (path === '/api/admin/users' || path === '/api/admin/users/remove') {
        if (user.role !== 'superadmin') failure(403, 'Solo un superadministrador puede gestionar usuarios.');
        if (method === 'GET' && path === '/api/admin/users') return json(res, { users: users.list() });
        if (method === 'POST') {
            const data = await body(req);
            const actor = sessionUser(req);
            if (actor?.role !== 'superadmin') failure(403, 'La sesión de superadministración ya no está activa.');
            if (path.endsWith('/remove')) {
                users.remove(data.id, actor);
                invalidateSessions(data.id);
                return json(res, {});
            }
            return json(res, { user: users.create(data.username, data.password, data.role) }, 201);
        }
    }
    if (method === 'GET' && path === '/api/admin/products') return json(res, { products: allProducts() });
    if (method === 'POST' && path === '/api/admin/products') {
        const data = await body(req);
        if (!sessionUser(req)) failure(401, 'La sesión ya no está activa.');
        const row = typeof data.id === 'string' ? readProduct.get(data.id) : null;
        if (data.id && !row) failure(404, 'No se encontró el producto.');
        const previous = row && parseStoredProduct(row.data);
        if (previous && data.revision !== undefined && data.revision !== (previous.revision ?? 0)) {
            failure(409, 'Otro usuario actualizó esta ficha. Tus cambios siguen en el formulario.');
        }
        const media = { image: decodeUpload(data.image, 'image'), pdf: decodeUpload(data.pdf, 'pdf') };
        const product = { id: previous?.id ?? randomUUID(), revision: (previous?.revision ?? 0) + 1, ...validateProduct(data, previous, media) };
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

function pageHeaders(res, nonce, admin = false) {
    const style = development ? "'self' 'unsafe-inline'" : "'self'";
    const frames = admin ? "'none'" : 'https://www.google.com';
    res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src ${style}; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; frame-src ${frames}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`);
}

function sendText(req, res, type, content, status = 200) {
    res.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : content);
}

let vite;
const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (production) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    try {
        const url = new URL(req.url, origin);
        if (indexable && req.headers.host === 'rodrix-steel.com' && ['GET', 'HEAD'].includes(req.method)) {
            res.writeHead(308, { Location: origin + url.pathname + url.search });
            return res.end();
        }
        if (req.headers.host !== site.host) failure(403, 'Abre la página desde su dirección configurada.');
        let path;
        try { path = decodeURIComponent(url.pathname); }
        catch { failure(400, 'La dirección no es válida.'); }
        if (path.includes('\0') || path.includes('\\')) failure(400, 'La dirección no es válida.');
        const privateRoute = /^\/(?:admin|api|media)(?:\/|$)/.test(path);
        if (!indexable || privateRoute) res.setHeader('X-Robots-Tag', 'noindex');
        if (path.startsWith('/api/')) return await handleApi(req, res, path);
        if (!['GET', 'HEAD'].includes(req.method)) failure(405, 'Método no admitido.');
        if (path === '/robots.txt') {
            const rules = indexable ? 'Allow: /\nDisallow: /api/\nSitemap: ' + origin + '/sitemap.xml' : 'Disallow: /';
            return sendText(req, res, 'text/plain', 'User-agent: *\n' + rules + '\n');
        }
        if (path === '/sitemap.xml') return sendText(req, res, 'application/xml', siteMap(publishedProducts()));
        const nonce = randomBytes(18).toString('base64');
        if (['/', '/index.html'].includes(path)) {
            const template = vite ? await vite.transformIndexHtml('/', readFileSync('index.html', 'utf8'))
                : homeTemplate ?? readFileSync(resolve(dist, 'index.html'), 'utf8');
            pageHeaders(res, nonce);
            return sendText(req, res, 'text/html', homePage(template, indexable, nonce, publishedProducts()));
        }
        if (path.startsWith('/productos/')) {
            const row = readProduct.get(path.slice('/productos/'.length));
            const product = row && parseStoredProduct(row.data);
            pageHeaders(res, nonce);
            if (product?.state !== 'published') return sendText(req, res, 'text/html', missingPage(), 404);
            return sendText(req, res, 'text/html', productPage(product, indexable, nonce));
        }
        if (path.startsWith('/media/')) {
            const visible = sessionUser(req) || allProducts().some(p => p.state === 'published' && [p.image, p.pdf].includes(path));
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
        if (path === '/admin') {
            res.writeHead(308, { Location: '/admin/' });
            return res.end();
        }
        const route = path === '/admin/' ? '/admin/index.html' : path;
        if (route.endsWith('.html')) pageHeaders(res, nonce, privateRoute);
        if (vite) {
            if (route !== path) req.url = route + url.search;
            return vite.middlewares(req, res, () => sendText(req, res, 'text/html', missingPage(), 404));
        }
        const file = resolve(dist, '.' + route);
        const type = mimeTypes[extname(file)];
        if (!file.startsWith(dist + sep) || !type || !existsSync(file) || !statSync(file).isFile()) {
            if (req.headers.accept?.includes('text/html')) return sendText(req, res, 'text/html', missingPage(), 404);
            failure(404, 'Página no encontrada.');
        }
        const cache = /^\/(?:assets|js)\/[^/]+\.[\w-]{8,}\.[\w]+$/.test(route)
            ? 'public, max-age=31536000, immutable' : 'no-cache';
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache, 'Content-Length': statSync(file).size });
        if (req.method === 'HEAD') return res.end();
        createReadStream(file).on('error', () => res.destroy()).pipe(res);
    } catch (error) {
        if (res.headersSent) return res.destroy();
        if (!error.status) console.error(error);
        json(res, { error: error.status ? error.message : 'No se pudo completar la operación.' }, error.status ?? 500);
    }
});
if (development) {
    const { createServer: createVite } = await import('vite');
    vite = await createVite({ appType: 'custom', server: { middlewareMode: true, hmr: { server } } });
}
server.listen(port, production ? process.env.RODRIX_HOST || '127.0.0.1' : '127.0.0.1', () => {
    console.log('Catálogo: ' + origin + '/   Panel: ' + origin + '/admin/');
});
