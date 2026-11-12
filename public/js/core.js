// Utilidades compartilhadas: acesso à API, formatação, classificação ENSO e eventos.

export async function api(path, { retries = 40, onPending } = {}) {
  for (let i = 0; ; i++) {
    const res = await fetch(path);
    if (res.ok) return res.json();
    if (res.status === 503 && i < retries) {
      onPending?.();
      await new Promise((r) => setTimeout(r, 6000));
      continue;
    }
    throw new Error(`${path}: HTTP ${res.status}`);
  }
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const nf1 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmt1 = (v) => (v == null || Number.isNaN(v) ? '—' : nf1.format(v));
export const fmt2 = (v) => (v == null || Number.isNaN(v) ? '—' : nf2.format(v));
const nf0 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const NF = [nf0, nf1, nf2];
export const signed = (v, digits = 1) => {
  if (v == null || Number.isNaN(v)) return '—';
  const s = NF[digits].format(Math.abs(v));
  return `${v > 0 && !/^0(,0+)?$/.test(s) ? '+' : v < 0 && !/^0(,0+)?$/.test(s) ? '−' : ''}${s}`;
};

const MONTHS_PT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const monthPt = (m) => MONTHS_PT[m];
export function fmtDate(iso, { year = true } = {}) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${String(d).padStart(2, '0')} ${MONTHS_PT[m - 1]}${year ? ` ${y}` : ''}`;
}
export function fmtMonth(iso) {
  const [y, m] = iso.split('-').map(Number);
  return `${MONTHS_PT[m - 1]} ${y}`;
}
export function relTime(iso) {
  if (!iso) return 'nunca';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 90) return 'agora há pouco';
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  if (s < 86400 * 2) return `há ${Math.round(s / 3600)} h`;
  return `há ${Math.round(s / 86400)} dias`;
}
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

// Classificação de intensidade (limiares usuais da NOAA para o Niño 3.4 / ONI)
export const LEVELS = [
  { min: 2.0, label: 'Muito forte', color: '#f08a2c' },
  { min: 1.5, label: 'Forte', color: '#d9592a' },
  { min: 1.0, label: 'Moderado', color: '#a9471f' },
  { min: 0.5, label: 'Fraco', color: '#6b3a1c' },
  { min: -0.5, label: 'Neutro', color: '#2a3040' },
  { min: -1.0, label: 'La Niña fraca', color: '#1f3b6b' },
  { min: -1.5, label: 'La Niña moderada', color: '#25509a' },
  { min: -99, label: 'La Niña forte', color: '#3266c8' },
];
export const level = (v) => LEVELS.find((l) => v >= l.min);

// ONI: trimestre "DJF" é centrado em janeiro, "JFM" em fevereiro, etc.
export const SEASONS = ['DJF', 'JFM', 'FMA', 'MAM', 'AMJ', 'MJJ', 'JJA', 'JAS', 'ASO', 'SON', 'OND', 'NDJ'];
export const SEASON_PT = ['DJF', 'JFM', 'FMA', 'MAM', 'AMJ', 'MJJ', 'JJA', 'JAS', 'ASO', 'SON', 'OND', 'NDJ'];
export const seasonIndex = (s) => SEASONS.indexOf(s);

/** Eventos de El Niño a partir do ONI (≥ +0,5 por ≥ 5 trimestres seguidos), incluindo um em andamento. */
export function detectEvents(oni) {
  const events = [];
  let run = [];
  const close = (ongoing) => {
    if (run.length >= 5 || (ongoing && run.length >= 1)) {
      const peak = run.reduce((a, b) => (b.v > a.v ? b : a));
      events.push({ start: run[0], end: run.at(-1), peak, y0: run[0].y, len: run.length, ongoing });
    }
    run = [];
  };
  oni.forEach((r, i) => {
    if (r.v >= 0.5) run.push(r);
    else close(false);
    if (i === oni.length - 1 && run.length) close(true);
  });
  return events;
}

/** Cores fixas por evento (a cor segue o evento, nunca a posição). */
export const EVENT_COLORS = { current: '#d95926', 2023: '#3987e5', 2015: '#199e70', 1997: '#c98500', 1982: '#d55181' };
export const HISTORIC = [2023, 2015, 1997, 1982];
export function eventLabel(y0) {
  return `${y0}–${String((y0 + 1) % 100).padStart(2, '0')}`;
}

export function makeChart(el) {
  const chart = echarts.init(el, null, { renderer: 'canvas' });
  new ResizeObserver(() => chart.resize()).observe(el);
  return chart;
}

export const AXIS = {
  axisLine: { lineStyle: { color: '#323a4d' } },
  axisTick: { show: false },
  axisLabel: { color: '#7d8598', fontSize: 11 },
  splitLine: { lineStyle: { color: '#1e2433' } },
};
export const TOOLTIP = {
  backgroundColor: 'rgba(10,12,18,0.95)',
  borderColor: '#323a4d',
  textStyle: { color: '#eef0f4', fontSize: 12.5 },
  extraCssText: 'border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.5);',
};

/** Faixas de intensidade como markArea para gráficos de anomalia. */
export function intensityBands(maxY = 6) {
  const bands = [
    [0.5, 1, 'Fraco', 'rgba(107,58,28,0.18)'],
    [1, 1.5, 'Moderado', 'rgba(169,71,31,0.18)'],
    [1.5, 2, 'Forte', 'rgba(217,89,42,0.18)'],
    [2, maxY, 'Muito forte', 'rgba(240,138,44,0.16)'],
    [-1, -0.5, 'La Niña', 'rgba(50,102,200,0.14)'],
  ];
  return {
    silent: true,
    data: bands.map(([a, b, name, color]) => [
      { yAxis: a, itemStyle: { color }, label: { show: true, position: 'insideRight', color: '#7d8598', fontSize: 10.5, formatter: name } },
      { yAxis: b },
    ]),
  };
}

// ---------- toque no celular ----------
/** Tela de toque (celular/tablet): um dedo rola a página, dois dedos mexem no globo e nos mapas. */
export const isTouch = matchMedia('(pointer: coarse)').matches;

/** Aviso "use dois dedos" quando a pessoa arrasta um dedo sobre um globo ou mapa. */
export function touchHint(el, text) {
  if (!isTouch) return;
  const hint = document.createElement('div');
  hint.className = 'touch-hint';
  hint.innerHTML = `<span>✌️ ${text}</span>`;
  el.append(hint);
  let timer = null;
  let startY = 0;
  el.addEventListener('touchstart', (e) => (startY = e.touches[0]?.clientY ?? 0), { passive: true });
  el.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length !== 1 || Math.abs((e.touches[0]?.clientY ?? 0) - startY) < 6) return;
      hint.classList.add('show');
      clearTimeout(timer);
      timer = setTimeout(() => hint.classList.remove('show'), 1400);
    },
    { passive: true },
  );
  el.addEventListener('touchstart', (e) => e.touches.length > 1 && hint.classList.remove('show'), { passive: true });
}

/** Leaflet no celular: um dedo rola a página; dois dedos movem e dão zoom (pinça). */
export function touchFriendlyMap(map) {
  if (!isTouch) return;
  map.dragging.disable();
  touchHint(map.getContainer(), 'Use dois dedos para mover o mapa');
}

/**
 * Repete fn a cada ms, mas só com a aba visível: aba escondida ou esquecida não consulta o servidor.
 * Ao voltar para a aba, atualiza na hora se já passou o intervalo.
 */
export function everyVisible(fn, ms) {
  let last = Date.now();
  const run = () => {
    last = Date.now();
    return Promise.resolve(fn()).catch(() => {});
  };
  setInterval(() => !document.hidden && run(), ms);
  document.addEventListener('visibilitychange', () => !document.hidden && Date.now() - last >= ms && run());
}
