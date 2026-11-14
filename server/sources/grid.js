// Recorte de grades regulares (lat/lon) pelo contorno de cada estado: devolve os índices das células cujo centro
// cai dentro do polígono (varredura por linhas, regra par-ímpar). Usado para tirar a média de toda a área do estado
// nas grades do SAMeT (0,05°) e do MERGE (0,1°), em vez de poucos pontos.
export const MASK_VERSION = 1;

const polygons = (geom) => (geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates);

/**
 * grid: { lat0, dlat, ny, lon0, dlon, nx } (dlat pode ser negativo; dlon > 0); índice = i * nx + j.
 * Estado pequeno demais para conter um centro de célula fica com a célula mais próxima do ponto do rótulo.
 */
export function rasterize(geom, grid, fallback) {
  const rings = polygons(geom).flat();
  let s = 90, n = -90;
  for (const r of rings) for (const [, y] of r) (s = Math.min(s, y)), (n = Math.max(n, y));
  const iA = Math.round((s - grid.lat0) / grid.dlat);
  const iB = Math.round((n - grid.lat0) / grid.dlat);
  const out = [];
  for (let i = Math.max(0, Math.min(iA, iB)); i <= Math.min(grid.ny - 1, Math.max(iA, iB)); i++) {
    const lat = grid.lat0 + i * grid.dlat;
    const xs = [];
    for (const r of rings)
      for (let k = 0; k < r.length - 1; k++) {
        const [x1, y1] = r[k];
        const [x2, y2] = r[k + 1];
        if (y1 > lat !== y2 > lat) xs.push(x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1));
      }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const j0 = Math.max(0, Math.ceil((xs[k] - grid.lon0) / grid.dlon));
      const j1 = Math.min(grid.nx - 1, Math.floor((xs[k + 1] - grid.lon0) / grid.dlon));
      for (let j = j0; j <= j1; j++) out.push(i * grid.nx + j);
    }
  }
  if (!out.length && fallback) {
    const i = Math.round((fallback[1] - grid.lat0) / grid.dlat);
    const j = Math.round((fallback[0] - grid.lon0) / grid.dlon);
    if (i >= 0 && j >= 0 && i < grid.ny && j < grid.nx) out.push(i * grid.nx + j);
  }
  return Int32Array.from(out);
}

const masksCache = new Map();
/** Máscaras de todas as áreas para uma grade (guardadas na memória enquanto o servidor roda). */
export function masksFor(features, grid) {
  const key = `${MASK_VERSION}|${grid.lat0}|${grid.dlat}|${grid.ny}|${grid.lon0}|${grid.dlon}|${grid.nx}|${features.map((f) => f.properties.uf).join(',')}`;
  if (!masksCache.has(key)) masksCache.set(key, Object.fromEntries(features.map((f) => [f.properties.uf, rasterize(f.geometry, grid, f.properties.label)])));
  return masksCache.get(key);
}

/** Média das células válidas de cada área; área com menos da metade das células válidas fica sem valor. */
export function areaMeans(values, masks, valid, map = (v) => v) {
  const out = {};
  for (const [uf, idx] of Object.entries(masks)) {
    let sum = 0;
    let n = 0;
    for (const k of idx) {
      const v = values[k];
      if (valid(v)) {
        sum += map(v);
        n++;
      }
    }
    if (n && n >= idx.length * 0.5) out[uf] = Math.round((sum / n) * 1000) / 1000;
  }
  return out;
}

/** Assinatura das áreas (para saber quando os dados guardados precisam ser refeitos). */
export const areasSignature = (features) => `${MASK_VERSION}:${features.map((f) => f.properties.uf).sort().join(',')}`;
