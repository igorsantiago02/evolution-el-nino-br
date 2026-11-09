// Gráficos de evolução e de comparação entre eventos (ECharts).
import { $, $$, AXIS, EVENT_COLORS, HISTORIC, SEASONS, TOOLTIP, eventLabel, fmtDate, intensityBands, level, makeChart, monthPt, seasonIndex, signed } from './core.js';

const REGION_COLORS = { n12: '#3987e5', n3: '#d95926', n34: '#199e70', n4: '#c98500' };
const REGION_NAMES = { n12: 'Niño 1+2', n3: 'Niño 3', n34: 'Niño 3.4', n4: 'Niño 4' };
const LEGEND = { textStyle: { color: '#b6bccb', fontSize: 12 }, icon: 'roundRect', itemWidth: 12, itemHeight: 4, top: 0 };
const GRID = { left: 44, right: 16, top: 34, bottom: 28 };

const tipDate = (iso) => fmtDate(iso);

export function renderDaily(daily, weekly) {
  const chart = makeChart($('#chDaily'));
  const dates = Object.keys(daily).sort();
  const latest = dates.at(-1);
  if (!latest) return;
  const from = new Date(`${latest}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 120);
  const fromIso = from.toISOString().slice(0, 10);
  const recent = dates.filter((d) => d >= fromIso && daily[d].n34 != null);
  const final = recent.filter((d) => !daily[d].prelim);
  // trecho preliminar começa no último dia definitivo para a linha não ficar interrompida
  const prelim = recent.filter((d) => daily[d].prelim);
  const prelimData = prelim.length ? [final.at(-1), ...prelim].filter(Boolean).map((d) => [d, daily[d].n34]) : [];
  const official = weekly.filter((w) => w.d >= fromIso);
  const endLabel = { show: true, color: '#eef0f4', fontWeight: 700, formatter: (p) => `${signed(p.value[1])}°` };
  chart.setOption({
    grid: { ...GRID, right: 70 },
    legend: { ...LEGEND, data: ['Niño 3.4 diário (CRW)', 'Preliminar', 'Oficial semanal (CPC)'] },
    tooltip: {
      ...TOOLTIP,
      trigger: 'axis',
      axisPointer: { type: 'line', lineStyle: { color: '#7d8598' } },
      formatter: (ps) => {
        const d = new Date(ps[0].value[0]).toISOString().slice(0, 10);
        // no dia de emenda as duas séries têm o mesmo ponto: mostra só uma
        const rows = ps.filter((p, i) => !(p.seriesName === 'Preliminar' && ps.some((q, j) => j !== i && q.seriesName === 'Niño 3.4 diário (CRW)')));
        return `<b>${tipDate(d)}</b><br>${rows.map((p) => `${p.marker} ${p.seriesName}: <b>${signed(p.value[1], 2)} °C</b>`).join('<br>')}<br><span style="color:#7d8598">${level(ps[0].value[1]).label}${daily[d]?.prelim ? ' · preliminar, ainda não publicado na base oficial' : ''}</span>`;
      },
    },
    xAxis: { type: 'time', ...AXIS, splitLine: { show: false }, axisLabel: { ...AXIS.axisLabel, formatter: (v) => { const d = new Date(v); return `${d.getUTCDate()} ${monthPt(d.getUTCMonth())}`; } } },
    yAxis: { type: 'value', ...AXIS, name: '°C', nameTextStyle: { color: '#7d8598' }, axisLabel: { ...AXIS.axisLabel, formatter: (v) => signed(v) } },
    series: [
      {
        name: 'Niño 3.4 diário (CRW)',
        type: 'line',
        showSymbol: false,
        lineStyle: { width: 2, color: '#ff8a1f' },
        itemStyle: { color: '#ff8a1f' },
        areaStyle: { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: 'rgba(255,138,31,0.35)' }, { offset: 1, color: 'rgba(255,138,31,0)' }]) },
        data: final.map((d) => [d, daily[d].n34]),
        markArea: intensityBands(),
        endLabel: prelimData.length ? undefined : endLabel,
      },
      {
        name: 'Preliminar',
        type: 'line',
        showSymbol: false,
        lineStyle: { width: 2, type: 'dotted', color: '#ffd23a' },
        itemStyle: { color: '#ffd23a' },
        data: prelimData,
        endLabel,
      },
      {
        name: 'Oficial semanal (CPC)',
        type: 'line',
        symbol: 'circle',
        symbolSize: 8,
        lineStyle: { width: 2, type: 'dashed', color: '#eef0f4' },
        itemStyle: { color: '#eef0f4', borderColor: '#131722', borderWidth: 2 },
        data: official.map((w) => [w.d, w.n34]),
      },
    ],
  });
}

export function renderRegions(weekly) {
  const chart = makeChart($('#chRegions'));
  const last = weekly.at(-1)?.d;
  const from = `${Number(last.slice(0, 4)) - 1}-01-01`;
  const rows = weekly.filter((w) => w.d >= from);
  chart.setOption({
    grid: { ...GRID, right: 70 },
    legend: { ...LEGEND },
    tooltip: {
      ...TOOLTIP,
      trigger: 'axis',
      formatter: (ps) => `<b>Semana de ${tipDate(new Date(ps[0].value[0]).toISOString().slice(0, 10))}</b><br>${ps.map((p) => `${p.marker} ${p.seriesName}: <b>${signed(p.value[1])} °C</b>`).join('<br>')}`,
    },
    xAxis: { type: 'time', ...AXIS, splitLine: { show: false }, axisLabel: { ...AXIS.axisLabel, formatter: (v) => { const d = new Date(v); return `${monthPt(d.getUTCMonth())}/${String(d.getUTCFullYear()).slice(2)}`; } } },
    yAxis: { type: 'value', ...AXIS, axisLabel: { ...AXIS.axisLabel, formatter: (v) => signed(v) } },
    series: Object.keys(REGION_NAMES).map((k) => ({
      name: REGION_NAMES[k],
      type: 'line',
      showSymbol: false,
      lineStyle: { width: k === 'n34' ? 3 : 2, color: REGION_COLORS[k] },
      itemStyle: { color: REGION_COLORS[k] },
      emphasis: { focus: 'series' },
      data: rows.map((w) => [w.d, w[k]]),
      endLabel: { show: true, color: '#b6bccb', fontSize: 11, formatter: (p) => `${p.seriesName.replace('Niño ', '')} ${signed(p.value[1])}` },
      markLine: k === 'n34' ? { silent: true, symbol: 'none', lineStyle: { color: '#7d8598', type: 'dashed' }, label: { color: '#7d8598', formatter: 'limiar El Niño' }, data: [{ yAxis: 0.5 }] } : undefined,
    })),
  });
}

export function renderOniHistory(oni) {
  const chart = makeChart($('#chOni'));
  const labels = oni.map((r) => `${r.s} ${r.y}`);
  const colorOf = (v) => (v >= 0.5 ? (v >= 1.5 ? '#ff5a36' : '#d95926') : v <= -0.5 ? (v <= -1.5 ? '#4f8bff' : '#3266c8') : '#4a5164');
  const start = Math.max(0, oni.findIndex((r) => r.y === 1980));
  chart.setOption({
    grid: { left: 44, right: 16, top: 16, bottom: 70 },
    tooltip: {
      ...TOOLTIP,
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (ps) => `<b>${ps[0].name}</b><br>ONI: <b>${signed(ps[0].value, 2)} °C</b><br><span style="color:#7d8598">${level(ps[0].value).label}</span>`,
    },
    xAxis: { type: 'category', data: labels, ...AXIS, axisLabel: { ...AXIS.axisLabel, formatter: (v) => v.split(' ')[1], interval: 'auto' } },
    yAxis: { type: 'value', ...AXIS, axisLabel: { ...AXIS.axisLabel, formatter: (v) => signed(v) } },
    dataZoom: [
      { type: 'inside', startValue: start },
      { type: 'slider', startValue: start, height: 22, bottom: 12, borderColor: '#262c3b', backgroundColor: '#0d1018', fillerColor: 'rgba(255,138,31,0.12)', dataBackground: { lineStyle: { color: '#4a5164' }, areaStyle: { color: '#262c3b' } }, textStyle: { color: '#7d8598' }, handleStyle: { color: '#ff8a1f' } },
    ],
    series: [
      {
        type: 'bar',
        barCategoryGap: '8%',
        data: oni.map((r) => ({ value: r.v, itemStyle: { color: colorOf(r.v), borderRadius: r.v >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3] } })),
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: { color: '#7d8598', type: 'dashed' },
          label: { color: '#7d8598', fontSize: 10.5 },
          data: [{ yAxis: 0.5, label: { formatter: 'El Niño' } }, { yAxis: -0.5, label: { formatter: 'La Niña' } }, { yAxis: 2, label: { formatter: 'muito forte' } }],
        },
      },
    ],
  });
}

// ------------------------------- comparativo -------------------------------

function oniByEvent(oni, y0) {
  const out = new Array(24).fill(null);
  for (const r of oni) {
    const k = (r.y - y0) * 12 + seasonIndex(r.s);
    if (k >= 0 && k < 24) out[k] = r.v;
  }
  return out;
}

export function renderComparison(oni, weekly, currentY0, events) {
  const list = [currentY0, ...HISTORIC.filter((y) => y !== currentY0)];
  const name = (y) => (y === currentY0 ? `${eventLabel(y)} (atual)` : eventLabel(y));
  const color = (y) => (y === currentY0 ? EVENT_COLORS.current : EVENT_COLORS[y]);
  const selected = Object.fromEntries(list.map((y) => [name(y), true]));

  // botões de eventos
  const seg = $('#cmpEvents');
  seg.innerHTML = list.map((y) => `<button type="button" class="on" data-y="${y}"><span class="sw" style="background:${color(y)}"></span>${name(y)}</button>`).join('');

  // ONI alinhado
  const chA = makeChart($('#chCmpOni'));
  const xLabels = Array.from({ length: 24 }, (_, i) => `${SEASONS[i % 12]}${i < 12 ? '' : ' +1'}`);
  chA.setOption({
    grid: { ...GRID, right: 92 },
    legend: { show: false, selected },
    tooltip: {
      ...TOOLTIP,
      trigger: 'axis',
      formatter: (ps) => {
        const i = ps[0].dataIndex;
        const head = `<b>${SEASONS[i % 12]} do ${i < 12 ? 'ano de início' : 'ano seguinte'}</b>`;
        return `${head}<br>${ps.filter((p) => p.value != null).sort((a, b) => b.value - a.value).map((p) => `${p.marker} ${p.seriesName}: <b>${signed(p.value)} °C</b>`).join('<br>')}`;
      },
    },
    xAxis: { type: 'category', data: xLabels, ...AXIS, axisLabel: { ...AXIS.axisLabel, interval: 2 } },
    yAxis: { type: 'value', ...AXIS, axisLabel: { ...AXIS.axisLabel, formatter: (v) => signed(v) } },
    series: list.map((y) => ({
      name: name(y),
      type: 'line',
      smooth: 0.25,
      showSymbol: y === currentY0,
      symbolSize: 8,
      connectNulls: false,
      lineStyle: { width: y === currentY0 ? 3.5 : 2, color: color(y) },
      itemStyle: { color: color(y), borderColor: '#131722', borderWidth: 2 },
      emphasis: { focus: 'series' },
      z: y === currentY0 ? 10 : 2,
      data: oniByEvent(oni, y),
      endLabel: { show: true, color: color(y), fontWeight: 700, fontSize: 11.5, formatter: () => eventLabel(y) },
      labelLayout: { moveOverlap: 'shiftY' }, // eventos que terminam no mesmo valor não sobrepõem os rótulos
      markArea: y === currentY0 ? intensityBands() : undefined,
    })),
  });

  // Niño 3.4 semanal alinhado (dias desde 1º de janeiro do ano de início)
  const chB = makeChart($('#chCmpWeekly'));
  const weeklyList = list.filter((y) => y >= 1990);
  const DAY = 86400000;
  chB.setOption({
    grid: { ...GRID, right: 92 },
    legend: { show: false, selected },
    tooltip: {
      ...TOOLTIP,
      trigger: 'axis',
      formatter: (ps) => {
        const off = ps[0].value[0];
        const d = new Date(Date.UTC(2001, 0, 1) + off * DAY);
        return `<b>~${d.getUTCDate()} ${monthPt(d.getUTCMonth())} ${off >= 365 ? '(ano seguinte)' : '(ano de início)'}</b><br>${ps.sort((a, b) => b.value[1] - a.value[1]).map((p) => `${p.marker} ${p.seriesName}: <b>${signed(p.value[1])} °C</b>`).join('<br>')}`;
      },
    },
    xAxis: {
      type: 'value', min: 0, max: 545, interval: 61, ...AXIS, splitLine: { show: false },
      axisLabel: { ...AXIS.axisLabel, formatter: (v) => { const d = new Date(Date.UTC(2001, 0, 1) + v * DAY); return `${monthPt(d.getUTCMonth())}${v >= 365 ? ' +1' : ''}`; } },
    },
    yAxis: { type: 'value', ...AXIS, axisLabel: { ...AXIS.axisLabel, formatter: (v) => signed(v) } },
    series: weeklyList.map((y) => ({
      name: name(y),
      type: 'line',
      showSymbol: false,
      lineStyle: { width: y === currentY0 ? 3.5 : 2, color: color(y) },
      itemStyle: { color: color(y) },
      emphasis: { focus: 'series' },
      z: y === currentY0 ? 10 : 2,
      data: weekly
        .filter((w) => w.d >= `${y}-01-01` && w.d <= `${y + 1}-06-30`)
        .map((w) => [Math.round((Date.parse(w.d) - Date.UTC(y, 0, 1)) / DAY), w.n34]),
      endLabel: { show: true, color: color(y), fontWeight: 700, fontSize: 11.5, formatter: () => eventLabel(y) },
      labelLayout: { moveOverlap: 'shiftY' },
      markLine: y === currentY0 ? { silent: true, symbol: 'none', lineStyle: { color: '#7d8598', type: 'dashed' }, label: { color: '#7d8598', formatter: 'limiar' }, data: [{ yAxis: 0.5 }] } : undefined,
    })),
  });

  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    b.classList.toggle('on');
    const n = name(Number(b.dataset.y));
    for (const ch of [chA, chB]) ch.dispatchAction({ type: b.classList.contains('on') ? 'legendSelect' : 'legendUnSelect', name: n });
  });

  // placar
  const last = oni.at(-1);
  const curK = (last.y - currentY0) * 12 + seasonIndex(last.s);
  const rows = list.map((y) => {
    // o El Niño de 2015–16 começou em SON 2014 pelo ONI: vale o evento que começa no ano ou que passa por ele
    const ev = events.find((e) => e.y0 === y) ?? events.find((e) => e.start.y <= y && e.end.y >= y);
    const series = oniByEvent(oni, y);
    const same = series[curK];
    return { y, ev, same };
  });
  const cur = rows[0];
  $('#cmpTable').innerHTML = `
    <thead><tr><th>Evento</th><th>Início</th><th>Pico (ONI)</th><th>Duração</th><th>No mesmo ponto (${last.s}${curK >= 12 ? ' +1' : ''})</th><th>Diferença p/ atual</th></tr></thead>
    <tbody>${rows
      .map(({ y, ev, same }) => {
        const lv = ev ? level(ev.peak.v) : null;
        const diff = y === currentY0 || same == null || cur.same == null ? '—' : `${signed(cur.same - same)} °C ${cur.same > same ? '<span style="color:#ff9b7a">(atual mais quente)</span>' : '<span style="color:#8fb5ff">(atual mais frio)</span>'}`;
        return `<tr class="${y === currentY0 ? 'current' : ''}">
          <td><span class="sw" style="background:${color(y)}"></span><b>${name(y)}</b></td>
          <td>${ev ? `${ev.start.s} ${ev.start.y}` : '—'}</td>
          <td>${ev ? `<b>${signed(ev.peak.v)} °C</b> em ${ev.peak.s} ${ev.peak.y} <span class="pill" style="background:${lv.color}">${lv.label}</span>${ev.ongoing ? ' <span style="color:#7d8598">(até agora)</span>' : ''}` : '—'}</td>
          <td>${ev ? `${ev.len} trimestres${ev.ongoing ? ' e contando' : ''}` : '—'}</td>
          <td>${same == null ? '—' : `${signed(same)} °C`}</td>
          <td>${diff}</td></tr>`;
      })
      .join('')}</tbody>`;
}
