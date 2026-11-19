// Temperatura média diária do SAMeT (CPTEC/INPE): análise de 0,05° (~5 km) feita a partir das estações
// meteorológicas do Brasil, com 1 dia de atraso. Os arquivos vêm em netCDF-4 (HDF5), lidos com a h5wasm
// (NIST, guardada em server/vendor/h5wasm). A normal é a média mensal 2000–2023 do próprio SAMeT,
// já extraída nos pontos dos estados em server/seed/samet-clim.json.
import { readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, ROOT, log, readJSON, writeJSON } from '../util.js';
import { areaMeans, areasSignature, masksFor } from './grid.js';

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

/** Normais mensais de cada área (média de todas as células dentro do estado), por sigla. */
export async function climatology() {
  return JSON.parse(await readFile(path.join(ROOT, 'server', 'seed', 'samet-clim.json'), 'utf8')).areas;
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

/** Lê um dia do SAMeT e devolve { sigla: °C } com a média de todas as células de cada área. */
async function readDay(date, features) {
  const buf = await download(date);
  if (!buf) return null;
  const tmp = path.join(DATA_DIR, `samet-${date}.nc`);
  await writeFile(tmp, buf);
  const { File } = await lib();
  const f = new File(tmp, 'r');
  try {
    const lat = f.get('lat').value;
    const lon = f.get('lon').value;
    const values = f.get('tmed').value; // [1][lat][lon] achatado
    const grid = { lat0: lat[0], dlat: lat[1] - lat[0], ny: lat.length, lon0: lon[0], dlon: lon[1] - lon[0], nx: lon.length };
    return areaMeans(values, masksFor(features, grid), (v) => v > NODATA && Number.isFinite(v));
  } finally {
    f.close();
    await unlink(tmp).catch(() => {});
  }
}

/**
 * Mantém data/samet-areas.json com a temperatura diária de cada área nas datas pedidas (AAAA-MM-DD).
 * Só baixa os dias que faltam: na primeira vez são ~125 arquivos de ~2 MB; depois, 1 por dia.
 */
/** Erros da última coleta (dia: mensagem), para aparecer no /api/status. */
export let lastErrors = [];

export async function updateDaily(features, dates, report) {
  lastErrors = [];
  const yesterday = new Date(Date.now() - 86400e3).toISOString().slice(0, 10);
  // se as áreas mudaram (ex.: estado dividido em norte e sul), o que está guardado não serve mais
  const signature = areasSignature(features);
  const ameta = await readJSON('samet-areas-meta.json', {});
  const cache = ameta.signature === signature ? await readJSON('samet-areas.json', {}) : {};
  if (ameta.signature !== signature) await writeJSON('samet-areas-meta.json', { signature });
  const wanted = new Set(dates);
  for (const d of Object.keys(cache)) if (!wanted.has(d)) delete cache[d];
  const missing = dates.filter((d) => !cache[d]);
  let done = 0;
  for (const date of missing) {
    try {
      const values = await readDay(date, features);
      if (values) cache[date] = values;
      else if (date < yesterday) lastErrors.push(`${date}: arquivo não encontrado`);
    } catch (err) {
      log('samet', err.message);
      lastErrors.push(`${date}: ${err.message}`);
    }
    done++;
    if (done % 10 === 0) {
      report?.({ etapa: 'temperatura SAMeT', baixados: done, faltando: missing.length - done });
      await writeJSON('samet-areas.json', cache);
    }
  }
  await writeJSON('samet-areas.json', cache);
  return cache;
}
