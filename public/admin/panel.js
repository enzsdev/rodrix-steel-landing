const get = id => document.getElementById(id);
const access = get('access-form');
const form = get('product-form');
const field = name => form.elements.namedItem(name);
const listing = get('product-list');
const states = { draft: 'Borrador', published: 'Publicado', hidden: 'Oculto' };
let products = [];
let categories = {};
let selected = null;
const roles = { superadmin: 'Superadministrador', editor: 'Editor de catálogo' };
const navigation = [...document.querySelectorAll('[data-view]')];
let signedUser;
let removeTarget;
let photoUrl;
let saving = false;
let dirty = false;
let uploadMode;
const money = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' });
const searchText = value => value.toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '');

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
    let response;
    try {
        response = await fetch('/api/admin/' + path, payload === undefined ? {} : {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        });
    } catch {
        throw new Error('Se perdió la conexión. Revisa tu conexión e inténtalo otra vez.');
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) {
        if (response.status === 401 && path !== 'login') {
            showAccess();
            inform('access-error', 'Tu sesión ha terminado. Ingresa de nuevo para continuar.');
        }
        throw Object.assign(new Error(data?.error || 'El panel no pudo completar la operación. Vuelve a intentarlo.'), { status: response.status });
    }
    if (data === null) throw new Error('El panel no está disponible. Vuelve a intentarlo.');
    return data;
}

function showAccess() {
    signedUser = null;
    dirty = false;
    selected = null;
    products = [];
    form.reset();
    updateMedia();
    get('editor').hidden = true;
    listing.replaceChildren();
    get('user-list').replaceChildren();
    get('search').value = '';
    get('filter-state').value = '';
    get('password-form').reset();
    get('user-form').reset();
    for (const id of ['account-message', 'users-message', 'access-error', 'editor-message']) inform(id);
    get('access').hidden = false;
    get('admin-layout').hidden = true;
    get('user-dialog').close();
    get('remove-dialog').close();
    access.elements.password.type = 'password';
    get('toggle-password').textContent = 'Mostrar';
    access.reset();
}

async function openDashboard(user) {
    signedUser = user;
    products = (await api('products')).products;
    get('access').hidden = true;
    get('admin-layout').hidden = false;
    get('signed-user').textContent = user.username;
    get('password-form').elements.username.defaultValue = user.username;
    get('signed-role').textContent = roles[user.role];
    get('account-initials').textContent = user.username.slice(0, 2).toUpperCase();
    document.querySelector('[data-view=users]').hidden = user.role !== 'superadmin';
    field('category').replaceChildren(...Object.entries(categories).map(([key, name]) => new Option(name, key)));
    renderList();
    showView('dashboard', false);
}

function showView(view, focus = true) {
    for (const button of navigation) {
        const active = button.dataset.view === view;
        get(button.dataset.view).hidden = !active;
        if (active) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
    }
    if (focus) {
        const title = view === 'dashboard' && !get('editor').hidden ? get('editor-title') : get(view).querySelector('h1');
        title.focus();
    }
}

function pill(label, state) {
    const badge = node('span', label, 'pill');
    badge.dataset.state = state;
    return badge;
}

function renderList() {
    const query = searchText(get('search').value.trim());
    const state = get('filter-state').value;
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Lima' }).format(new Date());
    const active = product => product.state === 'published' && product.promotion.enabled &&
        today >= product.promotion.start && today <= product.promotion.end;
    const visible = products.filter(product => (!state || (state === 'promotion' ? active(product) : product.state === state))
        && searchText(product.name + ' ' + product.brand).includes(query));
    get('summary-published').textContent = products.filter(product => product.state === 'published').length;
    get('summary-draft').textContent = products.filter(product => product.state === 'draft').length;
    get('summary-promotions').textContent = products.filter(active).length;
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
        description.append(node('strong', product.name), node('small', categories[product.category]));
        const hasOffer = active(product);
        const amount = hasOffer ? product.promotion.price : product.price;
        const priceText = product.priceMode === 'quote' || amount == null ? 'A cotizar'
            : (product.priceMode === 'from' ? 'Desde ' : '') + money.format(amount / 100);
        const price = node('span', priceText, 'row-price');
        const badges = node('span', '', 'row-status');
        badges.append(pill(states[product.state], product.state));
        if (product.promotion.enabled) {
            const label = today < product.promotion.start ? 'Promoción programada'
                : today > product.promotion.end ? 'Promoción vencida'
                : product.state === 'published' ? 'Promoción activa' : 'Promoción sin publicar';
            badges.append(pill(label, active(product) ? 'promotion' : 'draft'));
        }
        const arrow = node('span', '', 'row-arrow');
        arrow.setAttribute('aria-hidden', 'true');
        button.append(photo, description, price, badges, arrow);
        button.addEventListener('click', () => openEditor(product));
        item.append(button);
        listing.append(item);
    }
}

