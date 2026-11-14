// "O mar na nossa costa": anomalia da temperatura do mar no Atlântico tropical e no litoral do Brasil,
// por trecho da costa, comparada com o normal (1991–2020) e com os mesmos dias de anos anteriores.
// A seção só aparece quando o servidor já tem os dados (/api/mar).
import { $, AXIS, TOOLTIP, fmtDate, makeChart, monthPt, touchFriendlyMap } from './core.js';
import { colorFor, colorbarCss } from './globe.js';

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas';
const num = (v, d = 1) => v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const sgn = (v, d = 1) => (v == null ? '—' : `${v > 0.049 ? '+' : v < -0.049 ? '−' : ''}${num(Math.abs(v), d)}`);
const word = (v) => (v == null ? '' : v >= 0.25 ? 'acima do normal' : v <= -0.25 ? 'abaixo do normal' : 'perto do normal');
const tone = (v) => (v == null ? '' : v >= 0.25 ? 'warm' : v <= -0.25 ? 'cold' : '');
// ponto da costa onde fica o rótulo de cada trecho no mapa
const LABEL_AT = { norte: [2.5, -47.5], cema: [-1.6, -41.5], rn: [-4.4, -35.4], leste: [-11.5, -35.6], sudeste: [-24.3, -43], sul: [-31.5, -49] };
const LINE = { now: '#ff8a1f', 2023: '#ff5a7a', 2015: '#3fc38f', 2024: '#b38cff' };

// RGB de cada décimo de grau (mesma paleta do globo)
const RGB = new Map();
const rgbOf = (t) => {
  if (!RGB.has(t)) RGB.set(t, colorFor(t / 10).match(/\d+/g).map(Number));
  return RGB.get(t);
};

const decode = (b64) => new Int8Array(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer);
const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const unmerc = (y) => (Math.atan(Math.exp(y)) * 360) / Math.PI - 90;
const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * Desenha uma grade lat/lon (anomalia em décimos de °C) sobre o mapa Mercator, com interpolação bilinear (sem serrilhado).
 * g: { data, nodata, lat0, dlat, lon0, dlon, h, w }. bounds: [[s, w], [n, e]] da área a pintar.
 * opacity: transparência; feather: largura (graus) da borda que some aos poucos (0 = borda seca).
 */
function field(map, g, bounds, { width, opacity, feather = 0, pane }) {
  const [[S, Wl], [N, E]] = bounds;
  const yN = merc(N);
  const yS = merc(S);
  const W = width;
  const H = Math.round((W * (yN - yS)) / (((E - Wl) * Math.PI) / 180));
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(W, H);
  const at = (i, j) => (i < 0 || j < 0 || i >= g.h || j >= g.w ? g.nodata : g.data[i * g.w + j]);
  for (let y = 0; y < H; y++) {
    const lat = unmerc(yN - ((y + 0.5) / H) * (yN - yS));
    const fi = (lat - g.lat0) / g.dlat;
    const i0 = Math.floor(fi);
    const ti = fi - i0;
    for (let x = 0; x < W; x++) {
      const lon = Wl + ((x + 0.5) / W) * (E - Wl);
      const fj = (lon - g.lon0) / g.dlon;
      const j0 = Math.floor(fj);
      const tj = fj - j0;
      let sum = 0;
      let wsum = 0;
      for (const [di, dj, w] of [[0, 0, (1 - ti) * (1 - tj)], [0, 1, (1 - ti) * tj], [1, 0, ti * (1 - tj)], [1, 1, ti * tj]]) {
        const v = at(i0 + di, j0 + dj);
        if (v !== g.nodata && w > 0) {
          sum += v * w;
          wsum += w;
        }
      }
      // terra: onde menos da metade do peso vem de células com mar, fica transparente (o mapa base aparece);
      // assim a linha da costa sai em diagonal suave, e não em degraus do tamanho da célula
      if (wsum < 0.5) continue;
      const [cr, cg, cb] = rgbOf(Math.round(sum / wsum));
      let alpha = opacity;
      if (feather) alpha *= smooth(Math.min(lat - S, N - lat, lon - Wl, E - lon) / feather);
      const k = (y * W + x) * 4;
      img.data[k] = cr;
      img.data[k + 1] = cg;
      img.data[k + 2] = cb;
      img.data[k + 3] = Math.round(255 * alpha);
    }
  }
  ctx.putImageData(img, 0, 0);
  L.imageOverlay(cv.toDataURL(), bounds, { className: 'mar-overlay', pane, interactive: false }).addTo(map);
}

