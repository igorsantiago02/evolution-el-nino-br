// "Apoie o projeto": Pix com QR Code e botão de copiar a chave.
// O popup não abre na entrada: aparece depois que a pessoa usou o site (40 s ou metade da página),
// no máximo uma vez a cada 7 dias, e nunca mais (por 6 meses) para quem marcar "Já doei".
// Abrir o site com ?apoie na URL abre o popup direto (útil para links do Instagram).

// ---- dados do Pix (troque aqui) ----
const PIX = {
  key: '8dd046b2-5068-4da8-8e24-15d79262c489', // chave aleatória
  name: 'IGOR LEANDRO M SANTIAGO', // vai dentro do QR Code: o padrão do Pix aceita até 25 letras
  display: 'Igor Leandro Moura Santiago', // nome completo mostrado no site
  city: 'NATAL', // até 15 letras
};

const AUTO_DELAY = 40000;
const SNOOZE_DAYS = 7;
const DONATED_DAYS = 180;
const DAY = 86400000;

// ---------- BR Code (padrão EMV do Pix, Banco Central) ----------
const plain = (s, max) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, '').toUpperCase().trim().slice(0, max);
const field = (id, value) => `${id}${String(value.length).padStart(2, '0')}${value}`;
function crc16(text) {
  let crc = 0xffff;
  for (const ch of text) {
    crc ^= ch.charCodeAt(0) << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
export function pixPayload({ key, name, city }) {
  const body =
    field('00', '01') +
    field('26', field('00', 'br.gov.bcb.pix') + field('01', key.trim())) +
    field('52', '0000') +
    field('53', '986') +
    field('58', 'BR') +
    field('59', plain(name, 25)) +
    field('60', plain(city, 15)) +
    field('62', field('05', '***')) +
    '6304';
  return body + crc16(body);
}

// ---------- armazenamento local (pode não existir em janela anônima) ----------
const store = {
  get: (k) => { try { return Number(localStorage.getItem(k)) || 0; } catch { return 0; } },
  set: (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* sem armazenamento: só não lembra */ } },
};

function qrSvg(text) {
  if (!window.qrcode) return '<p style="color:#555;font-size:13px;padding:40px 10px">QR Code indisponível. Use a chave abaixo.</p>';
  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true, alt: 'QR Code Pix' });
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

function wireCopy(root, payload) {
  root.querySelectorAll('[data-copy]').forEach((btn) => {
    const label = btn.innerHTML;
    btn.addEventListener('click', async () => {
      const ok = await copy(btn.dataset.copy === 'code' ? payload : PIX.key);
      btn.innerHTML = ok ? '✓ Copiado!' : 'Não deu para copiar';
      btn.classList.toggle('done', ok);
      setTimeout(() => {
        btn.innerHTML = label;
        btn.classList.remove('done');
      }, 2200);
    });
  });
}

const pixBlock = (payload, compact) => `
  <div class="pix-qr">${qrSvg(payload)}</div>
  <div class="pix-key"><span>Chave Pix (aleatória)</span><code>${PIX.key}</code></div>
  <button class="pix-btn" type="button" data-copy="key">📋 Copiar chave Pix</button>
  <button class="pix-link" type="button" data-copy="code">ou copiar o código “Pix copia e cola”</button>
  ${compact ? '' : `<p class="pix-to">Recebedor: <b>${PIX.display || plain(PIX.name, 25)}</b> · ${plain(PIX.city, 15)}/RN</p>`}`;

