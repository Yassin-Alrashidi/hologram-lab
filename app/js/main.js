import { Stage, THREE } from './gl.js';
import { buildCutoutHologram, buildModelHologram } from './holo.js';
import { loadMatteEngine, matte, engineProvider } from './segment.js';
import { Camera } from './capture.js';
import { Hands } from './hands.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';

const $ = (id) => document.getElementById(id);

const S = {
  mode: 'lab',
  busy: false,
  subject: null,
  meta: null,
  explode: 0, explodeT: 0,
  reveal: 0, revealT: 0,
  rot: { x: 0.06, y: 0.3 }, rotT: { x: 0.06, y: 0.3 },
  vel: { x: 0, y: 0 },
  scale: 1, scaleT: 1,
  dragging: false,
  autoSpin: true,
  idle: 0,
  subjects: [],
  activeId: null,
  counter: 0
};

const stage = new Stage($('stage'));
const camera = new Camera();
const hands = new Hands();
const gltfLoader = new GLTFLoader();
const objLoader = new OBJLoader();
let matteReady = false;
let lastPalm = null;
let lastSpan = 0;

// ---------------------------------------------------------------- boot
async function boot() {
  stage.start(frame);
  stage.setBeamIntensity(0.05, true);
  wireUI();
  updateReadout();
  refreshSubjects();
  try {
    setPath('LOADING');
    if (window.holo && window.holo.onMatteStatus) {
      const st = await new Promise((resolve) => {
        let done = false;
        const finish = (s) => { if (!done) { done = true; resolve(s); } };
        window.holo.onMatteStatus((s) => {
          if (s && s.stage && !s.ready) { setPath('LOADING ' + s.stage); toast('LOADING MATTE ENGINE · ' + s.stage); }
          if (s && s.ready) finish(s);
          if (s && s.error) finish(s);
        });
        window.holo.matteStatus().then((s) => { if (s && (s.ready || s.error)) finish(s); });
        setTimeout(() => finish({ ready: false, error: 'engine did not report ready' }), 240000);
      });
      if (st && st.ready) {
        matteReady = true;
        S.engineName = st.provider;
        setPath(st.provider);
        toast('MATTE ENGINE READY · ' + String(st.provider).toUpperCase());
      } else {
        throw new Error((st && st.error) || 'engine not ready');
      }
    } else {
      const p = await loadMatteEngine((s) => { setPath('LOADING ' + s); toast('LOADING MATTE ENGINE · ' + s); });
      matteReady = true;
      S.engineName = p;
      setPath(p);
      toast('MATTE ENGINE READY · ' + p.toUpperCase());
    }
  } catch (e) {
    setPath('FAILED');
    window.__matteError = window.__matteError || String(e && e.message || e);
    console.warn('matte engine failed', window.__matteError);
    toast('MATTE ENGINE FAILED TO LOAD', true);
  }
  try {
    const gl = stage.renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const raw = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    const short = raw.replace(/^ANGLE \(/, '').replace(/\)$/, '').split(',')[0].trim();
    if (short) setPath((S.engineName || engineProvider()) + ' · ' + short);
  } catch (e) { }
  window.HOLO.ready = true;
}

function setPath(p) { $('pathLabel').textContent = String(p).toUpperCase(); }

// ---------------------------------------------------------------- frame loop
function frame(dt, t) {
  // rotation easing + inertia
  if (!S.dragging) {
    S.rotT.y += S.vel.y * dt;
    S.rotT.x += S.vel.x * dt;
    S.vel.y *= 0.94; S.vel.x *= 0.94;
    S.rotT.x = Math.max(-0.85, Math.min(0.85, S.rotT.x));
    if (S.autoSpin && S.subject && !hands.enabled) S.rotT.y += dt * 0.10;
  }
  S.rot.x += (S.rotT.x - S.rot.x) * Math.min(1, dt * 9);
  S.rot.y += (S.rotT.y - S.rot.y) * Math.min(1, dt * 9);
  S.scale += (S.scaleT - S.scale) * Math.min(1, dt * 8);
  S.explode += (S.explodeT - S.explode) * Math.min(1, dt * 5.5);
  S.reveal += (S.revealT - S.reveal) * Math.min(1, dt * 2.4);

  if (S.subject) {
    const g = S.subject.group;
    g.rotation.set(S.rot.x, S.rot.y, 0);
    g.scale.setScalar(S.scale * (1 - 0.20 * S.explode));
    S.subject.setExplode(S.explode);
    S.subject.setReveal(S.reveal);
    if (S.subject.setPointScale) S.subject.setPointScale(stage.pointScale);
    S.subject.update(t);
  }

  // hand tracking on the live camera
  if (hands.enabled && camera.ready()) {
    const f = camera.grab();
    if (f) {
      const st = hands.detect(f.canvas, performance.now());
      applyHands(st, dt);
    }
  }
}

