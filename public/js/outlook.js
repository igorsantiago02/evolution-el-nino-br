// "O que esperar": previsão oficial da NOAA (índice relativo, RONI), o que os El Niños passados fizeram
// depois deste mesmo ponto e o que o El Niño costuma causar no Brasil nos próximos trimestres.
// Nada aqui é projeção própria: a previsão é a do CPC/NOAA e o resto é histórico observado.
import { $, AXIS, TOOLTIP, EVENT_COLORS, HISTORIC, SEASONS, eventLabel, makeChart, signed } from './core.js';

const MONTHS3 = ['dez–fev', 'jan–mar', 'fev–abr', 'mar–mai', 'abr–jun', 'mai–jul', 'jun–ago', 'jul–set', 'ago–out', 'set–nov', 'out–dez', 'nov–jan'];
const idx = (s) => SEASONS.indexOf(s);
const pos = (r) => r.y * 12 + idx(r.s); // posição no tempo pelo mês central
const label = (r) => `${MONTHS3[idx(r.s)]}/${String(r.y).slice(2)}`;
// ano de início do evento em curso: até abr–jun ainda é o "ano seguinte" do evento que começou no ano anterior
const startYear = (r) => (idx(r.s) <= 4 ? r.y - 1 : r.y);
const pctTxt = (v) => (v >= 99.5 ? '~100%' : v < 0.5 ? '<1%' : `${Math.round(v)}%`);

// faixas da tabela do CPC agrupadas para leitura
const GROUPS = [
  { name: 'La Niña', color: '#4f8bff', pick: (p) => p[0] + p[1] + p[2] + p[3] },
  { name: 'Neutro', color: '#6b7388', pick: (p) => p[4] },
  { name: 'El Niño fraco', color: '#ffd9a0', pick: (p) => p[5] },
  { name: 'El Niño moderado', color: '#ffb04a', pick: (p) => p[6] },
  { name: 'El Niño forte', color: '#ff7a2a', pick: (p) => p[7] },
  { name: 'El Niño muito forte', color: '#d9301f', pick: (p) => p[8] },
];
const pNino = (p) => p[5] + p[6] + p[7] + p[8];
const pNina = (p) => p[0] + p[1] + p[2] + p[3];
const stateOf = (v) => (v >= 2 ? 'El Niño muito forte' : v >= 1.5 ? 'El Niño forte' : v >= 1 ? 'El Niño moderado' : v >= 0.5 ? 'El Niño fraco' : v > -0.5 ? 'neutro' : 'La Niña');

// o que o El Niño costuma causar por região em cada época (literatura: CPTEC/INPE, Grimm e outros); não é previsão
const BRAZIL = [
  { region: 'Sul', DJF: 'Chuva tende a ficar acima da média, com sinal mais fraco que na primavera.', MAM: 'O sinal de chuva acima da média volta a ganhar força no outono, com risco de enchentes (como em 1983, 1998 e 2024).' },
  { region: 'Nordeste', DJF: 'Pré-estação chuvosa do semiárido: sinal ainda fraco, tendendo a chuva abaixo da média no norte da região.', MAM: 'É a quadra chuvosa do semiárido e o período de maior risco: chuva abaixo da média, principalmente se o Atlântico não ajudar.' },
  { region: 'Norte', DJF: 'Chuva abaixo da média no norte e no leste da Amazônia (Roraima, Amapá, norte do Pará); em Roraima é a estação seca, com mais risco de fogo.', MAM: 'Chuva segue abaixo da média no norte e no leste da Amazônia; a cheia dos rios tende a ser menor.' },
  { region: 'Centro-Oeste', DJF: 'Temperaturas acima da média; na chuva não há sinal consistente.', MAM: 'Temperaturas acima da média; sinal fraco na chuva.' },
  { region: 'Sudeste', DJF: 'Temperaturas acima da média; é região de transição e a chuva não tem sinal consistente.', MAM: 'Sem sinal claro na chuva; temperaturas tendem a ficar acima da média.' },
];

function summary(seasons, lastObs) {
  const peak = seasons.filter((s) => s.pct).reduce((a, b) => (b.pct[3] > a.pct[3] ? b : a));
  const lastVeryStrong = seasons.filter((s) => s.prob[8] >= 50).at(-1);
  const lastNino = seasons.filter((s) => pNino(s.prob) >= 50).at(-1);
  const firstOut = seasons.find((s) => pNino(s.prob) < 50);
  const end = seasons.at(-1);
  const items = [
    `<b>Pico:</b> a previsão central tem o máximo em <b>${label(peak)}</b> (${signed(peak.pct[3])} °C no índice relativo; hoje está em ${signed(lastObs.v, 2)} °C, média de ${label(lastObs)}).`,
    lastVeryStrong ? `<b>Muito forte</b> (≥ +2,0 °C) é o cenário mais provável até <b>${label(lastVeryStrong)}</b> (${pctTxt(lastVeryStrong.prob[8])} de chance).` : null,
    lastNino ? `Continua sendo <b>El Niño</b>, cada vez mais fraco, pelo menos até <b>${label(lastNino)}</b> (${pctTxt(pNino(lastNino.prob))} de chance).` : null,
    firstOut ? `A partir de <b>${label(firstOut)}</b> o mais provável é o Pacífico voltar ao <b>neutro</b> (${pctTxt(firstOut.prob[4])} de chance).` : null,
    `Em <b>${label(end)}</b>: neutro ${pctTxt(end.prob[4])}, La Niña ${pctTxt(pNina(end.prob))}, El Niño ${pctTxt(pNino(end.prob))}.`,
  ];
  return items.filter(Boolean).map((t) => `<li>${t}</li>`).join('');
}

