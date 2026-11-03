// NOAA Coral Reef Watch — anomalia diária de TSM 5 km (climatologia 1991–2020), via ERDDAP da NOAA CoastWatch.
import { fetchText } from '../util.js';

const ERDDAP = 'https://coastwatch.noaa.gov/erddap/griddap';
// Produto oficial (climatologia 1991–2020), publicado com ~6–7 dias de atraso.
export const BASELINE = 'noaacrwsstanomalybaselineDaily';
// Mesmo SST CoralTemp com a climatologia antiga do CRW, publicado com ~2 dias de atraso: usado como preliminar.
export const FAST = 'noaacrwsstanomalyDaily';
export const CRW_BASE = `${ERDDAP}/${BASELINE}`;
export const GRID = { w: 360, h: 180, lat0: 89.975, lon0: -179.975, step: 1, scale: 0.1, nodata: -128 };

export const REGIONS = {
  n12: { s: -10, n: 0, w: -90, e: -80 },
  n3: { s: -5, n: 5, w: -150, e: -90 },
  n34: { s: -5, n: 5, w: -170, e: -120 },
  n4: { s: -5, n: 5, w: 160, e: -150 }, // cruza a linha de data
};

export async function latestDate(dataset = BASELINE) {
  const text = await fetchText(`${ERDDAP}/${dataset}.csv?time%5B(last)%5D`, { timeout: 45000 });
  const last = text.trim().split(/\r?\n/).pop();
  if (!/^\d{4}-\d{2}-\d{2}/.test(last)) throw new Error('CRW: resposta inesperada ao consultar a última data');
  return last.slice(0, 10);
}

/**
 * Baixa o campo global de anomalia amostrado a cada 1° (passo 20 na grade de 0,05°)
 * e o codifica como Int8 (décimos de °C; -128 = terra/gelo/sem dado).
 */
export async function fetchFrame(date, dataset = BASELINE) {
  const q = `sea_surface_temperature_anomaly%5B(${date}T12:00:00Z)%5D%5B(89.975):20:(-89.975)%5D%5B(-179.975):20:(179.975)%5D`;
  const text = await fetchText(`${ERDDAP}/${dataset}.csv0?${q}`, { timeout: 120000 });
  const data = new Int8Array(GRID.w * GRID.h).fill(GRID.nodata);
  let actual = null;
  let valid = 0;
  for (const line of text.split('\n')) {
    if (!line) continue;
    const [time, latS, lonS, valS] = line.split(',');
    if (!actual) actual = time.slice(0, 10);
    const v = Number(valS);
    if (!Number.isFinite(v)) continue;
    const r = Math.round(GRID.lat0 - Number(latS));
    const c = Math.round(Number(lonS) - GRID.lon0);
    if (r < 0 || r >= GRID.h || c < 0 || c >= GRID.w) continue;
    data[r * GRID.w + c] = Math.max(-127, Math.min(127, Math.round(v * 10)));
    valid++;
  }
  if (valid < 20000) throw new Error(`CRW: campo incompleto para ${date} (${valid} pontos)`);
  return { date: actual || date, ...GRID, data };
}

function inLon(lon, w, e) {
  return w <= e ? lon >= w && lon <= e : lon >= w || lon <= e;
}

/** Média ponderada por cos(lat) de cada região Niño a partir de um quadro. */
export function regionMeans(frame) {
  const out = {};
  for (const [key, b] of Object.entries(REGIONS)) {
    let sum = 0;
    let wsum = 0;
    for (let r = 0; r < frame.h; r++) {
      const lat = frame.lat0 - r * frame.step;
      if (lat < b.s || lat > b.n) continue;
      const wlat = Math.cos((lat * Math.PI) / 180);
      for (let c = 0; c < frame.w; c++) {
        const lon = frame.lon0 + c * frame.step;
        if (!inLon(lon, b.w, b.e)) continue;
        const v = frame.data[r * frame.w + c];
        if (v === frame.nodata) continue;
        sum += v * frame.scale * wlat;
        wsum += wlat;
      }
    }
    out[key] = wsum ? Math.round((sum / wsum) * 100) / 100 : null;
  }
  return out;
}

/**
 * Diferença de climatologia entre os dois produtos, célula a célula, num dia coberto por ambos
 * (o SST é o mesmo, então fast − baseline = clim_1991–2020 − clim_antiga). Varia devagar ao longo do ano.
 */
export function climOffset(fastFrame, baselineFrame) {
  const off = new Int8Array(fastFrame.data.length).fill(GRID.nodata);
  const diffs = [];
  for (let i = 0; i < off.length; i++) {
    const a = fastFrame.data[i];
    const b = baselineFrame.data[i];
    if (a === GRID.nodata || b === GRID.nodata) continue;
    off[i] = Math.max(-127, Math.min(127, a - b));
    diffs.push(off[i]);
  }
  diffs.sort((x, y) => x - y);
  return { data: off, median: diffs[diffs.length >> 1] ?? 0 };
}

/** Converte um quadro do produto rápido para a base 1991–2020 usando o offset de climatologia. */
export function adjustFrame(fastFrame, offset) {
  const data = new Int8Array(fastFrame.data.length).fill(GRID.nodata);
  for (let i = 0; i < data.length; i++) {
    const v = fastFrame.data[i];
    if (v === GRID.nodata) continue;
    const o = offset.data[i] === GRID.nodata ? offset.median : offset.data[i];
    data[i] = Math.max(-127, Math.min(127, v - o));
  }
  return { ...fastFrame, data };
}

export function encodeFrame(frame) {
  const { data, ...meta } = frame;
  return { ...meta, data: Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64') };
}

export function decodeFrame(json) {
  const buf = Buffer.from(json.data, 'base64');
  return { ...json, data: new Int8Array(buf.buffer, buf.byteOffset, buf.byteLength) };
}
