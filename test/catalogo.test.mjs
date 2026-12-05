import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { request } from 'node:http';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openUsers } from '../server/users.mjs';
import { currentPromotion, limaDate } from '../server/catalog.mjs';

test('la promoción empieza y termina en las fechas de Perú', () => {
    const product = { price: 1200, promotion: { enabled: true, price: 900, start: '2026-12-05', end: '2026-12-05' } };
    const promotionAt = iso => currentPromotion(product, limaDate(new Date(iso)));
    assert.equal(promotionAt('2026-12-05T04:59:59Z'), null);
    assert.equal(promotionAt('2026-12-05T05:00:00Z').percent, 25);
    assert.equal(promotionAt('2026-12-06T04:59:59Z').price, 900);
    assert.equal(promotionAt('2026-12-06T05:00:00Z'), null);
});

async function freePort() {
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const { port } = probe.address();
    await new Promise(resolve => probe.close(resolve));
    return port;
}

test('sitio, catálogo, permisos y copias con el perfil de publicación', { timeout: 25000 }, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'rodrix-test-'));
    const db = new DatabaseSync(join(dir, 'catalog.sqlite'));
    const password = randomUUID();
    openUsers(db).provision('Pruebas', password);
    db.close();
    const port = await freePort();
    const domain = 'www.rodrix-steel.com';
    const env = { ...process.env, RODRIX_ORIGIN: 'https://' + domain, RODRIX_PORT: String(port), RODRIX_HOST: '127.0.0.1', RODRIX_DATA_DIR: dir, NODE_ENV: 'production' };
    const server = spawn(process.execPath, ['server/preview.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const stopped = once(server, 'exit');
    t.after(async () => {
        server.kill();
        await stopped;
        await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    });
    await Promise.race([once(server.stdout, 'data'), stopped.then(() => { throw Error('El servidor no pudo iniciarse.'); })]);

    function call(path, { body, cookie = '', host = domain, origin = 'https://' + domain } = {}) {
        return new Promise((resolve, reject) => {
            const req = request({ hostname: '127.0.0.1', port, path, method: body ? 'POST' : 'GET',
                headers: { Host: host, Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' } }, res => {
                let text = '';
                res.setEncoding('utf8').on('data', chunk => { text += chunk; });
                res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }));
            });
            req.on('error', reject);
            req.end(body && JSON.stringify(body));
        });
    }
    let adminCookie;
    let fixture;
    await t.test('indexación, dominio, política de contenido y navegación sin JavaScript', async () => {
        const home = await call('/');
        assert.equal(home.status, 200);
        assert.match(home.text, /name="robots" content="index,follow/);
        assert.match(home.text, /"@type":"HardwareStore"/);
        assert.match(home.text, /href="\/productos\/acero-corrugado"/);
        assert.doesNotMatch(home.headers['content-security-policy'], /unsafe-inline|unsafe-eval/);
        assert.equal((await call('/admin/')).headers['x-robots-tag'], 'noindex');
        assert.equal((await call('/robots.txt')).text.includes('Sitemap: https://' + domain), true);
        assert.equal((await call('/', { host: 'rodrix-steel.com' })).headers.location, 'https://' + domain + '/');
        assert.equal((await call('/api/admin/products')).status, 401);
        const login = await call('/api/admin/login', { body: { username: 'Pruebas', password } });
        assert.equal(login.status, 200);
        const header = login.headers['set-cookie'][0];
        for (const attr of ['Secure', 'HttpOnly', 'SameSite=Strict']) assert.ok(header.includes(attr));
        adminCookie = header.split(';')[0];
    });
    await t.test('el producto, su ficha y su PDF acompañan al estado de publicación', async () => {
        fixture = { name: 'Plancha & perfiles <prueba>', description: 'Acero para pruebas', category: 'acero', unit: 'piezas',
            state: 'draft', priceMode: 'fixed', price: '80', variants: '1 m\n2 m', promotion: { enabled: false } };
        const result = await call('/api/admin/products', { cookie: adminCookie, body: { ...fixture,
            pdf: { base64: Buffer.from('%PDF-1.5\n%%EOF').toString('base64') } } });
        assert.equal(result.status, 200);
        const { product } = result.json();
        fixture.id = product.id;
        const path = '/productos/' + product.id;
        assert.equal((await call(path)).status, 404);
        fixture.state = 'published';
        const edit = { ...fixture, revision: product.revision };
        assert.equal((await call('/api/admin/products', { cookie: adminCookie, body: edit })).status, 200);
        assert.equal((await call('/api/admin/products', { cookie: adminCookie, body: edit })).status, 409);
        const page = await call(path);
        assert.equal(page.status, 200);
        assert.match(page.text, /Plancha &amp; perfiles &lt;prueba&gt;/);
        assert.equal(JSON.parse(page.text.match(/<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/s)[1]).offers.price, '80.00');
        assert.ok((await call('/sitemap.xml')).text.includes(path));
        assert.equal((await call(product.pdf)).headers['content-type'], 'application/pdf');
        fixture.state = 'hidden';
        assert.equal((await call('/api/admin/products', { cookie: adminCookie, body: fixture })).status, 200);
        assert.equal((await call(path)).status, 404);
        assert.equal((await call(product.pdf)).status, 404);
        for (const route of ['/', '/sitemap.xml', '/api/catalog']) assert.ok(!(await call(route)).text.includes(product.id));
    });
    await t.test('el editor puede gestionar productos y pierde acceso al eliminar su cuenta', async () => {
        const user = { username: 'EditorPrueba', role: 'editor', password: randomUUID() };
        const added = await call('/api/admin/users', { body: user, cookie: adminCookie });
        assert.equal(added.status, 201);
        const editorLogin = await call('/api/admin/login', { body: user });
        const cookie = editorLogin.headers['set-cookie'][0].split(';')[0];
        assert.equal((await call('/api/admin/products', { cookie })).status, 200);
        assert.equal((await call('/api/admin/users', { cookie })).status, 403);
        assert.equal((await call('/api/admin/users/remove', { body: { id: added.json().user.id }, cookie: adminCookie })).status, 200);
        assert.equal((await call('/api/admin/products', { cookie })).status, 401);
    });
    await t.test('la copia conserva productos, archivos y acceso', async () => {
        const out = join(dir, 'restore');
        const processBackup = spawn(process.execPath, ['server/backup.mjs', out], { env, stdio: 'ignore' });
        const [code] = await once(processBackup, 'exit');
        assert.equal(code, 0);
        const [backupFile] = await readdir(out);
        const restored = new DatabaseSync(join(out, backupFile));
        try {
            assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
            assert.ok(restored.prepare('SELECT data FROM products WHERE id=?').get(fixture.id));
            assert.equal(restored.prepare('SELECT count(*) AS n FROM uploads').get().n, 1);
            assert.equal(openUsers(restored).verify('Pruebas', password).role, 'superadmin');
        } finally { restored.close(); }
    });
});
