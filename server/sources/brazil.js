// Malha dos estados (IBGE), pontos de amostragem por estado e clima observado (NASA POWER / MERRA-2).
import { fetchJSON } from '../util.js';

const IBGE_MESH =
  'https://servicodados.ibge.gov.br/api/v3/malhas/paises/BR?formato=application/vnd.geo+json&qualidade=intermediaria&intrarregiao=UF';
const IBGE_STATES = 'https://servicodados.ibge.gov.br/api/v1/localidades/estados';
const POWER_CLIM = 'https://power.larc.nasa.gov/api/temporal/climatology/point';
const POWER_DAILY = 'https://power.larc.nasa.gov/api/temporal/daily/point';

/**
 * Assinatura típica do El Niño por estado (síntese da literatura do CPTEC/INPE e INMET).
 * pSign: sinal esperado na chuva (-1 déficit, +1 excesso, 0 sem sinal robusto); pSens/tSens: peso 0–1.
 */
export const PROFILES = {
  AC: { pSign: -1, pSens: 0.5, tSens: 0.8, impact: 'Chuvas abaixo da média no sudoeste da Amazônia e rios mais baixos; aumento do risco de queimadas.', season: 'Mais sensível de agosto a dezembro.' },
  AM: { pSign: -1, pSens: 1, tSens: 0.9, impact: 'Seca na Amazônia central e norte: rios Negro e Solimões em níveis muito baixos, isolamento de comunidades e calor extremo.', season: 'Mais sensível de agosto a dezembro (vazante) e na estação chuvosa seguinte.' },
  AP: { pSign: -1, pSens: 1, tSens: 0.8, impact: 'Redução forte das chuvas no extremo norte, com estiagem prolongada.', season: 'Mais sensível de dezembro a maio (estação chuvosa).' },
  PA: { pSign: -1, pSens: 1, tSens: 0.9, impact: 'Déficit de chuva no leste e norte do Pará, rios baixos e mais focos de queimadas.', season: 'Mais sensível de dezembro a maio e na seca de agosto a novembro.' },
  RO: { pSign: -1, pSens: 0.5, tSens: 0.8, impact: 'Tendência de chuvas abaixo da média e temperaturas elevadas.', season: 'Mais sensível de setembro a dezembro (início das chuvas).' },
  RR: { pSign: -1, pSens: 1, tSens: 0.8, impact: 'Estiagem severa e alto risco de incêndios florestais e em savanas.', season: 'Mais sensível de dezembro a abril.' },
  TO: { pSign: -1, pSens: 0.7, tSens: 0.9, impact: 'Atraso e irregularidade no início da estação chuvosa, com calor acima da média.', season: 'Mais sensível de outubro a março.' },
  MA: { pSign: -1, pSens: 0.9, tSens: 0.8, impact: 'Chuvas abaixo da média, especialmente no centro-norte do estado.', season: 'Mais sensível de fevereiro a maio (quadra chuvosa).' },
  PI: { pSign: -1, pSens: 0.9, tSens: 0.8, impact: 'Seca no semiárido e redução da produção agrícola de sequeiro.', season: 'Mais sensível de janeiro a abril.' },
  CE: { pSign: -1, pSens: 1, tSens: 0.7, impact: 'Seca no semiárido: menor recarga de açudes e perdas na agricultura familiar.', season: 'Mais sensível de fevereiro a maio (quadra chuvosa).' },
  RN: { pSign: -1, pSens: 1, tSens: 0.7, impact: 'Chuvas abaixo da média no sertão potiguar e reservatórios em queda.', season: 'Mais sensível de fevereiro a maio.' },
  PB: { pSign: -1, pSens: 0.9, tSens: 0.7, impact: 'Estiagem no sertão e no cariri paraibano.', season: 'Mais sensível de fevereiro a maio.' },
  PE: { pSign: -1, pSens: 0.8, tSens: 0.7, impact: 'Seca no sertão pernambucano; no litoral o sinal é mais fraco.', season: 'Mais sensível de fevereiro a maio (sertão).' },
  AL: { pSign: -1, pSens: 0.5, tSens: 0.7, impact: 'Tendência de chuvas abaixo da média no sertão alagoano.', season: 'Mais sensível de março a julho.' },
  SE: { pSign: -1, pSens: 0.5, tSens: 0.7, impact: 'Tendência de redução das chuvas no semiárido sergipano.', season: 'Mais sensível de março a julho.' },
  BA: { pSign: -1, pSens: 0.6, tSens: 0.8, impact: 'Seca no norte e no semiárido baiano; no sul do estado o sinal é fraco.', season: 'Mais sensível de novembro a abril.' },
  MT: { pSign: 0, pSens: 0.3, tSens: 1, impact: 'Calor acima da média e chuvas irregulares no início da safra; sinal na chuva é fraco.', season: 'Mais sensível de setembro a dezembro.' },
  // MS é transição entre o Centro-Oeste (calor, chuva irregular) e o Sul (mais chuva, só no extremo sul): no estado
  // como um todo o sinal confiável é o calor, por isso a chuva não entra no índice
  MS: { pSign: 0, pSens: 0.3, tSens: 1, impact: 'Temperaturas acima da média e chuva irregular; só o extremo sul do estado tende a ter mais chuva na primavera.', season: 'Mais sensível de setembro a dezembro.' },
  GO: { pSign: 0, pSens: 0.3, tSens: 1, impact: 'Temperaturas acima da média e ondas de calor; sinal na chuva é fraco.', season: 'Mais sensível de setembro a dezembro.' },
  DF: { pSign: 0, pSens: 0.3, tSens: 1, impact: 'Calor acima da média e baixa umidade prolongada.', season: 'Mais sensível de agosto a outubro.' },
  MG: { pSign: 0, pSens: 0.3, tSens: 1, impact: 'Ondas de calor mais frequentes; chuva sem sinal robusto (norte de MG tende a secar).', season: 'Mais sensível de setembro a dezembro.' },
  ES: { pSign: 0, pSens: 0.3, tSens: 0.9, impact: 'Temperaturas acima da média; sinal na chuva é fraco.', season: 'Sinal mais claro na temperatura.' },
  RJ: { pSign: 0, pSens: 0.3, tSens: 0.9, impact: 'Calor acima da média, principalmente no inverno e na primavera.', season: 'Sinal mais claro na temperatura.' },
  SP: { pSign: 1, pSens: 0.35, tSens: 1, impact: 'Ondas de calor; sul do estado pode ter mais chuva na primavera.', season: 'Mais sensível de junho a novembro.' },
  PR: { pSign: 1, pSens: 0.9, tSens: 0.5, impact: 'Chuvas acima da média, cheias no Rio Iguaçu e excesso de umidade nas lavouras.', season: 'Mais sensível na primavera (outubro a dezembro) e no outono/inverno (maio a julho).' },
  SC: { pSign: 1, pSens: 1, tSens: 0.5, impact: 'Chuva acima da média, enchentes no Vale do Itajaí e deslizamentos.', season: 'Mais sensível na primavera (outubro a dezembro) e no outono/inverno (maio a julho).' },
  RS: { pSign: 1, pSens: 1, tSens: 0.5, impact: 'Excesso de chuva, enchentes e cheias de rios (como em 2023 e 2024).', season: 'Mais sensível na primavera (outubro a dezembro) e no outono/inverno (maio a julho).' },
};

