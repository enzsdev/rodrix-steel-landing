const get = id => document.getElementById(id);
const access = get('access-form');
const form = get('product-form');
const field = name => form.elements.namedItem(name);
const listing = get('product-list');
const states = { draft: 'Borrador', published: 'Publicado', hidden: 'Oculto' };
let products = [];
let categories = {};
let selected = null;
let settingUp = false;
let photoUrl;

function node(tag, text, className) {
    const item = document.createElement(tag);
    if (text) item.textContent = text;
    if (className) item.className = className;
    return item;
}

function inform(id, text = '') {
    const target = get(id);
    target.textContent = text;
    target.hidden = !text;
}

async function api(path, payload) {
    const response = await fetch('/api/admin/' + path, payload === undefined ? {} : {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) {
        if (response.status === 401 && path === 'products') showAccess(false);
        throw new Error(data.error);
    }
    return data;
}

function showAccess(setup) {
    settingUp = setup;
    get('access').hidden = false;
    get('dashboard').hidden = true;
    get('logout').hidden = true;
    get('access-title').textContent = setup ? 'Configura el panel de pruebas' : 'Acceso al catálogo';
    get('access-description').textContent = setup
        ? 'Crea una contraseña de al menos 12 caracteres para este panel local.'
        : 'Ingresa tu contraseña para administrar los productos.';
    access.elements.password.minLength = setup ? 12 : 0;
    access.elements.password.autocomplete = setup ? 'new-password' : 'current-password';
    get('access-submit').textContent = setup ? 'Crear acceso' : 'Entrar al panel';
}

async function openDashboard() {
    products = (await api('products')).products;
    get('access').hidden = true;
    get('dashboard').hidden = false;
    get('logout').hidden = false;
    field('category').replaceChildren(...Object.entries(categories).map(([key, name]) => new Option(name, key)));
    renderList();
}

function renderList() {
    const query = get('search').value.trim().toLocaleLowerCase('es');
    const state = get('filter-state').value;
    const visible = products.filter(product => (!state || product.state === state)
        && (product.name + ' ' + product.brand).toLocaleLowerCase('es').includes(query));
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Lima' }).format(new Date());
    listing.replaceChildren();
    get('list-count').textContent = visible.length + (visible.length === 1 ? ' producto' : ' productos');
    if (!visible.length) listing.append(node('li', 'No hay productos que coincidan con los filtros.', 'muted'));
    for (const product of visible) {
        const item = node('li');
        const button = node('button', '', 'product-row');
        button.type = 'button';
        if (selected?.id === product.id) button.setAttribute('aria-current', 'true');
        const photo = node(product.image ? 'img' : 'span', '', 'product-thumbnail');
        if (product.image) {
            photo.src = product.image;
            photo.alt = '';
            photo.loading = 'lazy';
        }
        const description = node('div');
        description.append(node('strong', product.name), node('span', categories[product.category] + ' · ' + states[product.state]));
        if (product.promotion.enabled) {
            const label = today < product.promotion.start ? 'Promoción programada'
                : today > product.promotion.end ? 'Promoción vencida'
                : product.state === 'published' ? 'Promoción activa' : 'Promoción sin publicar';
            description.append(node('div', label, 'active-promotion'));
        }
        button.append(photo, description);
        button.addEventListener('click', () => openEditor(product));
        item.append(button);
        listing.append(item);
    }
}

function updatePriceFields() {
    const hasPrice = field('priceMode').value !== 'quote';
    get('base-price').hidden = !hasPrice;
    field('price').required = hasPrice;
    const enabled = field('promoEnabled').checked;
    get('promotion-settings').hidden = !enabled;
    ['promoPrice', 'promoStart', 'promoEnd'].forEach(name => { field(name).required = enabled; });
    const price = field('price').valueAsNumber;
    const promo = field('promoPrice').valueAsNumber;
    get('discount-hint').textContent = enabled && field('priceMode').value !== 'fixed'
        ? 'Selecciona “Precio fijo” para publicar un descuento.'
        : price > promo && promo > 0 ? 'Descuento aproximado del ' + Math.floor((price - promo) * 100 / price) + ' %.' : '';
}

function updateMedia() {
    const photo = get('photo');
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    const file = field('image').files[0];
    photoUrl = file ? URL.createObjectURL(file) : null;
    const source = photoUrl ?? (field('removeImage').checked ? '' : selected?.image);
    photo.hidden = !source;
    if (source) photo.src = source;
    else photo.removeAttribute('src');
}

function openEditor(product = null, clone = false) {
    selected = clone ? null : product;
    form.reset();
    inform('editor-message');
    get('editor').hidden = false;
    get('editor-title').textContent = selected ? 'Editar producto' : 'Nuevo producto';
    get('duplicate').hidden = !selected;
    for (const key of ['name', 'unit', 'brand', 'description', 'spec', 'category', 'state', 'priceMode']) {
        if (product?.[key]) field(key).value = product[key];
    }
    if (clone) {
        field('name').value = (product.name.slice(0, 112) + ' (copia)');
        field('state').value = 'draft';
        inform('editor-message', 'Se copiaron los datos. Añade la foto y la ficha que correspondan a este producto.');
    }
    field('variants').value = product?.variants.join('\n') ?? '';
    field('price').value = product?.price ? (product.price / 100).toFixed(2) : '';
    field('promoEnabled').checked = !clone && product?.promotion.enabled === true;
    field('promoLabel').value = product?.promotion.label ?? 'Descuento navideño';
    field('promoPrice').value = !clone && product?.promotion.price ? (product.promotion.price / 100).toFixed(2) : '';
    field('promoStart').value = clone ? '' : product?.promotion.start ?? '';
    field('promoEnd').value = clone ? '' : product?.promotion.end ?? '';
    get('remove-image').hidden = !selected?.image;
    get('remove-pdf').hidden = !selected?.pdf;
    get('pdf-current').hidden = !selected?.pdf;
    if (selected?.pdf) get('pdf-current').href = selected.pdf;
    updateMedia();
    updatePriceFields();
    renderList();
    get('editor-title').focus();
}

function upload(name, mb) {
    const file = field(name).files[0];
    if (!file) return null;
    if (file.size > mb * 1024 * 1024) throw new Error('El archivo debe pesar hasta ' + mb + ' MB.');
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ base64: String(reader.result).split(',')[1] });
        reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
        reader.readAsDataURL(file);
    });
}

