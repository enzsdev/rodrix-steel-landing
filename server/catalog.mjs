import { readFileSync } from 'node:fs';

export const categories = {
    acero: 'Acero', cemento: 'Cemento', construccion: 'Construcción',
    pvc: 'Tubería', calamina: 'Calamina', pintura: 'Pintura',
};

export const seedProducts = JSON.parse(readFileSync(new URL('./products.json', import.meta.url), 'utf8'));

const legacyImages = new Map(seedProducts
    .filter(product => !product.image.endsWith('pasta-mural-referencial.webp'))
    .map(product => [product.image.replace(/\.webp$/, '.svg'), product.image]));

export function parseStoredProduct(json) {
    const product = JSON.parse(json);
    product.image = legacyImages.get(product.image) ?? product.image;
    return product;
}

export function limaDate(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(now);
    const get = type => parts.find(part => part.type === type).value;
    return [get('year'), get('month'), get('day')].join('-');
}

export function currentPromotion(product, today = limaDate()) {
    const { promotion, price } = product;
    if (!promotion.enabled || today < promotion.start || today > promotion.end) return null;
    return { ...promotion, percent: Math.floor((price - promotion.price) * 100 / price) };
}

function invalid(message) {
    throw Object.assign(new Error(message), { status: 400 });
}

function string(value, max, field) {
    const result = typeof value === 'string' ? value.trim() : '';
    if (result.length > max) invalid(field + ' supera el máximo permitido.');
    return result;
}

function amount(value, field) {
    if (value === '' || value == null) return null;
    const asText = String(value);
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(asText) || Number(asText) <= 0) invalid(field + ' debe ser mayor a S/ 0.');
    return Math.round(Number(asText) * 100);
}

function date(value) {
    const candidate = string(value, 10, 'Fecha');
    if (!candidate) return '';
    const parsed = new Date(candidate + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate) || Number.isNaN(parsed.getTime())
        || parsed.toISOString().slice(0, 10) !== candidate) invalid('Ingresa fechas válidas.');
    return candidate;
}

export function validateProduct(data, previous, media) {
    const name = string(data.name, 120, 'Nombre');
    const unit = string(data.unit, 30, 'Unidad');
    const description = string(data.description, 1500, 'Descripción');
    const spec = string(data.spec, 500, 'Detalles técnicos');
    const brand = string(data.brand, 80, 'Marca');
    const { category, state, priceMode } = data;
    if (!name || !unit || !description) invalid('Completa el nombre, la unidad y la descripción.');
    if (!Object.hasOwn(categories, category)) invalid('Elige una categoría válida.');
    if (!['draft', 'published', 'hidden'].includes(state)) invalid('Elige un estado válido.');
    if (!['quote', 'fixed', 'from'].includes(priceMode)) invalid('Elige cómo mostrar el precio.');
    const price = priceMode === 'quote' ? null : amount(data.price, 'El precio');
    if (priceMode !== 'quote' && !price) invalid('Indica el precio público.');
    const variants = [...new Set(string(data.variants, 1500, 'Variantes').split(/\r?\n/).map(item => item.trim()).filter(Boolean))];
    if (variants.length > 30 || variants.some(item => item.length > 70)) invalid('Usa un máximo de 30 variantes, de hasta 70 caracteres cada una.');

    const enabled = data.promotion?.enabled === true;
    const promotion = {
        enabled,
        label: string(data.promotion?.label, 55, 'Nombre de la promoción') || 'Descuento navideño',
        price: amount(data.promotion?.price, 'El precio promocional'),
        start: date(data.promotion?.start),
        end: date(data.promotion?.end),
    };
    if (enabled && (priceMode !== 'fixed' || !promotion.price || promotion.price >= price)) {
        invalid('Para activar una promoción, el precio habitual debe ser fijo y el promocional debe ser menor.');
    }
    if (enabled && (!promotion.start || !promotion.end || promotion.end < promotion.start)) {
        invalid('Indica el inicio y el fin de la promoción en orden.');
    }

    return {
        name, unit, description, spec, brand, category, state, priceMode, price, variants, promotion,
        image: media.image?.url ?? (data.removeImage ? '' : previous?.image ?? ''),
        pdf: media.pdf?.url ?? (data.removePdf ? '' : previous?.pdf ?? ''),
    };
}
