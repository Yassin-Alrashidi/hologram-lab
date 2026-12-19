// Hand tracking with MediaPipe tasks-vision, running locally on the camera frames.
let landmarker = null;
let loading = null;

const WRIST = 0, THUMB_TIP = 4, INDEX_TIP = 8, MIDDLE_TIP = 12, RING_TIP = 16, PINKY_TIP = 20;
const INDEX_PIP = 6, MIDDLE_PIP = 10, RING_PIP = 14, PINKY_PIP = 18;
const MIDDLE_MCP = 9;

export async function loadHands() {
  if (landmarker) return true;
  if (loading) return loading;
  loading = (async () => {
    const mod = await import('/vendor/tasks-vision/vision_bundle.mjs');
    const fileset = await mod.FilesetResolver.forVisionTasks('/vendor/tasks-vision/wasm');
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: '/models/hand_landmarker.task', delegate },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5
    });
    try {
      landmarker = await mod.HandLandmarker.createFromOptions(fileset, opts('GPU'));
    } catch (e) {
      landmarker = await mod.HandLandmarker.createFromOptions(fileset, opts('CPU'));
    }
    return true;
  })();
  return loading;
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export class Hands {
  constructor() {
    this.enabled = false;
    this.state = { active: false, hands: 0, pinch: false, fist: false, open: false, palm: null, span: 0 };
    this._last = 0;
    this._pinchRun = 0; this._fistRun = 0; this._openRun = 0;
    this.stable = { pinch: false, fist: false, open: false };
  }

  async enable() {
    await loadHands();
    this.enabled = true;
  }

  disable() { this.enabled = false; this.state.active = false; }

  /** source: canvas | video | ImageBitmap, ts: ms */
  detect(source, ts) {
    if (!this.enabled || !landmarker) return this.state;
    if (ts - this._last < 60) return this.state;
    this._last = ts;
    let res;
    try { res = landmarker.detectForVideo(source, ts); } catch (e) { return this.state; }
    const lms = res && res.landmarks ? res.landmarks : [];
    const s = this.state;
    s.hands = lms.length;
    s.active = lms.length > 0;
    if (!lms.length) {
      s.pinch = false; s.fist = false; s.open = false; s.palm = null; s.span = 0;
      this._pinchRun = this._fistRun = this._openRun = 0;
      this.stable.pinch = this.stable.fist = this.stable.open = false;
      return s;
    }
    const h = lms[0];
    const size = Math.max(0.02, dist(h[WRIST], h[MIDDLE_MCP]) * 2.2);
    const pinchD = dist(h[THUMB_TIP], h[INDEX_TIP]) / size;
    const isPinch = pinchD < 0.42;

    let extended = 0;
    for (const [tip, pip] of [[INDEX_TIP, INDEX_PIP], [MIDDLE_TIP, MIDDLE_PIP], [RING_TIP, RING_PIP], [PINKY_TIP, PINKY_PIP]]) {
      if (dist(h[tip], h[WRIST]) > dist(h[pip], h[WRIST]) * 1.12) extended++;
    }
    const isFist = extended <= 1 && !isPinch;
    const isOpen = extended >= 4;

    s.pinch = isPinch;
    s.palm = { x: (h[WRIST].x + h[MIDDLE_MCP].x) / 2, y: (h[WRIST].y + h[MIDDLE_MCP].y) / 2 };
    s.span = lms.length > 1 ? dist(lms[0][WRIST], lms[1][WRIST]) : 0;

    // hysteresis so a passing frame does not flip state
    this._pinchRun = isPinch ? this._pinchRun + 1 : 0;
    this._fistRun = isFist ? this._fistRun + 1 : 0;
    this._openRun = isOpen ? this._openRun + 1 : 0;
    if (this._fistRun >= 3) { this.stable.fist = true; this.stable.open = false; }
    if (this._openRun >= 3) { this.stable.open = true; this.stable.fist = false; }
    s.fist = this.stable.fist;
    s.open = this.stable.open;
    return s;
  }
}
