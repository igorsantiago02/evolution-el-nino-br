// "O mar na nossa costa": temperatura da superfície do mar no Atlântico tropical e no litoral do Brasil.
// Fonte: NOAA Coral Reef Watch (CoralTemp, 5 km), via ERDDAP da NOAA CoastWatch. Anomalia em relação a 1991–2020
// (produto com ~6–7 dias de atraso, desde 2006) e temperatura absoluta do mesmo dia.
import { fetchText, log, readJSON, writeJSON } from '../util.js';
import { BASELINE, latestDate } from './crw.js';

const ERDDAP = 'https://coastwatch.noaa.gov/erddap/griddap';
const SST = 'noaacrwsstDaily';
const ANOM_VAR = 'sea_surface_temperature_anomaly';

/** Mapa do Atlântico tropical e da costa (anomalia de um dia), a cada 0,30°. */
export const MAP = { n: 22, s: -36, w: -60, e: 0, stride: 6 };

/**
 * Trechos do litoral: média das células de mar a até ~1° (~100 km) da costa dentro de cada caixa (grade de 0,5°).
 * Caixas em graus: n/s de latitude, w/e de longitude.
 */
export const SEGMENTS = [
  { id: 'norte', name: 'Amapá e Pará', box: { n: 5, s: -1.5, w: -52, e: -43.5 } },
  { id: 'cema', name: 'Maranhão e Ceará', box: { n: -0.5, s: -4.5, w: -45, e: -37.3 } },
  { id: 'rn', name: 'Rio Grande do Norte', box: { n: -4, s: -6.6, w: -37.3, e: -34 } },
  { id: 'leste', name: 'Paraíba a Bahia', box: { n: -6.6, s: -18.3, w: -40, e: -33.5 } },
  { id: 'sudeste', name: 'Espírito Santo, Rio e São Paulo', box: { n: -18.3, s: -25.4, w: -49, e: -38 } },
  { id: 'sul', name: 'Paraná, Santa Catarina e Rio Grande do Sul', box: { n: -25.4, s: -34, w: -54, e: -46 } },
];
const SEG_STRIDE = 10; // 0,5°
const COAST_CELLS = 2; // até 2 células (1°) de distância da terra
const DAY_STRIDE = 3; // séries a cada 3 dias, contados de 1º de janeiro (mesmas datas em todos os anos)
/** Anos de comparação, além do ano passado. */
export const COMPARE = [
  { y: 2015, label: '2015 (El Niño forte)' },
  { y: 2023, label: '2023 (El Niño forte)' },
  { y: 2024, label: '2024' },
];

const iso = (t) => new Date(t).toISOString().slice(0, 10);
const addDays = (d, n) => iso(Date.parse(`${d}T00:00:00Z`) + n * 86400e3);

/** Lê um CSV0 do ERDDAP (tempo, lat, lon, valor) em { dates, lats, lons, get(t, i, j) }. */
function parseGrid(text) {
  const rows = text.trim().split(/\r?\n/).map((l) => l.split(','));
  const dates = [...new Set(rows.map((r) => r[0].slice(0, 10)))];
  const lats = [...new Set(rows.map((r) => Number(r[1])))];
  const lons = [...new Set(rows.map((r) => Number(r[2])))];
  const per = lats.length * lons.length;
  if (rows.length !== dates.length * per) throw new Error(`ERDDAP: grade incompleta (${rows.length} de ${dates.length * per})`);
  const vals = rows.map((r) => Number(r[3])); // NaN = terra
  return { dates, lats, lons, get: (t, i, j) => vals[t * per + i * lons.length + j] };
}

async function query(dataset, variable, from, to, dayStride, box, stride) {
  const time = from === to ? `[(${from}T12:00:00Z)]` : `[(${from}T12:00:00Z):${dayStride}:(${to}T12:00:00Z)]`;
  const q = `${variable}${time}[(${box.n}):${stride}:(${box.s})][(${box.w}):${stride}:(${box.e})]`;
  const url = `${ERDDAP}/${dataset}.csv0?${encodeURI(q).replace(/\[/g, '%5B').replace(/\]/g, '%5D')}`;
  // o ERDDAP da NOAA devolve 502 quando está sobrecarregado: espera e tenta de novo (até ~2 min)
  for (let attempt = 0; ; attempt++) {
    try {
      return parseGrid(await fetchText(url, { timeout: 180000, retries: 0 }));
    } catch (err) {
      if (attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 15000 * 2 ** attempt));
    }
  }
}

