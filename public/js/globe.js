// Globo 3D com a anomalia diária de TSM (estilo "mapa de calor" sobre fundo escuro).
import { $, $$, api, EVENT_COLORS, eventLabel, everyVisible, fmtDate, fmtMonth, isTouch, signed, touchHint } from './core.js';

// Paleta divergente: azul (frio) → quase preto (normal) → vermelho/laranja/amarelo (quente)
const STOPS = [
  [-4, [140, 220, 255]], [-3, [70, 140, 255]], [-2, [45, 70, 210]], [-1, [28, 30, 110]], [-0.35, [14, 14, 30]],
  [0.35, [22, 12, 12]], [1, [150, 28, 14]], [2, [232, 72, 22]], [3, [255, 150, 30]], [4, [255, 225, 60]], [5, [255, 252, 205]],
];
const LUT = new Uint8ClampedArray(256 * 3); // índice = valor int8 + 128 (décimos de °C)
for (let i = 0; i < 256; i++) {
  const v = (i - 128) / 10;
  let k = 0;
  while (k < STOPS.length - 2 && v > STOPS[k + 1][0]) k++;
  const [a, ca] = STOPS[k];
  const [b, cb] = STOPS[k + 1];
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  for (let j = 0; j < 3; j++) LUT[i * 3 + j] = ca[j] + (cb[j] - ca[j]) * t;
}
export function colorFor(v) {
  const i = Math.max(1, Math.min(255, Math.round(v * 10) + 128));
  return `rgb(${LUT[i * 3]},${LUT[i * 3 + 1]},${LUT[i * 3 + 2]})`;
}
export function colorbarCss() {
  const stops = [];
  for (let v = -4; v <= 5.001; v += 0.25) stops.push(`${colorFor(v)} ${(((v + 4) / 9) * 100).toFixed(1)}%`);
  return `linear-gradient(90deg, ${stops.join(',')})`;
}

const W = 4096;
const H = 2048;
const NINO_BOXES = [
  { name: 'Niño 4', s: -5, n: 5, w: 160, e: 210 },
  { name: 'Niño 3.4', s: -5, n: 5, w: 190, e: 240, main: true },
  { name: 'Niño 3', s: -5, n: 5, w: 210, e: 270 },
  { name: 'Niño 1+2', s: -10, n: 0, w: 270, e: 280 },
];

const px = (lon) => ((lon + 180) / 360) * W;
const py = (lat) => ((90 - lat) / 180) * H;

function drawGeo(ctx, geom) {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  for (const poly of polys)
    for (const ring of poly) {
      ring.forEach(([x, y], i) => (i ? ctx.lineTo(px(x), py(y)) : ctx.moveTo(px(x), py(y))));
      ctx.closePath();
    }
}

/** Camada estática (continentes, fronteiras, estados do BR) desenhada uma única vez. */
async function buildLandLayer(brGeo) {
  const topo = await fetch('https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json').then((r) => r.json());
  const countries = topojson.feature(topo, topo.objects.countries);
  const borders = topojson.mesh(topo, topo.objects.countries, (a, b) => a !== b);
  const land = topojson.feature(topo, topo.objects.land);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#34363d';
  ctx.beginPath();
  for (const f of land.features) drawGeo(ctx, f.geometry);
  ctx.fill('evenodd');
  ctx.lineJoin = 'round';
  // fronteiras
  ctx.strokeStyle = 'rgba(255,255,255,0.32)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (const line of borders.coordinates) line.forEach(([x, y], i) => (i ? ctx.lineTo(px(x), py(y)) : ctx.moveTo(px(x), py(y))));
  ctx.stroke();
  // estados brasileiros
  if (brGeo) {
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (const f of brGeo.features) drawGeo(ctx, f.geometry);
    ctx.stroke();
  }
  // litoral
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  for (const f of land.features) drawGeo(ctx, f.geometry);
  ctx.stroke();
  return { canvas: c, countries };
}

function drawBoxes(ctx) {
  ctx.save();
  ctx.font = '600 30px Inter, sans-serif';
  for (const b of NINO_BOXES) {
    const x = px(b.w > 180 ? b.w - 360 : b.w);
    const w = ((b.e - b.w) / 360) * W;
    const y = py(b.n);
    const h = ((b.n - b.s) / 180) * H;
    ctx.setLineDash(b.main ? [] : [14, 10]);
    ctx.strokeStyle = b.main ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.55)';
    ctx.lineWidth = b.main ? 4 : 2.5;
    ctx.strokeRect(x, y, w, h);
    if (x + w > W) ctx.strokeRect(x - W, y, w, h); // Niño 4 cruza a linha de data
    ctx.fillStyle = b.main ? '#fff' : 'rgba(255,255,255,0.75)';
    // rótulos sempre sobre o oceano: Niño 1+2 à esquerda da caixa (a caixa encosta na costa do Peru)
    if (b.name === 'Niño 1+2') {
      ctx.textAlign = 'right';
      ctx.fillText(b.name, x - 10, y + h + 34);
      ctx.textAlign = 'left';
    } else {
      ctx.fillText(b.name, x + 8, b.name === 'Niño 3' ? y + h + 34 : y - 12);
    }
  }
  ctx.restore();
}

