// Menu do celular: o botão ☰ abre a lista de seções; fecha ao escolher, ao tocar fora ou com Esc.
const bar = document.querySelector('.topbar');
const btn = document.getElementById('navToggle');
const nav = document.getElementById('siteNav');

function setOpen(open) {
  bar.classList.toggle('menu-open', open);
  btn.setAttribute('aria-expanded', String(open));
  btn.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
  btn.textContent = open ? '✕' : '☰';
}

btn.addEventListener('click', (e) => {
  e.stopPropagation();
  setOpen(!bar.classList.contains('menu-open'));
});
nav.addEventListener('click', (e) => e.target.closest('a') && setOpen(false));
document.addEventListener('click', (e) => !bar.contains(e.target) && setOpen(false));
document.addEventListener('keydown', (e) => e.key === 'Escape' && setOpen(false));