export async function fetchStatesGeo() {
  const [geo, states] = await Promise.all([fetchJSON(IBGE_MESH, { timeout: 90000 }), fetchJSON(IBGE_STATES)]);
  const byId = new Map(states.map((s) => [String(s.id), s]));
  for (const f of geo.features) {
    const s = byId.get(String(f.properties.codarea));
    if (!s) continue;
    f.properties = {
      code: s.id,
      uf: s.sigla,
      name: s.nome,
      region: s.regiao.nome,
      regionCode: s.regiao.sigla,
      ...PROFILES[s.sigla],
    };
  }
  geo.features = geo.features.filter((f) => f.properties.uf);
  if (geo.features.length !== 27) throw new Error(`IBGE: esperado 27 estados, recebido ${geo.features.length}`);
  return geo;
}

// ---------- geometria ----------

function ringContains(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function polygons(geom) {
  return geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
}

export function geomContains(geom, x, y) {
  return polygons(geom).some((poly) => ringContains(poly[0], x, y) && !poly.slice(1).some((h) => ringContains(h, x, y)));
}

export function geomBBox(geom) {
  let [w, s, e, n] = [180, 90, -180, -90];
  for (const poly of polygons(geom))
    for (const [x, y] of poly[0]) {
      w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y);
    }
  return [w, s, e, n];
}

