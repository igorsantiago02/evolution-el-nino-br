// Nível dos rios (cota, em metros) nas principais estações do Norte e do Nordeste, pela API HidroWeb da ANA.
// O login fica nas variáveis de ambiente ANA_IDENTIFICADOR e ANA_SENHA (painel do Render), nunca no código.
// Documentação: https://www.ana.gov.br/hidrowebservice/swagger-ui.html
import { log } from '../util.js';

const BASE = 'https://www.ana.gov.br/hidrowebservice/EstacoesTelemetricas';
const UA = 'EvolutionElNinoBR/1.0 (monitoramento ENSO)';

// estações de referência; nome, rio e município exibidos vêm sempre do inventário da ANA
export const STATIONS = [
  { code: 14990000, label: 'Rio Negro em Manaus', region: 'Norte' },
  { code: 14100000, label: 'Rio Solimões em Manacapuru', region: 'Norte' },
  { code: 15400000, label: 'Rio Madeira em Porto Velho', region: 'Norte' },
  { code: 17050001, label: 'Rio Amazonas em Óbidos', region: 'Norte' },
  { code: 17730000, label: 'Rio Tapajós em Itaituba', region: 'Norte' },
  { code: 14620000, label: 'Rio Branco em Boa Vista', region: 'Norte' },
  { code: 48020000, label: 'Rio São Francisco em Juazeiro', region: 'Nordeste' },
  { code: 34690000, label: 'Rio Parnaíba em Teresina', region: 'Nordeste' },
];

export const hasLogin = () => Boolean(process.env.ANA_IDENTIFICADOR && process.env.ANA_SENHA);

let token = null;
let tokenAt = 0;

async function request(path, params, headers = {}) {
  const url = new URL(`${BASE}/${path}`);
  for (const [k, v] of Object.entries(params || {})) if (v != null) url.searchParams.set(k, String(v));
  let res;
  // o servidor da ANA às vezes demora e devolve 502/503/504: tenta de novo até 3 vezes
  for (let attempt = 0; ; attempt++) {
    res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(60000) }).catch((e) => ({ ok: false, status: 0, text: async () => String(e.message) }));
    if (![0, 502, 503, 504].includes(res.status) || attempt >= 2) break;
    await new Promise((r) => setTimeout(r, 4000 * (attempt + 1)));
  }
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* resposta não JSON */
  }
  if (!res.ok) throw new Error(`ANA ${path}: HTTP ${res.status}${body?.message ? ` (${body.message})` : ''}`);
  return body;
}

/** Todas as strings da resposta com o caminho de cada uma (ex.: "items.tokenautenticacao"). */
function strings(obj, prefix = '', out = []) {
  if (obj && typeof obj === 'object')
    for (const [k, v] of Object.entries(obj)) {
      const path = prefix ? `${prefix}.${k}` : k;
      if (typeof v === 'string') out.push([path, v]);
      else strings(v, path, out);
    }
  return out;
}

// diagnóstico do login: só a ESTRUTURA da resposta (nomes de campos), nunca valores, token ou senha
export let loginInfo = null;

async function auth() {
  if (token && Date.now() - tokenAt < 45 * 60000) return token;
  // o login vai só nos cabeçalhos da requisição para a própria ANA; nada é gravado nem registrado
  const body = await request('OAUth/v1', null, { Identificador: process.env.ANA_IDENTIFICADOR, Senha: process.env.ANA_SENHA });
  const all = strings(body);
  const looksJwt = (v) => /^[\w-]+\.[\w-]+\.[\w-]+$/.test(v.replace(/^Bearer\s+/i, ''));
  // prefere um valor com cara de JWT (xxx.yyy.zzz); senão, o campo com "token" no nome que tiver o valor mais longo
  const chosen = all.find(([, v]) => looksJwt(v)) ?? all.filter(([k]) => /token/i.test(k)).sort((a, b) => b[1].length - a[1].length)[0];
  loginInfo = {
    campos: all.map(([k]) => k).slice(0, 15),
    usado: chosen?.[0] ?? null,
    pareceJWT: chosen ? looksJwt(chosen[1]) : false,
    tamanho: chosen?.[1]?.length ?? 0,
  };
  if (!chosen) throw new Error(`ANA: login sem token na resposta (campos: ${loginInfo.campos.join(', ') || 'nenhum'})`);
  token = chosen[1].replace(/^Bearer\s+/i, '');
  tokenAt = Date.now();
  return token;
}

async function api(path, params) {
  const t = await auth();
  const body = await request(path, params, { Authorization: `Bearer ${t}` });
  return Array.isArray(body?.items) ? body.items : Array.isArray(body) ? body : [];
}

