// "Rios do Norte e do Nordeste": nível atual de cada rio x o mesmo período de 2023 (seca recorde na Amazônia) e do ano passado.
// A seção só aparece quando o servidor já tem dados da ANA (precisa do login no painel do Render).
import { $, AXIS, TOOLTIP, fmtDate, makeChart, monthPt } from './core.js';

const m = (cm) => (cm == null ? null : cm / 100); // a ANA mede a cota em centímetros
const fmtM = (cm) => (cm == null ? '—' : `${(cm / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m`);
const diffM = (cm) => `${cm > 0 ? '+' : cm < 0 ? '−' : ''}${Math.abs(cm / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m`;
const valueOn = (series, day) => series.find(([d]) => d === day)?.[1] ?? null;
// a ANA cadastra nomes em maiúsculas: "RIO SOLIMÕES-AMAZONAS" → "Rio Solimões-Amazonas"
const SMALL = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
const title = (s) => String(s).toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m0, sep, ch) => sep + ch.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E)\b/g, (w) => (SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w));
// leitura isolada muito fora dos vizinhos (sensor com defeito) sai do gráfico: mais de 1 m de diferença para os dois lados
function clean(series) {
  return series.filter(([, v], i) => {
    const a = series[i - 1]?.[1];
    const b = series[i + 1]?.[1];
    return a == null || b == null || !(Math.abs(v - a) > 100 && Math.abs(v - b) > 100);
  });
}

function card(st, i) {
  const last = st.last;
  const week = st.series.length > 7 ? st.series.at(-8)?.[1] : null;
  const ref23 = last ? valueOn(st.y2023, last.day) : null;
  const name = st.ana?.rio && st.ana?.municipio ? `${title(st.ana.rio)} em ${title(st.ana.municipio)}` : st.label;
  const stale = last && Date.now() - Date.parse(`${last.day}T12:00:00Z`) > 4 * 86400000 ? ' · <span style="color:#ffd23a">última leitura antiga</span>' : '';
  const vs23 =
    ref23 == null || !last
      ? ''
      : `<div class="rio-vs ${last.value < ref23 ? 'low' : 'high'}">${diffM(last.value - ref23)} em relação ao mesmo dia de 2023 ${last.value < ref23 ? '(mais baixo que na seca recorde)' : ''}</div>`;
  const refLast = last ? valueOn(st.lastYear, last.day) : null;
  const vsLast = refLast == null || !last ? '' : `<div class="rio-vs2">${diffM(last.value - refLast)} em relação ao mesmo dia do ano passado</div>`;
  return `<article class="rio-card">
    <div class="rio-head"><h3>${name}</h3><span>${st.region}${st.ana?.uf ? ` · ${st.ana.uf}` : ''}</span></div>
    <div class="rio-now"><b>${fmtM(last?.value)}</b><span>${last ? `em ${fmtDate(last.day)}` : 'sem leitura recente'}${week != null && last ? ` · ${diffM(last.value - week)} em 7 dias` : ''}${stale}</span></div>
    ${vs23}${vsLast}
    <div class="rio-chart" id="rioChart${i}"></div>
  </article>`;
}

function chart(el, st) {
  const line = (name, data, color, extra = {}) => ({ name, type: 'line', showSymbol: false, data: data.map(([d, v]) => [d, m(v)]), lineStyle: { width: 2, color, ...extra }, itemStyle: { color } });
  makeChart(el).setOption({
    grid: { left: 42, right: 10, top: 26, bottom: 22 },
    legend: { textStyle: { color: '#b6bccb', fontSize: 11 }, icon: 'roundRect', itemWidth: 12, itemHeight: 4, top: 0 },
    tooltip: { ...TOOLTIP, trigger: 'axis', valueFormatter: (v) => (v == null ? '—' : `${v.toFixed(2).replace('.', ',')} m`) },
    xAxis: { type: 'time', ...AXIS, axisLabel: { ...AXIS.axisLabel, hideOverlap: true, formatter: (v) => { const d = new Date(v); return `${d.getUTCDate()} ${monthPt(d.getUTCMonth())}`; } } },
    yAxis: { type: 'value', scale: true, ...AXIS, name: 'm', nameTextStyle: { color: '#7d8598' } },
    series: [line('Agora', clean(st.series), '#ff8a1f', { width: 3 }), line('2023 (seca recorde)', clean(st.y2023), '#ff5a7a', { type: 'dashed' }), line('Ano passado', clean(st.lastYear), '#7d8598', { type: 'dotted' })],
  });
}

async function init() {
  let data;
  try {
    const res = await fetch('/api/rios', { cache: 'no-cache' });
    if (!res.ok) return; // ainda sem login/dados: a seção fica escondida
    data = await res.json();
  } catch {
    return;
  }
  const stations = (data.stations || []).filter((s) => s.last);
  if (!stations.length) return;
  const section = $('#rios');
  $('#rioCards').innerHTML = stations.map(card).join('');
  section.classList.remove('hidden');
  stations.forEach((st, i) => chart($(`#rioChart${i}`), st));
  // link no menu
  const nav = $('#siteNav');
  if (nav && !nav.querySelector('a[href="#rios"]')) {
    const a = Object.assign(document.createElement('a'), { href: '#rios', textContent: 'Rios' });
    nav.querySelector('a[href="#satelite"]')?.before(a) ?? nav.append(a);
  }
}

init();
