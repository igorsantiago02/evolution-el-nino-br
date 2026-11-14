// "Deixe sua opinião": formulário e mensagens aprovadas. As mensagens só aparecem depois de aprovadas na moderação.
import { $, fmtDate } from './core.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const para = (s) => esc(s).replace(/\n/g, '<br>');

function render(items) {
  const el = $('#fbList');
  if (!items.length) {
    el.innerHTML = '<p class="fb-empty">Ainda não há mensagens publicadas. Seja o primeiro a comentar!</p>';
    return;
  }
  el.innerHTML = items
    .map(
      (it) => `<article class="fb-item">
        <div class="fb-meta"><b>${it.name ? esc(it.name) : 'Visitante'}</b><span>${fmtDate(it.created.slice(0, 10))}</span></div>
        <p>${para(it.text)}</p>
        ${it.reply ? `<div class="fb-reply"><b>Resposta do Evolution El Niño</b><p>${para(it.reply)}</p></div>` : ''}
      </article>`,
    )
    .join('');
}

async function load() {
  try {
    const res = await fetch('/api/feedback', { cache: 'no-cache' });
    if (res.ok) render((await res.json()).items);
  } catch {
    // sem conexão: a lista fica como está
  }
}

function form() {
  const f = $('#fbForm');
  const text = $('#fbText');
  const count = $('#fbCount');
  const msg = $('#fbMsg');
  const opened = Date.now();
  text.addEventListener('input', () => (count.textContent = `${text.value.length}/500`));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true;
    msg.className = 'fb-msg';
    msg.textContent = 'Enviando…';
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: $('#fbName').value, text: text.value, site: $('#fbSite').value, t: opened }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Não foi possível enviar agora. Tente de novo mais tarde.');
      f.reset();
      count.textContent = '0/500';
      msg.className = 'fb-msg ok';
      msg.textContent = 'Obrigado! Sua mensagem foi recebida e aparece aqui depois de aprovada.';
    } catch (err) {
      msg.className = 'fb-msg err';
      msg.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });
}

function init() {
  const sec = $('#opiniao');
  if (!sec) return;
  form();
  // a lista só é buscada quando a seção chega perto da tela
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      load();
    },
    { rootMargin: '600px' },
  );
  io.observe(sec);
}

init();
