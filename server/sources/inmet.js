// Avisos meteorológicos ativos do INMET (os mesmos de avisos.inmet.gov.br): baixa umidade, onda de calor, tempestade etc.
import { fetchJSON } from '../util.js';

const ALERTS = 'https://apiprevmet3.inmet.gov.br/avisos/ativos';

const round = (c) => (Array.isArray(c[0]) ? c.map(round) : [Math.round(c[0] * 1000) / 1000, Math.round(c[1] * 1000) / 1000]);

/** Municípios por UF a partir de "Caicó - RN (2402006),Currais Novos - RN (2403103),…". */
function municipiosPorUf(text) {
  const out = {};
  for (const m of String(text || '').matchAll(/ - ([A-Z]{2}) \(\d+\)/g)) out[m[1]] = (out[m[1]] || 0) + 1;
  return out;
}

function parseArea(poligono) {
  try {
    const g = typeof poligono === 'string' ? JSON.parse(poligono) : poligono;
    return g?.type && g.coordinates ? { type: g.type, coordinates: round(g.coordinates) } : null;
  } catch {
    return null;
  }
}

export async function fetchAlerts() {
  const data = await fetchJSON(ALERTS, { timeout: 45000 });
  const list = [...(data.hoje || []).map((a) => [a, 'hoje']), ...(data.futuro || []).map((a) => [a, 'futuro'])];
  return list
    .filter(([a]) => !a.encerrado)
    .map(([a, quando]) => {
      const porUf = municipiosPorUf(a.municipios);
      return {
        id: a.id,
        tipo: a.descricao,
        severidade: a.severidade,
        cor: a.aviso_cor,
        quando,
        inicio: a.inicio, // horário de Brasília, "AAAA-MM-DD HH:MM"
        fim: a.fim,
        ufs: Object.keys(porUf).sort(),
        municipios: porUf,
        riscos: a.riscos || [],
        instrucoes: a.instrucoes || [],
        area: parseArea(a.poligono),
      };
    });
}
