// Chuva diária do MERGE (CPTEC/INPE): satélite GPM-IMERG corrigido pelos pluviômetros do Brasil, grade de 0,1° (~10 km),
// com 1 dia de atraso. Cada dia vale das 12Z do dia anterior às 12Z do dia do arquivo.
// Os arquivos vêm em GRIB2 (grade lat/lon, empacotamento complexo com diferença espacial — modelos 3.0 e 5.3),
// decodificados aqui mesmo, sem biblioteca. A normal e os parâmetros do SPI (histórico do próprio MERGE)
// ficam em server/seed/merge-clim.json.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, isoDate, log, readJSON, writeJSON } from '../util.js';

const BASE = 'https://ftp.cptec.inpe.br/modelos/tempo/MERGE/GPM/DAILY';
const UA = { 'User-Agent': 'EvolutionElNinoBR/1.0 (monitoramento ENSO)' };
export const BOX = 2; // média de 5 × 5 células (~50 km) em volta de cada ponto: uma célula só de 10 km é ruidosa demais

// ---------- GRIB2 ----------
class Bits {
  constructor(buf, pos) {
    this.b = buf;
    this.p = pos * 8;
  }
  read(n) {
    let v = 0;
    while (n > 0) {
      const byte = this.b[this.p >> 3];
      const free = 8 - (this.p & 7);
      const take = Math.min(free, n);
      v = v * (1 << take) + ((byte >> (free - take)) & ((1 << take) - 1));
      this.p += take;
      n -= take;
    }
    return v;
  }
  signed(n) {
    const neg = this.read(1);
    const v = this.read(n - 1);
    return neg ? -v : v;
  }
  align() {
    this.p = (this.p + 7) & ~7;
  }
}
const sm16 = (b, o) => (b[o] & 0x80 ? -1 : 1) * (((b[o] & 0x7f) << 8) | b[o + 1]);
const sm32 = (b, o) => (b[o] & 0x80 ? -1 : 1) * ((b[o] & 0x7f) * 2 ** 24 + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]);

/** Desempacota a seção 7 (modelo 5.3: grupos + diferença espacial de 1ª ou 2ª ordem). */
function unpack53(b, s5, s7, s7len) {
  const n = b.readUInt32BE(s5 + 5);
  const R = b.readFloatBE(s5 + 11);
  const E = sm16(b, s5 + 15);
  const D = sm16(b, s5 + 17);
  const nbits = b[s5 + 19];
  const missing = b[s5 + 22];
  const NG = b.readUInt32BE(s5 + 31);
  const refW = b[s5 + 35];
  const bitsW = b[s5 + 36];
  const refL = b.readUInt32BE(s5 + 37);
  const incL = b[s5 + 41];
  const lastL = b.readUInt32BE(s5 + 42);
  const bitsL = b[s5 + 46];
  const order = b[s5 + 47];
  const extra = b[s5 + 48];
  if (missing > 1) throw new Error(`GRIB2: tratamento de ausentes ${missing} não suportado`);
  if (order !== 1 && order !== 2) throw new Error(`GRIB2: ordem de diferença ${order} não suportada`);

  const r = new Bits(b, s7 + 5);
  let v1 = 0, v2 = 0, minsd = 0;
  if (extra) {
    v1 = r.signed(extra * 8);
    if (order === 2) v2 = r.signed(extra * 8);
    minsd = r.signed(extra * 8);
  }
  const gref = new Float64Array(NG);
  const gwid = new Uint8Array(NG);
  const glen = new Uint32Array(NG);
  for (let g = 0; g < NG; g++) gref[g] = nbits ? r.read(nbits) : 0;
  r.align();
  for (let g = 0; g < NG; g++) gwid[g] = (bitsW ? r.read(bitsW) : 0) + refW;
  r.align();
  for (let g = 0; g < NG; g++) glen[g] = (bitsL ? r.read(bitsL) : 0) * incL + refL;
  r.align();
  glen[NG - 1] = lastL;

  const X = new Float64Array(n);
  const miss = missing ? new Uint8Array(n) : null;
  let k = 0;
  for (let g = 0; g < NG; g++) {
    const w = gwid[g];
    const len = glen[g];
    if (k + len > n) throw new Error('GRIB2: grupos passam do tamanho da grade');
    if (w === 0) {
      const isMiss = missing && gref[g] === 2 ** nbits - 1;
      for (let i = 0; i < len; i++, k++) {
        if (isMiss) miss[k] = 1;
        else X[k] = gref[g];
      }
    } else {
      const top = 2 ** w - 1;
      for (let i = 0; i < len; i++, k++) {
        const v = r.read(w);
        if (missing && v === top) miss[k] = 1;
        else X[k] = v + gref[g];
      }
    }
  }
  if (k !== n) throw new Error(`GRIB2: ${k} valores, esperados ${n}`);
  if (r.p >> 3 > s7 + s7len) throw new Error('GRIB2: leitura passou do fim da seção de dados');

  // desfaz a diferença espacial (só entre os pontos com dado)
  const out = new Float32Array(n);
  const bin = 2 ** E;
  const dec = 10 ** -D;
  let seen = 0, p1 = 0, p2 = 0;
  for (let i = 0; i < n; i++) {
    if (miss?.[i]) {
      out[i] = NaN;
      continue;
    }
    let v;
    if (seen === 0) v = v1;
    else if (seen === 1 && order === 2) v = v2;
    else v = order === 1 ? X[i] + minsd + p1 : X[i] + minsd + 2 * p1 - p2;
    seen++;
    p2 = p1;
    p1 = v;
    out[i] = (R + v * bin) * dec;
  }
  return out;
}