/** Células de mar a até COAST_CELLS da terra (a terra vem como NaN no primeiro dia). */
function coastMask(g) {
  const land = (i, j) => Number.isNaN(g.get(0, i, j));
  const cells = [];
  for (let i = 0; i < g.lats.length; i++)
    for (let j = 0; j < g.lons.length; j++) {
      if (land(i, j)) continue;
      let near = false;
      for (let di = -COAST_CELLS; di <= COAST_CELLS && !near; di++)
        for (let dj = -COAST_CELLS; dj <= COAST_CELLS && !near; dj++) {
          const a = i + di;
          const b = j + dj;
          if (a >= 0 && b >= 0 && a < g.lats.length && b < g.lons.length && land(a, b)) near = true;
        }
      if (near) cells.push([i, j]);
    }
  if (!cells.length) throw new Error('trecho sem células de mar perto da costa');
  return cells;
}

/** Média por data das células da faixa costeira. */
function stripMeans(g) {
  const cells = coastMask(g);
  return g.dates.map((d, t) => {
    let s = 0;
    let n = 0;
    for (const [i, j] of cells) {
      const v = g.get(t, i, j);
      if (Number.isFinite(v)) {
        s += v;
        n++;
      }
    }
    return [d, n >= cells.length * 0.5 ? Math.round((s / n) * 100) / 100 : null];
  });
}

/** Primeira data do ano alinhada ao passo de 3 dias que não vem antes de `d`. */
function alignedFrom(year, d) {
  const jan1 = Date.UTC(year, 0, 1);
  const k = Math.ceil((Date.parse(`${d}T00:00:00Z`) - jan1) / (DAY_STRIDE * 86400e3));
  return iso(jan1 + Math.max(0, k) * DAY_STRIDE * 86400e3);
}
function alignedTo(year, d) {
  const jan1 = Date.UTC(year, 0, 1);
  const k = Math.floor((Date.parse(`${d}T00:00:00Z`) - jan1) / (DAY_STRIDE * 86400e3));
  return iso(jan1 + k * DAY_STRIDE * 86400e3);
}

/**
 * Série do ano (anomalia média da faixa costeira de cada trecho, a cada 3 dias), guardada em data/mar-ano-AAAA.json.
 * Anos passados completos não mudam e não são baixados de novo; o ano corrente é completado a cada coleta.
 */
async function yearSeries(year, latest) {
  const file = `mar-ano-${year}.json`;
  const cache = await readJSON(file, { segments: {} });
  const end = year < Number(latest.slice(0, 4)) ? alignedTo(year, `${year}-12-31`) : alignedTo(year, latest);
  const lastCached = Object.values(cache.segments)[0]?.at(-1)?.[0];
  if (cache.complete || lastCached === end) return cache.segments;
  // refaz os últimos ~9 dias (o produto pode ser reprocessado) e o que falta
  const from = lastCached ? alignedFrom(year, addDays(lastCached, -9)) : `${year}-01-01`;
  // o ERDDAP recusa (502) pedidos de um ano inteiro: vai em blocos de ~60 dias
  const chunks = [];
  for (let a = from; a <= end; a = addDays(a, 20 * DAY_STRIDE)) chunks.push([a, addDays(a, 19 * DAY_STRIDE) < end ? addDays(a, 19 * DAY_STRIDE) : end]);
  for (const seg of SEGMENTS) {
    const fresh = [];
    for (const [a, b] of chunks) fresh.push(...stripMeans(await query(BASELINE, ANOM_VAR, a, b, DAY_STRIDE, seg.box, SEG_STRIDE)));
    const old = (cache.segments[seg.id] || []).filter(([d]) => d < from);
    cache.segments[seg.id] = [...old, ...fresh];
  }
  cache.complete = year < Number(latest.slice(0, 4));
  await writeJSON(file, cache);
  return cache.segments;
}

