// Camera: local devices through getUserMedia, or a network MJPEG stream relayed by the app shell.
export class Camera {
  constructor() {
    this.devices = [];
    this.stream = null;
    this.mode = 'none';
    this.label = '—';
    this.url = null;
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.autoplay = true;
    this.bitmap = null;
    this.frameCount = 0;
    this.lastFrameAt = 0;
    this._canvas = document.createElement('canvas');
  }

  async list() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    let d = [];
    try { d = await navigator.mediaDevices.enumerateDevices(); } catch (e) { return []; }
    this.devices = d.filter(x => x.kind === 'videoinput');
    return this.devices;
  }

  async openDevice(deviceId) {
    this.close();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('no camera API');
    }
    const constraints = {
      audio: false,
      video: deviceId
        ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
        : { width: { ideal: 1280 }, height: { ideal: 720 } }
    };
    this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => { });
    await new Promise(r => setTimeout(r, 260));
    const t = this.stream.getVideoTracks()[0];
    this.label = (t && t.label) || 'CAMERA';
    this.mode = 'device';
    return this.label;
  }

  async openStream(url) {
    this.close();
    if (!window.holo || !window.holo.startStream) throw new Error('stream relay unavailable');
    const res = await window.holo.startStream(url);
    if (!res || !res.ok) throw new Error(res && res.error ? res.error : 'no signal');
    this.url = url;
    this.mode = 'stream';
    this.label = 'NET STREAM';
    return this.label;
  }

  onStreamFrame(buf) {
    const blob = new Blob([buf], { type: 'image/jpeg' });
    createImageBitmap(blob).then(bm => {
      if (this.bitmap && this.bitmap.close) this.bitmap.close();
      this.bitmap = bm;
      this.frameCount++;
      this.lastFrameAt = performance.now();
    }).catch(() => { });
  }

  close() {
    if (this.stream) { this.stream.getTracks().forEach(t => t.stop()); this.stream = null; }
    if (window.holo && window.holo.stopStream) window.holo.stopStream();
    this.video.srcObject = null;
    if (this.bitmap && this.bitmap.close) this.bitmap.close();
    this.bitmap = null;
    this.mode = 'none';
    this.label = '—';
  }

  ready() {
    if (this.mode === 'device') return this.video.readyState >= 2 && this.video.videoWidth > 0;
    if (this.mode === 'stream') return !!this.bitmap && (performance.now() - this.lastFrameAt < 1500);
    return false;
  }

  /** Latest frame drawn into a canvas. Returns {canvas, w, h, blank} */
  grab() {
    const c = this._canvas;
    let w = 0, h = 0;
    if (this.mode === 'device' && this.video.videoWidth) {
      w = this.video.videoWidth; h = this.video.videoHeight;
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(this.video, 0, 0, w, h);
    } else if (this.mode === 'stream' && this.bitmap) {
      w = this.bitmap.width; h = this.bitmap.height;
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(this.bitmap, 0, 0, w, h);
    } else {
      return null;
    }
    return { canvas: c, w, h, blank: isBlank(c) };
  }
}

/** Flat single-colour frame = dead camera (DroidCam's blank green frame lands here). */
export function isBlank(canvas) {
  const t = document.createElement('canvas');
  t.width = 32; t.height = 18;
  const ctx = t.getContext('2d');
  ctx.drawImage(canvas, 0, 0, 32, 18);
  const d = ctx.getImageData(0, 0, 32, 18).data;
  let mr = 0, mg = 0, mb = 0;
  for (let i = 0; i < d.length; i += 4) { mr += d[i]; mg += d[i + 1]; mb += d[i + 2]; }
  const n = d.length / 4;
  mr /= n; mg /= n; mb /= n;
  let v = 0;
  for (let i = 0; i < d.length; i += 4) {
    v += (d[i] - mr) ** 2 + (d[i + 1] - mg) ** 2 + (d[i + 2] - mb) ** 2;
  }
  v = Math.sqrt(v / n);
  return v < 3.2;
}
