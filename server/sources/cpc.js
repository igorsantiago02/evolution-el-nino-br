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