/** Lê do GRIB2 o campo de categoria/número pedidos (chuva = 15/5 no MERGE). Devolve a grade e sua geometria. */
export function decodeGrib2(b, cat = 15, num = 5) {
  let p = 0;
  while (p + 16 < b.length) {
    if (b.toString('latin1', p, p + 4) !== 'GRIB') throw new Error('GRIB2: cabeçalho não encontrado');
    if (b[p + 7] !== 2) throw new Error('GRIB: só a edição 2 é suportada');
    const total = Number(b.readBigUInt64BE(p + 8));
    let q = p + 16;
    let grid = null, s5 = -1, wanted = false;
    while (q < p + total - 4) {
      const len = b.readUInt32BE(q);
      const sec = b[q + 4];
      if (sec === 3) {
        if (b.readUInt16BE(q + 12) !== 0) throw new Error('GRIB2: grade não é lat/lon regular');
        const scan = b[q + 71];
        if (scan & 0x10 || scan & 0x20) throw new Error('GRIB2: varredura não suportada');
        const nx = b.readUInt32BE(q + 30);
        const ny = b.readUInt32BE(q + 34);
        const la1 = sm32(b, q + 46) / 1e6;
        const lo1 = sm32(b, q + 50) / 1e6;
        const dx = b.readUInt32BE(q + 63) / 1e6;
        const dy = b.readUInt32BE(q + 67) / 1e6;
        grid = { nx, ny, lat0: la1, lon0: lo1 > 180 ? lo1 - 360 : lo1, dlon: scan & 0x80 ? -dx : dx, dlat: scan & 0x40 ? dy : -dy };
      } else if (sec === 4) wanted = b[q + 9] === cat && b[q + 10] === num;
      else if (sec === 5) {
        if (wanted && b.readUInt16BE(q + 9) !== 3) throw new Error(`GRIB2: empacotamento ${b.readUInt16BE(q + 9)} não suportado`);
        s5 = q;
      } else if (sec === 6) {
        if (wanted && b[q + 5] !== 255) throw new Error('GRIB2: mapa de bits não suportado');
      } else if (sec === 7 && wanted) {
        const values = unpack53(b, s5, q, len);
        if (values.length !== grid.nx * grid.ny) throw new Error('GRIB2: tamanho da grade não confere');
        return { ...grid, values };
      }
      q += len;
    }
    p += total;
  }
  throw new Error('GRIB2: campo de chuva não encontrado');
}

