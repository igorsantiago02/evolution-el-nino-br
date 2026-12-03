// Radares meteorológicos brasileiros (CAPPI 3 km), integrados pelo INPE e publicados no catálogo STAC
// da Base de Informações Georreferenciadas: https://data.inpe.br/dados/radares-meteorologicos/
// Licença CC-BY 4.0. Cada varredura traz uma imagem PNG transparente já georreferenciada pelo bbox,
// que o site sobrepõe ao mapa sem baixar os netCDF (~1 MB cada).
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fetchJSON, pool, sleep } from '../util.js';

const STAC = 'https://data.inpe.br/bdc/stac/v1/search';
const COLECAO = 'br-weather-radar-cappi-1';
const JANELA_H = 2;          // procura varreduras das últimas 2 h (o INPE publica com ~30 min de atraso)
const VALIDADE_MIN = 90;     // radar sem varredura há mais de 90 min sai do mapa

const OPERADORES = {
  cemaden: 'Cemaden', decea: 'DECEA', inea: 'INEA/RJ', sdcsc: 'Defesa Civil SC', sipam: 'Censipam', censipam: 'Censipam',
  funceme: 'Funceme', apac: 'APAC', simepar: 'Simepar', ipmet: 'IPMet/Unesp', cemig: 'Cemig', defesacivilrs: 'Defesa Civil RS',
};
const NOMES = {
  saofrancisco: 'São Francisco', picocouto: 'Pico do Couto', saoroque: 'São Roque', santatereza: 'Santa Teresa',
  chapeco: 'Chapecó', boavista: 'Boa Vista', macae: 'Macaé', maceio: 'Maceió', petrolina: 'Petrolina', natal: 'Natal',
  salvador: 'Salvador', gama: 'Gama', jaraguari: 'Jaraguari', tresmarias: 'Três Marias', quixeramobim: 'Quixeramobim',
  fortaleza: 'Fortaleza', belem: 'Belém', manaus: 'Manaus', portovelho: 'Porto Velho', santarem: 'Santarém',
  saoluis: 'São Luís', cangucu: 'Canguçu', santiago: 'Santiago', morrodaigreja: 'Morro da Igreja', lontras: 'Lontras',
  ararangua: 'Araranguá', cruzeirodosul: 'Cruzeiro do Sul', tabatinga: 'Tabatinga', saogabriel: 'São Gabriel da Cachoeira',
};
const nomeRadar = (r) => NOMES[r] || r.charAt(0).toUpperCase() + r.slice(1);

/** Última varredura de cada radar a partir dos itens STAC (puro, testável). */
export function ultimasPorRadar(itens, agora = Date.now()) {
  const porRadar = new Map();
  for (const f of itens) {
    const png = f.assets?.thumbnail?.href;
    const quando = Date.parse(f.properties?.datetime);
    if (!png || !Number.isFinite(quando) || !Array.isArray(f.bbox)) continue;
    const chave = `${f.properties.owner}_${f.properties.radar}`;
    if (!porRadar.has(chave) || quando > porRadar.get(chave).quando) porRadar.set(chave, { f, quando, png });
  }
  return [...porRadar.values()]
    .filter((r) => agora - r.quando <= VALIDADE_MIN * 60000)
    .map(({ f, quando, png }) => {
      const [w, s, e, n] = f.bbox.map((v) => Math.round(v * 1e4) / 1e4);
      return {
        id: `${f.properties.owner}_${f.properties.radar}`,
        nome: nomeRadar(f.properties.radar),
        operador: OPERADORES[f.properties.owner] || f.properties.owner.toUpperCase(),
        hora: new Date(quando).toISOString(),
        bbox: [w, s, e, n],
        png,
      };
    })
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt'));
}

export async function fetchRadar(agora = Date.now()) {
  const desde = new Date(agora - JANELA_H * 3600000).toISOString().replace(/\.\d+Z$/, 'Z');
  let url = `${STAC}?collections=${COLECAO}&datetime=${desde}/..&limit=500`;
  const itens = [];
  for (let pagina = 0; url && pagina < 5; pagina++) {
    const r = await fetchJSON(url, { timeout: 45000 });
    itens.push(...(r.features || []));
    url = (r.links || []).find((l) => l.rel === 'next' && (!l.method || l.method === 'GET'))?.href;
  }
  return ultimasPorRadar(itens, agora);
}

/** PNG com novas tentativas: o servidor de imagens do INPE devolve erro 500 em boa parte dos pedidos, ao acaso. */
async function baixarPng(url, tentativas = 5) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
      const buf = Buffer.from(await r.arrayBuffer());
      if (r.ok && buf.subarray(1, 4).toString() === 'PNG') return buf;
      throw new Error(`HTTP ${r.status} em ${url}`);
    } catch (err) {
      if (i >= tentativas) throw err;
      await sleep(1500 * i);
    }
  }
}

/**
 * Guarda a imagem de cada radar no nosso disco e aponta o site para ela, porque o navegador não tenta de novo
 * quando o INPE falha (aparecia o ícone de imagem quebrada). Radar cuja imagem não veio fica com a varredura
 * anterior, se ainda estiver na validade, ou sai do mapa.
 */
export async function guardarImagens(radares, anteriores, dir, agora = Date.now()) {
  await mkdir(dir, { recursive: true });
  const antes = new Map(anteriores.filter((r) => r.png?.startsWith('/api/')).map((r) => [r.id, r]));
  const res = await pool(radares, 4, async (r) => {
    const velho = antes.get(r.id);
    if (velho?.hora === r.hora) return velho;
    try {
      await writeFile(path.join(dir, `${r.id}.png`), await baixarPng(r.png));
      return { ...r, png: `/api/radar/img/${r.id}.png?v=${Date.parse(r.hora)}` };
    } catch {
      return velho && agora - Date.parse(velho.hora) <= VALIDADE_MIN * 60000 ? velho : null;
    }
  });
  return res.filter((r) => r && !r.error);
}
