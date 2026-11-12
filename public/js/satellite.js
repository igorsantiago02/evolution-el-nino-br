// Imagens de satélite de nuvens (NASA GIBS / GOES-East) com player de animação.
import { $, $$, api, everyVisible, touchFriendlyMap } from './core.js';
import { ESRI } from './brazil.js';

const zoomOf = (tms) => Number(tms?.match(/Level(\d+)/)?.[1] ?? 6);
const TZ = 'America/Sao_Paulo';
const hm = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const dayLong = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' });

function timeLabel(iso, subdaily) {
  if (!subdaily) return `Imagem do dia ${dayLong.format(new Date(`${iso}T12:00:00Z`))}`;
  const d = new Date(iso);
  const today = dayKey.format(new Date());
  const yest = dayKey.format(new Date(Date.now() - 86400000));
  const k = dayKey.format(d);
  const prefix = k === today ? 'Hoje' : k === yest ? 'Ontem' : dayLong.format(d);
  return `${prefix} ${hm.format(d)} <span style="font-weight:500;color:#b6bccb;font-size:12px">(Brasília)</span>`;
}

export async function initSatellite(ctx) {
  const map = L.map('satMap', { zoomSnap: 0.5, minZoom: 2, maxZoom: 9, worldCopyJump: true, scrollWheelZoom: false }).setView([-15, -55], 4);
  touchFriendlyMap(map);
  map.getContainer().addEventListener('mouseenter', () => map.scrollWheelZoom.enable());
  map.getContainer().addEventListener('mouseleave', () => map.scrollWheelZoom.disable());
  L.tileLayer(`${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, {
    attribution: 'Imagens: NASA GIBS / NOAA GOES-East, NOAA-20 VIIRS, GPM IMERG · Mapa base: Esri',
    maxNativeZoom: 16,
  }).addTo(map);
  map.createPane('overlay');
  map.getPane('overlay').style.zIndex = 450;
  map.createPane('borders');
  map.getPane('borders').style.zIndex = 500;
  map.getPane('borders').style.pointerEvents = 'none';
  if (ctx.brGeo)
    L.geoJSON(ctx.brGeo, { pane: 'borders', interactive: false, style: { color: '#ffffff', weight: 1, opacity: 0.55, fill: false } }).addTo(map);
  map.createPane('satLabels');
  map.getPane('satLabels').style.zIndex = 520;
  map.getPane('satLabels').style.pointerEvents = 'none';
  L.tileLayer(`${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`, { pane: 'satLabels', opacity: 0.85, maxNativeZoom: 16 }).addTo(map);

  let gibs = await api('/api/gibs');
  const state = { layer: 'geocolor', idx: 0, timer: null, layers: [], rain: null };

  // camada fora do ar na NASA: desativa o botão em vez de mostrar um mapa vazio
  function syncAvailability() {
    $$('#satLayer button').forEach((b) => {
      const ok = Boolean(gibs.layers[b.dataset.l]);
      b.disabled = !ok;
      b.title = ok ? '' : 'Imagem temporariamente indisponível na NASA';
      b.style.opacity = ok ? '' : 0.4;
    });
    $('#satRain').disabled = !gibs.layers.imerg;
    if (!gibs.layers[state.layer]) {
      state.layer = 'geocolor';
      $$('#satLayer button').forEach((x) => x.classList.toggle('on', x.dataset.l === 'geocolor'));
    }
  }
  syncAvailability();

  // os servidores da NASA às vezes respondem 404 para um tile que existe: tenta de novo até 3 vezes
  function retryTiles(layer) {
    layer.on('tileerror', ({ tile }) => {
      const n = Number(tile.dataset.retry || 0);
      if (n >= 3) return;
      tile.dataset.retry = String(n + 1);
      setTimeout(() => (tile.src = `${tile.src.replace(/\?tentativa=\d+$/, '')}?tentativa=${n + 1}`), 700 * (n + 1));
    });
    return layer;
  }

  function tileUrl(key, time) {
    const l = gibs.layers[key];
    return `${gibs.base}/${l.id}/default/${time}/${l.tms}/{z}/{y}/{x}.${l.ext}`;
  }

  function times() {
    return gibs.layers[state.layer]?.times?.filter(Boolean) ?? [];
  }

  function build() {
    stop();
    state.layers.forEach((l) => map.removeLayer(l));
    const l = gibs.layers[state.layer];
    const list = times();
    state.layers = list.map((t, i) =>
      retryTiles(
        L.tileLayer(tileUrl(state.layer, t), {
          maxNativeZoom: zoomOf(l.tms),
          maxZoom: 9,
          opacity: i === list.length - 1 ? 1 : 0,
          pane: 'overlay',
          bounds: [[-85, -180], [85, 180]],
          crossOrigin: true,
        }),
      ),
    );
    // só a imagem mais recente entra no mapa de imediato; as demais quando o usuário der play/arrastar
    state.layers.at(-1)?.addTo(map);
    const slider = $('#satSlider');
    slider.max = String(Math.max(0, list.length - 1));
    slider.disabled = list.length < 2;
    $('#satPlay').disabled = list.length < 2;
    $('#satPlay').style.opacity = list.length < 2 ? 0.4 : 1;
    $('#satHint').classList.toggle('show', state.layer === 'ir');
    show(list.length - 1);
  }

  function ensureLoaded() {
    state.layers.forEach((l) => {
      if (!map.hasLayer(l)) l.addTo(map);
    });
  }

  function show(i) {
    state.idx = i;
    state.layers.forEach((l, k) => l.setOpacity(k === i ? 1 : 0));
    $('#satSlider').value = String(i);
    const t = times()[i];
    $('#satTime').innerHTML = t ? timeLabel(t, gibs.layers[state.layer].subdaily) : '—';
  }

  function stop() {
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
    $('#satPlay').textContent = '▶';
  }

  $('#satPlay').addEventListener('click', () => {
    if (state.timer) return stop();
    ensureLoaded();
    $('#satPlay').textContent = '❚❚';
    if (state.idx >= state.layers.length - 1) show(0);
    state.timer = setInterval(() => show(state.idx >= state.layers.length - 1 ? 0 : state.idx + 1), 550);
  });
  $('#satSlider').addEventListener('input', (e) => {
    stop();
    ensureLoaded();
    show(Number(e.target.value));
  });
  $('#satLive').addEventListener('click', async () => {
    gibs = await api('/api/gibs');
    syncAvailability();
    build();
  });
  $$('#satLayer button').forEach((b) =>
    b.addEventListener('click', () => {
      $$('#satLayer button').forEach((x) => x.classList.toggle('on', x === b));
      state.layer = b.dataset.l;
      if (state.layer === 'viirs' && map.getZoom() < 5) map.setZoom(5);
      build();
    }),
  );
  $('#satRain').addEventListener('change', (e) => {
    if (state.rain) map.removeLayer(state.rain);
    state.rain = null;
    const l = gibs.layers.imerg;
    if (e.target.checked && l)
      state.rain = retryTiles(L.tileLayer(tileUrl('imerg', l.latest), { maxNativeZoom: zoomOf(l.tms), maxZoom: 9, opacity: 0.8, pane: 'borders' })).addTo(map);
  });

  build();
  // atualiza a lista de horários a cada 10 min (novas imagens GOES), só com a aba visível
  everyVisible(async () => {
    const atEnd = state.idx === state.layers.length - 1 && !state.timer;
    const fresh = await api('/api/gibs').catch(() => null);
    if (fresh && atEnd && fresh.layers.geocolor.latest !== gibs.layers.geocolor.latest) {
      gibs = fresh;
      syncAvailability();
      build();
    }
  }, 600000);
}