export class SstGlobe {
  constructor(el, tagEl) {
    this.el = el;
    this.tagEl = tagEl;
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.small = document.createElement('canvas');
    this.frame = null;
    this.textureReady = false;
    this.globe = new Globe(el, { animateIn: false })
      .backgroundColor('rgba(0,0,0,0)')
      .showAtmosphere(true)
      .atmosphereColor('#7fb2ff')
      .atmosphereAltitude(0.14)
      .showGraticules(true)
      .pointOfView({ lat: -8, lng: -78, altitude: 1.65 });
    const mat = this.globe.globeMaterial();
    mat.shininess = 4;
    if (isTouch) {
      // celular: um dedo rola a página (o globo não "prende" a rolagem); dois dedos giram e dão zoom
      const controls = this.globe.controls();
      controls.touches = { ONE: -1, TWO: 3 }; // 3 = THREE.TOUCH.DOLLY_ROTATE
      for (const node of [el, ...el.querySelectorAll('*')]) node.style.touchAction = 'pan-y';
      touchHint(el, 'Use dois dedos para girar o globo · toque para ver o valor');
    }
    this.resize();
    new ResizeObserver(() => this.resize()).observe(el);
  }

  resize() {
    this.globe.width(this.el.clientWidth).height(this.el.clientHeight);
  }

  render(frame, land, showBoxes, tag) {
    this.frame = frame;
    if (tag) this.tagEl.textContent = tag;
    const { w, h, data } = frame;
    this.small.width = w;
    this.small.height = h;
    const sctx = this.small.getContext('2d');
    const img = sctx.createImageData(w, h);
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      if (v === -128) {
        img.data[i * 4 + 3] = 0;
        continue;
      }
      const k = (v + 128) * 3;
      img.data[i * 4] = LUT[k];
      img.data[i * 4 + 1] = LUT[k + 1];
      img.data[i * 4 + 2] = LUT[k + 2];
      img.data[i * 4 + 3] = 255;
    }
    sctx.putImageData(img, 0, 0);
    const ctx = this.canvas.getContext('2d');
    ctx.fillStyle = '#1b1d26'; // gelo marinho / sem dado
    ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // centros das células ficam em lon -179,975 + c e lat 89,975 - r: desloca e repete na emenda de 180°
    const dx = ((0.025 - 0.5) * W) / w;
    const dy = ((0.025 - 0.5) * H) / h;
    ctx.drawImage(this.small, dx, dy, W, H);
    ctx.drawImage(this.small, dx + W, dy, W, H);
    ctx.drawImage(land.canvas, 0, 0);
    if (showBoxes) drawBoxes(ctx);

    const mat = this.globe.globeMaterial();
    if (this.textureReady && mat.map) {
      mat.map.image = this.canvas;
      mat.map.needsUpdate = true;
    } else {
      this.globe.globeImageUrl(this.canvas.toDataURL('image/jpeg', 0.9));
      this.textureReady = true;
    }
  }

  valueAt(lat, lng) {
    const f = this.frame;
    if (!f) return null;
    const r = Math.round(f.lat0 - lat);
    const c = Math.round(lng - f.lon0);
    if (r < 0 || r >= f.h || c < 0 || c >= f.w) return null;
    const v = f.data[r * f.w + c];
    return v === -128 ? null : v / 10;
  }
}

// ---------------------------------------------------------------------------

const cache = new Map();
async function loadFrame(date) {
  if (!cache.has(date)) {
    cache.set(
      date,
      api(`/api/sst/frame/${date}`, { retries: 0 }).then((j) => {
        const bin = atob(j.data);
        const data = new Int8Array(bin.length);
        for (let i = 0; i < bin.length; i++) data[i] = (bin.charCodeAt(i) << 24) >> 24;
        return { ...j, data };
      }),
    );
  }
  return cache.get(date);
}

