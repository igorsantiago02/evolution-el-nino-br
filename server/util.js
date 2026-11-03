import { mkdir, readFile, writeFile, rename, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
// Em hospedagem, DATA_DIR aponta para um disco persistente (ex.: /var/data no Render)
export const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
export const FRAMES_DIR = path.join(DATA_DIR, 'frames');

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function log(scope, ...args) {
  console.log(new Date().toISOString(), `[${scope}]`, ...args);
}

/** fetch com timeout e novas tentativas (backoff linear). */
export async function fetchText(url, { timeout = 60000, retries = 2 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: { 'User-Agent': 'EvolutionElNinoBR/1.0 (monitoramento ENSO)' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`);
      return await res.text();
    } catch (err) {
      if (attempt >= retries) throw err;
      await sleep(2500 * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function fetchJSON(url, opts) {
  return JSON.parse(await fetchText(url, opts));
}

/** Executa fn sobre items com no máximo n tarefas simultâneas. */
export async function pool(items, n, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i], i);
      } catch (err) {
        results[i] = { error: err };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return results;
}

export async function ensureDirs() {
  await mkdir(FRAMES_DIR, { recursive: true });
}

export async function readJSON(name, fallback = null) {
  try {
    return JSON.parse(await readFile(path.join(DATA_DIR, name), 'utf8'));
  } catch {
    return fallback;
  }
}

/** Escrita atômica: grava em .tmp e renomeia. */
export async function writeJSON(name, obj) {
  const file = path.join(DATA_DIR, name);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(obj));
  await rename(tmp, file);
}

export async function listFrames() {
  try {
    const files = await readdir(FRAMES_DIR);
    return files.filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort();
  } catch {
    return [];
  }
}

export async function removeFrame(date) {
  await unlink(path.join(FRAMES_DIR, `${date}.json`)).catch(() => {});
}

export function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDate(d);
}

const ENTITIES = { nbsp: ' ', amp: '&', quot: '"', lt: '<', gt: '>', deg: '°', ntilde: 'ñ', apos: "'", ndash: '–', mdash: '—' };

export function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}