function updatePriceFields() {
    const hasPrice = field('priceMode').value !== 'quote';
    get('base-price').hidden = !hasPrice;
    field('price').required = hasPrice;
    field('price').disabled = !hasPrice;
    const enabled = field('promoEnabled').checked;
    get('promotion-settings').hidden = !enabled;
    ['promoPrice', 'promoStart', 'promoEnd'].forEach(name => { field(name).required = enabled; });
    for (const name of ['promoLabel', 'promoPrice', 'promoStart', 'promoEnd']) field(name).disabled = !enabled;
    field('promoEnd').min = field('promoStart').value;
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
    if (saving) return;
    dirty = false;
    selected = clone ? null : product;
    get('reload-product').hidden = true;
    form.reset();
    inform('editor-message');
    get('editor').hidden = false;
    get('editor-title').textContent = selected ? 'Editar producto' : 'Nuevo producto';
    get('editor-subtitle').textContent = selected ? selected.name : 'Prepara la ficha y elige cuándo publicarla.';
    get('save-state').textContent = '';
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

async function upload(file, mb) {
    if (!file?.size) return null;
    if (file.size > mb * 1024 * 1024) throw new Error('El archivo debe pesar hasta ' + mb + ' MB.');
    const content = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ base64: String(reader.result).split(',')[1] });
        reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
        reader.readAsDataURL(file);
    });
    if (uploadMode !== 'chunks') return content;
    const { id } = await api('uploads', { kind: mb === 5 ? 'pdf' : 'image', size: file.size });
    const charactersPerChunk = 512 * 1024;
    for (let offset = 0; offset < content.base64.length; offset += charactersPerChunk) {
        await api('uploads', {
            id, part: offset / charactersPerChunk,
            base64: content.base64.slice(offset, offset + charactersPerChunk),
        });
    }
    return { uploadId: id };
}

access.addEventListener('submit', async event => {
    event.preventDefault();
    const button = get('access-submit');
    button.disabled = true;
    inform('access-error');
    try {
        const { user } = await api('login', Object.fromEntries(new FormData(access)));
        access.reset();
        await openDashboard(user);
    } catch (error) {
        inform('access-error', error.message);
    } finally {
        button.disabled = false;
    }
});

form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving) return;
    const values = new FormData(form);
    const payload = Object.fromEntries(values);
    payload.id = selected?.id;
    if (selected) payload.revision = selected.revision ?? 0;
    payload.removeImage = values.has('removeImage');
    payload.removePdf = values.has('removePdf');
    payload.promotion = {
        enabled: values.has('promoEnabled'), label: field('promoLabel').value,
        price: field('promoPrice').value, start: field('promoStart').value, end: field('promoEnd').value,
    };
    setSaving(true);
    inform('editor-message');
    try {
        const [image, pdf] = await Promise.all([upload(values.get('image'), 3), upload(values.get('pdf'), 5)]);
        const { product } = await api('products', { ...payload, image, pdf });
        const index = products.findIndex(item => item.id === product.id);
        if (index === -1) products.push(product);
        else products[index] = product;
        setSaving(false);
        openEditor(product);
        inform('editor-message', product.state === 'published' ? 'Guardado. El producto está publicado en el catálogo.' : 'Producto guardado como ' + states[product.state].toLowerCase() + '.');
    } catch (error) {
        inform('editor-message', error.message);
        get('reload-product').hidden = error.status !== 409;
        get('editor-message').scrollIntoView({ block: 'center' });
    } finally {
        setSaving(false);
    }
});

function setSaving(value) {
    saving = value;
    form.setAttribute('aria-busy', String(saving));
    const controls = [...form.querySelectorAll('fieldset'), ...navigation,
        ...['save-product', 'close-editor', 'duplicate', 'logout', 'new-product'].map(get)];
    for (const control of controls) control.disabled = saving;
    get('save-product').textContent = saving ? 'Guardando…' : 'Guardar producto';
}

function canDiscard() {
    return !saving && (!dirty || window.confirm('Tienes cambios sin guardar. ¿Quieres descartarlos?'));
}
get('reload-product').addEventListener('click', async () => {
    if (!canDiscard() || !selected) return;
    const id = selected.id;
    setSaving(true);
    try {
        const result = await api('products');
        products = result.products;
        const latest = products.find(product => product.id === id);
        setSaving(false);
        if (latest) openEditor(latest);
    } catch (error) {
        inform('editor-message', error.message);
    } finally {
        setSaving(false);
    }
});
window.addEventListener('beforeunload', event => {
    if (dirty || saving) { event.preventDefault(); event.returnValue = true; }
});