// área do mapa: Américas, Atlântico e África; o zoom não sai disso
const VIEW = [[-62, -125], [48, 52]];

/** Fundo: o mundo todo (quadro global de 1° do globo), mais apagado. */
async function globalLayer(map) {
  try {
    const { dates } = await fetch('/api/sst/frames').then((r) => r.json());
    const f = await fetch(`/api/sst/frame/${dates.at(-1)}`).then((r) => r.json());
    const g = { data: decode(f.data), nodata: f.nodata, lat0: f.lat0, dlat: -f.step, lon0: f.lon0, dlon: f.step, h: f.h, w: f.w, date: f.date };
    field(map, g, VIEW, { width: 900, opacity: 0.5, pane: 'sstGlobal' });
    return g;
  } catch {
    return null; // sem o quadro global, fica só o destaque
  }
}

/** Valor (°C) da célula mais próxima; null em terra ou fora da grade. */
function valueAt(g, lat, lon) {
  if (!g) return null;
  const i = Math.round((lat - g.lat0) / g.dlat);
  const j = Math.round((lon - g.lon0) / g.dlon);
  if (i < 0 || j < 0 || i >= g.h || j >= g.w) return null;
  const v = g.data[i * g.w + j];
  return v === g.nodata ? null : v / 10;
}
const coord = (v, pos, neg) => `${num(Math.abs(v))}°${v >= 0 ? pos : neg}`;

