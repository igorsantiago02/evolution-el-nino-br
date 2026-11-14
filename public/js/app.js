// Evolution El Niño no BR — orquestra as seções do painel.
import { $, $$, api, daysBetween, detectEvents, eventLabel, everyVisible, fmtDate, level, relTime, signed } from './core.js';
import { initGlobe } from './globe.js';
import { renderComparison, renderDaily, renderOniHistory, renderRegions } from './charts.js';
import { initBrazil } from './brazil.js';
import { initSatellite } from './satellite.js';

const ALERTS = {
  'el niño advisory': 'Alerta de El Niño ativo',
  'final el niño advisory': 'Último aviso de El Niño (fim do evento)',
  'el niño watch': 'Vigilância: El Niño pode se formar',
  'la niña advisory': 'Alerta de La Niña ativo',
  'final la niña advisory': 'Último aviso de La Niña',
  'la niña watch': 'Vigilância: La Niña pode se formar',
  'not active': 'Sem alerta ativo (neutro)',
};

const SOURCES = {
  cpc: { url: 'https://www.cpc.ncep.noaa.gov/data/indices/', what: 'ONI (desde 1950), índices semanais Niño 1+2/3/3.4/4 e alerta oficial ENSO.' },
  sst: { url: 'https://coralreefwatch.noaa.gov/product/5km/', what: 'Anomalia diária de temperatura do mar, 5 km, global — base do globo e do Niño 3.4 diário.' },
  brazil: { url: 'https://ftp.cptec.inpe.br/modelos/tempo/', what: 'Temperatura diária por estado do SAMeT/CPTEC-INPE (estações, ~5 km, normal 2000–2023); chuva diária do MERGE/CPTEC-INPE (satélite corrigido por pluviômetros, ~10 km, normal 1998–2025); NASA POWER de reserva; relação histórica com o El Niño pelo BR-DWGD (estações do Brasil, 1961–2024, Xavier et al.); malha estadual do IBGE.' },
  gibs: { url: 'https://nasa-gibs.github.io/gibs-api-docs/', what: 'Imagens GOES-East a cada 10 min, VIIRS diário e chuva IMERG.' },
  inmet: { url: 'https://avisos.inmet.gov.br/', what: 'Avisos meteorológicos oficiais ativos (baixa umidade, onda de calor, tempestade, chuvas intensas…).' },
  rios: { url: 'https://www.snirh.gov.br/hidroweb/', what: 'Nível dos principais rios do Norte e do Nordeste (estações telemétricas e convencionais da ANA).' },
  mar: { url: 'https://coralreefwatch.noaa.gov/product/5km/', what: 'Temperatura do mar no Atlântico tropical e no litoral do Brasil, por trecho da costa, comparada ao normal 1991–2020 e a anos anteriores.' },
};
const EVERY = { cpc: 'a cada 6 h', sst: 'a cada 3 h', brazil: 'a cada 12 h', gibs: 'a cada 15 min', inmet: 'a cada 30 min', rios: 'a cada 6 h', mar: 'a cada 12 h' };

