// Runs in a hidden window that owns the ONNX session, so the UI renderer never touches ORT.
const SIZE = 1024;
let session = null;
let provider = 'none';

const bridge = window.matteBridge || null;
const report = (state) => { if (bridge) bridge.status(state); };

async function init() {
  if (typeof ort === 'undefined') { report({ ready: false, provider: 'none', error: 'runtime missing' }); return; }
  ort.env.wasm.wasmPaths = '/vendor/ort/';
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.logLevel = 'error';
  const path = '/models/rmbg_q.onnx';
  let err = null;

  let gpuOk = false;
  if (navigator.gpu) {
    try { gpuOk = !!(await navigator.gpu.requestAdapter()); } catch (e) { gpuOk = false; }
  }
  if (gpuOk) {
    report({ ready: false, provider: 'webgpu', stage: 'WEBGPU' });
    try {
      session = await ort.InferenceSession.create(path, { executionProviders: ['webgpu'] });
      provider = 'webgpu';
    } catch (e) { err = 'webgpu: ' + String(e && e.message || e); session = null; }
  }
  if (!session) {
    report({ ready: false, provider: 'wasm', stage: 'WASM' });
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        session = await ort.InferenceSession.create(path, { executionProviders: ['wasm'] });
        provider = 'wasm';
        break;
      } catch (e) {
        err = 'wasm' + attempt + ': ' + String(e && e.message || e);
        session = null;
        await new Promise(r => setTimeout(r, 1200));
      }
    }
  }
  report({ ready: !!session, provider, error: err });
}

function rgbaToTensor(rgba) {
  const N = SIZE * SIZE;
  const data = new Float32Array(3 * N);
  for (let i = 0, p = 0; i < N; i++, p += 4) {
    data[i] = rgba[p] / 255 - 0.5;
    data[N + i] = rgba[p + 1] / 255 - 0.5;
    data[2 * N + i] = rgba[p + 2] / 255 - 0.5;
  }
  return data;
}

async function run(rgbaBuf) {
  if (!session) throw new Error('engine not ready');
  const data = rgbaToTensor(new Uint8Array(rgbaBuf));
  const feeds = {};
  feeds[session.inputNames[0]] = new ort.Tensor('float32', data, [1, 3, SIZE, SIZE]);
  const out = await session.run(feeds);
  return out[session.outputNames[0]].data;
}

if (bridge) {
  bridge.onFrame(async (id, buf) => {
    try {
      const mask = await run(buf);
      bridge.result(id, mask.buffer, null);
    } catch (e) {
      bridge.result(id, null, String(e && e.message || e));
    }
  });
}

init();