function drawMap(data, atl) {
  const map = L.map('marMap', { zoomSnap: 0.5, zoomDelta: 0.5, minZoom: 2, maxZoom: 7, scrollWheelZoom: false, boxZoom: false, maxBounds: VIEW, maxBoundsViscosity: 1, worldCopyJump: false, attributionControl: true });
  L.tileLayer(`${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, { attribution: 'Mapa base: Esri · Temperatura do mar: NOAA Coral Reef Watch', maxNativeZoom: 16 }).addTo(map);
  // camadas: fundo global (apagado) e, por cima, o destaque da costa com borda suave
  map.createPane('sstGlobal').style.zIndex = 380;
  map.createPane('sstFocus').style.zIndex = 390;
  const globalReady = globalLayer(map);
  const g = data.map;
  const half = Math.abs(g.dlat) / 2;
  const focus = [[g.lat0 + g.dlat * (g.h - 1) - half, g.lon0 - g.dlon / 2], [g.lat0 + half, g.lon0 + g.dlon * (g.w - 1) + g.dlon / 2]];
  const focusGrid = { ...g, data: decode(g.data) };
  field(map, focusGrid, focus, { width: 1100, opacity: 0.95, feather: 4, pane: 'sstFocus' });
  map.createPane('labels');
  map.getPane('labels').style.zIndex = 450;
  L.tileLayer(`${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`, { pane: 'labels', opacity: 0.7, maxNativeZoom: 16 }).addTo(map);
  // nomes das regiões do oceano (sem contorno)
  for (const [name, at] of [['Atlântico Norte', [13, -42]], ['Atlântico Sul', [-12, -20]], ['Atlântico Sudoeste', [-37.5, -46]]])
    L.marker(at, { icon: L.divIcon({ className: 'mar-ocean', html: `<div>${name}</div>`, iconSize: [0, 0] }), interactive: false, keyboard: false }).addTo(map);

  // valor do ponto ao passar o mouse (no celular, ao tocar), como no globo
  const tip = L.tooltip({ direction: 'top', offset: [0, -10], className: 'mar-hover', opacity: 1 });
  let globalGrid = null;
  globalReady.then((gg) => (globalGrid = gg));
  const show = (e) => {
    const { lat, lng } = e.latlng;
    const inFocus = lat >= focus[0][0] && lat <= focus[1][0] && lng >= focus[0][1] && lng <= focus[1][1];
    const v = (inFocus ? valueAt(focusGrid, lat, lng) : null) ?? valueAt(globalGrid, lat, lng);
    if (v == null) return map.closeTooltip(tip);
    tip
      .setLatLng(e.latlng)
      .setContent(`<b class="${tone(v)}">${sgn(v)} °C</b> ${word(v)}<br><span>${coord(lat, 'N', 'S')} · ${coord(lng, 'L', 'O')}</span>`);
    if (!map.hasLayer(tip)) tip.addTo(map);
  };
  map.on('mousemove', show);
  map.on('click', show);
  map.on('mouseout', () => map.closeTooltip(tip));
  for (const s of data.segments) {
    const at = LABEL_AT[s.id];
    if (!at || s.anom == null) continue;
    L.marker(at, {
      icon: L.divIcon({ className: 'mar-label', html: `<div class="${tone(s.anom)}">${s.id === 'rn' ? 'RN' : ''}${s.id === 'rn' ? ' ' : ''}${sgn(s.anom)}°</div>`, iconSize: [0, 0] }),
    })
      .addTo(map)
      .on('click', () => document.getElementById(`mar-${s.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }
  // mostra a costa inteira e as duas regiões do índice do Atlântico
  map.fitBounds(innerWidth < 700 ? [[6, -58], [-40, -30]] : [[21, -64], [-40, -2]], { padding: [6, 6] });
  // não deixa afastar além do ponto em que a área toda aparece
  map.setMinZoom(Math.max(2, map.getBoundsZoom(VIEW, true)));
  touchFriendlyMap(map);
  new ResizeObserver(() => map.invalidateSize()).observe($('#marMap'));
}

function atlPanel(atl) {
  const el = $('#marAtl');
  if (!atl?.months?.length) return (el.innerHTML = '');
  const last = atl.months.at(-1);
  const g = atl.grad3;
  const [y, m] = atl.until.split('-').map(Number);
  let read;
  if (g >= 0.3)
    read = 'O Atlântico Norte está mais quente que o Sul. Isso costuma segurar a faixa de nuvens de chuva (a ZCIT) mais ao norte e reduzir a chuva da quadra chuvosa no norte do Nordeste (fevereiro a maio). Junto com o El Niño, aumenta o risco de seca.';
  else if (g <= -0.3)
    read = 'O Atlântico Sul está mais quente que o Norte. Isso favorece a faixa de nuvens de chuva (a ZCIT) mais ao sul, sobre o norte do Nordeste, e pode compensar parte do efeito seco do El Niño na quadra chuvosa (fevereiro a maio).';
  else
    read = 'Os dois lados estão parecidos: hoje o Atlântico não empurra a chuva do Nordeste para nenhum lado, e o El Niño é o fator principal. O que conta mais é como esse equilíbrio estará entre fevereiro e maio, na quadra chuvosa.';
  el.innerHTML = `
    <h3>O Atlântico e a chuva do Nordeste</h3>
    <p class="sub">A chuva do norte do Nordeste depende tanto do Pacífico (El Niño) quanto da diferença de temperatura entre o Atlântico Norte e o Sul.</p>
    <div class="mar-atl-row"><span>Atlântico Norte</span><b class="${tone(last.natl)}">${sgn(last.natl, 2)} °C</b></div>
    <div class="mar-atl-row"><span>Atlântico Sul</span><b class="${tone(last.satl)}">${sgn(last.satl, 2)} °C</b></div>
    <div class="mar-atl-row big"><span>Diferença norte − sul <small>(média de 3 meses)</small></span><b>${sgn(g, 2)} °C</b></div>
    <p class="mar-read">${read}</p>
    <p class="note">Anomalias mensais da NOAA (CPC) até ${monthPt(m - 1)}/${y}, no Atlântico Norte tropical (5–20°N) e no Atlântico Sul tropical (0–20°S), as regiões que a NOAA usa para esse índice. O índice de influência dos estados já desconta a parte da chuva explicada por essa diferença.</p>`;
}

function card(s) {
  const rows = [...s.compare.map((c) => [c.label, c.avg30]), ['Agora', s.avg30]];
  return `<article class="mar-card" id="mar-${s.id}">
    <div class="mar-head"><h3>${s.name}</h3></div>
    <div class="mar-now"><b>${s.sst == null ? '—' : `${num(s.sst)} °C`}</b><span class="chip ${tone(s.anom)}">${sgn(s.anom)} °C · ${word(s.anom)}</span></div>
    <table class="mar-cmp"><caption>Média dos últimos 30 dias, x o normal, nos mesmos dias de cada ano</caption>
      ${rows.map(([label, v]) => `<tr${label === 'Agora' ? ' class="now"' : ''}><td>${label}</td><td><i style="--w:${Math.min(100, Math.abs(v ?? 0) * 40)}%;--c:${v >= 0 ? '#ff7a3a' : '#5a8dff'}" class="${v >= 0 ? 'pos' : 'neg'}"></i></td><td>${v == null ? '—' : `${sgn(v, 2)} °C`}</td></tr>`).join('')}
    </table>
    <div class="mar-chart" id="marChart-${s.id}"></div>
  </article>`;
}

function chart(s) {
  const ln = (name, data, color, extra = {}) => ({ name, type: 'line', showSymbol: false, data, lineStyle: { width: 2, color, ...extra }, itemStyle: { color } });
  const pick = (y) => s.compare.find((c) => c.y === y);
  const last = s.compare.at(-1);
  const series = [ln('Agora', s.series, LINE.now, { width: 3 })];
  for (const [y, style] of [[2023, 'dashed'], [2015, 'dashed']]) if (pick(y)?.series.length) series.push(ln(String(y), pick(y).series, LINE[y], { type: style }));
  if (last && last.y !== 2023 && last.y !== 2015 && last.series.length) series.push(ln('Ano passado', last.series, '#7d8598', { type: 'dotted' }));
  makeChart($(`#marChart-${s.id}`)).setOption({
    grid: { left: 40, right: 10, top: 30, bottom: 22 },
    legend: { textStyle: { color: '#b6bccb', fontSize: 11 }, icon: 'roundRect', itemWidth: 12, itemHeight: 4, top: 0 },
    tooltip: { ...TOOLTIP, trigger: 'axis', valueFormatter: (v) => (v == null ? '—' : `${sgn(v, 2)} °C`) },
    xAxis: { type: 'time', ...AXIS, axisLabel: { ...AXIS.axisLabel, hideOverlap: true, formatter: (v) => { const d = new Date(v); return `${d.getUTCDate()} ${monthPt(d.getUTCMonth())}`; } } },
    yAxis: { type: 'value', ...AXIS, axisLabel: { ...AXIS.axisLabel, formatter: (v) => sgn(v) } },
    series: series.map((x, i) => (i === 0 ? { ...x, markLine: { silent: true, symbol: 'none', label: { show: false }, lineStyle: { color: '#3a3f4d', type: 'solid' }, data: [{ yAxis: 0 }] } } : x)),
  });
}

async function init() {
  let data;
  let atl = null;
  try {
    const res = await fetch('/api/mar', { cache: 'no-cache' });
    // servidor ainda coletando (logo depois de uma atualização do site): tenta de novo em 2 min, sem precisar recarregar
    if (res.status === 503) return void setTimeout(init, 120000);
    if (!res.ok) return;
    data = await res.json();
    atl = await fetch('/api/atlantic', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  } catch {
    return;
  }
  const sec = $('#mar');
  sec.classList.remove('hidden');
  $('#marDate').textContent = fmtDate(data.date);
  $('#marBar').style.background = colorbarCss();
  const rn = data.segments.find((s) => s.id === 'rn');
  if (rn) $('#marLead').innerHTML = `No litoral do Rio Grande do Norte a água está a <b>${num(rn.sst)} °C</b>, <b>${sgn(rn.anom)} °C</b> ${word(rn.anom)} para esta época.`;
  $('#marCards').innerHTML = data.segments.map(card).join('');
  atlPanel(atl);
  // o mapa e os gráficos só são montados quando a seção chega perto da tela
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      drawMap(data, atl);
      for (const s of data.segments) chart(s);
    },
    { rootMargin: '400px' },
  );
  io.observe(sec);
}

init();