/** Valor de um único dia (anomalia ou temperatura) na faixa costeira de cada trecho. */
async function dayValues(dataset, variable, date) {
  const out = {};
  for (const seg of SEGMENTS) out[seg.id] = stripMeans(await query(dataset, variable, date, date, 1, seg.box, SEG_STRIDE))[0][1];
  return out;
}

async function mapFrame(date) {
  const g = await query(BASELINE, ANOM_VAR, date, date, 1, MAP, MAP.stride);
  const data = new Int8Array(g.lats.length * g.lons.length);
  let valid = 0;
  for (let i = 0; i < g.lats.length; i++)
    for (let j = 0; j < g.lons.length; j++) {
      const v = g.get(0, i, j);
      if (Number.isFinite(v)) valid++;
      data[i * g.lons.length + j] = Number.isFinite(v) ? Math.max(-127, Math.min(127, Math.round(v * 10))) : -128;
    }
  if (valid < data.length * 0.4) throw new Error('mapa do Atlântico incompleto');
  return { lat0: g.lats[0], lon0: g.lons[0], dlat: g.lats[1] - g.lats[0], dlon: g.lons[1] - g.lons[0], h: g.lats.length, w: g.lons.length, scale: 0.1, nodata: -128, data: Buffer.from(data.buffer).toString('base64') };
}

export async function fetchCoast(report) {
  const latest = await latestDate(BASELINE);
  const year = Number(latest.slice(0, 4));
  report?.({ etapa: 'mapa e valores do dia', dia: latest });
  const [map, anomNow, sstNow] = [await mapFrame(latest), await dayValues(BASELINE, ANOM_VAR, latest), await dayValues(SST, 'analysed_sst', latest)];

  // comparação: os últimos 120 dias deste ano x as mesmas datas em outros anos
  const windowFrom = addDays(latest, -119);
  const years = [...COMPARE, { y: year - 1, label: `${year - 1} (ano passado)` }].filter((c, i, a) => c.y < year && a.findIndex((x) => x.y === c.y) === i);
  const needed = new Set([year, Number(windowFrom.slice(0, 4))]);
  for (const c of years) for (const y of [Number(windowFrom.slice(0, 4)), year]) needed.add(y - (year - c.y));
  const byYear = {};
  for (const y of [...needed].sort()) {
    report?.({ etapa: 'séries por ano', ano: y });
    try {
      byYear[y] = await yearSeries(y, latest);
    } catch (err) {
      log('mar', `série de ${y}: ${err.message}`);
    }
  }
  // série de um ano de comparação "deslocada" para as datas de agora
  const shifted = (shift, id) => {
    const out = [];
    for (const [y, segs] of Object.entries(byYear))
      for (const [d, v] of segs[id] || []) {
        const nd = `${Number(y) + shift}${d.slice(4)}`;
        if (nd >= windowFrom && nd <= latest && v != null) out.push([nd, v]);
      }
    return out.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  };
  const mean = (pts) => (pts.length ? Math.round((pts.reduce((a, [, v]) => a + v, 0) / pts.length) * 100) / 100 : null);
  const from30 = addDays(latest, -29);

  const segments = SEGMENTS.map((seg) => {
    const now = shifted(0, seg.id);
    if (anomNow[seg.id] != null && now.at(-1)?.[0] !== latest) now.push([latest, anomNow[seg.id]]);
    const compare = years.map((c) => {
      const s = shifted(year - c.y, seg.id);
      return { y: c.y, label: c.label, series: s, avg30: mean(s.filter(([d]) => d >= from30)) };
    });
    return {
      id: seg.id,
      name: seg.name,
      sst: sstNow[seg.id] == null ? null : Math.round(sstNow[seg.id] * 10) / 10,
      anom: anomNow[seg.id],
      avg30: mean(now.filter(([d]) => d >= from30)),
      series: now,
      compare,
    };
  });
  return { fetched: new Date().toISOString(), date: latest, from30, map, segments, source: `${ERDDAP}/${BASELINE}` };
}
