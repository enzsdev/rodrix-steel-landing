const currency = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' });
export const soles = cents => currency.format(cents / 100);

function node(tag, label, className) {
    const element = document.createElement(tag);
    if (label) element.textContent = label;
    if (className) element.className = className;
    return element;
}

function publicCard(product) {
    const card = node('article', '', 'product-card');
    card.dataset.product = product.id;
    card.dataset.category = product.category;
    card.dataset.unit = product.unit;
    const media = node('div', '', 'product-image');
    if (product.image) {
        const image = node('img');
        image.src = product.image;
        image.alt = product.name;
        image.loading = 'lazy';
        image.decoding = 'async';
        media.append(image);
    } else {
        media.append(node('span', 'Imagen pendiente', 'product-no-photo'));
    }
    if (product.promotion) {
        const badge = product.promotion.percent > 0 ? '−' + product.promotion.percent + ' %' : '';
        media.append(node('span', badge || 'Oferta', 'product-promotion-badge'));
    }

    const content = node('div', '', 'product-info');
    const heading = node('h3');
    heading.tabIndex = -1;
    const link = node('a', product.name, 'product-link');
    link.href = '/productos/' + encodeURIComponent(product.id);
    heading.append(link);
    content.append(heading);
    if (product.brand) content.append(node('p', product.brand, 'product-spec'));
    content.append(node('p', product.description));
    if (product.spec) content.append(node('p', product.spec, 'product-spec'));
    if (product.pdf) {
        const pdf = node('a', 'Descargar ficha técnica', 'product-document');
        pdf.href = product.pdf;
        content.append(pdf);
    }
    const price = node('div', '', 'product-price');
    if (product.promotion) {
        price.append(node('span', product.promotion.label, 'product-promotion-label'));
        const values = node('span', '', 'product-price-values');
        const previous = node('s', 'Antes ' + soles(product.price));
        values.append(previous, node('strong', 'Ahora ' + soles(product.promotion.price)));
        price.append(values);
    } else if (product.price != null) {
        price.append(node('strong', (product.priceMode === 'from' ? 'Desde ' : '') + soles(product.price)));
    } else {
        price.append(node('span', 'Consultar precio'));
    }
    const controls = node('div', '', 'btn-cart');
    content.append(price, controls);
    card.append(media, content);
    return card;
}

export async function fetchCatalog() {
    const response = await fetch('/api/catalog', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json')) {
        throw new Error('Catálogo no disponible.');
    }
    const { products } = await response.json();
    if (!Array.isArray(products)) throw new Error('Catálogo no disponible.');
    return products;
}

export function renderCatalog(products) {
    const featured = [...products].sort((a, b) => Number(Boolean(b.promotion)) - Number(Boolean(a.promotion)));
    document.querySelector('#products-grid').replaceChildren(...featured.map(publicCard));
}
