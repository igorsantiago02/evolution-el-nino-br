// Opiniões dos visitantes: qualquer um envia; só aparecem no site depois de aprovadas na página de moderação.
// Guardadas em DATA_DIR/feedback.json. Sem e-mail, sem IP gravado: o limite de envios usa só um código temporário na memória.
// A moderação exige a chave FEEDBACK_KEY, definida no painel do Render (nunca no código).
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readJSON, writeJSON } from './util.js';

const FILE = 'feedback.json';
const MAX_TEXT = 500;
const MAX_NAME = 40;
const MAX_PENDING = 500; // não deixa a fila crescer sem fim (disco)
const PUBLIC_LIMIT = 100;

let db = null;
let writing = Promise.resolve();
async function load() {
  db ??= await readJSON(FILE, { items: [] });
  return db;
}
function save() {
  writing = writing.then(() => writeJSON(FILE, db)).catch(() => {});
  return writing;
}

// ---------- limite de envios (memória) ----------
const salt = randomBytes(16).toString('hex'); // muda a cada reinício: o código não identifica ninguém
const hits = new Map(); // código → instantes dos últimos envios
function allowed(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const key = createHash('sha256').update(salt + ip).digest('hex').slice(0, 16);
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < 24 * 3600e3);
  const lastHour = recent.filter((t) => now - t < 3600e3).length;
  if (lastHour >= 3 || recent.length >= 8) return false;
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 20000) hits.clear();
  return true;
}

// ---------- validação ----------
const clean = (s, max) =>
  String(s ?? '')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
const HAS_LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|br|io|xyz|info|bet|ru|top|site|online|shop|link|ly)\b)/i;

async function readBody(req, limit = 4096) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error('grande demais'), { code: 413 });
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw Object.assign(new Error('formato inválido'), { code: 400 });
  }
}

const pub = (it) => ({ id: it.id, name: it.name, text: it.text, created: it.created, reply: it.reply || null, replyAt: it.replyAt || null });

/** GET /api/feedback: mensagens aprovadas (mais novas primeiro). */
export async function list() {
  const { items } = await load();
  return items.filter((it) => it.status === 'approved').sort((a, b) => (a.created < b.created ? 1 : -1)).slice(0, PUBLIC_LIMIT).map(pub);
}

/** POST /api/feedback: recebe uma mensagem nova (fica pendente). Devolve [status, corpo]. */
export async function submit(req) {
  let body;
  try {
    body = await readBody(req);
  } catch (err) {
    return [err.code || 400, { error: 'Não foi possível ler a mensagem.' }];
  }
  // campo invisível preenchido ou envio rápido demais (menos de 3 s com o formulário aberto): robô. Finge que deu certo.
  if (body.site || (Number(body.t) && Date.now() - Number(body.t) < 3000)) return [200, { ok: true }];
  const text = clean(body.text, MAX_TEXT);
  const name = clean(body.name, MAX_NAME).replace(/\n/g, ' ');
  if (text.length < 5) return [400, { error: 'Escreva pelo menos algumas palavras.' }];
  if (HAS_LINK.test(text) || HAS_LINK.test(name)) return [400, { error: 'Por segurança, mensagens com links ou endereços de sites não são aceitas.' }];
  if (!allowed(req)) return [429, { error: 'Você já enviou várias mensagens. Tente de novo mais tarde.' }];
  const data = await load();
  if (data.items.filter((it) => it.status === 'pending').length >= MAX_PENDING) return [503, { error: 'Muitas mensagens aguardando aprovação. Tente de novo mais tarde.' }];
  data.items.push({ id: randomUUID(), name: name || null, text, created: new Date().toISOString(), status: 'pending' });
  await save();
  return [200, { ok: true }];
}

// ---------- moderação ----------
function authorized(req) {
  const key = process.env.FEEDBACK_KEY || '';
  const given = String(req.headers['x-admin-key'] || '');
  if (key.length < 12 || given.length !== key.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(key));
}
export const moderationEnabled = () => (process.env.FEEDBACK_KEY || '').length >= 12;

/** GET/POST /api/feedback/moderar (com a chave): lista tudo ou aplica uma ação. */
export async function moderate(req) {
  if (!moderationEnabled()) return [503, { error: 'Moderação desativada: defina FEEDBACK_KEY (12 caracteres ou mais) no painel do Render.' }];
  if (!authorized(req)) {
    await new Promise((r) => setTimeout(r, 800)); // atrasa tentativas de adivinhar a chave
    return [401, { error: 'Chave incorreta.' }];
  }
  const data = await load();
  if (req.method === 'GET') return [200, { items: [...data.items].sort((a, b) => (a.created < b.created ? 1 : -1)) }];
  let body;
  try {
    body = await readBody(req, 8192);
  } catch (err) {
    return [err.code || 400, { error: 'Formato inválido.' }];
  }
  const it = data.items.find((x) => x.id === body.id);
  if (!it) return [404, { error: 'Mensagem não encontrada.' }];
  if (body.action === 'approve') it.status = 'approved';
  else if (body.action === 'hide') it.status = 'pending';
  else if (body.action === 'delete') data.items = data.items.filter((x) => x !== it);
  else if (body.action === 'reply') {
    const reply = clean(body.reply, 1000);
    it.reply = reply || null;
    it.replyAt = reply ? new Date().toISOString() : null;
  } else return [400, { error: 'Ação desconhecida.' }];
  await save();
  return [200, { ok: true }];
}