function applyHands(st, dt) {
  $('handLabel').textContent = st.active ? String(st.hands) : 'SEARCHING';
  if (!st.active) { lastPalm = null; lastSpan = 0; return; }
  S.autoSpin = false;
  if (st.pinch && st.palm) {
    if (lastPalm) {
      S.rotT.y += (st.palm.x - lastPalm.x) * 5.2;
      S.rotT.x = Math.max(-0.85, Math.min(0.85, S.rotT.x + (st.palm.y - lastPalm.y) * 3.4));
    }
    lastPalm = { x: st.palm.x, y: st.palm.y };
  } else {
    lastPalm = null;
  }
  if (st.span > 0) {
    if (lastSpan > 0) {
      const r = st.span / lastSpan;
      S.scaleT = Math.max(0.55, Math.min(2.2, S.scaleT * (1 + (r - 1) * 0.9)));
    }
    lastSpan = st.span;
  } else lastSpan = 0;
  if (st.fist && S.explodeT !== 1) { S.explodeT = 1; setChip(true); }
  if (st.open && S.explodeT !== 0) { S.explodeT = 0; setChip(false); }
}

// ---------------------------------------------------------------- capture
async function openCapture() {
  if (S.mode === 'capture') return;
  S.mode = 'capture';
  $('capture').classList.remove('hidden');
  $('camMenu').classList.remove('on');
  $('streamPane').classList.remove('on');
  $('capStatus').textContent = '';
  $('capDev').textContent = 'CONNECTING…';
  try {
    if (camera.mode === 'stream' && camera.url) await camera.openStream(camera.url);
    else await camera.openDevice(S.deviceId);
    $('capDev').textContent = camera.label.toUpperCase();
    const v = $('capVideo');
    v.srcObject = camera.stream;
    v.style.display = camera.mode === 'device' ? 'block' : 'none';
    if (camera.mode === 'stream') {
      const loop = () => {
        if (S.mode !== 'capture' || camera.mode !== 'stream') return;
        if (camera.bitmap) {
          const img = $('capImg');
          const c = document.createElement('canvas');
          c.width = camera.bitmap.width; c.height = camera.bitmap.height;
          c.getContext('2d').drawImage(camera.bitmap, 0, 0);
          img.src = c.toDataURL('image/jpeg', 0.8);
          img.style.display = 'block';
        }
        requestAnimationFrame(loop);
      };
      loop();
    }
  } catch (e) {
    $('capDev').textContent = 'NO CAMERA';
    $('capStatus').textContent = 'NO SIGNAL · CHECK THE CAMERA OR USE STREAM URL';
  }
  setTimeout(() => {
    if (S.mode !== 'capture') return;
    const f = camera.grab();
    if (!f) { $('capStatus').textContent = 'NO SIGNAL · CHECK THE CAMERA OR USE STREAM URL'; return; }
    if (f.blank) $('capStatus').textContent = 'FRAME IS BLANK · TRY ANOTHER CAMERA OR THE PHONE STREAM';
    else $('capStatus').textContent = '';
  }, 1200);
}

function closeCapture() {
  S.mode = 'lab';
  $('capture').classList.add('hidden');
  $('capVideo').srcObject = null;
  if (!hands.enabled) camera.close();
}