// ---------- selo "Ao vivo": detalhes ao clicar ----------
let liveInfo = {};
function livePopover() {
  const badge = $('#liveBadge');
  if (!badge) return;
  const pop = document.createElement('div');
  pop.id = 'livePop';
  pop.className = 'live-pop';
  pop.hidden = true;
  document.body.append(pop);
  const fill = () => {
    const { last, busy, err, offline, reconnecting, pending } = liveInfo;
    const lines = [];
    if (offline) lines.push('<b>Servidor fora do ar no momento.</b> Os dados aparecem de novo quando ele voltar.');
    else if (reconnecting) lines.push('<b>Reconectando ao servidor…</b>');
    else if (pending && !last) lines.push('<b>Primeira coleta em andamento.</b>');
    else lines.push(`<b>Dados atualizados ${relTime(last)}</b>`);
    if (last) lines.push(`Última coleta: ${new Date(last).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`);
    if (busy) lines.push('Coletando dados novos agora.');
    else if (err) lines.push('Uma das fontes falhou na última tentativa; o servidor tenta de novo sozinho.');
    lines.push('<a href="#fontes">Ver cada fonte e quando foi atualizada ↓</a>');
    pop.innerHTML = lines.map((l) => `<p>${l}</p>`).join('');
  };
  const place = () => {
    const r = badge.getBoundingClientRect();
    pop.style.top = `${r.bottom + 8}px`;
    pop.style.left = `${Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left + r.width / 2 - pop.offsetWidth / 2))}px`;
  };
  const close = () => {
    pop.hidden = true;
    badge.setAttribute('aria-expanded', 'false');
  };
  badge.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!pop.hidden) return close();
    fill();
    pop.hidden = false;
    place();
    badge.setAttribute('aria-expanded', 'true');
  });
  document.addEventListener('click', (e) => !pop.hidden && !pop.contains(e.target) && close());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && close());
  addEventListener('scroll', close, { passive: true });
  addEventListener('resize', close);
  pop.addEventListener('click', (e) => e.target.closest('a') && close());
}
livePopover();

// ---------- aviso de dados novos para quem deixou a aba aberta ----------
// A página desenha os cartões uma vez; se o servidor coletar dado novo (boletim, semana, dia), avisa para atualizar.
let dataSignature = null;
let statusFailures = 0;
function signatureOf(jobs) {
  const pick = (j, keys) => keys.map((k) => j?.info?.[k] ?? null);
  return JSON.stringify([
    pick(jobs.cpc, ['oni', 'weekly', 'alerta', 'boletim']),
    pick(jobs.sst, ['ultimaData', 'preliminarAte']),
    pick(jobs.brazil, ['ultimoDia', 'temperatura']),
  ]);
}
function showUpdateNotice() {
  if ($('#updateNotice')) return;
  const el = document.createElement('div');
  el.id = 'updateNotice';
  el.className = 'update-notice';
  el.setAttribute('role', 'status');
  el.innerHTML = '<span>🔄 Dados novos disponíveis</span><button type="button" class="go">Atualizar</button><button type="button" class="x" aria-label="Fechar">✕</button>';
  el.querySelector('.go').addEventListener('click', () => location.reload());
  el.querySelector('.x').addEventListener('click', () => el.remove());
  document.body.append(el);
}

async function refreshStatus() {
  try {
    const st = await api('/api/status', { retries: 0 });
    const sig = signatureOf(st.jobs);
    if (dataSignature == null) dataSignature = sig;
    else if (sig !== dataSignature && !Object.values(st.jobs).some((j) => j.running)) showUpdateNotice();
    const jobs = Object.entries(st.jobs);
    const busy = jobs.some(([, j]) => j.running);
    const err = jobs.some(([, j]) => j.ok === false);
    const badge = $('#liveBadge');
    badge.className = `live ${busy ? 'busy' : err ? 'err' : 'ok'}`;
    const last = jobs.map(([, j]) => j.lastSuccess).filter(Boolean).sort().at(-1);
    // na barra fica só "Ao vivo" e a bolinha; o tempo desde a última atualização aparece ao clicar
    $('#liveText').textContent = 'Ao vivo';
    liveInfo = { last, busy, err };
    $('#footerUpdated').textContent = last ? `Última coleta: ${new Date(last).toLocaleString('pt-BR')}` : '';
    $('#sources').innerHTML = jobs
      .map(([k, j]) => {
        // só valores simples e curtos; objetos e mensagens técnicas (HTTP, falhas) não aparecem para o visitante
        const plainVal = (v) => (Array.isArray(v) ? v.every((x) => typeof x !== 'object') && v.join('; ') : typeof v !== 'object' && String(v));
        const info = j.info
          ? Object.entries(j.info)
              .filter(([k, v]) => v != null && !/^(falhas|problemas|login|erro)/i.test(k) && !(Array.isArray(v) && !v.length))
              .map(([k, v]) => [k, plainVal(v)])
              .filter(([, v]) => v && v.length <= 120 && !/HTTP \d{3}/.test(v))
              .map(([k, v]) => `${k}: ${v}`)
              .join(' · ')
          : '';
        return `<div class="source">
          <h4><span class="st ${j.running ? 'busy' : j.ok ? 'ok' : j.ok === false ? 'err' : ''}"></span>${j.label || k}</h4>
          <p>${SOURCES[k]?.what ?? ''}</p>
          <p>Atualização automática ${EVERY[k] ?? ''} · última: <b>${relTime(j.lastSuccess)}</b>${j.running ? ' · <i>coletando agora</i>' : ''}</p>
          ${j.error ? '<p style="color:#ff9b7a">A última tentativa falhou; o servidor tenta de novo sozinho.</p>' : ''}
          ${info ? `<p><code>${info}</code></p>` : ''}
          <p><a href="${SOURCES[k]?.url}" target="_blank" rel="noopener">Fonte original ↗</a></p>
        </div>`;
      })
      .join('');
    statusFailures = 0;
  } catch {
    // a cada publicação o servidor reinicia por alguns segundos: só avisa erro se continuar fora
    statusFailures++;
    $('#liveText').textContent = statusFailures < 3 ? 'Ao vivo' : 'Fora do ar';
    liveInfo = { ...liveInfo, offline: statusFailures >= 3, reconnecting: statusFailures < 3 };
    $('#liveBadge').className = `live ${statusFailures < 3 ? 'busy' : 'err'}`;
    if (statusFailures < 3) setTimeout(refreshStatus, 15000);
  }
}

