import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createClient } from '@libsql/client';
import { hashPassword } from '../server/users.mjs';
import { initializeCloud } from '../server/cloud-store.mjs';
import { createCloudHandler } from '../server/cloud.mjs';
import { chunkBytes } from '../server/cloud-uploads.mjs';

test('el panel conserva sesiones y archivos entre instancias de Vercel', { timeout: 40000 }, async t => {
    const database = createClient({ url: ':memory:' });
    await initializeCloud(database);
    const password = randomUUID();
    const { salt, hash } = hashPassword(password);
    await database.execute({ sql: 'INSERT INTO users VALUES (?,?,?,?,?,?)', args: [randomUUID(), 'Pruebas', 'superadmin', salt, hash, new Date().toISOString()] });
    const host = 'rodrix.test';
    const servers = [database, database].map(db => createServer(createCloudHandler(db, {
        hosts: [host], template: '<html><head><meta name="robots" content="noindex"></head></html>',
    })).listen(0, '127.0.0.1'));
    await Promise.all(servers.map(server => once(server, 'listening')));
    t.after(async () => {
        await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
        database.close();
    });
    function call(path, { body, cookie = '', instance = 0, origin = 'https://' + host } = {}) {
        return new Promise((resolve, reject) => {
            const req = request({ hostname: '127.0.0.1', port: servers[instance].address().port, path,
                method: body ? 'POST' : 'GET',
                headers: { Host: host, Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' } }, res => {
                const buffers = [];
                res.on('data', chunk => buffers.push(chunk));
                res.on('end', () => {
                    const data = Buffer.concat(buffers);
                    resolve({ status: res.statusCode, headers: res.headers, data, text: data.toString(), json: () => JSON.parse(data) });
                });
            });
            req.on('error', reject);
            req.end(body && JSON.stringify(body));
        });
    }
    const login = await call('/api/admin/login', { body: { username: 'Pruebas', password } });
    assert.equal(login.status, 200, login.text);
    const cookie = login.headers['set-cookie'][0].split(';')[0];
    assert.equal((await call('/api/admin/session', { cookie, instance: 1 })).json().user.username, 'Pruebas');
    assert.equal((await call('/api/admin/session', { cookie, instance: 1 })).json().uploadMode, 'chunks');
    assert.equal((await call('/api/admin/products')).status, 401);
    assert.equal((await call('/api/admin/products', { cookie, body: {}, origin: 'https://otro.test' })).status, 403);

    const pdf = Buffer.alloc(5 * 1024 * 1024, '0');
    pdf.write('%PDF-1.7\n');
    const started = await call('/api/admin/uploads', { cookie, body: { kind: 'pdf', size: pdf.length } });
    assert.equal(started.status, 200, started.text);
    const id = started.json().id;
    for (let part = 0; part < Math.ceil(pdf.length / chunkBytes); part++) {
        const result = await call('/api/admin/uploads', { cookie, instance: part % 2,
            body: { id, part, base64: pdf.subarray(part * chunkBytes, (part + 1) * chunkBytes).toString('base64') } });
        assert.equal(result.status, 200, result.text);
    }
    const draft = {
        name: 'Cemento español & <prueba>', unit: 'bolsas', description: 'Descripción con ñ y tildes',
        category: 'cemento', priceMode: 'fixed', price: '100', variants: 'Bolsa', state: 'draft',
        promotion: { enabled: true, price: '80', start: '2020-01-01', end: '2099-12-31' },
        pdf: { uploadId: id },
    };
    const saved = await call('/api/admin/products', { cookie, body: draft });
    assert.equal(saved.status, 200, saved.text);
    const product = saved.json().product;
    const route = '/productos/' + product.id;
    assert.equal((await call(route)).status, 404);
    assert.equal((await call(product.pdf)).status, 404);
    const update = { ...draft, id: product.id, revision: product.revision, state: 'published', pdf: undefined };
    const published = await call('/api/admin/products', { cookie, instance: 1, body: update });
    assert.equal(published.status, 200, published.text);
    assert.equal((await call('/api/admin/products', { cookie, body: update })).status, 409);
    const catalog = (await call('/api/catalog')).json();
    assert.equal(catalog.products[0].promotion.price, 8000);
    assert.equal(catalog.products[0].description, draft.description);
    const file = await call(product.pdf);
    assert.equal(file.status, 200, file.text.slice(0, 100));
    assert.equal(file.headers['content-type'], 'application/pdf');
    assert.ok(file.data.equals(pdf));
    assert.match((await call(route)).text, /Cemento español &amp; &lt;prueba&gt;/);

    const editorPassword = randomUUID();
    const editor = await call('/api/admin/users', { cookie, body: { username: 'Editor', password: editorPassword, role: 'editor' } });
    assert.equal(editor.status, 201);
    const editorLogin = await call('/api/admin/login', { body: { username: 'Editor', password: editorPassword }, instance: 1 });
    const editorCookie = editorLogin.headers['set-cookie'][0].split(';')[0];
    assert.equal((await call('/api/admin/users', { cookie: editorCookie })).status, 403);
    assert.equal((await call('/api/admin/users/remove', { cookie, body: { id: editor.json().user.id }, instance: 1 })).status, 200);
    assert.equal((await call('/api/admin/products', { cookie: editorCookie })).status, 401);
    assert.equal((await call('/api/admin/products', { cookie, body: { ...update, revision: 2, state: 'hidden' } })).status, 200);
    assert.equal((await call(product.pdf)).status, 404);
    assert.equal((await call(route)).status, 404);
    await call('/api/admin/logout', { cookie, body: {} });
    assert.equal((await call('/api/admin/products', { cookie, instance: 1 })).status, 401);
});
