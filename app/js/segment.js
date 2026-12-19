// Matting: RMBG-1.4 (ONNX) through onnxruntime-web. WebGPU if available, else WASM.
const SIZE = 1024;
let session = null;
let provider = 'none';

export function engineProvider() { return provider; }

export async function loadMatteEngine(onStage) {
  if (session) return provider;
  if (typeof ort === 'undefined') throw new Error('runtime missing');
  ort.env.wasm.wasmPaths = '/vendor/ort/';
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.logLevel = 'error';
  const path = '/models/rmbg_q.onnx';
  const stage = (s) => { if (onStage) onStage(s); };

  let gpuOk = false;
  if (navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      gpuOk = !!adapter;
    } catch (e) { gpuOk = false; }
  }
  if (gpuOk) {
    stage('WEBGPU');
    try {
      session = await ort.InferenceSession.create(path, { executionProviders: ['webgpu'] });
      provider = 'webgpu';
      return provider;
    } catch (e) {
      window.__matteError = 'webgpu: ' + String(e && e.message || e);
      session = null;
    }
  }
  // Guaranteed path. Retried once so a transient failure cannot leave the app without a matte.
  stage('WASM');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      session = await ort.InferenceSession.create(path, { executionProviders: ['wasm'] });
      provider = 'wasm';
      return provider;
    } catch (e) {
      window.__matteError = 'wasm' + attempt + ': ' + String(e && e.message || e);
      session = null;
      await new Promise(r => setTimeout(r, 1500));
    }
  }
  throw new Error(window.__matteError || 'no backend');
}

function drawToSquare(source, w, h) {
  const c = document.createElement('canvas');
  c.width = SIZE; c.height = SIZE;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.drawImage(source, 0, 0, w, h, 0, 0, SIZE, SIZE);
  return ctx.getImageData(0, 0, SIZE, SIZE).data;
}

function cleanMask(src) {
  const w = SIZE, h = SIZE, N = w * h;
  const bin = new Uint8Array(N);
  for (let i = 0; i < N; i++) bin[i] = src[i] > 0.45 ? 1 : 0;
  const label = new Int32Array(N).fill(-1);
  const stack = new Int32Array(N);
  const comps = [];
  let next = 0;
  for (let i = 0; i < N; i++) {
    if (!bin[i] || label[i] !== -1) continue;
    let sp = 0; stack[sp++] = i; label[i] = next; let area = 0;
    while (sp > 0) {
      const p = stack[--sp]; area++;
      const x = p % w, y = (p / w) | 0;
      if (x > 0 && bin[p - 1] && label[p - 1] === -1) { label[p - 1] = next; stack[sp++] = p - 1; }
      if (x < w - 1 && bin[p + 1] && label[p + 1] === -1) { label[p + 1] = next; stack[sp++] = p + 1; }
      if (y > 0 && bin[p - w] && label[p - w] === -1) { label[p - w] = next; stack[sp++] = p - w; }
      if (y < h - 1 && bin[p + w] && label[p + w] === -1) { label[p + w] = next; stack[sp++] = p + w; }
    }
    comps.push({ id: next, area });
    next++;
  }
  if (!comps.length) return src;
  comps.sort((a, b) => b.area - a.area);
  const largest = comps[0].area;
  const minArea = Math.max(900, largest * 0.035);
  const keep = new Uint8Array(next);
  for (const c of comps) if (c.area >= minArea) keep[c.id] = 1;
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const l = label[i];
    out[i] = (l >= 0 && keep[l]) ? src[i] : 0;
  }
  return out;
}

function maskCanvasFrom(output) {
  const c = document.createElement('canvas');
  c.width = SIZE; c.height = SIZE;
  const ctx = c.getContext('2d');
  const im = ctx.createImageData(SIZE, SIZE);
  const d = im.data;
  const src = cleanMask(output);
  for (let i = 0, j = 0; i < SIZE * SIZE; i++, j += 4) {
    let v = src[i];
    v = (v - 0.20) / 0.55;
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    v = v * v * (3 - 2 * v);
    const a = (v * 255) | 0;
    d[j] = 0; d[j + 1] = 0; d[j + 2] = 0; d[j + 3] = a;
  }
  ctx.putImageData(im, 0, 0);
  return c;
}

async function runMask(rgba) {
  // Preferred path: the engine lives in its own window (Electron). Falls back to in-page.
  if (window.holo && window.holo.matteRun) {
    const buf = await window.holo.matteRun(rgba.buffer);
    return new Float32Array(buf);
  }
  if (!session) await loadMatteEngine();
  const N = SIZE * SIZE;
  const data = new Float32Array(3 * N);
  for (let i = 0, p = 0; i < N; i++, p += 4) {
    const r = rgba[p] / 255, g = rgba[p + 1] / 255, b = rgba[p + 2] / 255;
    data[i] = (r - 0.5);
    data[N + i] = (g - 0.5);
    data[2 * N + i] = (b - 0.5);
  }
  const feeds = {};
  feeds[session.inputNames[0]] = new ort.Tensor('float32', data, [1, 3, SIZE, SIZE]);
  const out = await session.run(feeds);
  return out[session.outputNames[0]].data;
}

/**
 * Cut the subject out of a source (video frame, image, canvas).
 * Returns { canvas, coverage, ms }
 */
export async function matte(source, srcW, srcH) {
  const t0 = performance.now();
  const rgba = drawToSquare(source, srcW, srcH);
  const maskData = await runMask(rgba);
  const mask = maskCanvasFrom(maskData);

  // composite at a sane working size
  const maxSide = 1600;
  const k = Math.min(1, maxSide / Math.max(srcW, srcH));
  const w = Math.max(1, Math.round(srcW * k)), h = Math.max(1, Math.round(srcH * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, srcW, srcH, 0, 0, w, h);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(mask, 0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';

  // coverage + bbox from the alpha channel
  const px = ctx.getImageData(0, 0, w, h).data;
  let minX = w, minY = h, maxX = 0, maxY = 0, hits = 0;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      if (px[(y * w + x) * 4 + 3] > 24) {
        hits++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  const coverage = hits / ((w / 2) * (h / 2));
  if (maxX <= minX || maxY <= minY) {
    return { canvas: c, coverage, ms: performance.now() - t0, empty: true };
  }
  const pad = Math.round(Math.max(maxX - minX, maxY - minY) * 0.03);
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(w - 1, maxX + pad); maxY = Math.min(h - 1, maxY + pad);
  const cw = maxX - minX + 1, ch = maxY - minY + 1;
  const cropMax = 768;
  const ck = Math.min(1, cropMax / Math.max(cw, ch));
  const out2 = document.createElement('canvas');
  out2.width = Math.max(1, Math.round(cw * ck));
  out2.height = Math.max(1, Math.round(ch * ck));
  out2.getContext('2d').drawImage(c, minX, minY, cw, ch, 0, 0, out2.width, out2.height);
  return { canvas: out2, coverage, ms: performance.now() - t0, empty: coverage < 0.004 };
}