function kpi(label, value, hint, extra = '') {
  return `<div class="kpi"><div class="label">${label}</div><div class="value">${value}</div><div class="hint">${hint}</div>${extra}</div>`;
}

function intensityPosition(v) {
  // 5 faixas iguais: neutro (−0,5…0,5), fraco, moderado, forte, muito forte (2…3)
  const seg = v < 0.5 ? 0 : v < 1 ? 1 : v < 1.5 ? 2 : v < 2 ? 3 : 4;
  const lo = [-0.5, 0.5, 1, 1.5, 2][seg];
  const span = seg === 0 ? 1 : seg === 4 ? 1 : 0.5;
  const frac = Math.max(0, Math.min(1, (v - lo) / span));
  return ((seg + frac) / 5) * 100;
}

// a discussão ENSO da NOAA sai na 2ª quinta-feira de cada mês; "issued" vem em inglês ("8 October 2026")
const MONTHS_EN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const ddmm = (d) => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
function secondThursday(y, m) {
  const first = new Date(Date.UTC(y, m, 1));
  return new Date(Date.UTC(y, m, 1 + ((4 - first.getUTCDay() + 7) % 7) + 7));
}
function bulletinDates(issued) {
  const m = String(issued || '').match(/^(\d{1,2}) ([A-Za-z]+) (\d{4})$/);
  const month = m ? MONTHS_EN.indexOf(m[2].toLowerCase()) : -1;
  if (month < 0) return '';
  const date = new Date(Date.UTC(+m[3], month, +m[1]));
  const next = secondThursday(date.getUTCFullYear(), date.getUTCMonth() + 1);
  const today = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) + 'T00:00:00Z');
  const nextTxt = next > today ? ` · próximo em ${ddmm(next)}` : next.getTime() === today.getTime() ? ' · próximo sai hoje' : '';
  return ` <span style="opacity:.7;font-weight:500">· boletim de ${ddmm(date)}${nextTxt}</span>`;
}