access.addEventListener('submit', async event => {
    event.preventDefault();
    const button = get('access-submit');
    button.disabled = true;
    inform('notice');
    try {
        await api(settingUp ? 'setup' : 'login', { password: access.elements.password.value });
        access.reset();
        await openDashboard();
    } catch (error) {
        inform('notice', error.message);
    } finally {
        button.disabled = false;
    }
});

form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = get('save-product');
    button.disabled = true;
    inform('editor-message');
    try {
        const payload = Object.fromEntries(new FormData(form));
        const [image, pdf] = await Promise.all([upload('image', 3), upload('pdf', 5)]);
        const { product } = await api('products', {
            ...payload, id: selected?.id, image, pdf,
            removeImage: field('removeImage').checked, removePdf: field('removePdf').checked,
            promotion: {
                enabled: field('promoEnabled').checked, label: payload.promoLabel,
                price: payload.promoPrice, start: payload.promoStart, end: payload.promoEnd,
            },
        });
        const index = products.findIndex(item => item.id === product.id);
        if (index === -1) products.push(product);
        else products[index] = product;
        openEditor(product);
        inform('editor-message', product.state === 'published' ? 'Guardado. El producto está publicado en el catálogo.' : 'Producto guardado como ' + states[product.state].toLowerCase() + '.');
    } catch (error) {
        inform('editor-message', error.message);
    } finally {
        button.disabled = false;
    }
});

get('new-product').addEventListener('click', () => openEditor());
get('duplicate').addEventListener('click', () => openEditor(selected, true));
get('search').addEventListener('input', renderList);
get('filter-state').addEventListener('change', renderList);
form.addEventListener('input', updatePriceFields);
field('image').addEventListener('change', updateMedia);
field('removeImage').addEventListener('change', updateMedia);
get('logout').addEventListener('click', async () => {
    try {
        await api('logout', {});
        form.reset();
        selected = null;
        products = [];
        get('editor').hidden = true;
        listing.replaceChildren();
        showAccess(false);
    } catch (error) {
        inform('notice', error.message);
    }
});

try {
    const session = await api('session');
    categories = session.categories;
    if (session.authenticated) await openDashboard();
    else showAccess(session.setup);
} catch {
    inform('notice', 'No se pudo conectar al panel. Inicia la vista previa con el servidor local de catálogo.');
}
