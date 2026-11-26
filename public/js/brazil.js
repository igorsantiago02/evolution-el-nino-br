// Mapa dos estados do Brasil: influência do El Niño, chuva e temperatura observadas x normal.
import { $, $$, AXIS, TOOLTIP, api, fmtDate, fmt1, makeChart, monthPt, signed, touchFriendlyMap } from './core.js';

export const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas';
// aquecimento de fundo já esperado em relação à climatologia de cada fonte (tendência de ~0,2 °C por década)
// NASA POWER compara com 1991–2020; SAMeT/CPTEC com 2000–2023, que já é mais quente
const WARMING_BASELINE = { power: 0.4, samet: 0.2 };

const CATS = [
  { key: 'strong', min: 65, label: 'Influência forte', color: '#ff6a2a' },
  { key: 'moderate', min: 40, label: 'Influência moderada', color: '#c4581f' },
  { key: 'early', min: 20, label: 'Sinais iniciais', color: '#7a4a1a' },
  { key: 'none', min: -1e9, label: 'Sem sinal claro', color: '#2e3442' },
];
const OPPOSITE = { key: 'opposite', label: 'Padrão oposto ao El Niño', color: '#35558f' };
// estado cujo efeito do El Niño é principalmente na chuva, mas que está na época seca: ainda não dá para ver o sinal
const OFFSEASON = { key: 'offseason', label: 'Fora da época de influência', color: '#4b5068' };
const noScore = (m) => m.cat === OPPOSITE || m.cat === OFFSEASON;

