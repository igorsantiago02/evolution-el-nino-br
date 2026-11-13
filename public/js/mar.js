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
const LABEL_AT = { norte: [2.5, -47.5], cema: [-1.6, -41.5], rn: [-4.4, -35.4], leste: [-11.5, -35.6], sudeste: [-24.3, -43], sul: [-31, -48.5] };
const LINE = { now: '#ff8a1f', 2023: '#ff5a7a', 2015: '#3fc38f', 2024: '#b38cff' };

// RGB de cada décimo de grau (mesma paleta do globo)
const RGB = new Map();
const rgbOf = (t) => {
  if (!RGB.has(t)) RGB.set(t, colorFor(t / 10).match(/\d+/g).map(Number));
  return RGB.get(t);
};

/** Desenha a grade lat/lon reprojetada para Mercator (o mapa do Leaflet é Mercator). */
function overlay(map, grid) {
  const raw = Uint8Array.from(atob(grid.data), (c) => c.charCodeAt(0));
  const data = new Int8Array(raw.buffer);
  const half = Math.abs(grid.dlat) / 2;
  const north = grid.lat0 + half;
  const south = grid.lat0 + grid.dlat * (grid.h - 1) - half;
  const west = grid.lon0 - grid.dlon / 2;
  const east = grid.lon0 + grid.dlon * (grid.w - 1) + grid.dlon / 2;
  const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const H = grid.h * 3;
  const W = grid.w;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(W, H);
  const yN = merc(north);
  const yS = merc(south);
  for (let y = 0; y < H; y++) {
    const my = yN - ((y + 0.5) / H) * (yN - yS);
    const lat = (Math.atan(Math.exp(my)) * 360) / Math.PI - 90;
    const r = Math.round((lat - grid.lat0) / grid.dlat);
    if (r < 0 || r >= grid.h) continue;
    for (let x = 0; x < W; x++) {
      const v = data[r * grid.w + x];
      if (v === grid.nodata) continue;
      const [cr, cg, cb] = rgbOf(v);
      const k = (y * W + x) * 4;
      img.data[k] = cr;
      img.data[k + 1] = cg;
      img.data[k + 2] = cb;
      img.data[k + 3] = 235;
    }
  }
  ctx.putImageData(img, 0, 0);
  L.imageOverlay(cv.toDataURL(), [[south, west], [north, east]], { className: 'mar-overlay' }).addTo(map);
}

function drawMap(data, atl) {
  const map = L.map('marMap', { zoomSnap: 0.25, minZoom: 2, maxZoom: 8, scrollWheelZoom: false, attributionControl: true });
  L.tileLayer(`${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, { attribution: 'Mapa base: Esri · Temperatura do mar: NOAA Coral Reef Watch', maxNativeZoom: 16 }).addTo(map);
  overlay(map, data.map);
  map.createPane('labels');
  map.getPane('labels').style.zIndex = 450;
  L.tileLayer(`${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`, { pane: 'labels', opacity: 0.7, maxNativeZoom: 16 }).addTo(map);
  // regiões do índice do Atlântico (NOAA CPC): norte 5–20°N, 60–30°W; sul 0–20°S, 30°W–10°E
  const box = (b, name, v) =>
    L.rectangle(b, { color: '#e8ecf4', weight: 1.2, dashArray: '5 5', fill: false, interactive: innerWidth < 700 })
      .addTo(map)
      // no celular as caixas ficam meio fora da tela: o nome aparece só ao tocar
      .bindTooltip(`${name}${v == null ? '' : ` · ${sgn(v)} °C`}`, { permanent: innerWidth >= 700, direction: 'center', className: 'mar-box-tip' });
  const last = atl?.months?.at(-1);
  box([[5, -60], [20, -30]], 'Atlântico Norte', last?.natl);
  box([[-20, -30], [0, 0]], 'Atlântico Sul', last?.satl);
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
  map.fitBounds(innerWidth < 700 ? [[6, -56], [-35, -30]] : [[21, -62], [-35, -2]], { padding: [6, 6] });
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
    <p class="note">Anomalias mensais da NOAA (CPC) até ${monthPt(m - 1)}/${y}, nas regiões tracejadas no mapa. O índice de influência dos estados já desconta a parte da chuva explicada por essa diferença.</p>`;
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
