import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { categories, currentPromotion, limaDate, parseStoredProduct, validateProduct } from './catalog.mjs';
import { homePage, missingPage, officialOrigin, productPage, siteMap } from './pages.mjs';
import { initializeCloud, one, writeTransaction } from './cloud-store.mjs';
import { cloudUsers } from './cloud-users.mjs';
import { cloudUploads } from './cloud-uploads.mjs';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

function json(res, data, status = 200) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
}

async function body(req) {
    if (!req.headers['content-type']?.startsWith('application/json')) fail(415, 'Se esperaba una solicitud JSON.');
    // Uploads arrive as small independent fragments on Vercel.
    if (Number(req.headers['content-length']) > 768 * 1024) fail(413, 'El archivo debe cargarse por partes desde el panel actualizado.');
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > 768 * 1024) fail(413, 'La solicitud supera el límite permitido.');
        chunks.push(chunk);
    }
    try {
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
        return data;
    } catch {
        fail(400, 'Los datos tienen un formato inválido.');
    }
}

function pageHeaders(res, nonce) {
    res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; frame-src https://www.google.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`);
}

export function createCloudHandler(db, options = {}) {
    const users = cloudUsers(db);
    const uploads = cloudUploads(db);
    let ready;
    async function allProducts(executor = db) {
        const result = await executor.execute('SELECT data FROM products ORDER BY rowid');
        return result.rows.map(row => parseStoredProduct(row.data));
    }
    async function published() {
        return (await allProducts()).filter(product => product.state === 'published');
    }
    async function saveProduct(req, data) {
        return writeTransaction(db, async tx => {
            const user = await users.session(req, tx);
            if (!user) fail(401, 'La sesión ya no está activa.');
            const previousRow = typeof data.id === 'string' ? await one(tx, 'SELECT data FROM products WHERE id=?', [data.id]) : null;
            if (data.id && !previousRow) fail(404, 'No se encontró el producto.');
            const previous = previousRow && parseStoredProduct(previousRow.data);
            if (previous && data.revision !== undefined && data.revision !== (previous.revision ?? 0)) {
                fail(409, 'Otro usuario actualizó esta ficha. Tus cambios siguen en el formulario.');
            }
            const media = {
                image: await uploads.attach(tx, data.image, 'image', user),
                pdf: await uploads.attach(tx, data.pdf, 'pdf', user),
            };
            const product = {
                id: previous?.id ?? randomUUID(), revision: (previous?.revision ?? 0) + 1,
                ...validateProduct(data, previous, media),
            };
            await tx.execute({
                sql: 'INSERT INTO products VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
                args: [product.id, JSON.stringify(product)],
            });
            for (const key of ['image', 'pdf']) {
                if (previous?.[key] && previous[key] !== product[key]) await uploads.remove(tx, previous[key]);
            }
            return product;
        });
    }
    async function api(req, res, path) {
        const method = req.method;
        if (method === 'GET' && path === '/api/catalog') {
            const today = limaDate();
            return json(res, { products: (await published()).map(product => ({ ...product, promotion: currentPromotion(product, today) })) });
        }
        if (method === 'GET' && path === '/api/admin/session') {
            return json(res, { user: await users.session(req), categories, uploadMode: 'chunks' });
        }
        if (method === 'POST' && path === '/api/admin/login') {
            const { username, password } = await body(req);
            return json(res, { user: await users.login(req, res, username, password) });
        }
        const user = await users.session(req);
        if (!user) fail(401, 'Inicia sesión para administrar el catálogo.');
        if (method === 'POST' && path === '/api/admin/logout') {
            await users.logout(req, res);
            return json(res, {});
        }
        if (method === 'POST' && path === '/api/admin/password') {
            const { current, next } = await body(req);
            await users.password(req, res, current, next);
            return json(res, {});
        }
        if (path === '/api/admin/users' || path === '/api/admin/users/remove') {
            if (user.role !== 'superadmin') fail(403, 'Solo un superadministrador puede gestionar usuarios.');
            if (method === 'GET' && path === '/api/admin/users') return json(res, { users: await users.list() });
            if (method === 'POST') {
                const data = await body(req);
                if (path.endsWith('/remove')) {
                    await users.remove(req, data.id);
                    return json(res, {});
                }
                return json(res, { user: await users.create(req, data.username, data.password, data.role) }, 201);
            }
        }
        if (method === 'GET' && path === '/api/admin/products') return json(res, { products: await allProducts() });
        if (method === 'POST' && path === '/api/admin/products') return json(res, { product: await saveProduct(req, await body(req)) });
        if (method === 'POST' && path === '/api/admin/uploads') return json(res, await uploads.receive(user, await body(req)));
        fail(404, 'La acción solicitada no existe.');
    }

    return async function handle(req, res) {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
        res.setHeader('Strict-Transport-Security', 'max-age=31536000');
        try {
            ready ??= initializeCloud(db).catch(error => { ready = undefined; throw error; });
            await ready;
            const host = req.headers.host;
            const hosts = options.hosts ?? [
                'www.rodrix-steel.com', 'rodrix-steel.com',
                process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL,
            ].filter(Boolean);
            if (!hosts.includes(host)) fail(403, 'Abre la página desde su dirección configurada.');
            const url = new URL(req.url, 'https://' + host);
            let path;
            try { path = decodeURIComponent(url.pathname); } catch { fail(400, 'La dirección no es válida.'); }
            if (path.includes('\0') || path.includes('\\')) fail(400, 'La dirección no es válida.');
            if (!['GET', 'HEAD'].includes(req.method) && req.headers.origin !== 'https://' + host) {
                fail(403, 'Abre el panel desde la dirección del sitio.');
            }
            const indexable = host === 'www.rodrix-steel.com' && process.env.VERCEL_ENV === 'production';
            if (host === 'rodrix-steel.com' && ['GET', 'HEAD'].includes(req.method)) {
                res.writeHead(308, { Location: officialOrigin + url.pathname + url.search });
                return res.end();
            }
            if (!indexable || /^\/(?:admin|api|media)(?:\/|$)/.test(path)) res.setHeader('X-Robots-Tag', 'noindex');
            if (path.startsWith('/api/')) return await api(req, res, path);
            if (!['GET', 'HEAD'].includes(req.method)) fail(405, 'Método no admitido.');
            const nonce = randomBytes(18).toString('base64');
            const send = (content, status = 200, type = 'text/html') => {
                res.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
                res.end(req.method === 'HEAD' ? undefined : content);
            };
            if (path === '/robots.txt') return send('User-agent: *\n' + (indexable ? 'Allow: /\nDisallow: /api/\nSitemap: ' + officialOrigin + '/sitemap.xml\n' : 'Disallow: /\n'), 200, 'text/plain');
            if (path === '/sitemap.xml') return send(siteMap(await published()), 200, 'application/xml');
            if (path === '/' || path === '/index.html') {
                pageHeaders(res, nonce);
                const template = options.template ?? readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');
                return send(homePage(template, indexable, nonce, await published()));
            }
            if (path.startsWith('/productos/')) {
                const row = await one(db, 'SELECT data FROM products WHERE id=?', [path.slice(11)]);
                const product = row && parseStoredProduct(row.data);
                pageHeaders(res, nonce);
                return product?.state === 'published' ? send(productPage(product, indexable, nonce)) : send(missingPage(), 404);
            }
            if (path.startsWith('/media/')) {
                const visible = await users.session(req) || (await published()).some(product => [product.image, product.pdf].includes(path));
                const id = path.slice(7);
                const file = visible && await uploads.read(id);
                if (!file) fail(404, 'Archivo no disponible.');
                res.writeHead(200, {
                    'Content-Type': file.mime, 'Cache-Control': 'no-store',
                    'Content-Security-Policy': "default-src 'none'; sandbox",
                    'Content-Disposition': file.mime === 'application/pdf' ? 'attachment; filename="ficha-tecnica.pdf"' : 'inline',
                });
                if (req.method === 'HEAD') return res.end();
                async function* chunks() {
                    for (let part = 0; part < Math.ceil(file.size / (384 * 1024)); part++) {
                        const data = await uploads.part(id, part);
                        if (!data) throw new Error('Archivo incompleto.');
                        yield data;
                    }
                }
                await pipeline(Readable.from(chunks()), res);
                return;
            }
            pageHeaders(res, nonce);
            return send(missingPage(), 404);
        } catch (error) {
            if (res.headersSent) return res.destroy();
            if (!error.status) console.error('Rodrix API:', error.code || error.name);
            return json(res, { error: error.status ? error.message : 'No se pudo completar la operación. Vuelve a intentarlo.' }, error.status ?? 503);
        }
    };
}