function renderHero({ oni, weekly, daily, enso, currentY0, events }) {
  const dDates = Object.keys(daily).sort();
  const dLast = dDates.at(-1);
  const d34 = dLast ? daily[dLast].n34 : null;
  const wLast = weekly.at(-1);
  const now = d34 ?? wLast.n34;
  const oLast = oni.at(-1);
  const lv = level(now);
  const ev = events.find((e) => e.y0 === currentY0);

  // status oficial
  const st = (enso?.status || '').trim();
  const pt = ALERTS[st.toLowerCase()] ?? st;
  $('#ensoAlert').innerHTML = `● NOAA: ${pt}${bulletinDates(enso?.issued)}`;
  $('#ensoAlert').title = 'O alerta oficial vem da discussão mensal da NOAA, publicada na 2ª quinta-feira de cada mês. O site busca o boletim novo sozinho.';
  if (/la niña/i.test(st)) $('#ensoAlert').style.cssText = 'background:rgba(79,139,255,.12);color:#a9c6ff;border-color:rgba(79,139,255,.35)';
  else if (/not active/i.test(st)) $('#ensoAlert').style.cssText = 'background:rgba(255,255,255,.06);color:#b6bccb;border-color:#323a4d';

  const elNino = now >= 0.5;
  $('#heroVerb').textContent = elNino ? lv.label.toLowerCase() : now <= -0.5 ? 'ausente (La Niña)' : 'neutro';
  if (!elNino) $('#heroVerb').parentElement.firstChild.textContent = 'O Pacífico está ';

  // comparação com 2023 na mesma época
  const shift = currentY0 - 2023;
  const target = new Date(Date.parse(wLast.d));
  target.setUTCFullYear(target.getUTCFullYear() - shift);
  const twin = weekly.reduce((best, w) => (Math.abs(Date.parse(w.d) - target) < Math.abs(Date.parse(best.d) - target) ? w : best), weekly[0]);
  const diff23 = wLast.n34 - twin.n34;
  const prev4 = weekly.at(-5);

  $('#heroLead').innerHTML = elNino
    ? `A água do Pacífico equatorial está <b>${signed(now)} °C</b> acima do normal na região Niño 3.4 (${dLast ? `${fmtDate(dLast)}${daily[dLast].prelim ? ', preliminar' : ''}` : `semana de ${fmtDate(wLast.d)}`}). ${
        ev ? `O evento começou em <b>${ev.start.s} ${ev.start.y}</b> e já dura ${ev.len} trimestres.` : ''
      } Na mesma época do El Niño 2023–24, a anomalia era de ${signed(twin.n34)} °C — o atual está <b>${diff23 >= 0 ? 'mais quente' : 'mais frio'}</b>.${
        enso?.synopsis ? `<br><span style="font-size:14px;color:#7d8598">Sinopse NOAA (original): “${enso.synopsis}”</span>` : ''
      }`
    : `A anomalia na região Niño 3.4 está em <b>${signed(now)} °C</b>, dentro da faixa neutra ou fria.`;

  const levelBadge = (v) => `<span class="pill" style="background:${level(v).color};margin-top:6px">${level(v).label}</span>`;
  $('#kpis').innerHTML = [
    kpi(
      'Niño 3.4 · diário',
      `${signed(d34 ?? now, 2)}<small>°C</small>`,
      dLast ? `satélite, ${fmtDate(dLast)}${daily[dLast].prelim ? ' · <span style="color:#ffd23a" title="Ainda não publicado na base oficial 1991–2020; convertido a partir do produto rápido da NOAA.">preliminar</span>' : ''}` : 'aguardando dado diário',
      levelBadge(now),
    ),
    kpi('Oficial semanal (NOAA)', `${signed(wLast.n34)}<small>°C</small>`, `semana de ${fmtDate(wLast.d)} · <span class="${wLast.n34 >= prev4.n34 ? 'delta-up' : 'delta-down'}">${signed(wLast.n34 - prev4.n34)} em 4 sem.</span>`),
    kpi('ONI (trimestral)', `${signed(oLast.v)}<small>°C</small>`, `${oLast.s} ${oLast.y} · índice oficial que define o evento`),
    kpi('x El Niño 2023–24', `<span class="${diff23 >= 0 ? 'delta-up' : 'delta-down'}">${signed(diff23)}</span><small>°C</small>`, `em ${fmtDate(twin.d)} era ${signed(twin.n34)} °C`),
    kpi('Duração', ev ? `${ev.len}<small> trimestres</small>` : '—', ev ? `desde ${ev.start.s} ${ev.start.y}${ev.ongoing ? ' · em andamento' : ''}` : 'nenhum evento ativo'),
    kpi('Estados com influência', '<span id="kpiStates">…</span>', '<span id="kpiStatesHint">índice dos últimos 30 dias</span>'),
  ].join('');

  $$('#intensityScale span').forEach((s) => s.classList.toggle('on', now >= Number(s.dataset.min) && now < Number(s.dataset.max)));
  $('#intensityMarker b').style.left = `${intensityPosition(now)}%`;
  return now;
}

