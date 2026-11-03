// NASA GIBS: descobre os horários disponíveis das camadas de satélite (WMTS GetCapabilities).
import { fetchText } from '../util.js';

const CAPS_URL = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml';
export const TILE_BASE = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';

export const LAYERS = {
  geocolor: { id: 'GOES-East_ABI_GeoColor', label: 'Nuvens — cor natural (GOES-16/19, 10 min)', subdaily: true },
  ir: { id: 'GOES-East_ABI_Band13_Clean_Infrared', label: 'Infravermelho — topo das nuvens (GOES, 10 min)', subdaily: true },
  viirs: { id: 'VIIRS_NOAA20_CorrectedReflectance_TrueColor', label: 'Cor real VIIRS (diário, alta resolução)', subdaily: false },
  imerg: { id: 'IMERG_Precipitation_Rate', label: 'Chuva estimada IMERG (diário)', subdaily: false },
};

function expandInterval(value, maxCount) {
  const [start, end, period] = value.split('/');
  const m = period?.match(/^PT(\d+)M$/);
  if (!m) return [end || start];
  const step = Number(m[1]) * 60000;
  const out = [];
  for (let t = Date.parse(end); t >= Date.parse(start) && out.length < maxCount; t -= step) out.push(new Date(t).toISOString().replace('.000Z', 'Z'));
  return out;
}

export async function fetchGibsTimes() {
  const xml = await fetchText(CAPS_URL, { timeout: 120000 });
  const result = {};
  for (const [key, layer] of Object.entries(LAYERS)) {
    const i = xml.indexOf(`<ows:Identifier>${layer.id}</ows:Identifier>`);
    if (i < 0) continue;
    const block = xml.slice(xml.lastIndexOf('<Layer>', i), xml.indexOf('</Layer>', i));
    const tms = block.match(/<TileMatrixSet>([^<]*)<\/TileMatrixSet>/)?.[1];
    const format = block.match(/<Format>([^<]*)<\/Format>/)?.[1] || 'image/png';
    const values = [...block.matchAll(/<Value>([^<]*)<\/Value>/g)].map((m) => m[1]);
    const def = block.match(/<Default>([^<]*)<\/Default>/)?.[1];
    let times = [];
    if (layer.subdaily) {
      // percorre os intervalos do mais recente para trás até juntar 3 h de imagens (18 quadros)
      for (let k = values.length - 1; k >= 0 && times.length < 18; k--) times.push(...expandInterval(values[k], 18 - times.length));
      times.sort();
    } else {
      times = [def];
    }
    result[key] = { ...layer, tms, ext: format.includes('jpeg') ? 'jpg' : 'png', latest: def, times };
  }
  if (!result.geocolor) throw new Error('GIBS: camada GOES-East GeoColor não encontrada');
  return { base: TILE_BASE, layers: result };
}