async function doCapture() {
  if (S.busy) return;
  const f = camera.grab();
  if (!f) { toast('NO CAMERA FRAME', true); return; }
  if (f.blank) { toast('CAMERA RETURNED A BLANK FRAME', true); return; }
  if (!matteReady) { toast('MATTE ENGINE NOT READY', true); return; }
  S.busy = true;
  closeCapture();
  showAnalyse(true);
  progress(0.12, 'CAPTURED · 1280×720');
  await tick();
  progress(0.3, 'ISOLATING SUBJECT');
  const res = await matte(f.canvas, f.w, f.h);
  progress(0.92, 'BUILDING VOLUME · ' + Math.round(res.ms) + ' MS');
  await tick();
  if (res.empty) {
    showAnalyse(false); S.busy = false;
    toast('NOTHING DETECTED · FILL THE FRAME WITH THE OBJECT', true);
    return;
  }
  const name = 'SUBJECT ' + String(++S.counter).padStart(2, '0');
  await presentCutout(res.canvas, name, 'CAMERA');
  progress(1, 'HOLOGRAM ONLINE');
  await sleep(220);
  showAnalyse(false);
  S.busy = false;
  toast('HOLOGRAM ONLINE · ' + res.ms.toFixed(0) + ' MS');
  persistCurrent();
}

async function presentCutout(canvas, name, source) {
  window.__lastCutout = canvas;
  const holo = buildCutoutHologram({ canvas });
  present(holo, { name, kind: 'cutout', source, w: canvas.width, h: canvas.height });
}

function present(holo, meta) {
  if (S.subject && S.subject.dispose) S.subject.dispose();
  S.subject = holo;
  S.meta = meta;
  holo.group.position.y = 1.22;
  stage.setHolo(holo.group);
  S.reveal = 0; S.revealT = 1;
  S.explode = 0; S.explodeT = 0;
  S.rot = { x: 0.06, y: 0.35 }; S.rotT = { ...S.rot };
  S.vel = { x: 0, y: 0 };
  S.scale = 1; S.scaleT = 1;
  stage.setBeamIntensity(0.12);
  setChip(false);
  updateReadout();
}

// ---------------------------------------------------------------- models + images
async function loadModelBuffer(buffer, ext, name) {
  let root;
  if (ext === 'glb' || ext === 'gltf') {
    root = await new Promise((res, rej) => gltfLoader.parse(buffer, '', (g) => res(g.scene), rej));
  } else {
    const text = new TextDecoder().decode(buffer);
    root = objLoader.parse(text);
  }
  const holo = buildModelHologram(root);
  present(holo, { name: name || 'MODEL', kind: 'model', source: 'MODEL', parts: holo.partCount });
  toast('MODEL LOADED · ' + holo.partCount + ' PARTS');
}

async function loadImageSource(src, name) {
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = src; });
  showAnalyse(true);
  progress(0.25, 'ISOLATING SUBJECT');
  const res = await matte(img, img.naturalWidth, img.naturalHeight);
  progress(0.95, 'BUILDING VOLUME');
  if (res.empty) { showAnalyse(false); toast('NOTHING DETECTED IN IMAGE', true); return; }
  await presentCutout(res.canvas, name || 'IMAGE', 'IMAGE');
  showAnalyse(false);
  toast('IMAGE BECAME A HOLOGRAM');
  persistCurrent();
}

async function upload() {
  if (window.holo) {
    const pick = await window.holo.pickFile();
    if (!pick) return;
    const buf = await window.holo.readFile(pick.path);
    const ext = pick.ext;
    if (ext === 'glb' || ext === 'gltf' || ext === 'obj') await loadModelBuffer(new Uint8Array(buf).buffer, ext, pick.name);
    else {
      const blob = new Blob([new Uint8Array(buf)]);
      await loadImageSource(URL.createObjectURL(blob), pick.name);
    }
  } else {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.png,.jpg,.jpeg,.webp,.glb,.gltf,.obj';
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (ext === 'glb' || ext === 'gltf' || ext === 'obj') await loadModelBuffer(await file.arrayBuffer(), ext, file.name);
      else await loadImageSource(URL.createObjectURL(file), file.name);
    };
    input.click();
  }
}

// ---------------------------------------------------------------- persistence
async function persistCurrent() {
  if (!window.holo || !S.meta) return;
  const m = S.meta;
  if (m.kind !== 'cutout') return;
  let payload = { name: m.name, kind: m.kind, source: m.source, parts: m.parts || 0, layers: S.subject.layers || 0, points: S.subject.pointCount || 0 };
  if (m.kind === 'cutout') {
    payload.png = S.subject.group.children.find(c => c.isPoints) ? cutoutPng() : null;
  }
  const id = await window.holo.saveSubject(payload);
  if (id) { S.activeId = id; refreshSubjects(); }
}

