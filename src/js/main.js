import '../css/main.css';
import '../css/preview.css';
import { fetchCatalog, renderCatalog } from './catalog.js';
import { initQuotation } from './quotation.js';

const menuButton = document.querySelector('#mobile-menu');
const menu = document.querySelector('#nav-menu');

function toggleMenu(open) {
    menuButton.classList.toggle('active', open);
    menuButton.setAttribute('aria-expanded', String(open));
    menu.classList.toggle('active', open);
}

menuButton.addEventListener('click', () => toggleMenu(!menu.classList.contains('active')));
document.addEventListener('click', event => {
    if (!event.target.closest('.nav-toggle, .nav-menu') || event.target.closest('.nav-link')) {
        toggleMenu(false);
    }
});
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.classList.contains('active')) {
        toggleMenu(false);
        menuButton.focus();
    }
});

const navLinks = [...menu.querySelectorAll('.nav-link')];
const sections = navLinks
    .map(link => document.querySelector(link.hash))
    .sort((a, b) => a.offsetTop - b.offsetTop);
const header = document.querySelector('.header');

function updateNavigation() {
    const scroll = window.scrollY;
    const current = sections.findLast(section => section.offsetTop <= scroll + header.offsetHeight + 30);
    navLinks.forEach(link => {
        const active = link.hash === '#' + current?.id;
        link.classList.toggle('active', active);
        if (active) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
    });
}
window.addEventListener('scroll', updateNavigation, { passive: true });
window.addEventListener('resize', updateNavigation);
updateNavigation();

function initCatalog() {
    const filters = [...document.querySelectorAll('.category-btn')];
    const grid = document.querySelector('#products-grid');
    const showAll = document.querySelector('#catalog-more');
    const catalogCount = document.querySelector('#catalog-count');
    const state = document.querySelector('#catalog-state');
    const retry = document.querySelector('#catalog-retry');
    const featuredCount = 6;
    let cards = [];
    let category = 'all';
    let expanded = false;
    let snapshot;
    let pending;
    let requestedId = new URLSearchParams(window.location.search).get('material');
    const setQuoteProducts = initQuotation(refreshCatalog);

    function updateCatalog() {
        const matches = cards.filter(card => category === 'all' || card.dataset.category === category);
        const visible = category === 'all' && !expanded ? matches.slice(0, featuredCount) : matches;
        cards.forEach(card => { card.hidden = !visible.includes(card); });
        filters.forEach(button => {
            const selected = button.dataset.category === category;
            button.classList.toggle('active', selected);
            button.setAttribute('aria-pressed', String(selected));
        });
        catalogCount.textContent = visible.length < matches.length
            ? 'Mostrando ' + visible.length + ' de ' + matches.length + ' productos'
            : visible.length + (visible.length === 1 ? ' producto' : ' productos');
        state.hidden = matches.length > 0;
        state.textContent = category === 'all' ? 'Aún no hay productos publicados. Puedes enviarnos tu lista de materiales.'
            : 'Aún no hay productos en esta categoría.';
        showAll.hidden = category !== 'all' || expanded || matches.length <= featuredCount;
    }

    async function updateFromServer() {
        grid.setAttribute('aria-busy', 'true');
        retry.disabled = true;
        try {
            const products = await fetchCatalog();
            const next = JSON.stringify(products);
            let changes = [];
            if (next !== snapshot) {
                renderCatalog(products);
                cards = [...grid.querySelectorAll('.product-card')];
                changes = setQuoteProducts(products);
                snapshot = next;
            }
            retry.hidden = true;
            filters.forEach(button => { button.disabled = false; });
            const requested = requestedId && cards.find(card => card.dataset.product === requestedId);
            if (requested) category = requested.dataset.category;
            updateCatalog();
            if (requestedId) {
                if (requested) {
                    requested.querySelector('.product-quantity select, .product-quantity input')?.focus({ preventScroll: true });
                    requested.scrollIntoView({ block: 'center', behavior: 'instant' });
                } else {
                    state.hidden = false;
                    state.textContent = 'El material de este enlace ya no está disponible. Puedes elegir otro producto del catálogo.';
                }
                requestedId = null;
            }
            return changes;
        } catch (error) {
            snapshot = undefined;
            cards = [];
            grid.replaceChildren();
            filters.forEach(button => { button.disabled = true; });
            showAll.hidden = true;
            catalogCount.textContent = '';
            state.textContent = 'No se pudo cargar el catálogo. Reintenta o escribe tu lista en «Ver mi cotización».';
            state.hidden = false;
            retry.hidden = false;
            throw error;
        } finally {
            grid.removeAttribute('aria-busy');
            retry.disabled = false;
        }
    }

    function refreshCatalog() {
        pending ??= updateFromServer().finally(() => { pending = undefined; });
        return pending;
    }

    filters.forEach(button => {
        button.addEventListener('click', () => {
            category = button.dataset.category;
            expanded = false;
            updateCatalog();
        });
    });
    showAll.addEventListener('click', () => {
        expanded = true;
        updateCatalog();
        cards[featuredCount]?.querySelector('h3 a')?.focus();
    });
    const load = () => refreshCatalog().catch(() => { /* Retry and manual quote remain available. */ });
    filters.forEach(button => { button.disabled = true; });
    retry.addEventListener('click', load);
    load();
}

initCatalog();

const questions = [...document.querySelectorAll('.faq-question')];
questions.forEach((button, index) => {
    const answer = button.nextElementSibling;
    answer.id = 'faq-answer-' + (index + 1);
    answer.hidden = true;
    button.setAttribute('aria-controls', answer.id);
    button.addEventListener('click', () => {
        const open = button.getAttribute('aria-expanded') === 'false';
        questions.forEach(question => {
            const expanded = question === button && open;
            question.setAttribute('aria-expanded', String(expanded));
            question.nextElementSibling.hidden = !expanded;
        });
    });
});

const slides = [...document.querySelectorAll('.about-slide')];
const caption = document.querySelector('#about-caption');
let slide = 0;

function showPhoto(index) {
    slide = (index + slides.length) % slides.length;
    slides.forEach((photo, i) => {
        photo.hidden = i !== slide;
        photo.classList.toggle('active', i === slide);
    });
    caption.textContent = slides[slide].alt;
}

document.querySelector('[data-gallery-prev]').addEventListener('click', () => showPhoto(slide - 1));
document.querySelector('[data-gallery-next]').addEventListener('click', () => showPhoto(slide + 1));
showPhoto(0);

const mapButton = document.querySelector('#show-store-map');
const storeMap = document.querySelector('#store-map');
mapButton.addEventListener('click', () => {
    const open = storeMap.hidden;
    if (open && !storeMap.hasAttribute('src')) storeMap.src = storeMap.dataset.src;
    storeMap.hidden = !open;
    mapButton.setAttribute('aria-expanded', String(open));
    mapButton.textContent = open ? 'Ver fachada' : 'Ver mapa aquí';
});