function onBrazilMetrics(metrics) {
  const list = Object.entries(metrics).filter(([, m]) => m);
  const strong = list.filter(([, m]) => m.cat.key === 'strong' || m.cat.key === 'moderate');
  // estados divididos em norte e sul (PA-N, PA-S…) contam uma vez só no total de 27
  const states = new Set(strong.map(([uf]) => uf.split('-')[0]));
  const el = $('#kpiStates');
  if (!el) return;
  el.innerHTML = `${states.size}<small> de 27</small>`;
  $('#kpiStatesHint').textContent = strong.length ? `30 dias · forte/moderada: ${strong.sort((a, b) => b[1].influence - a[1].influence).slice(0, 6).map(([uf]) => uf).join(', ')}${strong.length > 6 ? '…' : ''}` : 'nenhum com sinal forte nos últimos 30 dias';
}

async function main() {
  refreshStatus();
  everyVisible(refreshStatus, 120000); // as coletas rodam de 15 min a 12 h: 2 min basta

  const ctx = { onBrazilMetrics };
  const pendingMsg = () => (liveInfo = { ...liveInfo, pending: true });
  const [oni, weekly, enso, brGeo] = await Promise.all([
    api('/api/oni', { onPending: pendingMsg }),
    api('/api/weekly', { onPending: pendingMsg }),
    api('/api/enso-status', { retries: 3 }).catch(() => null),
    api('/api/brazil/geo', { onPending: pendingMsg }).catch(() => null),
  ]);
  const daily = await api('/api/nino-daily', { retries: 2 }).catch(() => ({}));
  const events = detectEvents(oni);
  const lastEv = events.at(-1);
  ctx.currentY0 = lastEv?.ongoing ? lastEv.y0 : (lastEv?.y0 ?? new Date().getFullYear());
  ctx.brGeo = brGeo;
  ctx.ensoNow = renderHero({ oni, weekly, daily, enso, currentY0: ctx.currentY0, events });
  $$('#cmpEvent option').forEach((o) => (o.disabled = Number(o.value) === ctx.currentY0));

  // cada seção é independente: uma falha não derruba as outras
  const safe = (name, fn) => fn().catch((err) => console.error(`[${name}]`, err));
  safe('globo', () =>
    initGlobe(ctx).catch((err) => {
      $('#globeLoading').textContent = 'Não foi possível montar o globo. Recarregue a página; se continuar, reinicie o servidor (Ctrl+C e npm start).';
      throw err;
    }),
  );
  safe('gráficos', async () => {
    renderDaily(daily, weekly);
    renderRegions(weekly);
    renderOniHistory(oni);
    renderComparison(oni, weekly, ctx.currentY0, events);
  });
  safe('brasil', async () => {
    if (!brGeo) throw new Error('malha do IBGE indisponível');
    $('#brRanking').innerHTML = '<li class="pending">Coletando chuva e temperatura dos 27 estados (primeira execução leva ~1 min)…</li>';
    ctx.climate = await api('/api/brazil/climate');
    await initBrazil(ctx);
  });
  safe('satélite', () => initSatellite(ctx));

  // dados diários ainda chegando na primeira execução: atualiza o gráfico diário depois
  if (Object.keys(daily).length < 30)
    setTimeout(async () => {
      const d2 = await api('/api/nino-daily', { retries: 0 }).catch(() => null);
      if (d2) renderDaily(d2, weekly);
    }, 120000);
}

main().catch((err) => {
  console.error(err);
  $('#heroLead').textContent = 'Não foi possível carregar os dados agora. Verifique se o servidor está rodando e tente recarregar a página.';
});