function init() {
  if (!PIX.key) return; // sem chave configurada, nada aparece
  const payload = pixPayload(PIX);

  // modal
  const modal = document.createElement('div');
  modal.className = 'pix-modal hidden';
  modal.innerHTML = `
    <div class="pix-backdrop" data-close></div>
    <div class="pix-card" role="dialog" aria-modal="true" aria-labelledby="pixTitle">
      <button class="pix-x" type="button" data-close aria-label="Fechar">✕</button>
      <div class="pix-heart">💛</div>
      <h3 id="pixTitle">Ajude a manter o site no ar</h3>
      <p class="pix-text">O <b>Evolution El Niño no BR</b> é gratuito e independente. Seu Pix, de qualquer valor, ajuda a pagar o servidor que atualiza os dados todo dia.</p>
      ${pixBlock(payload, false)}
      <div class="pix-actions">
        <button class="pix-later" type="button" data-close>Agora não</button>
        <button class="pix-later" type="button" data-donated>Já doei 💛</button>
      </div>
    </div>`;
  document.body.append(modal);
  wireCopy(modal, payload);

  let lastFocus = null;
  const open = () => {
    lastFocus = document.activeElement;
    modal.classList.remove('hidden');
    document.documentElement.classList.add('pix-open');
    store.set('pixShownAt', Date.now());
    modal.querySelector('.pix-btn').focus({ preventScroll: true });
  };
  const close = () => {
    modal.classList.add('hidden');
    document.documentElement.classList.remove('pix-open');
    lastFocus?.focus?.({ preventScroll: true });
  };
  modal.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', close));
  modal.querySelector('[data-donated]').addEventListener('click', () => {
    store.set('pixDonatedAt', Date.now());
    modal.querySelector('.pix-card').innerHTML = `<div class="pix-heart">💛</div><h3>Muito obrigado!</h3><p class="pix-text">Você ajuda a manter o El Niño monitorado todo dia, de graça, para todo mundo.</p><div class="pix-actions"><button class="pix-later" type="button" data-close>Fechar</button></div>`;
    modal.querySelector('.pix-card [data-close]').addEventListener('click', close);
  });
  document.addEventListener('keydown', (e) => e.key === 'Escape' && !modal.classList.contains('hidden') && close());

  // botão no topo
  const live = document.getElementById('liveBadge');
  const topBtn = document.createElement('button');
  topBtn.type = 'button';
  topBtn.className = 'apoie-btn';
  topBtn.setAttribute('aria-label', 'Apoie o projeto com Pix');
  topBtn.innerHTML = '<span aria-hidden="true">💛</span><span class="apoie-txt">Apoie</span>';
  topBtn.addEventListener('click', open);
  live?.after(topBtn);

  // bloco no rodapé
  const section = document.getElementById('apoie');
  if (section) {
    section.innerHTML = `
      <div class="apoie-box">
        <div class="apoie-copy">
          <h2>💛 Apoie o projeto</h2>
          <p class="sub">O site é gratuito, sem anúncios, e busca dados novos da NOAA, da NASA, do IBGE e do INMET o dia inteiro. Se ele te ajuda, um Pix de qualquer valor ajuda a manter tudo no ar.</p>
          <p class="pix-to">Recebedor: <b>${PIX.display || plain(PIX.name, 25)}</b> · ${plain(PIX.city, 15)}/RN</p>
        </div>
        <div class="apoie-pix">${pixBlock(payload, true)}</div>
      </div>`;
    section.classList.remove('hidden');
    wireCopy(section, payload);
  }

  // abertura automática, com moderação
  if (/[?&]apoie\b/.test(location.search)) return open();
  const now = Date.now();
  if (now - store.get('pixDonatedAt') < DONATED_DAYS * DAY) return;
  if (now - store.get('pixShownAt') < SNOOZE_DAYS * DAY) return;
  let fired = false;
  const auto = () => {
    if (fired) return;
    fired = true;
    removeEventListener('scroll', onScroll);
    clearTimeout(timer);
    // não interrompe quem está arrastando o globo ou um mapa
    if (!document.querySelector('.leaflet-dragging')) open();
  };
  const onScroll = () => {
    const h = document.documentElement.scrollHeight - innerHeight;
    if (h > 0 && scrollY / h > 0.5) auto();
  };
  const timer = setTimeout(auto, AUTO_DELAY);
  addEventListener('scroll', onScroll, { passive: true });
}

init();
