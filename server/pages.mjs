import { categories, currentPromotion } from './catalog.mjs';

export const officialOrigin = 'https://www.rodrix-steel.com';
const localBusiness = {
    '@context': 'https://schema.org',
    '@type': 'HardwareStore',
    '@id': officialOrigin + '/#tienda',
    name: 'Rodrix Steel',
    url: officialOrigin + '/',
    image: officialOrigin + '/images/fachada-rodrix.webp',
    telephone: '+51949832668',
    address: {
        '@type': 'PostalAddress',
        streetAddress: 'Av. 3 de octubre Nº 400-420',
        addressLocality: 'San Miguel',
        addressRegion: 'Puno',
        addressCountry: 'PE',
    },
    openingHours: 'Mo-Sa 07:30-18:00',
    sameAs: ['https://www.facebook.com/RodrixSteel/', 'https://www.tiktok.com/@rodrix.steel'],
};

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => String(value).replace(/[&<>"']/g, ch => entities[ch]);
const productPath = id => '/productos/' + encodeURIComponent(id);
const money = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' });

function structuredData(value, nonce) {
    const json = JSON.stringify(value).replaceAll('<', '\\u003c');
    return `<script type="application/ld+json" nonce="${nonce}">${json}</script>`;
}

export function homePage(template, indexable, nonce, products) {
    const robots = indexable ? 'index,follow,max-image-preview:large' : 'noindex';
    return template.replace('<meta name="robots" content="noindex">', `<meta name="robots" content="${robots}">`)
        .replace('<ul id="catalog-links"></ul>', () => '<ul>' + products.map(p => `<li><a href="${productPath(p.id)}">${escape(p.name)}</a></li>`).join('') + '</ul>')
        .replace('</head>', structuredData(localBusiness, nonce) + '\n</head>');
}

export function siteMap(products) {
    const paths = ['/', ...products.map(product => productPath(product.id))];
    return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + paths.map(path => `  <url><loc>${escape(officialOrigin + path)}</loc></url>`).join('\n') + '\n</urlset>\n';
}

export function productPage(product, indexable, nonce) {
    const promotion = currentPromotion(product);
    const name = escape(product.name);
    const category = escape(categories[product.category]);
    const canonical = escape(officialOrigin + productPath(product.id));
    const description = escape(product.description);
    const amount = promotion?.price ?? product.price;
    const price = amount ? (product.priceMode === 'from' ? 'Desde ' : '') + money.format(amount / 100) : 'Precio a cotizar';
    const photo = product.image || '';
    const schema = {
        '@context': 'https://schema.org', '@type': 'Product',
        name: product.name, description: product.description, category: categories[product.category],
        url: officialOrigin + productPath(product.id),
        ...(product.brand && { brand: { '@type': 'Brand', name: product.brand } }),
        ...(photo && { image: new URL(photo, officialOrigin).href }),
        ...(product.priceMode === 'fixed' && amount && { offers: {
            '@type': 'Offer', price: (amount / 100).toFixed(2), priceCurrency: 'PEN',
            ...(promotion && { priceValidUntil: promotion.end }), seller: { '@id': localBusiness['@id'] },
        } }),
    };
    const facts = [
        ['Unidad de pedido', product.unit], ['Marca', product.brand], ['Detalles técnicos', product.spec],
        ['Variantes', product.variants.join(' · ')],
    ].filter(([,value]) => value).map(([key,value]) => `<div><dt>${key}</dt><dd>${escape(value)}</dd></div>`).join('');
    return `<!doctype html>
<html lang="es-PE"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${name} en Juliaca | Rodrix Steel</title><meta name="description" content="${description}">
<meta name="robots" content="${indexable ? 'index,follow,max-image-preview:large' : 'noindex'}"><link rel="canonical" href="${canonical}">
<meta property="og:type" content="website"><meta property="og:title" content="${name} | Rodrix Steel"><meta property="og:description" content="${description}"><meta property="og:url" content="${canonical}">${photo ? `<meta property="og:image" content="${escape(new URL(photo, officialOrigin).href)}">` : ''}
<link rel="icon" href="/images/favicon.png"><link rel="stylesheet" href="/type/rodrix.css"><link rel="stylesheet" href="/producto.css">
${structuredData(schema, nonce)}</head><body>
<header><div><a href="/" aria-label="Rodrix Steel, inicio"><img src="/images/Rodrix-LOGO.webp" width="158" height="45" alt="Rodrix Steel"></a><a href="/#productos">Volver al catálogo</a></div></header>
<main><nav aria-label="Ruta de navegación"><a href="/">Inicio</a><span aria-hidden="true">/</span><a href="/#productos">Catálogo</a><span aria-hidden="true">/</span>${category}</nav>
<article>${photo ? `<figure><img src="${escape(photo)}" alt="${name}" width="640" height="520"></figure>` : ''}
<div class="details"><p class="category">${category}</p><h1>${name}</h1><p class="description">${description}</p>
<div class="price">${promotion ? `<span>${escape(promotion.label)}</span><s>${money.format(product.price / 100)}</s>` : ''}<strong>${price}</strong></div>
<a class="action" href="/?material=${encodeURIComponent(product.id)}#productos">Elegir cantidad y cotizar</a>
<dl>${facts}</dl>${product.pdf ? `<a href="${escape(product.pdf)}" class="pdf">Descargar ficha técnica (PDF)</a>` : ''}</div></article></main>
<footer>Rodrix Steel · Av. 3 de octubre Nº 400-420, San Miguel, Puno</footer></body></html>`;
}

export function missingPage() {
    return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Página no disponible | Rodrix Steel</title><link rel="stylesheet" href="/type/rodrix.css"><link rel="stylesheet" href="/producto.css"></head><body><main class="missing"><img src="/images/Rodrix-LOGO.webp" width="160" alt="Rodrix Steel"><h1>Página no disponible</h1><p>Puedes consultar los materiales disponibles en nuestro catálogo.</p><a class="action" href="/#productos">Ver catálogo</a></main></body></html>`;
}
