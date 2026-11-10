// Selo "N telespectadores" no canto da página: quantas abas estão com o site aberto agora.
// Usa um código aleatório por aba (sem cookie, sem dado pessoal). Mostra sempre o número real do momento.
const EVERY = 30000;

function tabId() {
  const make = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join('');
  try {
    let id = sessionStorage.getItem('presencaId');
    if (!id) sessionStorage.setItem('presencaId', (id = make()));
    return id;
  } catch {
    return make();
  }
}

const id = tabId();
const badge = document.createElement('div');
badge.className = 'viewers hidden';
badge.setAttribute('aria-live', 'polite');
badge.title = 'Pessoas com o site aberto agora';
document.body.append(badge);

async function ping() {
  if (document.hidden) return; // aba em segundo plano não conta
  try {
    const res = await fetch(`/api/presenca?id=${id}`, { cache: 'no-store' });
    const { agora } = await res.json();
    badge.classList.toggle('hidden', !(agora >= 1));
    badge.innerHTML = `<span class="dot"></span>${agora.toLocaleString('pt-BR')} ${agora === 1 ? 'telespectador' : 'telespectadores'}`;
  } catch {
    badge.classList.add('hidden');
  }
}

ping();
setInterval(ping, EVERY);
document.addEventListener('visibilitychange', () => !document.hidden && ping());