function cutoutPng() {
  // re-render the source cutout at a small size for the rail + reload
  const src = window.__lastCutout;
  if (!src) return null;
  const c = document.createElement('canvas');
  const k = Math.min(1, 320 / Math.max(src.width, src.height));
  c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}

async function refreshSubjects() {
  if (!window.holo) return;
  const list = await window.holo.listSubjects();
  S.subjects = list || [];
  const rail = $('railList');
  rail.innerHTML = '';
  $('railEmpty').style.display = S.subjects.length ? 'none' : 'block';
  for (const s of S.subjects.slice(0, 9)) {
    const b = document.createElement('button');
    b.className = 'subj' + (s.id === S.activeId ? ' on' : '');
    b.innerHTML = '<span class="thumb"></span><span class="nm"></span>';
    b.querySelector('.nm').textContent = s.name;
    if (s.kind === 'cutout') b.querySelector('.thumb').style.backgroundImage = 'url("/subjects/' + s.id + '/subject.png")';
    else b.querySelector('.thumb').style.borderColor = 'rgba(240,178,60,.35)';
    b.onclick = () => openSubject(s);
    rail.appendChild(b);
  }
}

async function openSubject(s) {
  S.activeId = s.id;
  refreshSubjects();
  if (s.kind === 'cutout') {
    await loadImageSource('/subjects/' + s.id + '/subject.png', s.name);
  } else if (window.holo) {
    const buf = await window.holo.readSubjectFile(s.id);
    if (!buf) return;
    const ext = (s.file || 'model.glb').split('.').pop();
    await loadModelBuffer(new Uint8Array(buf).buffer, ext, s.name);
  }
}

// ---------------------------------------------------------------- ui
function wireUI() {
  $('btnScan').onclick = () => (S.mode === 'capture' ? doCapture() : openCapture());
  $('btnUpload').onclick = upload;
  $('btnCam').onclick = async () => {
    const menu = $('camMenu');
    if (menu.classList.contains('on')) { menu.classList.remove('on'); return; }
    $('streamPane').classList.remove('on');
    await camera.list();
    menu.innerHTML = '';
    if (!camera.devices.length) {
      const d = document.createElement('div');
      d.className = 'camopt';
      d.textContent = 'NO CAMERA FOUND';
      menu.appendChild(d);
    }
    camera.devices.forEach((d, i) => {
      const b = document.createElement('button');
      b.className = 'camopt' + (d.deviceId === S.deviceId ? ' on' : '');
      b.innerHTML = '<span class="nm"></span><span class="tag"></span>';
      b.querySelector('.nm').textContent = (d.label || 'CAMERA ' + (i + 1)).slice(0, 34);
      b.querySelector('.tag').textContent = d.deviceId === S.deviceId ? 'ACTIVE' : '';
      b.onclick = async () => {
        S.deviceId = d.deviceId;
        menu.classList.remove('on');
        try {
          await camera.openDevice(d.deviceId);
          $('camLabel').textContent = camera.label.toUpperCase().slice(0, 26);
          toast('CAMERA · ' + camera.label.toUpperCase());
        } catch (e) { toast('CAMERA DID NOT OPEN', true); }
      };
      menu.appendChild(b);
    });
    const b = document.createElement('button');
    b.className = 'camopt';
    b.innerHTML = '<span class="nm">NETWORK STREAM URL…</span><span class="tag">MJPEG</span>';
    b.onclick = () => { menu.classList.remove('on'); $('streamPane').classList.add('on'); };
    menu.appendChild(b);
    menu.classList.add('on');
  };
  $('btnStream').onclick = () => {
    $('camMenu').classList.remove('on');
    $('streamPane').classList.toggle('on');
  };
  $('btnHand').onclick = () => toggleHands();
  $('streamGo').onclick = async () => {
    const url = $('streamUrl').value.trim();
    if (!url) { toast('ENTER A STREAM URL', true); return; }
    try {
      await camera.openStream(url);
      $('streamPane').classList.remove('on');
      $('camLabel').textContent = 'NET STREAM';
      toast('STREAM CONNECTED');
    } catch (e) {
      toast('STREAM FAILED · ' + String(e.message || e).toUpperCase(), true);
    }
  };
  $('streamCancel').onclick = () => $('streamPane').classList.remove('on');

  const c = $('stage');
  c.addEventListener('pointerdown', (e) => {
    if (S.mode !== 'lab') return;
    S.dragging = true; S.autoSpin = false;
    c.setPointerCapture(e.pointerId);
    S._px = e.clientX; S._py = e.clientY;
    S.vel = { x: 0, y: 0 };
  });
  c.addEventListener('pointermove', (e) => {
    if (!S.dragging) return;
    const dx = e.clientX - S._px, dy = e.clientY - S._py;
    S._px = e.clientX; S._py = e.clientY;
    S.rotT.y += dx * 0.0075;
    S.rotT.x = Math.max(-0.85, Math.min(0.85, S.rotT.x + dy * 0.0055));
    S.vel.y = dx * 0.0075 * 0.6; S.vel.x = dy * 0.0055 * 0.6;
  });
  c.addEventListener('pointerup', (e) => { S.dragging = false; });
  c.addEventListener('wheel', (e) => {
    e.preventDefault();
    S.scaleT = Math.max(0.55, Math.min(2.3, S.scaleT * (1 - e.deltaY * 0.0012)));
  }, { passive: false });
  c.addEventListener('dblclick', resetView);

  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    if (k === ' ' || e.code === 'Space') {
      e.preventDefault();
      if (S.mode === 'capture') doCapture(); else openCapture();
    } else if (k === 'escape') {
      if (S.mode === 'capture') closeCapture();
      $('camMenu').classList.remove('on');
      $('streamPane').classList.remove('on');
    } else if (k === 'f') {
      toggleExplode();
    } else if (k === 'r') {
      resetView();
    } else if (k === 'u') {
      upload();
    } else if (k === 'c') {
      $('btnCam').click();
    } else if (k === 's') {
      $('btnStream').click();
    } else if (k === 'h') {
      toggleHands();
    } else if (k === 'f11') {
      e.preventDefault();
      if (window.holo) window.holo.toggleFullscreen();
    }
  });

  $('winMin').onclick = () => window.holo && window.holo.minimize();
  $('winMax').onclick = () => window.holo && window.holo.maximize();
  $('winClose').onclick = () => window.holo && window.holo.close();

  window.addEventListener('dragover', (e) => { e.preventDefault(); });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!f) return;
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    if (ext === 'glb' || ext === 'gltf' || ext === 'obj') await loadModelBuffer(await f.arrayBuffer(), ext, f.name);
    else await loadImageSource(URL.createObjectURL(f), f.name);
  });

  if (window.holo) {
    window.holo.onStreamFrame((buf) => camera.onStreamFrame(buf));
  }
}