/** Monta a seção do globo. ctx.currentY0 = ano de início do evento atual. */
export async function initGlobe(ctx) {
  $('#colorbar').style.background = colorbarCss();
  const globeA = new SstGlobe($('#globeA'), $('#globeTagA'));
  let globeB = null;
  const land = await buildLandLayer(ctx.brGeo);

  const state = { mode: 'monthly', idx: 0, playing: null, compare: false, cmpEvent: 2023, boxes: true, frames: [], all: [], prelim: new Set() };

  async function refreshList() {
    const list = await api('/api/sst/frames');
    // servidores antigos devolvem só a lista de datas
    state.all = Array.isArray(list) ? list : list.dates;
    state.prelim = new Set(Array.isArray(list) ? [] : list.prelim);
    const latest = state.all.at(-1);
    if (!latest) return;
    const cut = new Date(`${latest}T00:00:00Z`);
    if (state.mode === 'daily') {
      cut.setUTCDate(cut.getUTCDate() - 90);
      state.frames = state.all.filter((d) => d > cut.toISOString().slice(0, 10));
    } else {
      cut.setUTCMonth(cut.getUTCMonth() - 18);
      const monthly = state.all.filter((d) => d.endsWith('-15') && d > cut.toISOString().slice(0, 10));
      state.frames = [...monthly.filter((d) => d < latest), latest];
    }
    const slider = $('#frameSlider');
    slider.max = String(state.frames.length - 1);
    // rótulos da linha do tempo
    const labels = $('#timelineLabels');
    labels.innerHTML = '';
    const n = state.frames.length;
    const step = Math.max(1, Math.ceil(n / (innerWidth < 700 ? 4 : 8)));
    state.frames.forEach((d, i) => {
      if (i % step && i !== n - 1) return;
      const s = document.createElement('span');
      s.style.left = `${(i / Math.max(1, n - 1)) * 100}%`;
      s.textContent = state.mode === 'daily' ? fmtDate(d, { year: false }) : fmtMonth(d);
      labels.append(s);
    });
  }

  function comparisonDate(date) {
    const shift = ctx.currentY0 - state.cmpEvent;
    const [y, m, d] = date.split('-').map(Number);
    const target = `${y - shift}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    // quadro mais próximo disponível (até 45 dias de distância)
    let best = null;
    for (const f of state.all) {
      const dist = Math.abs(Date.parse(f) - Date.parse(target));
      if (dist < 46 * 86400000 && (!best || dist < best.dist)) best = { f, dist };
    }
    return best?.f ?? null;
  }

  let renderToken = 0;
  async function show(idx) {
    const token = ++renderToken;
    state.idx = idx;
    const date = state.frames[idx];
    if (!date) return;
    $('#frameSlider').value = String(idx);
    const prelim = state.prelim.has(date);
    $('#frameDate').innerHTML = `${fmtDate(date)}${prelim ? '<br><small style="color:#ffd23a">preliminar</small>' : ''}`;
    $('#frameDate').title = prelim
      ? 'Dia ainda não publicado no produto oficial 1991–2020: usa o produto rápido do Coral Reef Watch convertido para a mesma base. Será substituído automaticamente.'
      : '';
    const frame = await loadFrame(date);
    if (token !== renderToken) return;
    globeA.render(frame, land, state.boxes, `${eventLabel(ctx.currentY0)} · ${fmtDate(frame.date)}${frame.prelim ? ' · preliminar' : ''}`);
    $('#globeLoading').classList.add('hidden');
    if (state.compare && globeB) {
      const other = comparisonDate(date);
      if (other) {
        const f2 = await loadFrame(other);
        if (token !== renderToken) return;
        globeB.render(f2, land, state.boxes, `${eventLabel(state.cmpEvent)} · ${fmtDate(f2.date)}`);
      } else {
        globeB.tagEl.textContent = `${eventLabel(state.cmpEvent)} · sem quadro equivalente`;
      }
    }
    // pré-carrega o próximo quadro para a animação ficar fluida
    const next = state.frames[idx + 1];
    if (next) loadFrame(next).catch(() => {});
  }

  // tooltip ao passar o mouse
  const tip = $('#globeTip');
  const wrap = $('#globeWrap');
  let tipTimer = null;
  function showTip(g, clientX, clientY, known) {
    const rect = g.el.getBoundingClientRect();
    const coords = known ?? g.globe.toGlobeCoords?.(clientX - rect.left, clientY - rect.top);
    if (!coords) return (tip.style.display = 'none');
    const v = g.valueAt(coords.lat, coords.lng);
    const wr = wrap.getBoundingClientRect();
    tip.style.display = 'block';
    // no celular o dedo cobre o ponto: o valor aparece acima do toque, sem sair da caixa do globo
    const x = isTouch ? Math.min(Math.max(clientX - wr.left - 90, 8), wr.width - 200) : clientX - wr.left + 16;
    const y = isTouch ? Math.max(clientY - wr.top - 76, 8) : clientY - wr.top + 16;
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
    const lat = `${Math.abs(coords.lat).toFixed(1)}°${coords.lat >= 0 ? 'N' : 'S'}`;
    const lng = `${Math.abs(coords.lng).toFixed(1)}°${coords.lng >= 0 ? 'L' : 'O'}`;
    tip.innerHTML =
      v == null
        ? `<span style="color:#7d8598">${lat}, ${lng} · terra/gelo</span>`
        : `<b style="color:${colorFor(v)}">${signed(v)} °C</b> <span style="color:#b6bccb">em relação ao normal</span><br><span style="color:#7d8598">${lat}, ${lng}</span>`;
  }
  function bindHover(g) {
    let pending = false;
    g.el.addEventListener('mousemove', (e) => {
      if (isTouch || pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        showTip(g, e.clientX, e.clientY);
      });
    });
    g.el.addEventListener('mouseleave', () => !isTouch && (tip.style.display = 'none'));
    // toque (celular) ou clique: mostra o valor do ponto por alguns segundos
    g.globe.onGlobeClick(({ lat, lng }, e) => {
      showTip(g, e?.clientX ?? 0, e?.clientY ?? 0, { lat, lng });
      clearTimeout(tipTimer);
      if (isTouch) tipTimer = setTimeout(() => (tip.style.display = 'none'), 4000);
    });
  }
  bindHover(globeA);

  // sincroniza a câmera entre os dois globos
  function syncCameras() {
    let lock = false;
    const link = (from, to) =>
      from.globe.controls().addEventListener('change', () => {
        if (lock) return;
        lock = true;
        to.globe.pointOfView(from.globe.pointOfView());
        lock = false;
      });
    link(globeA, globeB);
    link(globeB, globeA);
  }

  // controles
  $('#frameSlider').addEventListener('input', (e) => show(Number(e.target.value)));
  $('#playBtn').addEventListener('click', () => {
    const btn = $('#playBtn');
    if (state.playing) {
      clearInterval(state.playing);
      state.playing = null;
      btn.textContent = '▶';
      return;
    }
    btn.textContent = '❚❚';
    if (state.idx >= state.frames.length - 1) show(0);
    state.playing = setInterval(() => {
      if (state.idx >= state.frames.length - 1) {
        clearInterval(state.playing);
        state.playing = null;
        btn.textContent = '▶';
        return;
      }
      show(state.idx + 1);
    }, state.mode === 'daily' ? 260 : 700);
  });
  $$('#frameMode button').forEach((b) =>
    b.addEventListener('click', async () => {
      $$('#frameMode button').forEach((x) => x.classList.toggle('on', x === b));
      state.mode = b.dataset.mode;
      await refreshList();
      show(state.frames.length - 1);
    }),
  );
  $('#cmpToggle').addEventListener('change', (e) => {
    state.compare = e.target.checked;
    $('#globeCellB').classList.toggle('hidden', !state.compare);
    $('#globeWrap').classList.toggle('split', state.compare);
    if (state.compare && !globeB) {
      globeB = new SstGlobe($('#globeB'), $('#globeTagB'));
      bindHover(globeB);
      syncCameras();
    }
    setTimeout(() => {
      globeA.resize();
      globeB?.resize();
      // cada globo ocupa metade da largura no modo lado a lado: afasta a câmera
      globeA.globe.pointOfView({ ...globeA.globe.pointOfView(), altitude: state.compare ? 2.4 : 1.65 }, 400);
      globeB?.globe.pointOfView({ ...globeA.globe.pointOfView(), altitude: 2.4 });
    }, 30);
    show(state.idx);
  });
  $('#cmpEvent').addEventListener('change', (e) => {
    state.cmpEvent = Number(e.target.value);
    $('#globeTagB').style.borderColor = EVENT_COLORS[state.cmpEvent];
    show(state.idx);
  });
  $('#boxToggle').addEventListener('change', (e) => {
    state.boxes = e.target.checked;
    show(state.idx);
  });

  await refreshList();
  if (!state.frames.length) {
    $('#globeLoading').textContent = 'Baixando os primeiros mapas de temperatura do oceano… (primeira execução)';
    const poll = setInterval(async () => {
      await refreshList();
      if (state.frames.length) {
        clearInterval(poll);
        show(state.frames.length - 1);
      }
    }, 8000);
  } else {
    show(state.frames.length - 1);
  }
  // novos quadros de TSM chegam no máximo a cada 3 h: confere a cada 15 min, só com a aba visível
  everyVisible(async () => {
    const atEnd = state.idx === state.frames.length - 1;
    const before = state.frames.length;
    await refreshList();
    if (atEnd && state.frames.length !== before && !state.playing) show(state.frames.length - 1);
  }, 900000);
}
