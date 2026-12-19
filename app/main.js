const { app, BrowserWindow, protocol, net, ipcMain, dialog, session, Menu, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const { pathToFileURL } = require('node:url');

const APP_DIR = path.join(__dirname);
const SUBJECT_DIR = path.join(app.getPath('userData'), 'subjects');

protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, bypassCSP: false }
}]);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm',
  '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.onnx': 'application/octet-stream', '.task': 'application/octet-stream',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.obj': 'text/plain'
};

// The renderer is served over loopback HTTP so the matting runtime and its wasm
// modules load exactly as they do in a browser, with cross-origin isolation on.
let serverPort = 0;

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let u = decodeURIComponent((req.url || '/').split('?')[0]);
      if (u === '/') u = '/index.html';
      const inSubjects = u.startsWith('/subjects/');
      const base = inSubjects ? SUBJECT_DIR : APP_DIR;
      const rel = inSubjects ? u.slice('/subjects/'.length) : u.slice(1);
      const full = path.normalize(path.join(base, rel));
      if (!full.startsWith(base)) { res.writeHead(403); res.end('forbidden'); return; }
      fs.readFile(full, (err, buf) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'Cross-Origin-Resource-Policy': 'same-origin',
          'Cache-Control': 'no-store'
        });
        res.end(buf);
      });
    });
    server.listen(0, '127.0.0.1', () => { serverPort = server.address().port; resolve(serverPort); });
  });
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  fs.mkdirSync(SUBJECT_DIR, { recursive: true });

  await startServer();

  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
    cb(permission === 'media' || permission === 'display-capture');
  });

  createWindow();
  createMatteWorker();

  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

let win = null;
let matteWin = null;
let matteState = { ready: false, provider: 'none', stage: 'STARTING' };
let matteSeq = 0;
const pendingMatte = new Map();

// The matte engine lives in its own hidden window: a stall there can never freeze the UI.
function createMatteWorker() {
  if (matteWin) return;
  matteWin = new BrowserWindow({
    show: false, width: 640, height: 480,
    webPreferences: {
      preload: path.join(__dirname, 'matte-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  });
  matteWin.loadURL('http://127.0.0.1:' + serverPort + '/matte.html');
  matteWin.on('closed', () => { matteWin = null; });
  matteWin.webContents.on('render-process-gone', () => {
    matteWin = null;
    matteState = { ready: false, provider: 'none', stage: 'CRASHED', error: 'matte worker crashed' };
    if (win && !win.isDestroyed()) win.webContents.send('matte:status', matteState);
  });
}

ipcMain.on('matte:status', (e, st) => {
  matteState = st || { ready: false, provider: 'none' };
  if (win && !win.isDestroyed()) win.webContents.send('matte:status', matteState);
});

ipcMain.handle('matte:status', () => matteState);

ipcMain.handle('matte:run', (e, buf) => {
  if (!matteWin) createMatteWorker();
  if (!matteState.ready) throw new Error(matteState.error || 'matte engine not ready');
  const id = 'm' + (++matteSeq);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingMatte.delete(id);
      reject(new Error('matte timed out'));
    }, 120000);
    pendingMatte.set(id, { resolve, reject, timer });
    matteWin.webContents.send('matte:frame', id, buf);
  });
});

ipcMain.on('matte:result', (e, id, buf, err) => {
  const p = pendingMatte.get(id);
  if (!p) return;
  clearTimeout(p.timer);
  pendingMatte.delete(id);
  if (err) p.reject(new Error(err)); else p.resolve(buf);
});

function createWindow() {
  win = new BrowserWindow({
    width: 1500, height: 940, minWidth: 1080, minHeight: 720,
    frame: false, backgroundColor: '#04060a', show: false,
    title: 'Hologram Lab',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  });
  win.loadURL('http://127.0.0.1:' + serverPort + '/index.html');
  win.once('ready-to-show', () => { win.show(); });
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

app.on('window-all-closed', () => { stopStream(); if (process.platform !== 'darwin') app.quit(); });

// ---------------------------------------------------------------- ipc
ipcMain.handle('win:minimize', () => { if (win) win.minimize(); });
ipcMain.handle('win:maximize', () => { if (win) win.isMaximized() ? win.unmaximize() : win.maximize(); });
ipcMain.handle('win:close', () => { if (win) win.close(); });
ipcMain.handle('win:fullscreen', () => { if (win) win.setFullScreen(!win.isFullScreen()); });
ipcMain.handle('app:info', () => ({ gpu: 'ELECTRON ' + process.versions.electron, platform: process.platform }));

ipcMain.handle('file:pick', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Open image or 3D model',
    properties: ['openFile'],
    filters: [
      { name: 'Images and models', extensions: ['png', 'jpg', 'jpeg', 'webp', 'glb', 'gltf', 'obj'] },
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] },
      { name: '3D models', extensions: ['glb', 'gltf', 'obj'] }
    ]
  });
  if (res.canceled || !res.filePaths.length) return null;
  const p = res.filePaths[0];
  return { path: p, name: path.basename(p, path.extname(p)), ext: path.extname(p).slice(1).toLowerCase() };
});