async function toggleHands() {
  if (hands.enabled) {
    hands.disable();
    $('handLabel').textContent = 'OFF';
    $('btnHand').classList.remove('on');
    toast('HAND TRACKING OFF');
    return;
  }
  toast('LOADING HAND TRACKER…');
  try {
    await hands.enable();
    if (!camera.ready()) {
      try { await camera.openDevice(S.deviceId); } catch (e) {
        try { if (camera.url) await camera.openStream(camera.url); } catch (e2) { }
      }
    }
    $('btnHand').classList.add('on');
    $('handLabel').textContent = camera.ready() ? 'SEARCHING' : 'NO CAMERA';
    toast('HAND TRACKING ON · PINCH TO TURN · FIST TO EXPLODE');
  } catch (e) {
    toast('HAND TRACKER FAILED TO LOAD', true);
  }
}

function toggleExplode() {
  if (!S.subject) { toast('NO SUBJECT', true); return; }
  S.explodeT = S.explodeT > 0.5 ? 0 : 1;
  setChip(S.explodeT > 0.5);
  toast(S.explodeT > 0.5 ? 'EXPLODED · ' + S.subject.layers + ' LAYERS' : 'REASSEMBLED');
}

function setChip(on) { $('chip').classList.toggle('on', on); }

function resetView() {
  S.rotT = { x: 0.06, y: 0.35 };
  S.vel = { x: 0, y: 0 };
  S.scaleT = 1;
  S.explodeT = 0;
  setChip(false);
}

