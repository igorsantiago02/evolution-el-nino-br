// NASA GIBS: descobre os horários disponíveis das camadas de satélite testando os próprios tiles.
// O índice oficial (WMTS GetCapabilities, ~6 MB) às vezes fica horas desatualizado e demora mais de 1 min para baixar,
// enquanto os tiles já existem; por isso perguntamos direto ao servidor de tiles (404 = horário ainda não publicado).
import { pool, sleep } from '../util.js';

export const TILE_BASE = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';
const TEN_MIN = 10 * 60000;
const FRAMES = 18; // 3 h de animação
const SEARCH_STEPS = 48; // procura até 8 h para trás

export const LAYERS = {
  geocolor: { id: 'GOES-East_ABI_GeoColor', label: 'Nuvens — cor natural (GOES-16/19, 10 min)', subdaily: true, tms: 'GoogleMapsCompatible_Level7', ext: 'png' },
  ir: { id: 'GOES-East_ABI_Band13_Clean_Infrared', label: 'Infravermelho — topo das nuvens (GOES, 10 min)', subdaily: true, tms: 'GoogleMapsCompatible_Level6', ext: 'png' },
  viirs: { id: 'VIIRS_NOAA20_CorrectedReflectance_TrueColor', label: 'Cor real VIIRS (diário, alta resolução)', subdaily: false, tms: 'GoogleMapsCompatible_Level9', ext: 'jpg' },
  imerg: { id: 'IMERG_Precipitation_Rate', label: 'Chuva estimada IMERG (diário)', subdaily: false, tms: 'GoogleMapsCompatible_Level6', ext: 'png' },
};

const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');

// A NASA publica cada horário aos poucos: o zoom 3 pode existir enquanto o zoom 4 sobre o Brasil ainda tem buracos.
// Um horário do GOES só vale quando os 4 tiles de zoom 4 que cobrem o Brasil (o zoom inicial do mapa) existem.
const SUBDAILY_TILES = ['4/8/4', '4/8/5', '4/9/4', '4/9/5'];
const DAILY_TILES = ['3/4/2'];

async function tileOnce(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const body = await res.arrayBuffer();
    return res.ok ? body.byteLength : 0;
  } catch {
    return 0;
  } finally {
    clearTimeout(timer);
  }
}

// os servidores da GIBS nem sempre estão sincronizados: o mesmo tile pode responder 200 e depois 404.
// Só damos o tile como inexistente depois de 3 tentativas.
async function tileSize(layer, time, zyx) {
  const url = `${TILE_BASE}/${layer.id}/default/${time}/${layer.tms}/${zyx}.${layer.ext}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const size = await tileOnce(attempt ? `${url}?tentativa=${attempt}` : url);
    if (size > 0) return size;
    await sleep(300);
  }
  return 0;
}

/** Menor tamanho (bytes) entre os tiles sobre o Brasil; 0 se algum ainda não existir (404/erro). */
async function probe(layer, time) {
  const sizes = await Promise.all((layer.subdaily ? SUBDAILY_TILES : DAILY_TILES).map((zyx) => tileSize(layer, time, zyx)));
  return Math.min(...sizes);
}

async function latestSubdaily(layer) {
  const start = Math.floor((Date.now() - TEN_MIN) / TEN_MIN) * TEN_MIN;
  // testa em lotes de 6 horários, do mais recente para trás
  for (let k = 0; k < SEARCH_STEPS; k += 6) {
    const batch = Array.from({ length: 6 }, (_, j) => iso(start - (k + j) * TEN_MIN));
    const sizes = await pool(batch, 6, (t) => probe(layer, t));
    const hit = sizes.findIndex((s) => s > 0);
    if (hit >= 0) return Date.parse(batch[hit]);
    await sleep(200);
  }
  return null;
}

async function subdailyTimes(layer) {
  const latest = await latestSubdaily(layer);
  if (!latest) return [];
  // confirma cada quadro da animação: o GOES às vezes pula um horário
  const candidates = Array.from({ length: FRAMES }, (_, i) => iso(latest - (FRAMES - 1 - i) * TEN_MIN));
  const sizes = await pool(candidates, 6, (t) => probe(layer, t));
  return candidates.filter((_, i) => sizes[i] > 0);
}

async function dailyTime(layer) {
  // o mosaico do dia corrente fica incompleto (tile quase vazio) até o satélite cobrir a região
  for (let d = 0; d < 5; d++) {
    const day = iso(Date.now() - d * 86400000).slice(0, 10);
    if ((await probe(layer, day)) > 4000) return day;
  }
  return null;
}

export async function fetchGibsTimes() {
  const result = {};
  const failed = [];
  for (const [key, layer] of Object.entries(LAYERS)) {
    const times = layer.subdaily ? await subdailyTimes(layer) : [await dailyTime(layer)].filter(Boolean);
    if (!times.length) {
      failed.push(key);
      continue;
    }
    result[key] = { ...layer, latest: times.at(-1), times };
  }
  if (!result.geocolor) throw new Error('GIBS: nenhuma imagem GOES-East GeoColor disponível nas últimas 8 h');
  return { base: TILE_BASE, layers: result, unavailable: failed };
}
