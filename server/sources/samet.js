// Temperatura média diária do SAMeT (CPTEC/INPE): análise de 0,05° (~5 km) feita a partir das estações
// meteorológicas do Brasil, com 1 dia de atraso. Os arquivos vêm em netCDF-4 (HDF5), lidos com a h5wasm
// (NIST, guardada em server/vendor/h5wasm). A normal é a média mensal 2000–2023 do próprio SAMeT,
// já extraída nos pontos dos estados em server/seed/samet-clim.json.
import { readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, ROOT, log, readJSON, writeJSON } from '../util.js';

const BASE = 'https://ftp.cptec.inpe.br/modelos/tempo/SAMeT/DAILY/TMED';
const UA = { 'User-Agent': 'EvolutionElNinoBR/1.0 (monitoramento ENSO)' };
const NODATA = -9e8;

let h5 = null;
async function lib() {
  if (!h5) {
    const ns = await import('../vendor/h5wasm/hdf5_hl.js');
    h5 = ns.ready ? ns : ns.default;
    await h5.ready;
  }
  return h5;
}

/** Normais mensais nos pontos, com as chaves no mesmo formato do resto do servidor ("lat,lon"). */
export async function climatology() {
  const seed = JSON.parse(await readFile(path.join(ROOT, 'server', 'seed', 'samet-clim.json'), 'utf8'));
  return Object.fromEntries(Object.entries(seed.points).map(([k, v]) => [k.split(',').map(Number).join(','), v]));
}

async function download(date) {
  const [y, m, d] = date.split('-');
  const url = `${BASE}/${y}/${m}/SAMeT_CPTEC_TMED_${y}${m}${d}.nc`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(90000) });
      if (res.status === 404) return null; // dia ainda não publicado
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (attempt === 2) throw new Error(`SAMeT ${date}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  return null;
}

/** Lê um dia do SAMeT e devolve { "lat,lon": °C } para cada ponto (célula mais próxima com dado). */
async function readDay(date, points) {
  const buf = await download(date);
  if (!buf) return null;
  const tmp = path.join(DATA_DIR, `samet-${date}.nc`);
  await writeFile(tmp, buf);
  const { File } = await lib();
  const f = new File(tmp, 'r');
  try {
    const lat = f.get('lat').value;
    const lon = f.get('lon').value;
    const grid = f.get('tmed').value; // [1][lat][lon] achatado
    const nx = lon.length;
    const dlat = lat[1] - lat[0];
    const dlon = lon[1] - lon[0];
    const out = {};
    for (const { key, lat: la, lon: lo } of points) {
      const i0 = Math.round((la - lat[0]) / dlat);
      const j0 = Math.round((lo - lon[0]) / dlon);
      // ponto no litoral pode cair em célula sem dado: procura até 3 células ao redor
      search: for (let r = 0; r <= 3; r++)
        for (let i = i0 - r; i <= i0 + r; i++)
          for (let j = j0 - r; j <= j0 + r; j++) {
            if (i < 0 || j < 0 || i >= lat.length || j >= nx) continue;
            const v = grid[i * nx + j];
            if (v > NODATA && Number.isFinite(v)) {
              out[key] = Math.round(v * 100) / 100;
              break search;
            }
          }
    }
    return out;
  } finally {
    f.close();
    await unlink(tmp).catch(() => {});
  }
}

/**
 * Mantém data/samet-points.json com os valores diários de cada ponto entre start e end (AAAA-MM-DD).
 * Só baixa os dias que faltam: na primeira vez são ~125 arquivos de ~2 MB; depois, 1 por dia.
 */
export async function updateDaily(points, dates, report) {
  // se o conjunto de pontos mudou (ex.: estado dividido em norte e sul), o que está guardado não serve mais
  const signature = `${points.length}:${points.map((p) => p.key).sort().join('|').length}:${points.map((p) => p.key).sort().join('|').split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)}`;
  const pmeta = await readJSON('samet-pontos.json', {});
  const cache = pmeta.signature === signature ? await readJSON('samet-points.json', {}) : {};
  if (pmeta.signature !== signature) await writeJSON('samet-pontos.json', { signature });
  const wanted = new Set(dates);
  for (const d of Object.keys(cache)) if (!wanted.has(d)) delete cache[d];
  const missing = dates.filter((d) => !cache[d]);
  let done = 0;
  for (const date of missing) {
    try {
      const values = await readDay(date, points);
      if (values) cache[date] = values;
    } catch (err) {
      log('samet', err.message);
    }
    done++;
    if (done % 10 === 0) {
      report?.({ etapa: 'temperatura SAMeT', baixados: done, faltando: missing.length - done });
      await writeJSON('samet-points.json', cache);
    }
  }
  await writeJSON('samet-points.json', cache);
  return cache;
}