get('new-product').addEventListener('click', () => openEditor());
get('close-editor').addEventListener('click', () => {
    if (!canDiscard()) return;
    dirty = false;
    selected = null;
    form.reset();
    updateMedia();
    get('editor').hidden = true;
    renderList();
    get('new-product').focus();
});
get('duplicate').addEventListener('click', () => {
    if (canDiscard()) openEditor(selected, true);
});
get('search').addEventListener('input', renderList);
get('filter-state').addEventListener('change', renderList);
form.addEventListener('input', () => {
    dirty = true;
    get('save-state').textContent = 'Cambios sin guardar';
    updatePriceFields();
});
field('image').addEventListener('change', updateMedia);
field('removeImage').addEventListener('change', updateMedia);
get('logout').addEventListener('click', async () => {
    if (!canDiscard()) return;
    try {
        await api('logout', {});
        showAccess();
        access.elements.username.focus();
    } catch (error) {
        if (signedUser) {
            get('connection').hidden = false;
            inform('notice', error.message);
        }
    }
});

get('toggle-password').addEventListener('click', event => {
    const field = access.elements.password;
    const show = field.type === 'password';
    field.type = show ? 'text' : 'password';
    event.currentTarget.textContent = show ? 'Ocultar' : 'Mostrar';
});

async function reloadUsers() {
    const { users } = await api('users');
    const list = get('user-list');
    list.replaceChildren();
    for (const user of users) {
        const row = node('li', '', 'user-row');
        row.append(node('strong', user.username), pill(roles[user.role], user.role));
        if (user.id === signedUser?.id) {
            row.append(node('small', 'Tu cuenta', 'muted'));
        } else {
            const remove = node('button', 'Eliminar');
            remove.type = 'button';
            remove.setAttribute('aria-label', 'Eliminar a ' + user.username);
            remove.addEventListener('click', () => {
                removeTarget = user;
                inform('remove-error');
                get('remove-description').textContent = 'La cuenta de ' + user.username + ' perderá el acceso al panel y se cerrarán sus sesiones.';
                get('remove-dialog').showModal();
            });
            row.append(remove);
        }
        list.append(row);
    }
}

for (const button of navigation) {
    button.addEventListener('click', async () => {
        const view = button.dataset.view;
        showView(view);
        if (view !== 'users') return;
        try {
            await reloadUsers();
        } catch (error) {
            inform('users-message', error.message);
        }
    });
}

const userForm = get('user-form');
function describeRole() {
    get('role-help').textContent = userForm.elements.role.value === 'superadmin'
        ? 'Puede editar el catálogo y gestionar cuentas de acceso.'
        : 'Puede editar productos y promociones.';
}
userForm.elements.role.addEventListener('change', describeRole);
get('new-user').addEventListener('click', () => {
    userForm.reset();
    describeRole();
    inform('user-dialog-error');
    get('user-dialog').showModal();
});
get('cancel-create-user').addEventListener('click', () => get('user-dialog').close());
get('cancel-remove-user').addEventListener('click', () => get('remove-dialog').close());

userForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = userForm.querySelector('button[type=submit], button.primary');
    button.disabled = true;
    inform('user-dialog-error');
    try {
        const { user } = await api('users', Object.fromEntries(new FormData(userForm)));
        userForm.reset();
        get('user-dialog').close();
        inform('users-message', 'Se creó la cuenta de ' + user.username + '.');
        await reloadUsers();
    } catch (error) {
        inform(get('user-dialog').open ? 'user-dialog-error' : 'users-message', error.message);
    } finally {
        button.disabled = false;
    }
});

get('remove-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!removeTarget) return;
    const button = event.currentTarget.querySelector('.danger');
    const user = removeTarget;
    button.disabled = true;
    inform('remove-error');
    try {
        await api('users/remove', { id: user.id });
        get('remove-dialog').close();
        inform('users-message', 'Se eliminó la cuenta de ' + user.username + '.');
        await reloadUsers();
        get('new-user').focus();
    } catch (error) {
        inform(get('remove-dialog').open ? 'remove-error' : 'users-message', error.message);
    } finally {
        button.disabled = false;
    }
});

get('password-form').addEventListener('submit', async event => {
    event.preventDefault();
    const passwordForm = event.currentTarget;
    const { current, next, confirmation } = Object.fromEntries(new FormData(passwordForm));
    if (next !== confirmation) return inform('account-message', 'Las contraseñas nuevas deben coincidir.');
    const button = passwordForm.querySelector('.primary');
    button.disabled = true;
    inform('account-message');
    try {
        await api('password', { current, next });
        passwordForm.reset();
        inform('account-message', 'Contraseña actualizada. Se cerraron tus otras sesiones.');
    } catch (error) {
        inform('account-message', error.message);
    } finally {
        button.disabled = false;
    }
});

async function connect() {
    get('retry').hidden = true;
    inform('notice', 'Conectando con el panel…');
    try {
        const session = await api('session');
        uploadMode = session.uploadMode;
        categories = session.categories;
        if (session.user) await openDashboard(session.user);
        else showAccess();
        get('connection').hidden = true;
    } catch {
        inform('notice', 'No se pudo conectar con el catálogo.');
        get('retry').hidden = false;
    }
}
get('retry').addEventListener('click', connect);
connect();