ipcMain.handle('file:read', async (e, p) => {
  const buf = await fs.promises.readFile(p);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
});

ipcMain.handle('subject:save', async (e, payload) => {
  const id = 's' + Date.now().toString(36) + Math.floor(Math.random() * 900 + 100).toString(36);
  const dir = path.join(SUBJECT_DIR, id);
  await fs.promises.mkdir(dir, { recursive: true });
  if (payload.png) {
    const b64 = String(payload.png).split(',')[1] || '';
    await fs.promises.writeFile(path.join(dir, 'subject.png'), Buffer.from(b64, 'base64'));
  }
  const meta = { id, at: Date.now(), name: payload.name, kind: payload.kind, source: payload.source, parts: payload.parts || 0, layers: payload.layers || 0, points: payload.points || 0, file: payload.file || null };
  await fs.promises.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 1));
  return id;
});

ipcMain.handle('subject:list', async () => {
  let dirs = [];
  try { dirs = await fs.promises.readdir(SUBJECT_DIR); } catch (e) { return []; }
  const out = [];
  for (const d of dirs) {
    try {
      const raw = await fs.promises.readFile(path.join(SUBJECT_DIR, d, 'meta.json'), 'utf8');
      out.push(JSON.parse(raw));
    } catch (e) { }
  }
  out.sort((a, b) => b.at - a.at);
  return out.slice(0, 12);
});

ipcMain.handle('subject:file', async (e, id) => {
  const dir = path.join(SUBJECT_DIR, String(id).replace(/[^a-z0-9]/gi, ''));
  const files = await fs.promises.readdir(dir).catch(() => []);
  const f = files.find(x => /\.(glb|gltf|obj)$/i.test(x));
  if (!f) return null;
  const buf = await fs.promises.readFile(path.join(dir, f));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
});

// ---------------------------------------------------------------- network camera relay
let streamReq = null;

function stopStream() {
  if (streamReq) { try { streamReq.destroy(); } catch (e) { } streamReq = null; }
}

function startStream(url) {
  stopStream();
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    let lib;
    try { lib = url.startsWith('https') ? https : http; } catch (e) { return done({ ok: false, error: 'bad url' }); }
    const req = lib.get(url, { headers: { 'User-Agent': 'HologramLab/1.0', 'Accept': 'multipart/x-mixed-replace, image/jpeg' } }, (res) => {
      if (res.statusCode >= 400) { res.resume(); return done({ ok: false, error: 'http ' + res.statusCode }); }
      done({ ok: true });
      let buf = Buffer.alloc(0);
      let lastSent = 0;
      res.on('data', (chunk) => {
        buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
        if (buf.length > 3 * 1024 * 1024) buf = buf.subarray(buf.length - 512 * 1024);
        let idx;
        while ((idx = buf.indexOf(Buffer.from([0xff, 0xd8]))) >= 0) {
          const end = buf.indexOf(Buffer.from([0xff, 0xd9]), idx + 2);
          if (end < 0) break;
          const frame = buf.subarray(idx, end + 2);
          buf = buf.subarray(end + 2);
          const now = Date.now();
          if (now - lastSent > 60 && win && !win.isDestroyed()) {
            lastSent = now;
            win.webContents.send('stream-frame', frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength));
          }
        }
      });
      res.on('error', () => { });
    });
    req.on('error', (e) => done({ ok: false, error: String(e.message || e) }));
    req.setTimeout(6000, () => { done({ ok: false, error: 'timeout' }); try { req.destroy(); } catch (e) { } });
    streamReq = req;
  });
}

ipcMain.handle('stream:start', (e, url) => startStream(url));
ipcMain.handle('stream:stop', () => { stopStream(); return true; });