// Sensibilidade medida: correlação 1981–2025 entre o ONI e a chuva/temperatura de cada estado, por trimestre
// (public/ref/sensibilidade.json). O efeito do El Niño muda com a época do ano, então o peso da chuva e da
// temperatura no índice segue o trimestre do período analisado. Sem o arquivo, valem os perfis fixos do servidor.
let SENS = null;
// Atlântico tropical (/api/atlantic): gradiente norte − sul dos últimos 3 meses. Onde ele pesa na chuva de forma
// significativa, a parte da chuva que ele explica é descontada antes de medir o El Niño.
let ATL = null;
const fmt2s = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2).replace('.', ',')}`;
const SEAS_CODES = ['DJF', 'JFM', 'FMA', 'MAM', 'AMJ', 'MJJ', 'JJA', 'JAS', 'ASO', 'SON', 'OND', 'NDJ'];
const SEAS_PT = ['dez–fev', 'jan–mar', 'fev–abr', 'mar–mai', 'abr–jun', 'mai–jul', 'jun–ago', 'jul–set', 'ago–out', 'set–nov', 'out–dez', 'nov–jan'];
// ---------- SPI (Índice de Precipitação Padronizado, McKee et al. 1993) ----------
// Mede o quanto a chuva do período é rara para aquele estado e aquela época: 0 = normal; −1 = seco como 1 a cada 6 anos;
// −1,5 = 1 a cada 15; −2 = 1 a cada 40 (e o mesmo para o lado chuvoso). Os parâmetros da distribuição gama vêm do
// histórico do MERGE/CPTEC (junto com /api/brazil/climate). Para janelas menores que 30 dias a forma da gama é
// reduzida na proporção dos dias (soma de períodos independentes), o que deixa a semana mais difícil de pontuar.
const SPI_FULL = 1.5; // SPI a partir do qual a chuva dá nota máxima
function lgamma(x) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x;
  let t = x + 5.5;
  t -= (x + 0.5) * Math.log(t);
  let s = 1.000000000190015;
  for (const k of c) s += k / ++y;
  return -t + Math.log((2.5066282746310005 * s) / x);
}
/** Gama incompleta regularizada P(a, x). */
function gammaP(a, x) {
  if (x <= 0) return 0;
  if (x < a + 1) {
    let sum = 1 / a;
    let term = sum;
    for (let n = 1; n < 500; n++) {
      term *= x / (a + n);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-12) break;
    }
    return sum * Math.exp(-x + a * Math.log(x) - lgamma(a));
  }
  let b = x + 1 - a;
  let c = 1e300;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c;
    if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-12) break;
  }
  return 1 - Math.exp(-x + a * Math.log(x) - lgamma(a)) * h;
}
/** Inversa da normal padrão (Acklam). */
function normInv(p) {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  if (p < 0.02425) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - 0.02425) return -normInv(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
/** SPI da razão chuva/normal de um período de `days` dias centrado em `mid` (AAAA-MM-DD). Sem parâmetros → null. */
export function spiOf(climate, uf, ratio, days, mid, PN) {
  // parâmetros do acumulado de 1, 2 ou 3 meses mais próximo da janela (guardados pelo mês em que o bloco começa)
  const n = days <= 45 ? 1 : days <= 75 ? 2 : 3;
  const month = Number(mid.slice(5, 7)) - 1;
  const first = n === 1 ? month : n === 3 ? (month + 11) % 12 : Number(mid.slice(8, 10)) >= 16 ? month : (month + 11) % 12;
  const par = climate.spi?.[uf]?.[n]?.[first];
  if (!par || !(ratio >= 0)) return null;
  const [shape, scale, zero] = par;
  const k = days / (30 * n);
  const x = Math.max(ratio, PN > 0 ? 1 / PN : 0.01); // menos de 1 mm no período conta como 1 mm
  const H = zero ** k + (1 - zero ** k) * gammaP(shape * k, x / (scale / k));
  return clamp(normInv(clamp(H, 0.0014, 0.9986)), -3, 3);
}

const R_MIN = 0.3; // |r| a partir do qual a relação é estatisticamente significativa (n = 44, p < 0,05)
// A relação da chuva com o El Niño vem de três fontes. A principal é o BR-DWGD (Xavier et al., UFES: estações do
// Brasil interpoladas a 0,1°, 1961–2024, média de toda a área): 63 anos, ~15 El Niños. Ela precisa ser significativa
// (|r| ≥ 0,25, n ≈ 63, p < 0,05) e confirmada por pelo menos uma das outras duas — NASA POWER (1982–2025) ou MERGE/CPTEC
// (1998–2025) — no mesmo sentido, com |r| ≥ 0,2. O peso usa o r do BR-DWGD. Sem confirmação, a chuva fica fora
// (não conta a favor nem contra). Sem o BR-DWGD no arquivo, vale a regra antiga (POWER confirmado pelo MERGE).
const R_AGREE = 0.2;
const R_MAIN = 0.25;
function rainR(v) {
  const [rp, , , , , rm = null, rx = null] = v;
  if (rx == null) {
    if (rm == null) return Math.abs(rp) >= R_MIN ? rp : 0;
    return Math.abs(rp) >= R_MIN && Math.sign(rm) === Math.sign(rp) && Math.abs(rm) >= R_AGREE ? (rp + rm) / 2 : 0;
  }
  const confirmed = [rp, rm].some((x) => x != null && Math.sign(x) === Math.sign(rx) && Math.abs(x) >= R_AGREE);
  return Math.abs(rx) >= R_MAIN && confirmed ? rx : 0;
}
/** Valores do trimestre interpolados pela data: o trimestre de cada mês vale no dia 15 e muda aos poucos até o vizinho. */
function seasonAt(est, date) {
  const d = new Date(`${date}T00:00:00Z`);
  const m = d.getUTCMonth();
  const day = d.getUTCDate();
  const dim = new Date(Date.UTC(d.getUTCFullYear(), m + 1, 0)).getUTCDate();
  const other = day >= 15 ? (m + 1) % 12 : (m + 11) % 12;
  const frac = Math.abs(day - 15) / dim;
  const a = est[SEAS_CODES[m]];
  const b = est[SEAS_CODES[other]];
  return a.map((v, i) => (v == null || b[i] == null ? v : v * (1 - frac) + b[i] * frac));
}
function effective(props, climate, from, to) {
  const est = SENS?.estados?.[props.uf];
  if (!est) return { pSign: props.pSign, pSens: props.pSens, tSens: props.tSens, measured: false };
  const mid = climate.dates[Math.round((from + to) / 2)];
  const season = SEAS_CODES[Number(mid.slice(5, 7)) - 1]; // trimestre do mês central (para os textos)
  // média dos valores diários interpolados ao longo da janela: em 60 ou 90 dias a janela atravessa vários trimestres
  // Na chuva, cada dia pesa pela chuva normal daquele dia: em 90 dias que começam em agosto (seco, relação fraca), a relação
  // de outubro e novembro, quando cai quase toda a chuva da janela, é a que vale. Na temperatura, todos os dias pesam igual.
  const pn = climate.states[props.uf]?.pn ?? [];
  const days = [];
  const wRain = [];
  for (let i = from; i <= to; i += Math.max(1, Math.round((to - from) / 30))) {
    days.push(seasonAt(est, climate.dates[i]));
    wRain.push(pn[i] > 0 ? pn[i] : 0);
  }
  const sumRain = wRain.reduce((a, b) => a + b, 0);
  const TEMP_FIELDS = new Set([1, 7]);
  const avg = days[0].map((v, k) => {
    if (v == null) return null;
    if (TEMP_FIELDS.has(k) || !sumRain) return days.reduce((acc, d) => acc + d[k], 0) / days.length;
    return days.reduce((acc, d, j) => acc + d[k] * wRain[j], 0) / sumRain;
  });
  const [rpPower, rtPower, , rg = 0, bg = 0, rm = null, rx = null, rtx = null] = avg;
  const rp = rainR(avg);
  // temperatura: BR-DWGD (estações, 1961–2024) quando disponível; senão NASA POWER
  const rt = rtx ?? rtPower;
  const pSign = Math.sign(rp);
  // peso: 0 abaixo de r = 0,2 (sem relação), 1 a partir de r = 0,6 (relação forte)
  const weight = (r) => clamp((r - 0.2) / 0.4, 0, 1);
  // trimestre do ano em que a chuva do estado mais responde ao El Niño (só onde chove pelo menos 90 mm no trimestre)
  // (força medida na fonte principal, só nos trimestres em que outra fonte confirma)
  const best = SEAS_CODES.map((c) => ({ season: c, r: rainR(est[c]) ? (est[c][6] ?? est[c][0]) : 0, clim: est[c][8] ?? est[c][2] })).filter((x) => x.clim >= 90).sort((a, b) => Math.abs(b.r) - Math.abs(a.r))[0] ?? null;
  return { pSign, pSens: pSign ? weight(Math.abs(rp)) : 0, tSens: weight(rt), rp, rpPower, rm, rx, rt, rg, bg, season, best, measured: true };
}

const PRECIP_BINS = [
  [-Infinity, -50, '#8c4a12', '≤ −50%  muito seco'],
  [-50, -25, '#c98a3a', '−50 a −25%'],
  [-25, -10, '#6e5a3e', '−25 a −10%'],
  [-10, 10, '#3a3f4d', 'perto do normal'],
  [10, 25, '#2f6b72', '+10 a +25%'],
  [25, 50, '#2f9aa8', '+25 a +50%'],
  [50, Infinity, '#4fd0e0', '≥ +50%  muito chuvoso'],
];
const TEMP_BINS = [
  [-Infinity, -1, '#3266c8', '≤ −1 °C'],
  [-1, -0.3, '#4a6aa0', '−1 a −0,3 °C'],
  [-0.3, 0.3, '#3a3f4d', 'perto do normal'],
  [0.3, 1, '#a9471f', '+0,3 a +1 °C'],
  [1, 2, '#d9592a', '+1 a +2 °C'],
  [2, Infinity, '#ff7a3a', '≥ +2 °C'],
];
const DRY = '#23262f';
const REGION_KEY = { Norte: 'N', Nordeste: 'NE', 'Centro-Oeste': 'CO', Sudeste: 'SE', Sul: 'S' };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const binColor = (bins, v) => bins.find(([a, b]) => v >= a && v < b)?.[2];

export function computeMetrics(climate, props, windowDays, enso) {
  const s = climate.states[props.uf];
  if (!s) return null;
  const n = climate.dates.length;
  const from = Math.max(0, n - windowDays);
  let P = 0, PN = 0, dT = 0, nT = 0;
  for (let i = from; i < n; i++) {
    if (s.p[i] != null && s.pn[i] != null) { P += s.p[i]; PN += s.pn[i]; }
    if (s.t[i] != null && s.tn[i] != null) { dT += s.t[i] - s.tn[i]; nT++; }
  }
  dT = nT ? dT / nT : null;
  const informative = PN >= 30;
  const pct = PN > 0 ? (P / PN - 1) * 100 : null;
  const e = effective(props, climate, from, n - 1);
  // parte da anomalia de chuva explicada pelo Atlântico (regressão histórica): sai da conta do El Niño
  const atl = ATL && e.measured && Math.abs(e.rg) >= R_MIN && informative && pct != null ? { grad: ATL.grad3, pct: e.bg * ATL.grad3, r: e.rg } : null;
  const pctNino = atl ? pct - atl.pct : pct;
  // chuva padronizada (SPI): o mesmo −30% é raro na Amazônia e comum no semiárido. Sem os parâmetros (chuva do NASA POWER
  // de reserva), vale a regra antiga: anomalia percentual saturando em ±60%.
  const mid = climate.dates[Math.round((from + n - 1) / 2)];
  const spi = informative && pct != null ? spiOf(climate, props.uf, P / PN, n - from, mid, PN) : null;
  const spiNino = spi == null ? null : atl ? spiOf(climate, props.uf, Math.max(0, 1 + pctNino / 100), n - from, mid, PN) : spi;
  const pScore = !informative || !e.pSign || pct == null ? null : spiNino != null ? clamp((e.pSign * spiNino) / SPI_FULL, -1, 1) : clamp((e.pSign * pctNino) / 60, -1, 1);
  // aquecimento de fundo descontado: depende da climatologia da fonte de temperatura
  const baseline = WARMING_BASELINE[climate.tempSource] ?? WARMING_BASELINE.power;
  // frio não "desmente" o El Niño tanto quanto o calor o confirma: limite inferior de −0,5
  let tScore = dT == null ? null : clamp((dT - baseline) / 2.1, -0.5, 1);
  // Sul (El Niño = mais chuva): os dias ficam mais frescos justamente por causa da chuva e das nuvens,
  // então frio junto com chuva acima do normal não desconta pontos
  const wetSignal = e.pSign > 0;
  if (wetSignal && tScore != null && tScore < 0 && pScore != null && pScore > 0) tScore = null;
  const wP = pScore == null ? 0 : e.pSens;
  // onde o El Niño traz calor e seca (Norte, Nordeste, Centro-Oeste), o calor conta mais, mesmo sem a chuva confirmar
  const wT = tScore == null || !e.tSens ? 0 : e.tSens * (wetSignal ? 0.5 : 0.8);
  if (!wT) tScore = null;
  const combined = wP + wT ? ((pScore ?? 0) * wP + (tScore ?? 0) * wT) / (wP + wT) : 0;
  // confiança: com chuva e temperatura juntas, a confiança cheia vem com a soma dos pesos; mas uma relação forte só na chuva
  // basta (no Sul, em El Niño forte, a primavera fica acima do normal em 5 a 6 de cada 6 casos desde 1961, e lá não faz
  // sentido exigir calor). Só na temperatura (ou em estação seca) o estado segue limitado a ~60: o aquecimento global
  // também esquenta, então o calor sozinho é uma prova mais fraca.
  const confidence = 0.4 + 0.6 * Math.min(1, Math.max((wP + wT) / 1.5, wP / 0.75));
  const ensoFactor = clamp(enso / 1.5, 0, 1);
  const influence = Math.round(100 * combined * ensoFactor * confidence);
  // "padrão oposto" exige a chuva contrariando o El Niño de forma clara (SPI de pelo menos ~0,5 no sentido contrário); só frio não basta
  let cat = combined < -0.15 && ensoFactor > 0 && pScore != null && pScore <= -0.3 ? OPPOSITE : CATS.find((c) => influence >= c.min);
  // sem sinal porque é época seca num estado em que o El Niño age sobretudo na chuva (ex.: Ceará fora da quadra chuvosa)
  // (ou, com a sensibilidade medida: a chuva do estado responde forte ao El Niño em outro trimestre, não neste)
  const offseason = e.measured ? (!informative || e.pSens < 0.25) && e.best && Math.abs(e.best.r) >= 0.45 && e.best.season !== e.season : !informative && props.pSign !== 0 && props.pSens >= 0.5;
  if (cat.key === 'none' && offseason) cat = OFFSEASON;
  // pontos de cada parte (somam a nota): usados no quadro "Por que essa nota"
  const scale = wP + wT ? (100 * ensoFactor * confidence) / (wP + wT) : 0;
  const parts = {
    rain: pScore == null ? null : Math.round(pScore * wP * scale),
    temp: tScore == null ? null : Math.round(tScore * wT * scale),
    baseline,
  };
  return { P, PN, pct, spi, informative, dT, pScore, tScore, combined, influence, cat, from, to: n - 1, parts, eff: e, atl };
}

/** Quadro "Por que essa nota": quantos pontos a chuva e a temperatura deram, e por que algo não entrou. */
/** Quão rara é a chuva do período para o estado e a época (classes usuais do SPI). */
function spiText(spi) {
  const side = spi < 0 ? 'seco' : 'chuvoso';
  const a = Math.abs(spi);
  const txt = a < 0.5 ? 'dentro do normal' : a < 1 ? `um pouco ${side}` : a < 1.5 ? `${side}: acontece 1 a cada ~6 anos` : a < 2 ? `muito ${side}: 1 a cada ~15 anos` : `extremamente ${side}: 1 a cada 40 anos ou mais`;
  return `SPI ${fmt2s(spi).replace(/(,\d)\d$/, '$1')}, ${txt}`;
}

function whyScore(p, m) {
  if (!m.parts) return '';
  // com o mapa em 7 dias (Chuva/Temperatura), a nota vem do índice de 30 dias: explica com os valores de 30 dias
  const v = { pct: m.parts.pct ?? m.pct, dT: m.parts.dT ?? m.dT, PN: m.parts.PN ?? m.PN, spi: m.parts.window ? m.parts.spi : m.spi };
  const pts = (n) => `<b class="${n > 0 ? 'pos' : n < 0 ? 'neg' : ''}">${n > 0 ? '+' : ''}${n} ${Math.abs(n) === 1 ? 'pt' : 'pts'}</b>`;
  const row = (label, value, note) => `<div class="why-row"><span class="why-l">${label}</span><span class="why-v">${value}</span><span class="why-n">${note}</span></div>`;
  let rain;
  if (m.parts.rain != null) {
    const dir = v.spi != null && Math.abs(v.spi) < 0.5 ? 'diferença comum para a época, quase não pontua' : m.parts.rain > 0 ? 'na direção do El Niño' : m.parts.rain < 0 ? 'ao contrário do El Niño' : 'perto do normal';
    rain = row('Chuva', pts(m.parts.rain), `${signed(v.pct, 0)}%${v.spi == null ? '' : ` (${spiText(v.spi)})`}, ${dir}${m.eff.pSens < 0.5 ? ' · peso pequeno: nesta época o efeito do El Niño na chuva daqui é fraco' : ''}`);
  } else if (!m.eff.pSign)
    rain = row('Chuva', '<b>não entra</b>', m.eff.measured && m.eff.best && Math.abs(m.eff.best.r) >= 0.45 ? `nesta época o El Niño não tem efeito confiável na chuva daqui; o efeito é mais forte em ${SEAS_PT[SEAS_CODES.indexOf(m.eff.best.season)]}` : 'aqui o El Niño não tem um efeito confiável na chuva');
  else rain = row('Chuva', '<b>não entra</b>', `época seca (normal de só ${Math.round(v.PN)} mm no período): não dá para medir`);
  if (m.atl && !m.parts.window && m.parts.rain != null) {
    const side = Math.abs(m.atl.pct) < 3 ? 'praticamente neutro agora' : `explica cerca de ${signed(m.atl.pct, 0)}% da chuva; essa parte foi descontada`;
    rain += row('Atlântico', `<b>${signed(m.atl.pct, 0)}%</b>`, `gradiente norte − sul de ${fmt2s(m.atl.grad)} °C: ${side} (nesta época o Atlântico também pesa na chuva daqui, r = ${fmt2s(m.atl.r)})`);
  }
  let temp;
  if (m.parts.temp != null) {
    const above = v.dT - m.parts.baseline;
    const note = above > 1 ? 'calor bem acima do esperado' : above > 0.1 ? 'um pouco acima do esperado' : above < -0.1 ? 'abaixo do esperado' : 'perto do esperado';
    temp = row('Temperatura', pts(m.parts.temp), `${signed(v.dT)} °C, ${note} (desconta +${fmt1(m.parts.baseline)} °C de aquecimento de fundo; a nota máxima vem com uns +${fmt1(m.parts.baseline + 2.1)} °C)`);
  } else if (v.dT == null) temp = row('Temperatura', '<b>não entra</b>', 'sem dado no período');
  else if (m.eff.measured && !m.eff.tSens) temp = row('Temperatura', '<b>não entra</b>', `${signed(v.dT)} °C: nesta época a temperatura daqui não acompanha o El Niño de forma confiável`);
  else
    temp = row(
      'Temperatura',
      '<b>não entra</b>',
      `${signed(v.dT)} °C, ${v.dT < 0 ? 'mais frio que o normal' : 'abaixo do aquecimento de fundo esperado'}, junto com chuva acima do normal: aqui a própria chuva do El Niño deixa os dias mais frescos, então não desconta`,
    );
  const total = noScore(m) ? '—' : `${Math.max(0, m.influence)} de 100`;
  return `<div class="why"><div class="why-h">Por que essa nota?${m.parts.window ? ` <small>(índice de ${m.parts.window} dias)</small>` : ''} <span>${total}</span></div>${rain}${temp}
    <div class="why-f">${m.eff.measured ? (m.eff.rx != null ? `Os pesos vêm das medições das estações do Brasil de 1961 a 2024 (BR-DWGD, 63 anos): nesta época (${SEAS_PT[SEAS_CODES.indexOf(m.eff.season)]}), a relação do El Niño com a chuva daqui é r = ${fmt2s(m.eff.rx)}${m.eff.rp ? '' : Math.abs(m.eff.rx) < 0.25 ? ' (fraca: a chuva fica fora)' : ' (não confirmada por outra fonte: a chuva fica fora)'}; conferência: ${fmt2s(m.eff.rpPower)} no NASA POWER e ${m.eff.rm == null ? '—' : fmt2s(m.eff.rm)} no MERGE. Com a temperatura, r = ${fmt2s(m.eff.rt)} (a temperatura responde ao El Niño de 3 meses antes; acima de 0,25 é significativa). ` : `Os pesos vêm de 45 anos de dados (1981–2025): nesta época (${SEAS_PT[SEAS_CODES.indexOf(m.eff.season)]}), a relação do El Niño com a chuva daqui é r = ${fmt2s(m.eff.rpPower ?? m.eff.rp)} e com a temperatura r = ${fmt2s(m.eff.rt)}. `) : ''}${v.spi == null ? '' : 'A chuva é medida pelo SPI (quão rara ela é para o estado nesta época, pelo histórico do MERGE/CPTEC); a nota máxima vem com SPI de 1,5. '}A soma é ajustada pela intensidade atual do El Niño e pela confiança do sinal no estado. Abaixo de 20 = sem sinal claro; 20 = sinais iniciais; 40 = moderada; 65 = forte.</div></div>`;
}

function interpret(props, m, windowDays) {
  const parts = [];
  if (m.informative) {
    const dir = m.pct < -10 ? `${fmt1(Math.abs(m.pct))}% abaixo do normal` : m.pct > 10 ? `${fmt1(m.pct)}% acima do normal` : 'perto do normal';
    let fit = '';
    const sign = m.eff?.pSign ?? props.pSign;
    if (sign && Math.abs(m.pct) > 10) fit = Math.sign(m.pct) === sign ? ' — <b>coerente com o El Niño</b>' : ' — <b>contrário ao padrão típico</b>';
    parts.push(`Nos últimos ${windowDays} dias choveu <b>${Math.round(m.P)} mm</b>, ${dir} (normal: ${Math.round(m.PN)} mm)${fit}.`);
  } else {
    parts.push(`É época seca no estado (normal de apenas ${Math.round(m.PN)} mm em ${windowDays} dias), então a chuva quase não ajuda a medir o El Niño agora; vale mais olhar a temperatura.`);
  }
  if (m.dT != null) {
    const t = m.dT > 0.3 ? `<b>${signed(m.dT)} °C</b> acima do normal` : m.dT < -0.3 ? `<b>${signed(m.dT)} °C</b> abaixo do normal` : 'perto do normal';
    parts.push(`A temperatura média ficou ${t}${m.dT > 0.3 ? ' — o El Niño tende a aquecer o país' : ''}.`);
  }
  if (m.cat === OFFSEASON)
    parts.push('Por isso o estado aparece como <b>fora da época de influência</b>: não quer dizer que o El Niño não vá afetar o estado, e sim que o efeito principal aqui costuma aparecer na estação chuvosa (veja abaixo quando).');
  return parts.join(' ');
}

// ---------- avisos do INMET ----------
const SEVERITY_COLOR = { 'Perigo Potencial': '#fffe00', Perigo: '#ff9900', 'Grande Perigo': '#ff2020' };
const nowBrasilia = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 16);
const dm = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
function alertPeriod(a) {
  const today = nowBrasilia().slice(0, 10);
  const [di, hi] = a.inicio.split(' ');
  const [df, hf] = a.fim.split(' ');
  if (di <= today && df === today) return `hoje, até ${hf}`;
  if (di === df) return `${dm(di)}, das ${hi} às ${hf}`;
  return `de ${dm(di)} ${hi} a ${dm(df)} ${hf}`;
}
const alertColor = (a) => SEVERITY_COLOR[a.severidade] || a.cor || '#fffe00';

async function loadAlerts() {
  try {
    const data = await api('/api/inmet/avisos');
    const now = nowBrasilia();
    return data.alerts.filter((a) => a.fim >= now).sort((a, b) => a.inicio.localeCompare(b.inicio));
  } catch {
    return null; // fonte fora do ar: o botão some e o resto do mapa segue normal
  }
}

export async function initBrazil(ctx) {
  const { brGeo: geo, climate } = ctx;
  // o mapa abre em Influência + 30 dias (o El Niño age em semanas e meses; 7 dias oscila demais); o cartão do topo usa sempre 30 dias
  const state = { metric: 'influence', window: 30, region: '', selected: null, metrics: {}, alertsOn: false, radarOn: false };
  const SUMMARY_WINDOW = 30;
  const alerts = await loadAlerts();
  SENS = await fetch('/ref/sensibilidade.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  ATL = await fetch('/api/atlantic', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  // nas áreas de estado dividido (ex.: PA-N), os avisos são os do estado inteiro
  const alertsOf = (uf) => (alerts || []).filter((a) => a.ufs.includes(uf.split('-')[0]));

  const map = L.map('brMap', { zoomSnap: 0.25, minZoom: 3, maxZoom: 10, attributionControl: true, zoomControl: true, scrollWheelZoom: false });
  touchFriendlyMap(map);
  L.tileLayer(`${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, {
    attribution: 'Mapa base: Esri · Malha: IBGE · Temperatura e chuva: SAMeT e MERGE (CPTEC/INPE) · Avisos: INMET',
    maxNativeZoom: 16,
  }).addTo(map);
  map.createPane('labels');
  map.getPane('labels').style.zIndex = 650;
  map.getPane('labels').style.pointerEvents = 'none';
  const cityLabels = L.tileLayer(`${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`, { pane: 'labels', opacity: 0.85, maxNativeZoom: 16 });
  map.on('click', () => {}); // evita clique vazio fechar tooltip
  map.getContainer().addEventListener('mouseenter', () => map.scrollWheelZoom.enable());
  map.getContainer().addEventListener('mouseleave', () => map.scrollWheelZoom.disable());

  const layerByUf = {};
  const labelLayer = L.layerGroup().addTo(map);
  const pointsLayer = L.layerGroup().addTo(map);

  const colorOf = (props) => {
    const m = state.metrics[props.uf];
    if (!m) return '#222';
    if (state.metric === 'influence') return m.cat.color;
    if (state.metric === 'precip') return m.informative ? binColor(PRECIP_BINS, m.pct) : DRY;
    return binColor(TEMP_BINS, m.dT ?? 0);
  };
  const valueText = (m) => {
    if (state.metric === 'influence') return m.cat === OPPOSITE ? 'oposto' : m.cat === OFFSEASON ? '—' : `${Math.max(0, m.influence)}`;
    if (state.metric === 'precip') return m.informative ? `${signed(m.pct, 0)}%` : 'seco';
    return `${signed(m.dT)}°`;
  };
  const styleOf = (f) => {
    const dim = state.region && REGION_KEY[f.properties.region] !== state.region;
    const sel = state.selected === f.properties.uf;
    // estado em zoom fica mais transparente para mostrar cidades e rios por baixo; com os avisos ligados, o mapa vira
    // um mapa de alerta: estados num cinza neutro e só as manchas dos avisos coloridas
    if (state.alertsOn || state.radarOn) return { fillColor: '#2a303d', fillOpacity: dim ? 0.3 : 0.9, color: sel ? '#ffffff' : '#0b0d14', weight: sel ? 3 : 1, opacity: 1 };
    const base = 0.88;
    return { fillColor: colorOf(f.properties), fillOpacity: dim ? 0.18 : sel ? Math.min(0.5, base) : base, color: sel ? '#ffffff' : '#0b0d14', weight: sel ? 3 : 1.2, opacity: 1 };
  };

  const geoLayer = L.geoJSON(geo, {
    style: styleOf,
    onEachFeature: (f, layer) => {
      layerByUf[f.properties.uf] = layer;
      layer.bindTooltip(() => tooltipHtml(f.properties), { sticky: true, className: 'br-tip', direction: 'top', offset: [0, -8] });
      layer.on({
        mouseover: () => layer.setStyle({ weight: 2.5, color: '#fff' }),
        mouseout: () => layer.setStyle(styleOf(f)),
        click: () => select(f.properties.uf),
      });
    },
  }).addTo(map);
  const brBounds = geoLayer.getBounds();
  map.setMaxBounds(brBounds.pad(0.6));
  // o container pode mudar de tamanho depois do layout: reajusta enquanto nada estiver selecionado
  new ResizeObserver(() => {
    map.invalidateSize();
    if (!state.selected && !state.region) map.fitBounds(brBounds, { padding: [10, 10] });
  }).observe(map.getContainer());
  map.fitBounds(brBounds, { padding: [10, 10] });

  // Avisos do INMET no estilo de mapa de alerta: manchas cheias por gravidade (amarelo, laranja, vermelho), sem contorno
  // tracejado, recortadas no contorno do Brasil, com as divisas por cima e um dia de cada vez (hoje, amanhã…), para os
  // avisos de dias diferentes não se empilharem. Só desenho (sem clique), para não atrapalhar a seleção dos estados.
  const SEV_ORDER = { 'Perigo Potencial': 1, Perigo: 2, 'Grande Perigo': 3 };
  map.createPane('alerts');
  map.getPane('alerts').style.zIndex = 450; // acima dos estados, abaixo dos nomes
  map.getPane('alerts').style.pointerEvents = 'none';
  // a transparência vai no painel inteiro: manchas da mesma cor se fundem em vez de escurecer onde se sobrepõem
  map.getPane('alerts').style.opacity = '0.78';
  map.createPane('alertBorders');
  map.getPane('alertBorders').style.zIndex = 460;
  map.getPane('alertBorders').style.pointerEvents = 'none';
  const alertRenderer = L.svg({ pane: 'alerts', padding: 0.5 });
  const alertsLayer = L.layerGroup();
  // contorno dos estados no mesmo desenho dos avisos, invisível: serve de molde para o recorte
  const maskLayer = L.geoJSON(geo, { renderer: alertRenderer, interactive: false, style: { stroke: false, fill: false } }).addTo(alertsLayer);
  const bordersLayer = L.geoJSON(geo, { pane: 'alertBorders', interactive: false, style: { color: '#ffffff', opacity: 0.4, weight: 0.8, fill: false } }).addTo(alertsLayer);
  let alertShapes = null;
  const todayStr = nowBrasilia().slice(0, 10);
  const addDays = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const alertDays = [...new Set((alerts || []).flatMap((a) => {
    const out = [];
    for (let d = a.inicio.slice(0, 10) > todayStr ? a.inicio.slice(0, 10) : todayStr; d <= a.fim.slice(0, 10) && out.length < 7; d = addDays(d, 1)) out.push(d);
    return out;
  }))].sort().slice(0, 4);
  state.alertDay = alertDays[0] ?? todayStr;
  const WEEKDAY = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const dayLabel = (d) => (d === todayStr ? 'Hoje' : d === addDays(todayStr, 1) ? 'Amanhã' : `${WEEKDAY[new Date(`${d}T12:00:00Z`).getUTCDay()]} ${dm(d)}`);
  const alertsOnDay = (d) => (alerts || []).filter((a) => a.area && a.inicio.slice(0, 10) <= d && a.fim.slice(0, 10) >= d);
  function clipAlerts() {
    try {
      const svg = alertRenderer._container;
      const root = alertRenderer._rootGroup;
      if (!svg || !root) return;
      const NS = 'http://www.w3.org/2000/svg';
      let cp = svg.querySelector('#brAlertClip');
      if (!cp) {
        const defs = document.createElementNS(NS, 'defs');
        cp = document.createElementNS(NS, 'clipPath');
        cp.id = 'brAlertClip';
        defs.append(cp);
        svg.prepend(defs);
      }
      const paths = [];
      maskLayer.eachLayer((l) => {
        const d = l._path?.getAttribute('d');
        if (d) {
          const p = document.createElementNS(NS, 'path');
          p.setAttribute('d', d);
          paths.push(p);
        }
      });
      cp.replaceChildren(...paths);
      root.setAttribute('clip-path', 'url(#brAlertClip)');
    } catch {
      // sem recorte, as manchas só passam um pouco da fronteira
    }
  }
  function drawAlerts() {
    if (alertShapes) alertsLayer.removeLayer(alertShapes);
    const list = alertsOnDay(state.alertDay).sort((a, b) => (SEV_ORDER[a.severidade] || 0) - (SEV_ORDER[b.severidade] || 0));
    alertShapes = L.geoJSON(
      { type: 'FeatureCollection', features: list.map((a) => ({ type: 'Feature', geometry: a.area, properties: a })) },
      { renderer: alertRenderer, interactive: false, style: (f) => ({ stroke: false, fillColor: alertColor(f.properties), fillOpacity: 1 }) },
    );
    alertsLayer.addLayer(alertShapes);
    requestAnimationFrame(clipAlerts);
  }
  map.on('zoomend moveend viewreset resize', () => state.alertsOn && requestAnimationFrame(clipAlerts));
  const toggle = $('#brAlerts');
  if (alerts) {
    const today = alerts.filter((a) => a.quando === 'hoje').length;
    toggle.classList.remove('hidden');
    toggle.disabled = !alerts.length;
    toggle.innerHTML = alerts.length
      ? `<span class="dot"></span>Avisos<span class="long"> do</span> INMET · ${alerts.length}${today && today < alerts.length ? ` <span class="long" style="color:#b6bccb;font-weight:600">(${today} hoje)</span>` : ''}`
      : '<span class="dot"></span>Sem avisos<span class="long"> do INMET agora</span>';
    toggle.title = 'Mapa dos avisos meteorológicos oficiais em vigor, um dia de cada vez';
    toggle.addEventListener('click', () => setAlerts(!state.alertsOn));
  }
  function setAlerts(on) {
    if (on && state.radarOn) setRadar(false);
    state.alertsOn = on;
    toggle.setAttribute('aria-pressed', String(on));
    if (on) {
      alertsLayer.addTo(map);
      drawAlerts();
    } else map.removeLayer(alertsLayer);
    geoLayer.setStyle(styleOf);
    legend();
    labels();
  }

  // Radar (INPE/BIG): chuva medida pelos radares meteorológicos na varredura mais recente de cada um. As imagens
  // vêm prontas do INPE, georreferenciadas pelo retângulo do radar; o círculo tracejado marca o alcance (fora dele
  // não há radar). Escala de cores conferida contra o dBZ dos arquivos netCDF da mesma varredura.
  map.createPane('radar');
  map.getPane('radar').style.zIndex = 440;
  map.getPane('radar').style.pointerEvents = 'none';
  const radarLayer = L.layerGroup();
  const radarToggle = $('#brRadar');
  let radar = null;
  let radarTimer = null;
  const horaBr = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  async function loadRadar() {
    try {
      const r = await fetch('/api/radar', { cache: 'no-cache' });
      if (!r.ok) return null;
      const d = await r.json();
      // varreduras com mais de 90 min saem (o servidor atualiza a cada 10 min, mas pode ter ficado parado)
      d.radares = (d.radares || []).filter((x) => Date.now() - Date.parse(x.hora) < 90 * 60000);
      return d;
    } catch {
      return null;
    }
  }
  function drawRadar() {
    radarLayer.clearLayers();
    for (const r of radar?.radares || []) {
      const [w, s, e, n] = r.bbox;
      radarLayer.addLayer(L.imageOverlay(r.png, [[s, w], [n, e]], { pane: 'radar', opacity: 0.9, interactive: false, attribution: 'Radar: INPE/BIG (CC-BY 4.0)' }));
      radarLayer.addLayer(L.circle([(s + n) / 2, (w + e) / 2], {
        radius: ((n - s) / 2) * 111320, pane: 'radar', interactive: false, fill: false, color: '#8fd8e6', weight: 1, opacity: 0.55, dashArray: '4 5',
      }));
    }
  }
  async function setRadar(on) {
    if (on && state.alertsOn) setAlerts(false);
    state.radarOn = on;
    radarToggle.setAttribute('aria-pressed', String(on));
    clearInterval(radarTimer);
    if (on) {
      radarLayer.addTo(map);
      drawRadar();
      // enquanto a camada estiver ligada, busca varreduras novas a cada 5 min
      radarTimer = setInterval(async () => {
        const d = await loadRadar();
        if (d && state.radarOn) {
          radar = d;
          drawRadar();
          legend();
        }
      }, 5 * 60000);
    } else map.removeLayer(radarLayer);
    geoLayer.setStyle(styleOf);
    legend();
    labels();
  }
  loadRadar().then((d) => {
    radar = d;
    if (!d) return; // fonte fora do ar: o botão não aparece
    radarToggle.classList.remove('hidden');
    radarToggle.disabled = !d.radares.length;
    radarToggle.innerHTML = d.radares.length
      ? '<span class="dot"></span>Radar<span class="long"> · chuva agora</span>'
      : '<span class="dot"></span>Radar<span class="long"> fora do ar</span>';
    radarToggle.title = 'Chuva medida pelos radares meteorológicos na varredura mais recente (INPE)';
    radarToggle.addEventListener('click', () => setRadar(!state.radarOn));
  });
  // botões de dia (Hoje, Amanhã…) na legenda do mapa de avisos
  const legendEl = $('#brLegend');
  L.DomEvent.disableClickPropagation(legendEl);
  legendEl.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-day]');
    if (!b || !state.alertsOn) return;
    state.alertDay = b.dataset.day;
    drawAlerts();
    legend();
  });

  function alertsHtml(uf) {
    if (!alerts) return '';
    const list = alertsOf(uf);
    const items = list
      .map((a) => `<div class="alert-item" style="--c:${alertColor(a)}">
        <b>${a.tipo}</b> · ${a.severidade}<br>${alertPeriod(a)} · ${a.municipios[uf.split('-')[0]]} município${a.municipios[uf.split('-')[0]] > 1 ? 's' : ''} do estado
        ${a.riscos.length || a.instrucoes.length ? `<details><summary>Riscos e cuidados</summary>${[...a.riscos, ...a.instrucoes].map((t) => `<p>${t}</p>`).join('')}</details>` : ''}
      </div>`)
      .join('');
    return `<div class="alerts-box"><h4>Avisos do INMET para o estado</h4>${items || '<p class="alerts-none">Nenhum aviso do INMET em vigor para o estado agora.</p>'}</div>`;
  }

  function tooltipHtml(p) {
    const m = state.metrics[p.uf];
    if (!m) return p.name;
    const n = alertsOf(p.uf).length;
    return `<b style="font-size:14px">${p.name}</b> <span style="color:#7d8598">${p.region}</span><br>
      <span style="display:inline-block;width:9px;height:9px;border-radius:3px;background:${m.cat.color};margin-right:6px"></span>${m.cat.label}${noScore(m) ? '' : ` · <b>${Math.max(0, m.influence)}</b>/100`}<br>
      Chuva: <b>${m.informative ? `${signed(m.pct, 0)}%` : 'estação seca'}</b> &nbsp; Temp.: <b>${signed(m.dT)} °C</b><br>
      ${n ? `<span style="color:#f2d600">⚠ ${n} aviso${n > 1 ? 's' : ''} do INMET</span><br>` : ''}<span style="color:#7d8598">Clique para ver detalhes</span>`;
  }

  function legend() {
    const el = $('#brLegend');
    el.classList.toggle('radar', state.radarOn);
    if (state.radarOn) {
      const lista = radar?.radares || [];
      const ultima = lista.map((r) => r.hora).sort().at(-1);
      el.innerHTML = `<div class="title">Radar · chuva medida agora</div>
        <div class="scale-bar"></div>
        <div class="scale-ticks"><span>0</span><span>15</span><span>30</span><span>45</span><span>60 dBZ</span></div>
        <div class="scale-words"><span>sem chuva</span><span>fraca</span><span>moderada</span><span>forte</span></div>
        <div class="note">${lista.length} radares · varredura mais recente às <b>${ultima ? horaBr(ultima) : '—'}</b> (o INPE publica com cerca de 30 min de atraso). Fora dos círculos tracejados não há radar.</div>
        <div class="src">Fonte: Cemaden, DECEA, Censipam, INEA, Defesa Civil SC e outros, via INPE/BIG</div>`;
      return;
    }
    if (state.alertsOn) {
      el.innerHTML = `<div class="title">Avisos do INMET</div>
        <div class="days">${alertDays.map((d) => `<button type="button" data-day="${d}" class="${d === state.alertDay ? 'on' : ''}">${dayLabel(d)}</button>`).join('')}</div>
        <div class="sev">${Object.keys(SEV_ORDER).map((s) => `<div class="row"><span class="sw" style="background:${SEVERITY_COLOR[s]}"></span>${s}</div>`).join('')}</div>
        <div class="src">Fonte: INMET · clique num estado para ver os avisos</div>`;
      return;
    }
    const rows =
      state.metric === 'influence'
        ? [...CATS.map((c) => [c.color, c.label]), [OFFSEASON.color, OFFSEASON.label], [OPPOSITE.color, OPPOSITE.label]]
        : state.metric === 'precip'
          ? [...PRECIP_BINS.map((b) => [b[2], b[3]]), [DRY, 'estação seca (sem sinal)']]
          : TEMP_BINS.map((b) => [b[2], b[3]]);
    const title = { influence: 'Influência do El Niño (0–100)', precip: `Chuva x normal (${state.window} dias)`, temp: `Temperatura x normal (${state.window} dias)` }[state.metric];
    el.innerHTML = `<div class="title">${title}</div>${rows.map(([c, l]) => `<div class="row"><span class="sw" style="background:${c}"></span>${l}</div>`).join('')}`;
  }

  function labels() {
    labelLayer.clearLayers();
    for (const f of geo.features) {
      const p = f.properties;
      const m = state.metrics[p.uf];
      if (!m) continue;
      const [lon, lat] = p.label;
      labelLayer.addLayer(
        L.marker([lat, lon], {
          interactive: false,
          icon: L.divIcon({ className: 'uf-label', html: `<div>${p.uf}${state.alertsOn || state.radarOn ? '' : `<small>${valueText(m)}</small>`}</div>`, iconSize: [0, 0] }),
        }),
      );
    }
  }

  function ranking() {
    const sub = $('#brPanel .br-panel-empty .sub');
    const days = state.metric === 'influence' ? state.window : Math.max(state.window, 30);
    if (sub) sub.textContent = `Estados onde o clima observado mais se parece com o “padrão El Niño” (índice dos últimos ${days} dias${days < 30 ? ' · leitura rápida, oscila bastante' : ''}).`;
    const list = geo.features
      .map((f) => f.properties)
      .filter((p) => !state.region || REGION_KEY[p.region] === state.region)
      .map((p) => ({ p, m: state.metrics[p.uf] }))
      .filter((x) => x.m)
      .sort((a, b) => b.m.influence - a.m.influence);
    $('#brRanking').innerHTML = list
      .map(({ p, m }) => `<li data-uf="${p.uf}"><span class="uf" style="color:${m.cat.color === '#2e3442' ? '#b6bccb' : m.cat.color}">${p.uf}</span>
        <div><div class="nm">${p.name} <span style="color:#7d8598;font-size:12px">· ${m.cat.label}</span></div><div class="barbg"><i style="width:${clamp(m.influence, 0, 100)}%;background:${m.cat.color}"></i></div></div>
        <span class="sc">${noScore(m) ? '—' : Math.max(0, m.influence)}</span></li>`)
      .join('');
  }

  function recompute() {
    for (const f of geo.features) {
      const m = computeMetrics(climate, f.properties, state.window, ctx.ensoNow);
      // em Chuva/Temperatura com 7 dias o mapa mostra a semana, mas o índice (ranking, selo, cartão do topo) segue em 30 dias;
      // em Influência com 7 dias, tudo usa a semana
      if (m && state.window < 30 && state.metric !== 'influence') {
        const base = computeMetrics(climate, f.properties, 30, ctx.ensoNow);
        Object.assign(m, { influence: base.influence, cat: base.cat, combined: base.combined, parts: { ...base.parts, window: 30, spi: base.spi, pct: base.pct, dT: base.dT, PN: base.PN } });
      }
      state.metrics[f.properties.uf] = m;
    }
    geoLayer.setStyle(styleOf);
    legend();
    labels();
    if (state.selected) panel(state.selected);
    else ranking();
    // cartão "Estados com influência" no topo: índice de 30 dias, que não muda conforme o botão escolhido no mapa
    if (ctx.onBrazilMetrics) {
      const summary = {};
      for (const f of geo.features) summary[f.properties.uf] = computeMetrics(climate, f.properties, SUMMARY_WINDOW, ctx.ensoNow);
      ctx.onBrazilMetrics(summary, geo);
    }
  }

  function clearSelection() {
    state.selected = null;
    pointsLayer.clearLayers();
    geoLayer.setStyle(styleOf);
    $('#brBack').classList.add('hidden');
    map.removeLayer(cityLabels);
    map.flyToBounds(brBounds, { padding: [10, 10], duration: 0.8 });
    $('#brPanel').innerHTML = `<div class="br-panel-empty"><h3>Ranking de influência</h3><p class="sub">Estados onde o clima observado mais se parece com o “padrão El Niño”.</p><ol class="ranking" id="brRanking"></ol></div>`;
    ranking();
  }

  function select(uf) {
    state.selected = uf;
    geoLayer.setStyle(styleOf);
    const layer = layerByUf[uf];
    map.flyToBounds(layer.getBounds(), { padding: [40, 40], duration: 0.9, maxZoom: 8 });
    cityLabels.addTo(map);
    $('#brBack').classList.remove('hidden');
    pointsLayer.clearLayers();
    const p = layer.feature.properties;
    // com SAMeT e MERGE a média é de toda a área do estado; os pontos só valem quando o dado vem do NASA POWER (reserva)
    if (climate.tempSource !== 'samet' || climate.rainSource !== 'merge')
      for (const [lon, lat] of p.points)
        pointsLayer.addLayer(L.circleMarker([lat, lon], { radius: 4, color: '#fff', weight: 1.5, fillColor: '#ff8a1f', fillOpacity: 1 }).bindTooltip('Ponto de medição', { className: 'br-tip' }));
    panel(uf);
    if (innerWidth < 1080) $('#brPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function panel(uf) {
    const p = layerByUf[uf].feature.properties;
    const m = state.metrics[uf];
    const s = climate.states[uf];
    const range = `${fmtDate(climate.dates[m.from])} a ${fmtDate(climate.dates[m.to])}`;
    $('#brPanel').innerHTML = `
      <div class="state-head">
        <div><h3>${p.name}</h3><div class="region">${p.region} · ${range}</div></div>
        <button class="btn ghost" id="brClose" type="button">✕</button>
      </div>
      <span class="badge" style="background:${m.cat.color};color:${m.cat.key === 'strong' ? '#1a0d00' : '#fff'}">${m.cat.label}${noScore(m) ? '' : ` · ${Math.max(0, m.influence)}/100`}</span>
      <div class="metrics">
        <div class="metric"><div class="label">Chuva</div><div class="value" style="color:${m.informative ? (m.pct < 0 ? '#e0a458' : '#4fb3bf') : '#7d8598'}">${m.informative ? `${signed(m.pct, 0)}%` : 'seco'}</div><div class="hint">${Math.round(m.P)} de ${Math.round(m.PN)} mm</div></div>
        <div class="metric"><div class="label">Temperatura</div><div class="value" style="color:${m.dT > 0 ? '#ff8a6a' : '#8fb5ff'}">${signed(m.dT)}°</div><div class="hint">média x normal</div></div>
        <div class="metric"><div class="label">Influência</div><div class="value">${noScore(m) ? '—' : Math.max(0, m.influence)}</div><div class="hint">de 0 a 100</div></div>
      </div>
      <p style="margin:0 0 8px;color:#b6bccb;font-size:14px">${interpret(p, m, state.window)}</p>
      ${whyScore(p, m)}
      <div class="expect"><b>O que o El Niño costuma causar aqui:</b> ${p.impact} <br><b>Quando:</b> ${p.season}</div>
      ${alertsHtml(uf)}
      <h4 style="margin:14px 0 2px;font-size:13px">Chuva acumulada no período x normal</h4>
      <div class="state-chart" id="stPrecip"></div>
      <h4 style="margin:10px 0 2px;font-size:13px">Temperatura média diária x normal</h4>
      <div class="state-chart" id="stTemp"></div>
      <p class="note">${climate.tempSource === 'samet' && climate.rainSource === 'merge' ? 'Média de toda a área do estado: todas as células de ~5 km (temperatura) e de ~10 km (chuva) dentro do contorno do IBGE.' : `${s.n} pontos de medição dentro do estado (marcados no mapa).`} ${climate.tempSource === 'samet' ? 'Temperatura: SAMeT/CPTEC-INPE (estações, ~5 km), normal 2000–2023.' : 'Temperatura: NASA POWER/MERRA-2, normal 1991–2020.'} ${climate.rainSource === 'merge' ? 'Chuva: MERGE/CPTEC-INPE (satélite corrigido por pluviômetros, ~10 km), normal 1998–2025.' : 'Chuva: NASA POWER/MERRA-2, normal 1991–2020.'}</p>`;
    $('#brClose').addEventListener('click', clearSelection);

    const dates = climate.dates.slice(m.from, m.to + 1);
    let accP = 0, accN = 0;
    const cumP = [], cumN = [];
    for (let i = m.from; i <= m.to; i++) {
      accP += s.p[i] ?? 0;
      accN += s.pn[i] ?? 0;
      cumP.push(+accP.toFixed(1));
      cumN.push(+accN.toFixed(1));
    }
    const xAxis = { type: 'category', data: dates, ...AXIS, axisLabel: { ...AXIS.axisLabel, formatter: (d) => `${Number(d.slice(8))} ${monthPt(Number(d.slice(5, 7)) - 1)}` } };
    const tip = (unit, digits) => ({
      ...TOOLTIP,
      trigger: 'axis',
      formatter: (ps) => `<b>${fmtDate(ps[0].name)}</b><br>${ps.map((x) => `${x.marker} ${x.seriesName}: <b>${x.value == null ? '—' : fmt1(x.value)} ${unit}</b>`).join('<br>')}`,
    });
    const legendCfg = { textStyle: { color: '#b6bccb', fontSize: 11.5 }, icon: 'roundRect', itemWidth: 12, itemHeight: 4, top: 0 };
    makeChart($('#stPrecip')).setOption({
      grid: { left: 44, right: 12, top: 28, bottom: 24 },
      legend: legendCfg,
      tooltip: tip('mm'),
      xAxis,
      yAxis: { type: 'value', ...AXIS, name: 'mm', nameTextStyle: { color: '#7d8598' } },
      series: [
        { name: 'Observado', type: 'line', showSymbol: false, data: cumP, lineStyle: { width: 2.5, color: '#4fb3bf' }, itemStyle: { color: '#4fb3bf' }, areaStyle: { color: 'rgba(79,179,191,0.15)' } },
        { name: 'Normal', type: 'line', showSymbol: false, data: cumN, lineStyle: { width: 2, type: 'dashed', color: '#b6bccb' }, itemStyle: { color: '#b6bccb' } },
      ],
    });
    makeChart($('#stTemp')).setOption({
      grid: { left: 44, right: 12, top: 28, bottom: 24 },
      legend: legendCfg,
      tooltip: tip('°C'),
      xAxis,
      yAxis: { type: 'value', ...AXIS, scale: true, name: '°C', nameTextStyle: { color: '#7d8598' } },
      series: [
        { name: 'Observado', type: 'line', showSymbol: false, data: s.t.slice(m.from, m.to + 1), lineStyle: { width: 2, color: '#ff8a6a' }, itemStyle: { color: '#ff8a6a' } },
        { name: 'Normal', type: 'line', showSymbol: false, data: s.tn.slice(m.from, m.to + 1).map((v) => +v.toFixed(1)), lineStyle: { width: 2, type: 'dashed', color: '#b6bccb' }, itemStyle: { color: '#b6bccb' } },
      ],
    });
  }

  // controles
  $('#brBack').addEventListener('click', clearSelection);
  $('#brPanel').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-uf]');
    if (li) select(li.dataset.uf);
  });
  // 7 dias mostra ondas de calor e chuva recentes; no índice é uma leitura rápida (a chuva de uma semana varia bastante)
  const SHORT_WINDOW = 7;
  function syncWindows() {
    const short = $(`#brWindow button[data-w="${SHORT_WINDOW}"]`);
    if (short) short.title = state.metric === 'influence' ? 'Últimos 7 dias: leitura rápida, o índice oscila bastante de uma semana para outra' : 'Últimos 7 dias';
    $$('#brWindow button').forEach((x) => x.classList.toggle('on', Number(x.dataset.w) === state.window));
  }
  $$('#brMetric button').forEach((b) =>
    b.addEventListener('click', () => {
      $$('#brMetric button').forEach((x) => x.classList.toggle('on', x === b));
      state.metric = b.dataset.m;
      syncWindows();
      recompute();
    }),
  );
  $$('#brWindow button').forEach((b) =>
    b.addEventListener('click', () => {
      if (b.disabled) return;
      state.window = Number(b.dataset.w);
      syncWindows();
      recompute();
    }),
  );
  syncWindows();
  $$('#brRegions button').forEach((b) => {
    b.classList.toggle('on', b.dataset.r === '');
    b.addEventListener('click', () => {
      $$('#brRegions button').forEach((x) => x.classList.toggle('on', x === b));
      state.region = b.dataset.r;
      if (state.selected) clearSelection();
      geoLayer.setStyle(styleOf);
      const feats = geo.features.filter((f) => !state.region || REGION_KEY[f.properties.region] === state.region);
      map.flyToBounds(L.geoJSON({ type: 'FeatureCollection', features: feats }).getBounds(), { padding: [20, 20], duration: 0.8 });
      ranking();
    });
  });

  recompute();
  return { select };
}