function fanChart(el, roni, seasons, events) {
  const last = roni.at(-1);
  const start = pos(last) - 14;
  const end = pos(seasons.at(-1));
  const cats = [];
  for (let k = start; k <= end; k++) cats.push({ y: Math.floor(k / 12), s: SEASONS[k % 12], k });
  const byPos = new Map(roni.map((r) => [pos(r), r.v]));
  const fc = new Map(seasons.filter((s) => s.pct).map((s) => [pos(s), s.pct]));
  const obs = cats.map((c) => byPos.get(c.k) ?? null);
  const q = (i) => cats.map((c) => (fc.has(c.k) ? fc.get(c.k)[i] : c.k === pos(last) ? last.v : null));
  const band = (name, lo, hi, color) => [
    { name: `${name}-base`, type: 'line', stack: name, data: q(lo), lineStyle: { opacity: 0 }, symbol: 'none', silent: true, tooltip: { show: false } },
    { name, type: 'line', stack: name, data: q(hi).map((v, i) => (v == null ? null : +(v - q(lo)[i]).toFixed(2))), lineStyle: { opacity: 0 }, symbol: 'none', areaStyle: { color }, silent: true, tooltip: { show: false } },
  ];
  // El Niños passados no mesmo ponto do calendário (mesmo índice)
  const analogs = events.map((y0) => {
    const shift = (startYear(last) - y0) * 12; // alinha o ano de início do evento com o do atual
    return { name: eventLabel(y0), type: 'line', showSymbol: false, data: cats.map((c) => byPos.get(c.k - shift) ?? null), lineStyle: { width: 1.6, color: EVENT_COLORS[y0], type: 'dotted' }, itemStyle: { color: EVENT_COLORS[y0] } };
  });
  makeChart(el).setOption({
    grid: { left: 44, right: 58, top: 36, bottom: 28 },
    legend: { data: ['Observado', 'Previsão central (NOAA)', ...events.map(eventLabel)], textStyle: { color: '#b6bccb', fontSize: 11.5 }, icon: 'roundRect', itemWidth: 14, itemHeight: 4, top: 0 },
    tooltip: {
      ...TOOLTIP,
      trigger: 'axis',
      formatter: (ps) => {
        const c = cats[ps[0].dataIndex];
        const f = fc.get(c.k);
        const rows = ps.filter((p) => p.value != null && !p.seriesName.includes('faixa')).map((p) => `${p.marker} ${p.seriesName}: <b>${signed(p.value, 2)} °C</b>`);
        if (f) rows.push(`<span style="color:#b6bccb">faixa provável (50%): ${signed(f[2], 2)} a ${signed(f[4], 2)} °C · quase certa (90%): ${signed(f[0], 2)} a ${signed(f[6], 2)} °C</span>`);
        return `<b>${label(c)}</b><br>${rows.join('<br>')}`;
      },
    },
    xAxis: { type: 'category', data: cats.map(label), ...AXIS, axisLabel: { ...AXIS.axisLabel, interval: 2 } },
    yAxis: { type: 'value', ...AXIS, name: '°C', nameTextStyle: { color: '#7d8598' } },
    series: [
      ...band('faixa 90%', 0, 6, 'rgba(255,138,31,0.14)'),
      ...band('faixa 50%', 2, 4, 'rgba(255,138,31,0.28)'),
      ...analogs,
      { name: 'Observado', type: 'line', data: obs, showSymbol: false, lineStyle: { width: 3.5, color: '#ff5a36' }, itemStyle: { color: '#ff5a36' }, z: 10,
        markLine: { silent: true, symbol: 'none', lineStyle: { color: '#7d8598', type: 'dashed' }, label: { color: '#7d8598', fontSize: 11 }, data: [{ yAxis: 0.5, label: { formatter: 'El Niño' } }, { yAxis: -0.5, label: { formatter: 'La Niña' } }] } },
      { name: 'Previsão central (NOAA)', type: 'line', data: q(3), connectNulls: true, showSymbol: true, symbolSize: 5, lineStyle: { width: 3, color: '#ffd23a', type: 'dashed' }, itemStyle: { color: '#ffd23a' }, z: 9 },
    ],
  });
}

