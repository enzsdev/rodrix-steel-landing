import { soles } from './catalog.js';

function variantKey(id, variant) {
    return id + '::' + variant;
}

export function initQuotation(publicProducts) {
    const storageKey = 'rodrix-cotizacion-v1';
    const whatsapp = 'https://wa.me/51949832668';
    const dialog = document.querySelector('#quote-dialog');
    const form = document.querySelector('#quote-form');
    const items = document.querySelector('#quote-items');
    const preview = document.querySelector('#quote-message');
    const status = document.querySelector('#quote-status');
    const empty = document.querySelector('#quote-empty');
    const error = document.querySelector('#quote-error');
    const district = form.elements.district;
    const districtLabel = document.querySelector('#quote-district-label span');
    const counts = document.querySelectorAll('[data-quote-count]');
    const products = new Map();
    const cardFeedback = new Map();
    const selection = new Map();
    let opener;

    function element(tag, text, className) {
        const node = document.createElement(tag);
        if (text) node.textContent = text;
        if (className) node.className = className;
        return node;
    }

    function quantityInput(value, label) {
        const field = element('input');
        field.type = 'number';
        field.min = '1';
        field.max = '999999';
        field.step = '1';
        field.required = true;
        field.value = value;
        field.setAttribute('aria-label', label);
        return field;
    }

    document.querySelectorAll('[data-product]').forEach(card => {
        const id = card.dataset.product;
        const name = card.querySelector('h3').textContent.trim();
        const unit = card.dataset.unit;
        const product = publicProducts.get(id);
        products.set(id, { name, unit, product });

        const controls = element('form', '', 'product-quantity');
        const label = element('label', 'Cantidad (' + unit + ')');
        const quantity = quantityInput(1, 'Cantidad de ' + name + ' en ' + unit);
        label.append(quantity);
        const add = element('button', 'Agregar', 'btn btn-add');
        add.type = 'submit';
        add.setAttribute('aria-label', 'Agregar ' + name + ' a la cotización');
        const feedback = element('p', '', 'product-selection');
        feedback.hidden = true;
        cardFeedback.set(id, feedback);
        let variant;
        if (product?.variants.length) {
            const variantLabel = element('label', 'Medida o presentación', 'product-variant');
            variant = element('select');
            variant.required = true;
            variant.setAttribute('aria-label', 'Medida o presentación de ' + name);
            variant.append(new Option('Elige una opción', ''));
            for (const option of product.variants) {
                variant.append(new Option(option, option));
                products.set(variantKey(id, option), { name, unit, product, variant: option });
            }
            variant.addEventListener('change', () => quantity.setCustomValidity(''));
            variantLabel.append(variant);
            controls.append(variantLabel);
        }
        controls.append(label, add, feedback);
        card.querySelector('.btn-cart').replaceWith(controls);

        controls.addEventListener('submit', event => {
            event.preventDefault();
            const key = variant ? variantKey(id, variant.value) : id;
            const saved = selection.get(key);
            const total = Number(quantity.value) + (saved?.quantity ?? 0);
            if (total > Number(quantity.max)) {
                quantity.setCustomValidity('La cantidad total supera el máximo para este producto.');
                quantity.reportValidity();
                return;
            }
            selection.set(key, { quantity: total, detail: saved?.detail ?? '' });
            saveSelection();
            render();
            status.textContent = name + ' en la cotización: ' + total + ' ' + unit + '.';
        });
        quantity.addEventListener('input', () => quantity.setCustomValidity(''));
    });

    try {
        const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
        for (const [id, entry] of saved) {
            if (products.has(id) && Number.isInteger(entry?.quantity) && entry.quantity > 0 && entry.quantity <= 999999) {
                selection.set(id, { quantity: entry.quantity, detail: String(entry.detail ?? '').slice(0, 100) });
            }
        }
    } catch {
        // The quote remains usable when local storage is unavailable.
    }

    function saveSelection() {
        try {
            localStorage.setItem(storageKey, JSON.stringify([...selection]));
        } catch {
            // Keep the current selection in memory.
        }
    }

    function message() {
        const field = name => form.elements.namedItem(name).value.trim();
        const name = field('customer');
        const materials = [...selection].map(([id, entry]) => {
            const product = products.get(id);
            const detail = entry.detail.trim();
            const options = [product.variant, detail].filter(Boolean).join(', ');
            const offer = product.product?.promotion;
            const promo = offer ? ' [' + offer.label + ': ' + soles(offer.price) + ' por unidad de venta]' : '';
            return '• ' + product.name + ' — ' + entry.quantity + ' ' + product.unit + (options ? ' (' + options + ')' : '') + promo;
        });
        const context = [
            field('kind') && 'Tipo de pedido: ' + field('kind'),
            field('delivery') && 'Modalidad: ' + field('delivery'),
            field('district') && 'Distrito o ciudad: ' + field('district'),
        ].filter(Boolean);
        return [
            'Hola, equipo de Rodrix Steel.' + (name ? ' Mi nombre o empresa es ' + name + '.' : '') + ' Quisiera solicitar una cotización.',
            materials.length ? 'Materiales:\n' + materials.join('\n') : '',
            context.join('\n'),
            field('notes') && (materials.length ? 'Otros materiales o indicaciones:' : 'Lista de materiales:') + '\n' + field('notes'),
            '¿Podrían confirmarme precio y disponibilidad? Gracias.',
        ].filter(Boolean).join('\n\n');
    }

    function updatePreview() {
        const delivery = form.elements.delivery.value === 'Entrega a obra';
        district.required = delivery;
        districtLabel.textContent = delivery ? '(requerido)' : '(opcional)';
        preview.textContent = message();
        error.hidden = true;
    }

    function render() {
        items.replaceChildren();
        empty.hidden = selection.size > 0;
        counts.forEach(count => { count.textContent = String(selection.size); });
        for (const [id, feedback] of cardFeedback) {
            const entries = [...selection].filter(([key]) => key === id || key.startsWith(id + '::'));
            const quantity = entries.reduce((sum, [, entry]) => sum + entry.quantity, 0);
            feedback.hidden = !quantity;
            feedback.textContent = quantity ? 'En tu cotización: ' + quantity + ' ' + products.get(id).unit : '';
        }

        for (const [id, entry] of selection) {
            const { name, unit, variant } = products.get(id);
            const item = element('li', '', 'quote-item');
            const title = element('strong', name + (variant ? ' · ' + variant : ''));
            const quantityLabel = element('label', 'Cantidad (' + unit + ')');
            const quantity = quantityInput(entry.quantity, 'Cantidad de ' + title.textContent + ' en ' + unit);
            quantityLabel.append(quantity);
            const detailLabel = element('label', variant ? 'Indicaciones' : 'Medida o presentación');
            const detail = element('input');
            detail.maxLength = 100;
            detail.placeholder = 'Opcional';
            detail.value = entry.detail;
            detail.setAttribute('aria-label', variant ? 'Indicaciones de ' + name + ' ' + variant : 'Medida o presentación de ' + name);
            detailLabel.append(detail);
            const remove = element('button', 'Quitar', 'quote-remove');
            remove.type = 'button';
            remove.setAttribute('aria-label', 'Quitar ' + title.textContent);
            item.append(title, quantityLabel, detailLabel, remove);
            items.append(item);
            quantity.setAttribute('form', form.id);
            quantity.addEventListener('input', () => {
                if (!quantity.validity.valid) return;
                entry.quantity = Number(quantity.value);
                saveSelection();
                updatePreview();
            });
            detail.addEventListener('input', () => {
                entry.detail = detail.value;
                saveSelection();
                updatePreview();
            });
            remove.addEventListener('click', () => {
                const focusIndex = [...items.children].indexOf(item);
                selection.delete(id);
                saveSelection();
                render();
                (items.children[focusIndex]?.querySelector('button')
                    ?? items.lastElementChild?.querySelector('button')
                    ?? document.querySelector('#quote-catalog-link')).focus();
            });
        }
        updatePreview();
    }

    document.querySelectorAll('[data-open-quote]').forEach(button => {
        button.addEventListener('click', () => {
            opener = button;
            if (button.hasAttribute('data-volume')) form.elements.kind.value = 'Compra por volumen';
            render();
            dialog.showModal();
            dialog.scrollTop = 0;
        });
    });
    document.querySelector('#quote-close').addEventListener('click', () => dialog.close());
    document.querySelector('#quote-catalog-link').addEventListener('click', () => dialog.close('catalog'));
    dialog.addEventListener('close', () => {
        if (dialog.returnValue === 'catalog') document.querySelector('#productos h2').focus();
        else opener?.focus();
        render();
        dialog.returnValue = '';
    });
    form.addEventListener('input', updatePreview);
    form.addEventListener('submit', event => {
        event.preventDefault();
        if (!selection.size && !form.elements.notes.value.trim()) {
            error.textContent = 'Agrega un producto o escribe tu lista de materiales.';
            error.hidden = false;
            form.elements.notes.focus();
            return;
        }
        if (district.required && !district.value.trim()) {
            error.textContent = 'Indica el distrito o ciudad para la entrega.';
            error.hidden = false;
            district.focus();
            return;
        }
        window.location.assign(whatsapp + '?text=' + encodeURIComponent(message()));
    });

    render();
}
