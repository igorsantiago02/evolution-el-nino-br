// Evolution El Niño no BR — servidor HTTP (API + site estático), sem dependências externas.
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { JOBS, runAll, startScheduler, status } from './scheduler.js';
import { DATA_DIR, FRAMES_DIR, ROOT, ensureDirs, listFrames, log, readJSON } from './util.js';
import * as feedback from './feedback.js';

const PORT = Number(process.env.PORT) || 5173;
const PUBLIC_DIR = path.join(ROOT, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function send(req, res, code, body, type = 'application/json; charset=utf-8', maxAge = 300) {
  const headers = { 'Content-Type': type, 'Cache-Control': `public, max-age=${maxAge}` };
  let buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  if (buf.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    buf = gzipSync(buf);
    headers['Content-Encoding'] = 'gzip';
  }
  res.writeHead(code, headers);
  res.end(buf);
}

// ETag do arquivo (tamanho + data de gravação). O proxy do Render devolve como fraco (W/"..."): compara sem o prefixo.
const etagOf = (info) => `"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
const matches = (req, etag) => String(req.headers['if-none-match'] || '').split(',').map((t) => t.trim().replace(/^W\//, '')).includes(etag);

async function sendDataFile(req, res, file) {
  try {
    const full = path.join(DATA_DIR, file);
    const etag = etagOf(await stat(full));
    // no-cache + ETag: o navegador confere a cada visita e só baixa de novo se o dado mudou (senão 304, sem corpo).
    // Antes era max-age de até 1 h, e quem tinha visitado via dados velhos depois de uma atualização.
    const headers = { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-cache', ETag: etag };
    if (matches(req, etag)) {
      res.writeHead(304, headers);
      return res.end();
    }
    let buf = await readFile(full);
    if (buf.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
      buf = gzipSync(buf);
      headers['Content-Encoding'] = 'gzip';
    }
    res.writeHead(200, headers);
    res.end(buf);
  } catch {
    send(req, res, 503, JSON.stringify({ error: 'Dados ainda sendo coletados. Tente novamente em instantes.', pending: true }), MIME['.json'], 0);
  }
}

// ---------- quem está vendo agora ----------
// Cada aba aberta manda um código aleatório a cada 30 s; conta quem deu sinal nos últimos 75 s.
// Fica só na memória: sem cookie, sem IP, sem nada gravado em disco.
const PRESENCE_WINDOW = 75000;
const PRESENCE_MAX = 50000;
const presence = new Map();
function presenceCount(now = Date.now()) {
  for (const [id, t] of presence) if (now - t > PRESENCE_WINDOW) presence.delete(id);
  return presence.size;
}
setInterval(presenceCount, 30000).unref();

const API = {
  '/api/presenca': (req, res) => {
    const id = new URL(req.url, 'http://localhost').searchParams.get('id') || '';
    if (/^[a-z0-9]{8,32}$/.test(id) && (presence.has(id) || presence.size < PRESENCE_MAX)) presence.set(id, Date.now());
    send(req, res, 200, JSON.stringify({ agora: presenceCount() }), MIME['.json'], 0);
  },
  // commit em produção (o Render preenche RENDER_GIT_COMMIT): o CI espera o deploy novo antes de testar
  '/healthz': (req, res) => send(req, res, 200, JSON.stringify({ ok: true, commit: process.env.RENDER_GIT_COMMIT || null }), MIME['.json'], 0),
  '/api/status': (req, res) =>
    send(req, res, 200, JSON.stringify({ now: new Date().toISOString(), jobs: status, schedule: Object.fromEntries(Object.entries(JOBS).map(([k, j]) => [k, j.every])) }), MIME['.json'], 0),
  '/api/oni': (req, res) => sendDataFile(req, res, 'oni.json'),
  '/api/weekly': (req, res) => sendDataFile(req, res, 'weekly.json'),
  '/api/enso-status': (req, res) => sendDataFile(req, res, 'enso-status.json'),
  '/api/enso-outlook': (req, res) => sendDataFile(req, res, 'enso-outlook.json'),
  '/api/roni': (req, res) => sendDataFile(req, res, 'roni.json'),
  '/api/atlantic': (req, res) => sendDataFile(req, res, 'atlantic.json'),
  '/api/nino-daily': (req, res) => sendDataFile(req, res, 'nino-daily.json'),
  '/api/brazil/geo': (req, res) => sendDataFile(req, res, 'br-states.json'),
  '/api/brazil/climate': (req, res) => sendDataFile(req, res, 'br-climate.json'),
  '/api/gibs': (req, res) => sendDataFile(req, res, 'gibs.json'),
  '/api/inmet/avisos': (req, res) => sendDataFile(req, res, 'inmet-alerts.json'),
  '/api/radar': (req, res) => sendDataFile(req, res, 'radar.json'),
  '/api/rios': (req, res) => sendDataFile(req, res, 'rivers.json'),
  '/api/mar': (req, res) => sendDataFile(req, res, 'coast-sst.json'),
  // opiniões: GET lista as aprovadas; POST envia uma nova (fica aguardando aprovação)
  '/api/feedback': async (req, res) => {
    if (req.method === 'POST') {
      const [code, body] = await feedback.submit(req);
      return send(req, res, code, JSON.stringify(body), MIME['.json'], 0);
    }
    const body = JSON.stringify({ items: await feedback.list() });
    const etag = `"${createHash('sha1').update(body).digest('base64url').slice(0, 16)}"`;
    if (matches(req, etag)) {
      res.writeHead(304, { 'Cache-Control': 'no-cache', ETag: etag });
      return res.end();
    }
    res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-cache', ETag: etag });
    res.end(body);
  },
  '/api/feedback/moderar': async (req, res) => {
    const [code, body] = await feedback.moderate(req);
    send(req, res, code, JSON.stringify(body), MIME['.json'], 0);
  },
  '/api/sst/frames': async (req, res) => {
    const dates = await listFrames();
    const index = await readJSON('nino-daily.json', {});
    send(req, res, 200, JSON.stringify({ dates, prelim: dates.filter((d) => index[d]?.prelim) }), MIME['.json'], 60);
  },
};

async function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.resolve(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR)) return send(req, res, 403, 'Proibido', 'text/plain');
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
    // no-cache + ETag: o navegador sempre confere, mas só baixa de novo se o arquivo mudou (senão recebe 304, sem corpo)
    const etag = etagOf(info);
    const headers = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: etag };
    if (matches(req, etag)) {
      res.writeHead(304, headers);
      return res.end();
    }
    res.writeHead(200, headers);
    createReadStream(file).pipe(res);
  } catch {
    send(req, res, 404, 'Não encontrado', 'text/plain; charset=utf-8', 0);
  }
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  try {
    if (API[pathname]) return await API[pathname](req, res);
    const frame = pathname.match(/^\/api\/sst\/frame\/(\d{4}-\d{2}-\d{2})$/);
    if (frame) {
      try {
        return send(req, res, 200, await readFile(path.join(FRAMES_DIR, `${frame[1]}.json`)), MIME['.json'], 86400);
      } catch {
        return send(req, res, 404, JSON.stringify({ error: 'Quadro não disponível' }));
      }
    }
    const radarImg = pathname.match(/^\/api\/radar\/img\/([a-z0-9_]+)\.png$/);
    if (radarImg) {
      try {
        return send(req, res, 200, await readFile(path.join(DATA_DIR, 'radar', `${radarImg[1]}.png`)), MIME['.png'], 600);
      } catch {
        return send(req, res, 404, JSON.stringify({ error: 'Imagem de radar não disponível' }));
      }
    }
    if (pathname.startsWith('/api/')) return send(req, res, 404, JSON.stringify({ error: 'Rota inexistente' }));
    return await serveStatic(req, res, pathname);
  } catch (err) {
    log('http', err);
    send(req, res, 500, JSON.stringify({ error: 'Erro interno' }));
  }
});

await ensureDirs();
if (process.argv.includes('--update-once')) {
  await runAll();
  log('main', 'coleta concluída');
  process.exit(0);
} else {
  server.listen(PORT, () => log('main', `Evolution El Niño no BR em http://localhost:${PORT}`));
  startScheduler();
  // a plataforma de hospedagem manda SIGTERM a cada novo deploy
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
}