function probChart(el, seasons) {
  makeChart(el).setOption({
    grid: { left: 40, right: 12, top: 46, bottom: 28 },
    legend: { textStyle: { color: '#b6bccb', fontSize: 11.5 }, icon: 'roundRect', itemWidth: 12, itemHeight: 10, top: 0 },
    tooltip: { ...TOOLTIP, trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps) => `<b>${ps[0].name}</b><br>${ps.filter((p) => p.value >= 0.5).reverse().map((p) => `${p.marker} ${p.seriesName}: <b>${pctTxt(p.value)}</b>`).join('<br>')}` },
    xAxis: { type: 'category', data: seasons.map(label), ...AXIS },
    yAxis: { type: 'value', max: 100, ...AXIS, axisLabel: { ...AXIS.axisLabel, formatter: '{value}%' } },
    series: GROUPS.map((g) => ({ name: g.name, type: 'bar', stack: 'p', barWidth: '62%', data: seasons.map((s) => g.pick(s.prob)), itemStyle: { color: g.color } })),
  });
}

function analogTable(roni, events) {
  const last = roni.at(-1);
  const at = (y, s) => roni.find((r) => r.y === y && r.s === s)?.v ?? null;
  const rows = events.map((y0) => {
    const y = y0 + (last.y - startYear(last)); // mesmo ponto do calendário dentro do evento
    const same = at(y, last.s);
    // trajetória do evento a partir do mesmo ponto
    const from = roni.findIndex((r) => r.y === y && r.s === last.s);
    const after = roni.slice(from, from + 22);
    const peak = after.reduce((a, b) => (b.v > a.v ? b : a));
    const endI = after.findIndex((r, i) => i > 0 && r.v < 0.5);
    const end = endI > 0 ? after[endI] : null;
    const year = after[12] ?? null; // mesmo trimestre do ano seguinte
    return `<tr><td><span class="sw" style="background:${EVENT_COLORS[y0]}"></span><b>${eventLabel(y0)}</b></td>
      <td>${same == null ? '—' : `${signed(same, 2)} °C`}</td>
      <td><b>${signed(peak.v, 2)} °C</b> em ${MONTHS3[idx(peak.s)]}/${String(peak.y).slice(2)}</td>
      <td>${end ? `${MONTHS3[idx(end.s)]}/${String(end.y).slice(2)} <span style="color:#7d8598">(${endI} meses depois)</span>` : '—'}</td>
      <td>${year ? `${signed(year.v, 2)} °C · <b>${stateOf(year.v)}</b>` : '—'}</td></tr>`;
  });
  return `<thead><tr><th>Evento</th><th>Neste mesmo ponto (${MONTHS3[idx(last.s)]})</th><th>Pico</th><th>Deixou de ser El Niño em</th><th>Um ano depois</th></tr></thead>
    <tbody><tr class="current"><td><span class="sw" style="background:${EVENT_COLORS.current}"></span><b>${eventLabel(startYear(last))} (atual)</b></td><td><b>${signed(last.v, 2)} °C</b></td><td colspan="3" style="color:#7d8598">em andamento: veja a previsão acima</td></tr>${rows.join('')}</tbody>`;
}

function brazilCards(seasons) {
  const cols = ['DJF', 'MAM'].map((s) => seasons.find((x) => x.s === s)).filter((s) => s && pNino(s.prob) >= 50);
  if (!cols.length) return '';
  return `<h3 style="margin:22px 0 4px">E no Brasil? O que o El Niño costuma causar</h3>
    <p class="sub" style="margin-bottom:10px">Padrão histórico de anos de El Niño, não uma previsão do tempo. Vale enquanto o El Niño durar: ${cols.map((s) => `${label(s)} (${pctTxt(pNino(s.prob))} de chance de El Niño)`).join(' e ')}.</p>
    <div class="exp-grid">${BRAZIL.map((b) => `<article class="exp-card"><h4>${b.region}</h4>${cols.map((s) => `<p><b>${MONTHS3[idx(s.s)]}:</b> ${b[s.s]}</p>`).join('')}</article>`).join('')}</div>
    <p class="note">Outros fatores também pesam, principalmente a temperatura do Atlântico tropical (no Nordeste) e bloqueios atmosféricos (no Sul e no Sudeste). Um El Niño forte aumenta a chance desses padrões, mas não garante que aconteçam.</p>`;
}

async function init() {
  let outlook, roni;
  try {
    const [a, b] = await Promise.all([fetch('/api/enso-outlook', { cache: 'no-cache' }), fetch('/api/roni', { cache: 'no-cache' })]);
    if (!a.ok || !b.ok) return;
    outlook = await a.json();
    roni = await b.json();
  } catch {
    return;
  }
  const seasons = outlook.seasons || [];
  if (seasons.length < 3 || roni.length < 100) return;
  const last = roni.at(-1);
  const events = HISTORIC.filter((y) => y !== startYear(last));
  $('#expSummary').innerHTML = summary(seasons, last);
  $('#expTable').innerHTML = analogTable(roni, events);
  $('#expBrazil').innerHTML = brazilCards(seasons);
  $('#previsao').classList.remove('hidden');
  fanChart($('#chExpFan'), roni, seasons, events);
  probChart($('#chExpProb'), seasons);
  const nav = $('#siteNav');
  if (nav && !nav.querySelector('a[href="#previsao"]')) nav.querySelector('a[href="#brasil"]')?.before(Object.assign(document.createElement('a'), { href: '#previsao', textContent: 'O que esperar' }));
}

init();