function updateReadout() {
  const m = S.meta;
  $('rName').textContent = m ? m.name : 'NO SUBJECT';
  $('rState').textContent = m ? (S.explodeT > 0.5 ? 'EXPLODED' : 'STABLE') : 'STANDBY';
  $('rPoints').textContent = S.subject && S.subject.pointCount ? S.subject.pointCount.toLocaleString() : (S.subject && S.subject.kind === 'model' ? 'MESH' : '—');
  $('rLayers').textContent = S.subject ? (S.subject.layers + (S.subject.spread && S.explode > 0.02 ? ' · ' + (S.subject.spread * S.explode).toFixed(2) + ' M' : '')) : '—';
  $('rSize').textContent = S.subject ? (S.subject.size.h.toFixed(2) + ' M') : '—';
  $('rSource').textContent = m ? m.source : '—';
}

let toastT = null;
function toast(msg, warn) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.toggle('warn', !!warn);
  el.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => el.classList.remove('on'), 3400);
}

function showAnalyse(on) {
  $('analyse').classList.toggle('hidden', !on);
  if (!on) $('anBar').style.width = '0%';
}
function progress(v, label) {
  $('anBar').style.width = Math.round(v * 100) + '%';
  if (label) $('anSub').textContent = label;
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const tick = () => new Promise(r => requestAnimationFrame(() => r()));

// keep the fps readout live
stage.onFps = (f) => { $('fpsLabel').textContent = f.toFixed(0); if (S.subject) updateReadout(); };

// ---------------------------------------------------------------- test hooks
window.HOLO = {
  ready: false,
  state: () => S,
  openCapture,
  scan: doCapture,
  upload,
  explode: (v) => { S.explodeT = v ? 1 : 0; setChip(!!v); },
  reset: resetView,
  hands: toggleHands,
  hideHolo: (b) => { stage.holoRoot.visible = !b; },
  hideRoom: (b) => { stage.floor.visible = !b; stage.beam.visible = !b; stage.particles.visible = !b; },
  async loadUrl(url) {
    const ext = (url.split('.').pop() || '').toLowerCase();
    if (ext === 'glb' || ext === 'gltf' || ext === 'obj') {
      const r = await fetch(url);
      await loadModelBuffer(await r.arrayBuffer(), ext, url.split('/').pop());
    } else {
      await loadImageSource(url, url.split('/').pop());
    }
  },
  async cutoutUrl(url) {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    await presentCutout(c, 'TEST', 'IMAGE');
  },
  debug(o = {}) {
    if (!S.subject) return;
    const m = S.subject.group.children[0].material;
    if (o.opacity !== undefined) m.uniforms.uOpacity.value = o.opacity;
    if (o.pointScale !== undefined) S.subject.setPointScale(o.pointScale);
    if (o.bloom !== undefined) stage.bloom.enabled = o.bloom;
    if (o.bloomStrength !== undefined) stage.bloom.strength = o.bloomStrength;
    if (o.reveal !== undefined) { S.reveal = o.reveal; S.revealT = o.reveal; }
    if (o.rot !== undefined) { S.rotT = { ...o.rot }; S.rot = { ...o.rot }; }
    if (o.scale !== undefined) { S.scaleT = o.scale; S.scale = o.scale; }
    return { uOpacity: m.uniforms.uOpacity.value, uScale: m.uniforms.uScale.value };
  },
  stats() {
    const fm = stage.frameMs.slice().sort((a, b) => a - b);
    const pct = (p) => fm.length ? fm[Math.min(fm.length - 1, Math.floor(fm.length * p))] : 0;
    const info = stage.renderer.info;
    return {
      fps: stage.fps,
      frames: fm.length,
      ms_median: +pct(0.5).toFixed(2),
      ms_p95: +pct(0.95).toFixed(2),
      ms_max: fm.length ? +fm[fm.length - 1].toFixed(2) : 0,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      points: S.subject ? S.subject.pointCount : 0,
      dpr: stage.dpr,
      subject: S.meta ? S.meta.name : null
    };
  },
  setQuality: (dpr, bloom) => stage.setQuality(dpr, bloom),
  partsInfo: () => {
    const s = S.subject;
    if (!s || s.kind !== 'model') return null;
    const inner = s.group.children[0].children[0];
    return { children: inner.children.length, sample: inner.children.slice(0, 3).map(c => ({ pos: c.position.toArray().map(n => +n.toFixed(3)), type: c.type })) };
  },
  matteReady: () => matteReady,
  matteError: () => window.__matteError || null,
  reloadEngine: async () => { try { const p = await loadMatteEngine(); matteReady = true; setPath(p); return p; } catch (e) { return 'FAILED: ' + String(e.message || e); } }
};

boot();
