// NOAA Climate Prediction Center (CPC): ONI, índices semanais Niño e status oficial do ENSO.
import { fetchText, htmlToText } from '../util.js';

export const ONI_URL = 'https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt';
export const WEEKLY_URL = 'https://www.cpc.ncep.noaa.gov/data/indices/wksst9120.for';
export const DISCUSSION_URL = 'https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso_advisory/ensodisc.shtml';

const MONTHS = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };

/** Oceanic Niño Index: média móvel de 3 meses da anomalia do Niño 3.4 (ERSSTv5). */
export async function fetchONI() {
  const text = await fetchText(ONI_URL);
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z]{3})\s+(\d{4})\s+(-?[\d.]+)\s+(-?[\d.]+)/);
    if (m) rows.push({ s: m[1], y: Number(m[2]), t: Number(m[3]), v: Number(m[4]) });
  }
  if (rows.length < 100) throw new Error('ONI: arquivo com formato inesperado');
  return rows;
}

/** Índices semanais (OISST v2.1, base 1991–2020) para Niño 1+2, 3, 3.4 e 4. */
export async function fetchWeekly() {
  const text = await fetchText(WEEKLY_URL);
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(\d{2})([A-Z]{3})(\d{4})\s+(.*)$/);
    if (!m || !MONTHS[m[2]]) continue;
    const nums = (m[4].match(/-?\d+\.\d/g) || []).map(Number);
    if (nums.length < 8) continue;
    rows.push({
      d: `${m[3]}-${MONTHS[m[2]]}-${m[1]}`,
      n12: nums[1],
      n3: nums[3],
      n34: nums[5],
      n4: nums[7],
      sst34: nums[4],
    });
  }
  if (rows.length < 100) throw new Error('Semanal: arquivo com formato inesperado');
  return rows;
}

/** Status do Sistema de Alerta ENSO e sinopse da última discussão mensal do CPC. */
export async function fetchStatus() {
  const text = htmlToText(await fetchText(DISCUSSION_URL));
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const after = (label) => {
    const i = lines.findIndex((l) => l.toLowerCase().startsWith(label.toLowerCase()));
    if (i < 0) return null;
    const rest = lines[i].slice(label.length).trim();
    return rest || lines[i + 1] || null;
  };
  const issuedLine = lines.find((l) => /^\d{1,2} [A-Z][a-z]+ \d{4}$/.test(l));
  return {
    status: after('ENSO Alert System Status:'),
    synopsis: after('Synopsis:'),
    issued: issuedLine || null,
    url: DISCUSSION_URL,
  };
}

// ---------- previsão oficial (índice relativo, RONI) ----------
export const RONI_URL = 'https://www.cpc.ncep.noaa.gov/data/indices/RONI.ascii.txt';
export const STRENGTHS_URL = 'https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso/roni/strengths/';
export const OUTLOOK_URL = 'https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso/roni/outlook/';
const SEASON_CODES = ['DJF', 'JFM', 'FMA', 'MAM', 'AMJ', 'MJJ', 'JJA', 'JAS', 'ASO', 'SON', 'OND', 'NDJ'];

/** Relative Oceanic Niño Index: o Niño 3.4 descontado o aquecimento médio dos trópicos; é o índice da previsão oficial. */
export async function fetchRONI() {
  const text = await fetchText(RONI_URL);
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z]{3})\s+(\d{4})\s+(-?[\d.]+)\s*$/);
    if (m) rows.push({ s: m[1], y: Number(m[2]), v: Number(m[3]) });
  }
  if (rows.length < 100) throw new Error('RONI: arquivo com formato inesperado');
  return rows;
}

/** Linhas "OND Oct Nov Dec n n n …" de uma tabela do CPC, com exatamente `count` números. */
function seasonRows(html, count) {
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&[#\w]+;/g, ' ').replace(/\s+/g, ' ');
  const num = '-?[0-9]+(?:[.][0-9]+)?';
  const re = new RegExp(`(?:^| )(${SEASON_CODES.join('|')}) [A-Z][a-z]{2} [A-Z][a-z]{2} [A-Z][a-z]{2}((?: ${num}){${count}})(?! -?[0-9])`, 'g');
  return [...text.matchAll(re)].map((m) => ({ s: m[1], nums: m[2].trim().split(' ').map(Number) }));
}

/** Dá o ano de cada trimestre previsto (pelo mês central; DJF leva o ano de janeiro, como no ONI). */
function withYears(rows, now = new Date()) {
  let y = null;
  let prev = -1;
  return rows.map((r) => {
    const idx = SEASON_CODES.indexOf(r.s);
    if (y == null) {
      // o primeiro trimestre da tabela é o que está em curso: escolhe o ano em que o mês central fica mais perto de hoje
      const cands = [now.getUTCFullYear() - 1, now.getUTCFullYear(), now.getUTCFullYear() + 1];
      y = cands.reduce((best, c) => (Math.abs(Date.UTC(c, idx, 15) - now) < Math.abs(Date.UTC(best, idx, 15) - now) ? c : best));
    } else if (idx < prev) y++;
    prev = idx;
    return { ...r, y };
  });
}

/**
 * Previsão oficial do CPC por trimestre:
 *  - prob: chance (%) de cada faixa do índice [≤−2; −2…−1,5; −1,5…−1; −1…−0,5; neutro; 0,5…1; 1…1,5; 1,5…2; ≥2]
 *  - pct: valor previsto do índice nos percentis [5, 15, 25, 50, 75, 85, 95]
 */
export async function fetchOutlook() {
  const [strengths, outlook] = await Promise.all([fetchText(STRENGTHS_URL), fetchText(OUTLOOK_URL)]);
  const probs = withYears(seasonRows(strengths, 9));
  const pcts = withYears(seasonRows(outlook, 7));
  if (probs.length < 5 || pcts.length < 5) throw new Error('Previsão ENSO: tabelas com formato inesperado');
  for (const p of probs) {
    const sum = p.nums.reduce((a, b) => a + b, 0);
    if (sum < 95 || sum > 105) throw new Error(`Previsão ENSO: probabilidades de ${p.s} somam ${sum}%`);
  }
  const byKey = Object.fromEntries(pcts.map((p) => [`${p.s}${p.y}`, p.nums]));
  return {
    seasons: probs.map((p) => ({ s: p.s, y: p.y, prob: p.nums, pct: byKey[`${p.s}${p.y}`] ?? null })),
    sources: { strengths: STRENGTHS_URL, outlook: OUTLOOK_URL },
  };
}

// ---------- Atlântico tropical ----------
export const ATLANTIC_URL = 'https://www.cpc.ncep.noaa.gov/data/indices/sstoi.atl.indices';

/** Anomalias mensais de TSM do Atlântico tropical norte e sul; o gradiente (norte − sul) desloca a faixa de chuva do Nordeste. */
export async function fetchAtlantic() {
  const text = await fetchText(ATLANTIC_URL);
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const f = line.trim().split(/\s+/).map(Number);
    if (f.length >= 6 && f[0] > 1900 && f.every(Number.isFinite)) rows.push({ y: f[0], m: f[1], natl: f[3], satl: f[5], grad: Math.round((f[3] - f[5]) * 100) / 100 });
  }
  if (rows.length < 100) throw new Error('Atlântico: arquivo com formato inesperado');
  const last3 = rows.slice(-3);
  return { months: rows.slice(-36), grad3: Math.round((last3.reduce((a, r) => a + r.grad, 0) / last3.length) * 100) / 100, until: `${rows.at(-1).y}-${String(rows.at(-1).m).padStart(2, '0')}` };
}
