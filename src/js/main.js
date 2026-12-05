import '../css/main.css';
import '../css/preview.css';
import { loadCatalog } from './catalog.js';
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
    navLinks.forEach(link => link.classList.toggle('active', link.hash === '#' + current?.id));
}
window.addEventListener('scroll', updateNavigation, { passive: true });
window.addEventListener('resize', updateNavigation);
updateNavigation();

async function initCatalog() {
    const publicProducts = await loadCatalog();
    initQuotation(publicProducts);
    const filters = [...document.querySelectorAll('.category-btn')];
    const cards = [...document.querySelectorAll('.product-card')];
    const showAll = document.querySelector('#catalog-more');
    const catalogCount = document.querySelector('#catalog-count');
    const featuredCount = 6;
    let category = 'all';
    let expanded = false;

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
        showAll.hidden = category !== 'all' || expanded || matches.length <= featuredCount;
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
        cards[featuredCount].querySelector('h3').focus();
    });
    cards.forEach(card => { card.querySelector('h3').tabIndex = -1; });
    updateCatalog();
}

initCatalog();

const questions = [...document.querySelectorAll('.faq-question')];
questions.forEach(button => {
    button.addEventListener('click', () => {
        const open = button.getAttribute('aria-expanded') === 'false';
        questions.forEach(question => {
            const expanded = question === button && open;
            question.setAttribute('aria-expanded', String(expanded));
            question.nextElementSibling.classList.toggle('open', expanded);
        });
    });
});

const slides = [...document.querySelectorAll('.about-slide')];
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const aboutSlider = document.querySelector('.about-slider');
let slide = 0;

setInterval(() => {
    if (document.hidden || reducedMotion.matches || aboutSlider.matches(':hover, :focus-within')) return;
    slides[slide].classList.remove('active');
    slide = (slide + 1) % slides.length;
    slides[slide].classList.add('active');
}, 5500);