const num = (v) => {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
const pick = (item, re) => {
  const k = Object.keys(item).find((key) => re.test(key));
  return k ? item[k] : null;
};
const isoDay = (v) => (v ? String(v).replace(' ', 'T').slice(0, 10) : null);

/** Nome, rio, município e posição da estação, como cadastrados na ANA. */
async function inventory(code) {
  const items = await api('HidroInventarioEstacoes/v1', { 'Código da Estação': code });
  const it = items[0];
  if (!it) return null;
  return {
    nome: pick(it, /^estacao_?nome$|nome_?estacao|^nome$/i),
    rio: pick(it, /rio_?nome|nome_?rio/i),
    municipio: pick(it, /municipio_?nome|nome_?municipio/i),
    uf: pick(it, /^uf|uf_?(sigla|estacao)|unidade_?federativa_?sigla/i),
    lat: num(pick(it, /latitude/i)),
    lon: num(pick(it, /longitude/i)),
  };
}

const addDaysIso = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/**
 * Cota média de cada dia (em cm) das estações telemétricas entre start e end.
 * A API devolve no máximo 30 dias por pedido, então busca em blocos de 30 dias de trás para frente.
 */
async function telemetricDaily(code, start, end) {
  const byDay = {};
  let sampleKeys = [];
  for (let d = end; d >= start; d = addDaysIso(d, -30)) {
    const items = await api('HidroinfoanaSerieTelemetricaAdotada/v1', {
      'Código da Estação': code,
      'Tipo Filtro Data': 'DATA_LEITURA',
      'Data de Busca (yyyy-MM-dd)': d,
      'Range Intervalo de busca': 'DIAS_30',
    });
    if (!sampleKeys.length && items[0]) sampleKeys = Object.keys(items[0]).slice(0, 25);
    for (const it of items) {
      const day = isoDay(pick(it, /data_?hora_?medicao|data_?hora|^data/i));
      const v = num(pick(it, /^cota_?adotada$|^cota$|cota/i));
      if (!day || v == null || day < start || day > end) continue;
      (byDay[day] ??= []).push(v);
    }
  }
  const days = {};
  for (const [d, vals] of Object.entries(byDay)) days[d] = vals.reduce((a, b) => a + b, 0) / vals.length;
  return { days, sampleKeys };
}

/** Cotas diárias das estações convencionais num período (registros mensais com colunas Cota01…Cota31). */
async function history(code, start, end) {
  const items = await api('HidroSerieCotas/v1', {
    'Código da Estação': code,
    'Tipo Filtro Data': 'DATA_LEITURA',
    'Data Inicial (yyyy-MM-dd)': start,
    'Data Final (yyyy-MM-dd)': end,
  });
  const out = {};
  const level = {};
  for (const it of items) {
    const month = isoDay(pick(it, /data_?hora_?dado|data_?hora|^data/i));
    if (!month) continue;
    const consist = num(pick(it, /consistencia/i)) ?? 1; // 2 = consistido, 1 = bruto: prefere o consistido
    for (const [k, v] of Object.entries(it)) {
      const m = k.match(/^cota_?(\d{2})$/i);
      const val = num(v);
      if (!m || val == null) continue;
      const day = `${month.slice(0, 8)}${m[1]}`;
      if (!level[day] || consist >= level[day]) {
        out[day] = val;
        level[day] = consist;
      }
    }
  }
  return { days: out, sampleKeys: items[0] ? Object.keys(items[0]).slice(0, 25) : [] };
}

/** Junta tudo por estação: nível atual, últimos 30 dias e os mesmos dias em 2023 (seca recorde) e no ano passado. */
export async function fetchRivers() {
  const now = new Date();
  const y = now.getUTCFullYear();
  const from = new Date(now.getTime() - 120 * 86400000).toISOString().slice(0, 10);
  const to = now.toISOString().slice(0, 10);
  const shift = (d, years) => `${Number(d.slice(0, 4)) - years}${d.slice(4)}`;
  const out = [];
  const problems = [];
  for (const st of STATIONS) {
    try {
      const inv = await inventory(st.code).catch((e) => (problems.push(`${st.code} inventário: ${e.message}`), null));
      // um período: convencional (régua lida à mão, consistida) e, se vier incompleta, completa com a telemétrica
      const period = async (start, end) => {
        const conv = await history(st.code, start, end).catch(() => ({ days: {}, sampleKeys: [] }));
        if (Object.keys(conv.days).length >= 90) return conv;
        const tele = await telemetricDaily(st.code, start, end).catch(() => ({ days: {}, sampleKeys: [] }));
        return { days: { ...tele.days, ...conv.days }, sampleKeys: conv.sampleKeys.length ? conv.sampleKeys : tele.sampleKeys };
      };
      const recent = await telemetricDaily(st.code, from, to);
      const conv = await history(st.code, from, to).catch(() => ({ days: {} }));
      // mesmo período em 2023 (seca recorde) e no ano anterior
      const ref2023 = await period(shift(from, y - 2023), shift(to, y - 2023)).catch((e) => (problems.push(`${st.code} 2023: ${e.message}`), { days: {} }));
      const refLast = await period(shift(from, 1), shift(to, 1)).catch(() => ({ days: {} }));
      // série recente: convencional completada pela telemétrica (que é a mais atual)
      const series = { ...conv.days, ...recent.days };
      const days = Object.keys(series).sort();
      const last = days.at(-1);
      out.push({
        code: st.code,
        label: st.label,
        region: st.region,
        ana: inv,
        unit: 'cm',
        last: last ? { day: last, value: series[last] } : null,
        series: days.map((d) => [d, Math.round(series[d])]),
        y2023: Object.entries(ref2023.days).sort().map(([d, v]) => [`${y}${d.slice(4)}`, Math.round(v)]),
        lastYear: Object.entries(refLast.days).sort().map(([d, v]) => [`${y}${d.slice(4)}`, Math.round(v)]),
        sampleKeys: { telemetrica: recent.sampleKeys, convencional: conv.sampleKeys },
      });
    } catch (err) {
      problems.push(`${st.code}: ${err.message}`);
      log('rios', `${st.code}: ${err.message}`);
    }
  }
  return { stations: out, problems };
}
