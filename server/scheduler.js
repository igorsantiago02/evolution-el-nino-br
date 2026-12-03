// Coleta automática: cada fonte tem seu próprio ciclo, e o estado de cada coleta fica em /api/status.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import * as cpc from './sources/cpc.js';
import * as crw from './sources/crw.js';
import * as br from './sources/brazil.js';
import { fetchGibsTimes } from './sources/gibs.js';
import * as inmet from './sources/inmet.js';
import * as samet from './sources/samet.js';
import * as merge from './sources/merge.js';
import { fetchCoast } from './sources/coast.js';
import * as ana from './sources/ana.js';
import { fetchRadar, guardarImagens } from './sources/radar.js';
import { DATA_DIR, FRAMES_DIR, ROOT, addDays, isoDate, listFrames, log, pool, readJSON, removeFrame, writeJSON } from './util.js';

const HOUR = 3600e3;
const SEED_DIR = path.join(ROOT, 'server', 'seed');
const DAILY_FRAMES = 90;

export const status = {};

async function runJob(name, fn) {
  const s = (status[name] ??= { ok: null, running: false, lastRun: null, lastSuccess: null, error: null, info: null });
  if (s.running) return;
  s.running = true;
  s.lastRun = new Date().toISOString();
  const t0 = Date.now();
  try {
    s.info = (await fn((info) => (s.info = info))) ?? s.info;
    s.ok = true;
    s.error = null;
    s.lastSuccess = new Date().toISOString();
    log(name, `ok em ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  } catch (err) {
    s.ok = false;
    s.error = String(err.message || err);
    log(name, 'ERRO:', s.error);
  } finally {
    s.running = false;
    await writeJSON('status.json', status).catch(() => {});
  }
}

// ---------- NOAA CPC ----------
async function jobCpc() {
  const [oni, weekly, enso] = await Promise.allSettled([cpc.fetchONI(), cpc.fetchWeekly(), cpc.fetchStatus()]);
  if (oni.status === 'fulfilled') await writeJSON('oni.json', oni.value);
  if (weekly.status === 'fulfilled') await writeJSON('weekly.json', weekly.value);
  if (enso.status === 'fulfilled' && enso.value.status) await writeJSON('enso-status.json', { ...enso.value, fetched: new Date().toISOString() });
  // previsão oficial e índice relativo (seção "O que esperar"): falha aqui não derruba o resto da coleta
  const [roni, outlook] = await Promise.allSettled([cpc.fetchRONI(), cpc.fetchOutlook()]);
  if (roni.status === 'fulfilled') await writeJSON('roni.json', roni.value);
  if (outlook.status === 'fulfilled') await writeJSON('enso-outlook.json', { ...outlook.value, issued: enso.value?.issued ?? null, fetched: new Date().toISOString() });
  else log('cpc', `previsão ENSO: ${outlook.reason?.message}`);
  const atlantic = await cpc.fetchAtlantic().catch((e) => (log('cpc', `Atlântico: ${e.message}`), null));
  if (atlantic) await writeJSON('atlantic.json', { ...atlantic, fetched: new Date().toISOString() });
  const failed = [oni, weekly, enso].filter((r) => r.status === 'rejected');
  if (failed.length === 3) throw failed[0].reason;
  const lastOni = oni.value?.at(-1);
  return {
    oni: lastOni ? `${lastOni.s} ${lastOni.y}: ${lastOni.v}` : null,
    weekly: weekly.value?.at(-1)?.d ?? null,
    alerta: enso.value?.status ?? null,
    boletim: enso.value?.issued ?? null,
    previsao: outlook.status === 'fulfilled' ? `${outlook.value.seasons[0].s} ${outlook.value.seasons[0].y} a ${outlook.value.seasons.at(-1).s} ${outlook.value.seasons.at(-1).y}` : null,
    falhas: failed.map((f) => String(f.reason?.message || f.reason)),
  };
}

// ---------- TSM diária (Coral Reef Watch) ----------
function monthlyDates(fromYm, toYm) {
  const out = [];
  let [y, m] = fromYm.split('-').map(Number);
  const [ty, tm] = toYm.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}-15`);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

async function jobSst(report) {
  const latest = await crw.latestDate();
  const fastLatest = await crw.latestDate(crw.FAST).catch(() => latest);
  const prelimDates = [];
  for (let d = addDays(latest, 1); d <= fastLatest; d = addDays(d, 1)) prelimDates.push(d);

  const index = await readJSON('nino-daily.json', {});
  // preliminares são sempre refeitos: os que o produto oficial já cobre voltam pela fila normal
  for (const d of Object.keys(index)) {
    if (!index[d].prelim) continue;
    delete index[d];
    await removeFrame(d);
  }

  const have = new Set(await listFrames());
  const latestYm = latest.slice(0, 7);
  const start = new Date(`${latest}T00:00:00Z`);
  start.setUTCMonth(start.getUTCMonth() - 18);

  const daily = Array.from({ length: DAILY_FRAMES }, (_, i) => addDays(fastLatest, -i)).filter((d) => d <= latest);
  const recentMonthly = monthlyDates(isoDate(start).slice(0, 7), latestYm).filter((d) => d <= latest);
  // eventos anteriores para o comparativo do globo
  const past = [...monthlyDates('2023-01', '2024-06'), ...monthlyDates('2015-01', '2016-06')];
  const wanted = [...new Set([latest, ...recentMonthly.reverse(), ...daily.slice(1, 15), ...past.slice(0, 18), ...daily.slice(15), ...past.slice(18)])];
  const missing = wanted.filter((d) => !have.has(d));

  let done = 0;
  let failed = 0;
  report({ ultimaData: latest, faltando: missing.length, baixados: 0 });
  await pool(missing, 3, async (date) => {
    try {
      const frame = await crw.fetchFrame(date);
      await writeJSON(`frames/${frame.date}.json`, crw.encodeFrame(frame));
      index[frame.date] = crw.regionMeans(frame);
      done++;
      if (done % 10 === 0) await writeJSON('nino-daily.json', index);
    } catch (err) {
      failed++;
      log('sst', `falha em ${date}: ${err.message}`);
    }
    report({ ultimaData: latest, faltando: missing.length - done - failed, baixados: done, falhas: failed });
  });

  // índices para quadros que existem em disco mas não estão no índice
  const readFrame = async (d) => crw.decodeFrame(JSON.parse(await readFile(path.join(FRAMES_DIR, `${d}.json`), 'utf8')));
  for (const d of await listFrames()) if (!index[d]) index[d] = crw.regionMeans(await readFrame(d));

  // dias ainda não publicados no produto oficial: produto rápido convertido para a base 1991–2020
  const prelimDone = [];
  if (prelimDates.length && (await listFrames()).includes(latest)) {
    try {
      const offset = crw.climOffset(await crw.fetchFrame(latest, crw.FAST), await readFrame(latest));
      await pool(prelimDates, 3, async (date) => {
        const frame = { ...crw.adjustFrame(await crw.fetchFrame(date, crw.FAST), offset), prelim: true, offsetFrom: latest };
        await writeJSON(`frames/${frame.date}.json`, crw.encodeFrame(frame));
        index[frame.date] = { ...crw.regionMeans(frame), prelim: true };
        prelimDone.push(frame.date);
      });
    } catch (err) {
      log('sst', `preliminares indisponíveis: ${err.message}`);
    }
  }

  // mantém quadros diários recentes + todo dia 15 (série mensal permanente)
  const keep = new Set([...wanted, ...prelimDone]);
  for (const d of await listFrames()) if (!keep.has(d) && !d.endsWith('-15')) await removeFrame(d);
  await writeJSON('nino-daily.json', index);
  return {
    ultimaData: latest,
    preliminarAte: prelimDone.length ? prelimDone.sort().at(-1) : null,
    baixados: done,
    falhas: failed,
    quadros: (await listFrames()).length,
  };
}

// ---------- Brasil (IBGE + NASA POWER) ----------
async function jobBrazil(report) {
  // A malha que acompanha o projeto (server/seed) já traz os estados grandes divididos em norte e sul e os pontos de
  // medição de cada área. Os pontos vêm sempre dela, porque as normais guardadas (SAMeT, MERGE) são por ponto.
  const seedGeo = JSON.parse(await readFile(path.join(SEED_DIR, 'br-states.json'), 'utf8'));
  let geo = await readJSON('br-states.json');
  let geoChanged = false;
  if (geo && geo.splitVersion !== br.SPLIT_VERSION) geo = null; // malha guardada de antes da divisão dos estados
  if (!geo || Date.now() - Date.parse(geo.fetched || 0) > 30 * 24 * HOUR) {
    try {
      const fresh = br.splitStates(await br.fetchStatesGeo());
      const seedProps = Object.fromEntries(seedGeo.features.map((f) => [f.properties.uf, f.properties]));
      for (const f of fresh.features) {
        const sp = seedProps[f.properties.uf];
        if (!sp) throw new Error(`área ${f.properties.uf} fora da malha do projeto`);
        f.properties.points = sp.points;
        f.properties.label = sp.label;
      }
      fresh.fetched = new Date().toISOString();
      geo = fresh;
    } catch (err) {
      // a API do IBGE recusa conexões de alguns servidores fora do Brasil: usa a malha que acompanha o projeto
      log('brazil', `IBGE indisponível (${err.message}); usando server/seed/br-states.json`);
      geo = geo ?? seedGeo;
    }
    geoChanged = true;
  }

  // perfis (o que o El Niño costuma causar em cada estado) vêm sempre do código, não da malha guardada em disco:
  // assim um ajuste de perfil vale na próxima coleta, sem esperar a malha ser renovada (30 dias)
  let profilesChanged = false;
  for (const f of geo.features) {
    const prof = br.PROFILES[f.properties.uf];
    if (prof && Object.entries(prof).some(([k, v]) => f.properties[k] !== v)) {
      Object.assign(f.properties, prof);
      profilesChanged = true;
    }
  }
  if (profilesChanged) geoChanged = true;

  const points = geo.features.flatMap((f) => f.properties.points.map((p) => ({ uf: f.properties.uf, lon: p[0], lat: p[1], key: `${p[1]},${p[0]}` })));
  const clim = await readJSON('power-clim.json', {});
  const needClim = points.filter((p) => !clim[p.key]);
  report({ etapa: 'normais 1991–2020', pontos: points.length, faltando: needClim.length });
  await pool(needClim, 3, async (p) => {
    clim[p.key] = await br.powerClimatology(p.lon, p.lat);
  });
  await writeJSON('power-clim.json', clim);

  const end = isoDate(new Date());
  const start = addDays(end, -125);
  report({ etapa: 'observações diárias', pontos: points.length });
  const series = await pool(points, 3, (p) => br.powerDaily(p.lon, p.lat, start, end));
  const okSeries = series.filter((s) => s && !s.error);
  if (okSeries.length < points.length * 0.6) throw new Error(`NASA POWER: só ${okSeries.length}/${points.length} pontos responderam`);

  // As datas vão de início a hoje, sem depender de até onde a NASA POWER (só a reserva) respondeu: se ela devolvesse
  // menos dias, a chuva e a temperatura do CPTEC ficariam presas no último dia dela. Cada ponto é lido pela data.
  const dates = [];
  for (let d = start; d <= end; d = addDays(d, 1)) dates.push(d);
  const posOf = series.map((s) => (s && !s.error ? Object.fromEntries(s.dates.map((d, k) => [d, k])) : null));
  const states = {};
  for (const f of geo.features) {
    const uf = f.properties.uf;
    const idx = points.map((p, i) => (p.uf === uf && series[i] && !series[i].error && clim[p.key] ? i : -1)).filter((i) => i >= 0);
    const mean = (vals) => {
      const v = vals.filter((x) => x != null);
      return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100 : null;
    };
    const at = (i, key, d) => (posOf[i][d] == null ? null : series[i][key][posOf[i][d]]);
    states[uf] = {
      p: dates.map((d) => mean(idx.map((i) => at(i, 'p', d)))),
      t: dates.map((d) => mean(idx.map((i) => at(i, 't', d)))),
      pn: dates.map((d) => mean(idx.map((i) => br.dailyNormal(clim[points[i].key].p, d)))),
      tn: dates.map((d) => mean(idx.map((i) => br.dailyNormal(clim[points[i].key].t, d)))),
      n: idx.length,
    };
  }
  // último dia com dado do NASA POWER (o MERRA-2 chega com alguns dias de atraso)
  let lastPower = dates.length - 1;
  while (lastPower > 0 && Object.values(states).every((s) => s.p[lastPower] == null)) lastPower--;

  const mean = (vals) => {
    const v = vals.filter((x) => x != null);
    return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100 : null;
  };
  // último dia em que a fonte do CPTEC cobre pelo menos 80% dos pontos; exige 90% dos dias até lá e que não esteja parada
  const lastCovered = (daily, name) => {
    const ok = dates.map((d) => !!daily[d] && Object.keys(daily[d]).length >= geo.features.length * 0.8);
    const lastOk = ok.lastIndexOf(true);
    const covered = ok.slice(0, lastOk + 1).filter(Boolean).length;
    if (lastOk < 0 || covered < (lastOk + 1) * 0.9) throw new Error(`${name} cobre só ${covered} de ${lastOk + 1} dias`);
    if (lastOk < lastPower - 3) throw new Error(`${name} parado em ${dates[lastOk]}`);
    return lastOk;
  };
  const notes = [];

  // temperatura do SAMeT (CPTEC/INPE), mais fiel ao Brasil; o NASA POWER fica de reserva
  let tempSource = 'power';
  let lastTemp = lastPower;
  try {
    const sclim = await samet.climatology();
    const daily = await samet.updateDaily(geo.features, dates, report);
    lastTemp = lastCovered(daily, 'SAMeT');
    for (const f of geo.features) {
      const uf = f.properties.uf;
      if (!sclim[uf]) throw new Error(`SAMeT sem normal para ${uf}`);
      states[uf].t = dates.map((d) => daily[d]?.[uf] ?? null);
      states[uf].tn = dates.map((d) => Math.round(br.dailyNormal(sclim[uf], d) * 100) / 100);
    }
    tempSource = 'samet';
  } catch (err) {
    notes.push(String(err.message || err));
    log('brazil', `SAMeT indisponível (${notes.at(-1)}); temperatura do NASA POWER`);
  }

  // chuva do MERGE (CPTEC/INPE): satélite corrigido pelos pluviômetros do Brasil; o NASA POWER fica de reserva
  let rainSource = 'power';
  let lastRain = lastPower;
  let spi = null;
  try {
    const mseed = await merge.seed();
    const daily = await merge.updateDaily(geo.features, dates, report);
    lastRain = lastCovered(daily, 'MERGE');
    for (const f of geo.features) {
      const uf = f.properties.uf;
      if (!mseed.areas[uf]) throw new Error(`MERGE sem normal para ${uf}`);
      states[uf].p = dates.map((d) => (daily[d]?.[uf] == null ? null : Math.round(daily[d][uf] * 100) / 100));
      states[uf].pn = dates.map((d) => Math.round(br.dailyNormal(mseed.areas[uf], d) * 100) / 100);
    }
    rainSource = 'merge';
    spi = mseed.spi;
  } catch (err) {
    notes.push(String(err.message || err));
    log('brazil', `MERGE indisponível (${notes.at(-1)}); chuva do NASA POWER`);
  }

  // a série vai até o último dia em que chuva e temperatura já chegaram
  const last = Math.min(lastRain, lastTemp);
  for (const s of Object.values(states)) for (const k of ['p', 't', 'pn', 'tn']) s[k] = s[k].slice(0, last + 1);
  const days = dates.slice(0, last + 1);

  // a malha só é gravada junto com os dados: se ela mudasse antes (ex.: estado dividido), o site ficaria
  // alguns minutos com áreas novas no mapa e sem dados para elas
  if (geoChanged) await writeJSON('br-states.json', geo);
  await writeJSON('br-climate.json', { updated: new Date().toISOString(), tempSource, rainSource, spi, dates: days, states });
  return {
    ultimoDia: dates[last],
    pontos: okSeries.length,
    temperatura: tempSource === 'samet' ? 'SAMeT/CPTEC' : 'NASA POWER',
    chuva: rainSource === 'merge' ? 'MERGE/CPTEC' : 'NASA POWER',
    aviso: notes.length ? notes.join(' · ') : null,
    // dias que falharam na última coleta (só aparecem quando há falha)
    ...(merge.lastErrors.length ? { falhasChuva: merge.lastErrors.slice(-4) } : {}),
    ...(samet.lastErrors.length ? { falhasTemperatura: samet.lastErrors.slice(-4) } : {}),
  };
}

// ---------- NASA GIBS ----------
async function jobGibs() {
  const times = await fetchGibsTimes();
  await writeJSON('gibs.json', { ...times, fetched: new Date().toISOString() });
  return { geocolor: times.layers.geocolor.latest, quadros: times.layers.geocolor.times.length, indisponiveis: times.unavailable };
}

// ---------- ANA (nível dos rios) ----------
async function jobRivers() {
  if (!ana.hasLogin()) return { aguardando: 'login da ANA (ANA_IDENTIFICADOR e ANA_SENHA no painel do Render)' };
  const { stations, problems } = await ana.fetchRivers();
  // o servidor da ANA às vezes falha no meio da coleta: estação que falhou mantém a última leitura boa
  const previous = await readJSON('rivers.json', { stations: [] });
  const fresh = Object.fromEntries(stations.filter((s) => s.last).map((s) => [s.code, s]));
  const old = Object.fromEntries((previous.stations || []).filter((s) => s.last).map((s) => [s.code, s]));
  const merged = ana.STATIONS.map((st) => fresh[st.code] ?? (old[st.code] ? { ...old[st.code], stale: true } : null)).filter(Boolean);
  if (!merged.length) {
    log('rios', `nenhuma estação com dado: ${problems.join(' · ')} · login: ${JSON.stringify(ana.loginInfo)}`);
    throw new Error('ANA fora do ar ou sem dados nesta coleta');
  }
  await writeJSON('rivers.json', { fetched: new Date().toISOString(), stations: merged });
  // o status é público (aparece no card de fontes): só um resumo; os detalhes técnicos ficam no log do servidor
  if (problems.length) log('rios', `falhas nesta coleta: ${problems.join(' · ')}`);
  const kept = merged.filter((s) => s.stale).length;
  return {
    estacoes: `${Object.keys(fresh).length} de ${ana.STATIONS.length} atualizadas agora`,
    aviso: kept ? `${kept} com a última leitura anterior (servidor da ANA instável)` : null,
  };
}

// ---------- temperatura do mar na costa do Brasil ----------
async function jobMar(report) {
  const coast = await fetchCoast(report);
  await writeJSON('coast-sst.json', coast);
  const missing = coast.segments[0].compare.filter((c) => !c.series.length).map((c) => c.y);
  return { dia: coast.date, trechos: coast.segments.length, aviso: missing.length ? `sem comparação com ${missing.join(', ')} nesta coleta` : null };
}

// ---------- INMET (avisos) ----------
async function jobInmet() {
  const alerts = await inmet.fetchAlerts();
  await writeJSON('inmet-alerts.json', { fetched: new Date().toISOString(), alerts });
  return { avisos: alerts.length, hoje: alerts.filter((a) => a.quando === 'hoje').length, tipos: [...new Set(alerts.map((a) => a.tipo))] };
}

async function jobRadar() {
  const anteriores = (await readJSON('radar.json', {})).radares || [];
  const radares = await guardarImagens(await fetchRadar(), anteriores, path.join(DATA_DIR, 'radar'));
  await writeJSON('radar.json', { fetched: new Date().toISOString(), radares });
  const ultima = radares.map((r) => r.hora).sort().at(-1) ?? null;
  return { radares: radares.length, ultimaVarredura: ultima };
}

export const JOBS = {
  cpc: { fn: jobCpc, every: 6 * HOUR, label: 'NOAA CPC — ONI, índices semanais e alerta ENSO' },
  sst: { fn: jobSst, every: 3 * HOUR, label: 'NOAA Coral Reef Watch — TSM diária global' },
  brazil: { fn: jobBrazil, every: 12 * HOUR, label: 'SAMeT e MERGE (CPTEC/INPE) + NASA POWER + IBGE — temperatura e chuva por estado' },
  gibs: { fn: jobGibs, every: 0.25 * HOUR, label: 'NASA GIBS — imagens de satélite' },
  inmet: { fn: jobInmet, every: 0.5 * HOUR, label: 'INMET — avisos meteorológicos ativos' },
  radar: { fn: jobRadar, every: 10 * 60000, label: 'Radares meteorológicos (INPE/BIG) — chuva agora' },
  rios: { fn: jobRivers, every: 6 * HOUR, label: 'ANA — nível dos rios do Norte e do Nordeste' },
  mar: { fn: jobMar, every: 12 * HOUR, label: 'NOAA Coral Reef Watch — temperatura do mar na costa do Brasil' },
};

export async function runAll() {
  await Promise.all(Object.entries(JOBS).map(([name, j]) => runJob(name, j.fn)));
}

// ---------- dia do boletim ENSO da NOAA ----------
// A discussão ENSO sai na 2ª quinta-feira do mês, por volta das 9h de Washington (≈ 11h de Brasília).
// Nesse dia, das 13h às 21h UTC, a coleta da NOAA roda a cada 15 min até o boletim novo aparecer.
const MONTHS_EN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
export function secondThursday(year, month) {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  return new Date(Date.UTC(year, month, 1 + ((4 - first + 7) % 7) + 7));
}
function issuedDate(text) {
  const m = String(text || '').match(/^(\d{1,2}) ([A-Za-z]+) (\d{4})$/);
  const month = m ? MONTHS_EN.indexOf(m[2].toLowerCase()) : -1;
  return month < 0 ? null : new Date(Date.UTC(+m[3], month, +m[1]));
}
export function bulletinPending(now, issued) {
  const day = secondThursday(now.getUTCFullYear(), now.getUTCMonth());
  const hour = now.getUTCHours();
  const isDay = now.toISOString().slice(0, 10) === day.toISOString().slice(0, 10);
  const last = issuedDate(issued);
  return isDay && hour >= 13 && hour < 21 && !(last && last >= day);
}
async function watchBulletin() {
  const enso = await readJSON('enso-status.json', {});
  if (bulletinPending(new Date(), enso.issued)) await runJob('cpc', JOBS.cpc.fn);
}

export async function startScheduler() {
  setInterval(() => watchBulletin().catch(() => {}), 15 * 60000).unref?.();
  Object.assign(status, await readJSON('status.json', {}));
  for (const s of Object.values(status)) s.running = false;
  for (const [name, job] of Object.entries(JOBS)) {
    status[name] ??= { ok: null, running: false, lastRun: null, lastSuccess: null, error: null, info: null };
    status[name].label = job.label;
    status[name].every = job.every;
    runJob(name, job.fn);
    setInterval(() => runJob(name, job.fn), job.every).unref?.();
  }
}