/** Ponto interno representativo: centro da maior "linha" horizontal dentro do polígono. */
export function labelPoint(geom) {
  const [w, s, e, n] = geomBBox(geom);
  let best = null;
  for (let k = 1; k < 20; k++) {
    const y = s + ((n - s) * k) / 20;
    let run = 0;
    let start = null;
    for (let i = 0; i <= 200; i++) {
      const x = w + ((e - w) * i) / 200;
      if (geomContains(geom, x, y)) {
        if (start === null) start = x;
        run = x - start;
        if (!best || run > best.len) best = { len: run, x: start + run / 2, y };
      } else start = null;
    }
  }
  return best ? [best.x, best.y] : [(w + e) / 2, (s + n) / 2];
}

/** Gera de 3 a 8 pontos de amostragem dentro de cada estado (grade adaptativa). */
export function samplePoints(geom) {
  const [w, s, e, n] = geomBBox(geom);
  for (const step of [2.5, 2, 1.5, 1, 0.7, 0.5, 0.3, 0.2]) {
    const pts = [];
    for (let y = s + step / 2; y < n; y += step)
      for (let x = w + step / 2; x < e; x += step) if (geomContains(geom, x, y)) pts.push([+x.toFixed(2), +y.toFixed(2)]);
    if (pts.length >= 3) {
      if (pts.length <= 8) return pts;
      const out = [];
      for (let i = 0; i < 8; i++) out.push(pts[Math.floor((i * pts.length) / 8)]);
      return out;
    }
  }
  return [labelPoint(geom).map((v) => +v.toFixed(2))];
}

// ---------- NASA POWER ----------

const MONTH_KEYS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** Normal climatológica mensal 1991–2020 (chuva em mm/dia, temperatura a 2 m em °C). */
export async function powerClimatology(lon, lat) {
  const url = `${POWER_CLIM}?parameters=PRECTOTCORR,T2M&community=AG&longitude=${lon}&latitude=${lat}&start=1991&end=2020&format=JSON`;
  const json = await fetchJSON(url, { timeout: 60000 });
  const p = json.properties.parameter;
  return { p: MONTH_KEYS.map((k) => p.PRECTOTCORR[k]), t: MONTH_KEYS.map((k) => p.T2M[k]) };
}

export async function powerDaily(lon, lat, start, end) {
  const url = `${POWER_DAILY}?parameters=PRECTOTCORR,T2M&community=AG&longitude=${lon}&latitude=${lat}&start=${start.replaceAll('-', '')}&end=${end.replaceAll('-', '')}&format=JSON`;
  const json = await fetchJSON(url, { timeout: 60000 });
  const p = json.properties.parameter;
  const days = Object.keys(p.PRECTOTCORR).sort();
  const val = (v) => (v === -999 || v == null ? null : v);
  return {
    dates: days.map((d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`),
    p: days.map((d) => val(p.PRECTOTCORR[d])),
    t: days.map((d) => val(p.T2M[d])),
  };
}

/** Interpola a normal mensal para um dia (centro de cada mês = dia 15). */
export function dailyNormal(monthly, dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const m = d.getUTCMonth();
  const day = d.getUTCDate();
  const daysInMonth = new Date(Date.UTC(d.getUTCFullYear(), m + 1, 0)).getUTCDate();
  const other = day >= 15 ? (m + 1) % 12 : (m + 11) % 12;
  const frac = day >= 15 ? (day - 15) / daysInMonth : (15 - day) / daysInMonth;
  return monthly[m] * (1 - frac) + monthly[other] * frac;
}