/** Média das células válidas num quadrado de (2·box+1)² em volta do ponto. */
export function boxMean(g, lat, lon, box = BOX) {
  const i0 = Math.round((lat - g.lat0) / g.dlat);
  const j0 = Math.round((lon - g.lon0) / g.dlon);
  let sum = 0, n = 0;
  for (let i = i0 - box; i <= i0 + box; i++)
    for (let j = j0 - box; j <= j0 + box; j++) {
      if (i < 0 || j < 0 || i >= g.ny || j >= g.nx) continue;
      const v = g.values[i * g.nx + j];
      if (Number.isFinite(v) && v > -1 && v < 2000) {
        sum += Math.max(0, v);
        n++;
      }
    }
  return n ? sum / n : null;
}

async function download(date) {
  const [y, m, d] = date.split('-');
  const url = `${BASE}/${y}/${m}/MERGE_CPTEC_${y}${m}${d}.grib2`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(90000) });
      if (res.status === 404) return null; // dia ainda não publicado
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (attempt === 2) throw new Error(`MERGE ${date}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  return null;
}

/** Lê um dia e devolve { "lat,lon": mm } para cada ponto. */
export async function readDay(date, points) {
  const buf = await download(date);
  if (!buf) return null;
  const g = decodeGrib2(buf);
  const out = {};
  for (const { key, lat, lon } of points) {
    const v = boxMean(g, lat, lon);
    if (v != null) out[key] = Math.round(v * 100) / 100;
  }
  return out;
}

/** Normais mensais (mm/dia) por ponto e parâmetros do SPI por estado, gerados do histórico do MERGE. */
export async function seed() {
  return JSON.parse(await readFile(path.join(ROOT, 'server', 'seed', 'merge-clim.json'), 'utf8'));
}

/**
 * Mantém data/merge-points.json com a chuva diária de cada ponto nas datas pedidas.
 * Só baixa os dias que faltam: na primeira vez são ~125 arquivos de ~0,4 MB; depois, 1 por dia.
 */
export async function updateDaily(points, dates, report) {
  // se o conjunto de pontos mudou (ex.: estado dividido em norte e sul), o que está guardado não serve mais
  const signature = `${points.length}:${points.map((p) => p.key).sort().join('|').length}:${points.map((p) => p.key).sort().join('|').split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)}`;
  const pmeta = await readJSON('merge-pontos.json', {});
  const cache = pmeta.signature === signature ? await readJSON('merge-points.json', {}) : {};
  if (pmeta.signature !== signature) await writeJSON('merge-pontos.json', { signature });
  const wanted = new Set(dates);
  for (const d of Object.keys(cache)) if (!wanted.has(d)) delete cache[d];
  // O CPTEC refaz os arquivos quando chegam mais pluviômetros: os últimos dias mudam, e por volta do dia 4
  // o mês anterior inteiro é reprocessado. Por isso os 3 dias mais recentes são baixados de novo a cada coleta
  // e, uma vez por mês (a partir do dia 6), o mês anterior todo.
  const today = new Date();
  const recentFrom = isoDate(new Date(today.getTime() - 3 * 86400e3));
  const thisMonth = isoDate(today).slice(0, 7);
  const prevMonth = isoDate(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 15))).slice(0, 7);
  const meta = await readJSON('merge-meta.json', {});
  const redoMonth = today.getUTCDate() >= 6 && meta.reprocessed !== thisMonth;
  const missing = dates.filter((d) => !cache[d] || d >= recentFrom || (redoMonth && d.startsWith(prevMonth)));
  let done = 0;
  let failed = 0;
  for (const date of missing) {
    try {
      const values = await readDay(date, points);
      if (values) cache[date] = values;
    } catch (err) {
      log('merge', err.message);
      failed++;
    }
    done++;
    if (done % 10 === 0) {
      report?.({ etapa: 'chuva MERGE', baixados: done, faltando: missing.length - done });
      await writeJSON('merge-points.json', cache);
    }
  }
  await writeJSON('merge-points.json', cache);
  if (redoMonth && !failed) await writeJSON('merge-meta.json', { reprocessed: thisMonth });
  return cache;
}
