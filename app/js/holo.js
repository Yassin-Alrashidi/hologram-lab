import { THREE } from './gl.js';

const TINT = new THREE.Color(0x8fe9ff);
const DEEP = new THREE.Color(0x1f5f75);
const LAYERS = 10;
const TARGET_POINTS = 46000;

function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = -r; x <= r; x++) sum += src[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = sum / (2 * r + 1);
      sum -= src[y * w + Math.min(w - 1, Math.max(0, x - r))];
      sum += src[y * w + Math.min(w - 1, Math.max(0, x + r + 1))];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / (2 * r + 1);
      sum -= tmp[Math.min(h - 1, Math.max(0, y - r)) * w + x];
      sum += tmp[Math.min(h - 1, Math.max(0, y + r + 1)) * w + x];
    }
  }
  return out;
}

const pointsVert = `
  attribute vec3 aExplode; attribute vec3 aColor; attribute float aLayer; attribute float aRand; attribute float aSize; attribute float aRim;
  uniform float uExplode; uniform float uReveal; uniform float uScale; uniform float uSpread;
  varying vec3 vColor; varying float vAlpha; varying float vRim; varying float vY;
  void main(){
    float stagger = clamp((uExplode*1.38 - aLayer*0.38), 0.0, 1.0);
    float sep = 1.0 - pow(1.0 - stagger, 3.0);
    vec3 p = mix(position, aExplode, sep);
    float stag = clamp((uReveal - aLayer*0.50) / 0.50, 0.0, 1.0);
    float e = 1.0 - pow(1.0 - stag, 3.0);
    p.y = mix(-1.55, p.y, e);
    p.xz *= mix(0.25, 1.0, e);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float d = max(0.1, -mv.z);
    float plate = 0.92 + 0.08*sin(aLayer*40.0);
    gl_PointSize = (aSize * uScale / d) * (1.0 + 0.30*vRim*uExplode) * mix(1.0, plate, uExplode);
    vColor = aColor; vRim = aRim; vY = p.y;
    float depthDim = mix(1.0, 0.66 + 0.34*(1.0 - abs(aLayer - 0.5)*2.0), uExplode);
    vAlpha = e * (0.72 + 0.28*aRand) * depthDim * mix(1.0, 0.85 + 0.35*vRim, uExplode);
  }`;

const pointsFrag = `
  uniform float uTime; uniform vec3 uTint; uniform float uOpacity; uniform float uExplode;
  varying vec3 vColor; varying float vAlpha; varying float vRim; varying float vY;
  void main(){
    vec2 c = gl_PointCoord - 0.5; float r = length(c);
    float disc = smoothstep(0.5, 0.33, r);
    float scan = 0.80 + 0.20*sin(vY*62.0 - uTime*1.6);
    float sweepPos = fract(uTime*0.09)*3.0 - 1.5;
    float sweep = exp(-pow((vY - sweepPos)*5.0, 2.0));
    float flick = 0.94 + 0.06*sin(uTime*6.9)*sin(uTime*2.3);
    vec3 col = mix(vColor, uTint, 0.78);
    col *= (0.45 + 0.90*max(max(vColor.r, vColor.g), vColor.b));
    col += uTint*(0.10 + 0.55*vRim) + vec3(0.8,0.95,1.0)*sweep*0.22;
    float a = disc * vAlpha * scan * flick * (0.80 + 0.40*sweep) * (0.85 + 1.15*vRim) * uOpacity;
    a *= 1.0 + 0.55*vRim*uExplode;
    gl_FragColor = vec4(col, a);
  }`;

export function buildCutoutHologram(cutout, opts = {}) {
  const { canvas } = cutout;
  const W = canvas.width, H = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, W, H).data;

  const alpha = new Float32Array(W * H);
  for (let i = 0, p = 3; i < W * H; i++, p += 4) alpha[i] = img[p] / 255;
  const inflate = boxBlur(alpha, W, H, Math.max(4, Math.round(Math.min(W, H) * 0.16)));

  const objH = 1.55;
  const scale = objH / H;
  const objW = W * scale;
  const depth = Math.min(objW, objH) * 0.42;

  // sample density
  let cover = 0;
  for (let i = 0; i < W * H; i += 7) if (alpha[i] > 0.5) cover++;
  cover = Math.max(1, cover * 7);
  const step = Math.max(1, Math.round(Math.sqrt((W * H) / Math.max(1, cover) * (cover / TARGET_POINTS))));
  const stride = Math.max(1, Math.round(Math.sqrt(cover / TARGET_POINTS)));

  const px_ = [], py_ = [], pz_ = [], cr_ = [], cg_ = [], cb_ = [], rm_ = [];

  for (let py = 0; py < H; py += stride) {
    for (let px = 0; px < W; px += stride) {
      const i = py * W + px;
      const a = alpha[i];
      if (a < 0.55) continue;
      const p4 = i * 4;
      const r = img[p4] / 255, g = img[p4 + 1] / 255, b = img[p4 + 2] / 255;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const infl = Math.min(1, inflate[i] * 1.5);
      const zFront = Math.pow(infl, 0.72) * (0.30 + 0.70 * luma) * depth * 0.5;
      const edge = (i > W && i < W * H - W && px > 0 && px < W - 1)
        ? (alpha[i - 1] < 0.4 || alpha[i + 1] < 0.4 || alpha[i - W] < 0.4 || alpha[i + W] < 0.4) : true;
      const X = (px / W - 0.5) * objW;
      const Y = (0.5 - py / H) * objH;
      px_.push(X); py_.push(Y); pz_.push(zFront);
      cr_.push(r); cg_.push(g); cb_.push(b); rm_.push(edge ? 1 : 0);
      if (!edge && ((px + py) % 3 === 0)) {
        px_.push(X); py_.push(Y); pz_.push(-zFront * 0.85);
        cr_.push(r * 0.75); cg_.push(g * 0.85); cb_.push(b * 0.95); rm_.push(0);
      }
    }
  }

  // Cut along the silhouette's own longest axis, and size the gap from that extent.
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (let i = 0; i < px_.length; i++) {
    if (px_[i] < minX) minX = px_[i]; if (px_[i] > maxX) maxX = px_[i];
    if (py_[i] < minY) minY = py_[i]; if (py_[i] > maxY) maxY = py_[i];
  }
  const axisY = (maxY - minY) * 2.2 >= (maxX - minX);
  const lo = axisY ? minY : minX;
  const extent = Math.max(0.05, axisY ? (maxY - minY) : (maxX - minX));
  const spreadTotal = extent * 0.55;
  const gap = LAYERS > 1 ? spreadTotal / (LAYERS - 1) : 0;

  const pos = [], col = [], layer = [], rand = [], size = [], rim = [], expl = [];
  for (let i = 0; i < px_.length; i++) {
    const x = px_[i], y = py_[i], z = pz_[i];
    const coord = axisY ? y : x;
    let band = Math.floor(((coord - lo) / extent) * LAYERS);
    band = Math.max(0, Math.min(LAYERS - 1, band));
    const off = (band - (LAYERS - 1) / 2) * gap;
    pos.push(x, y, z);
    if (axisY) expl.push(x, y + off, z); else expl.push(x + off, y, z);
    col.push(cr_[i], cg_[i], cb_[i]);
    layer.push((band + 0.5) / LAYERS);
    rand.push(Math.random());
    size.push(rm_[i] ? 1.5 + Math.random() * 0.85 : 0.9 + Math.random() * 0.6);
    rim.push(rm_[i]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aExplode', new THREE.Float32BufferAttribute(expl, 3));
  geo.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('aLayer', new THREE.Float32BufferAttribute(layer, 1));
  geo.setAttribute('aRand', new THREE.Float32BufferAttribute(rand, 1));
  geo.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
  geo.setAttribute('aRim', new THREE.Float32BufferAttribute(rim, 1));
  geo.computeBoundingSphere();

  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 }, uExplode: { value: 0 }, uReveal: { value: 0 },
      uScale: { value: 9.0 },
      uSpread: { value: 1 }, uTint: { value: TINT.clone() }, uOpacity: { value: 1 }
    },
    vertexShader: pointsVert, fragmentShader: pointsFrag
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  const group = new THREE.Group();
  group.add(points);

  // faint projection plane that anchors legibility, fades when seen edge-on
  let core = null;
  if (opts.corePlane === true) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    const coreMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uMap: { value: tex }, uTime: { value: 0 }, uOpacity: { value: 0.17 }, uExplode: { value: 0 }, uReveal: { value: 0 } },
      vertexShader: `
        varying vec2 vUv; varying float vFacing;
        void main(){
          vUv = uv;
          vec4 w = modelMatrix*vec4(position,1.0);
          vFacing = abs(normalize(cameraPosition - w.xyz).z);
          gl_Position = projectionMatrix*viewMatrix*w;
        }`,
      fragmentShader: `
        uniform sampler2D uMap; uniform float uTime; uniform float uOpacity; uniform float uExplode; uniform float uReveal;
        varying vec2 vUv; varying float vFacing;
        void main(){
          vec4 t = texture2D(uMap, vUv);
          float scan = 0.7 + 0.3*sin(vUv.y*420.0 - uTime*3.0);
          float a = t.a * uOpacity * scan * pow(vFacing, 2.2) * uReveal * (1.0 - uExplode*0.85);
          gl_FragColor = vec4(mix(t.rgb, vec3(0.55,0.92,1.0), 0.5), a);
        }`
    });
    core = new THREE.Mesh(new THREE.PlaneGeometry(objW, objH), coreMat);
    group.add(core);
  }

  return {
    group, points, core,
    kind: 'cutout',
    pointCount: pos.length / 3,
    layers: LAYERS,
    spread: spreadTotal,
    size: { w: objW, h: objH, d: depth },
    setPointScale(v) { mat.uniforms.uScale.value = v; },
    setReveal(v) { mat.uniforms.uReveal.value = v; if (core) core.material.uniforms.uReveal.value = v; },
    setExplode(v) {
      mat.uniforms.uExplode.value = v;
      if (core) core.material.uniforms.uExplode.value = v;
    },
    update(t) { mat.uniforms.uTime.value = t; if (core) core.material.uniforms.uTime.value = t; },
    dispose() {
      geo.dispose(); mat.dispose();
      if (core) { core.geometry.dispose(); core.material.uniforms.uMap.value.dispose(); core.material.dispose(); }
    }
  };
}

const modelVert = `
  varying vec3 vN; varying vec3 vV; varying vec3 vW;
  void main(){
    vW = (modelMatrix*vec4(position,1.0)).xyz;
    vN = normalize(normalMatrix*normal);
    vec4 mv = modelViewMatrix*vec4(position,1.0);
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix*mv;
  }`;

const modelFrag = `
  uniform float uTime; uniform vec3 uTint; uniform vec3 uDeep; uniform float uOpacity;
  varying vec3 vN; varying vec3 vV; varying vec3 vW;
  void main(){
    float fres = pow(1.0 - clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0), 2.0);
    float scan = 0.5 + 0.5*sin(vW.y*220.0 - uTime*2.6);
    float sweepPos = fract(uTime*0.10)*3.2 - 0.6;
    float sweep = exp(-pow((vW.y - sweepPos)*6.0, 2.0));
    vec3 col = mix(uDeep, uTint, 0.35 + fres*0.75);
    float a = (0.028 + fres*0.42) * (0.72 + 0.28*scan) * (0.8 + 0.9*sweep) * uOpacity;
    gl_FragColor = vec4(col + uTint*sweep*0.4, a);
  }`;


function splitGeometry(geo, axis, n, min, max) {
  const idx = geo.index ? geo.index.array : null;
  const attrs = Object.keys(geo.attributes);
  const posAttr = geo.attributes.position;
  const pos = posAttr.array;
  const triCount = Math.floor((idx ? idx.length : pos.length / 3) / 3);
  const buckets = [];
  for (let i = 0; i < n; i++) {
    const o = { pos: [] };
    for (const k of attrs) if (k !== 'position') o[k] = [];
    buckets.push(o);
  }
  for (let t = 0; t < triCount; t++) {
    const ia = idx ? idx[t * 3] : t * 3;
    const ib = idx ? idx[t * 3 + 1] : t * 3 + 1;
    const ic = idx ? idx[t * 3 + 2] : t * 3 + 2;
    const c = (pos[ia * 3 + axis] + pos[ib * 3 + axis] + pos[ic * 3 + axis]) / 3;
    let b = Math.floor(((c - min) / Math.max(1e-6, max - min)) * n);
    if (b < 0) b = 0; if (b > n - 1) b = n - 1;
    const bk = buckets[b];
    for (const i of [ia, ib, ic]) {
      bk.pos.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
      for (const k of attrs) {
        if (k === 'position') continue;
        const a = geo.attributes[k];
        for (let j = 0; j < a.itemSize; j++) bk[k].push(a.array[i * a.itemSize + j]);
      }
    }
  }
  const out = [];
  for (const bk of buckets) {
    if (bk.pos.length < 9) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(bk.pos, 3));
    for (const k of attrs) {
      if (k === 'position') continue;
      g.setAttribute(k, new THREE.Float32BufferAttribute(bk[k], geo.attributes[k].itemSize));
    }
    out.push(g);
  }
  return out;
}

export function buildModelHologram(root, opts = {}) {
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const target = 1.50;
  const s = target / maxDim;

  const holder = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(root);
  root.position.sub(center);
  inner.scale.setScalar(s);
  holder.add(inner);

  const parts = [];
  const mats = [];
  const lines = [];
  const shared = {
    uTime: { value: 0 }, uTint: { value: TINT.clone() }, uDeep: { value: DEEP.clone() }, uOpacity: { value: 1 }
  };

  let tri = 0;
  const meshes = [];
  root.traverse(o => {
    if (!o.isMesh) return;
    meshes.push(o);
    if (o.geometry && o.geometry.index) tri += o.geometry.index.count / 3;
  });

  // One-piece models get sliced into plates along their own longest axis, so a
  // teardown still reads as layers instead of doing nothing.
  // Parts that all sit on the same spot cannot separate; slice those instead.
  let centreSpread = 0;
  for (const o of meshes) {
    const c = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
    centreSpread = Math.max(centreSpread, c.distanceTo(center));
  }
  const concentric = centreSpread < 0.25 * maxDim;
  const slabMode = meshes.length < 3 || concentric;
  const SLABS = 10;
  const widest = Math.max(size.x, size.z);
  const axis = (size.y >= 0.55 * widest) ? 1 : (size.x >= size.z ? 0 : 2);
  const axisMin = axis === 0 ? box.min.x : axis === 1 ? box.min.y : box.min.z;
  const axisMax = axis === 0 ? box.max.x : axis === 1 ? box.max.y : box.max.z;
  // gap is derived per mesh from its own geometry extent, so it holds whatever the node scale is
  const gapFor = (geo) => {
    const a = geo.attributes.position;
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < a.count; i++) {
      const v = a.getComponent(i, axis);
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return ((hi - lo) / (SLABS - 1)) * 0.75;
  };
  const axisVec = new THREE.Vector3(axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0);

  for (const o of meshes) {
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: shared, vertexShader: modelVert, fragmentShader: modelFrag
    });
    mats.push(m);
    o.material = m;
    if (slabMode) {
      const slabs = splitGeometry(o.geometry, axis, SLABS, axisMin, axisMax);
      const parent = o.parent;
      const basePos = o.position.clone();
      const baseQuat = o.quaternion.clone();
      const baseScale = o.scale.clone();
      slabs.forEach((g, i) => {
        const sm = new THREE.Mesh(g, m);
        sm.position.copy(basePos);
        sm.quaternion.copy(baseQuat);
        sm.scale.copy(baseScale);
        parent.add(sm);
        const off = new THREE.Vector3().copy(axisVec).multiplyScalar((i - (SLABS - 1) / 2) * gapFor(o.geometry));
        parts.push({ obj: sm, base: sm.position.clone(), offset: off });
        if (opts.wireframe !== false && g.attributes.position.count < 60000) {
          const wf = new THREE.WireframeGeometry(g);
          const lm = new THREE.LineBasicMaterial({ color: 0x9df0ff, transparent: true, opacity: 0.10, blending: THREE.AdditiveBlending, depthWrite: false });
          sm.add(new THREE.LineSegments(wf, lm));
          lines.push(lm);
        }
      });
      parent.remove(o);
    } else {
      const b = new THREE.Box3().setFromObject(o);
      const c = b.getCenter(new THREE.Vector3());
      parts.push({ obj: o, base: o.position.clone(), dir: c.clone().sub(center).normalize(), dist: c.distanceTo(center) * s });
      if (tri < 90000 && opts.wireframe !== false) {
        const wf = new THREE.WireframeGeometry(o.geometry);
        const lm = new THREE.LineBasicMaterial({ color: 0x9df0ff, transparent: true, opacity: 0.10, blending: THREE.AdditiveBlending, depthWrite: false });
        o.add(new THREE.LineSegments(wf, lm));
        lines.push(lm);
      }
    }
  }

  const group = new THREE.Group();
  group.add(holder);

  return {
    group, kind: 'model', partCount: parts.length,
    layers: slabMode ? SLABS : parts.length,
    size: { w: size.x * s, h: size.y * s, d: size.z * s },
    pointCount: 0,
    setReveal(v) { inner.scale.setScalar(s * (0.2 + 0.8 * v)); shared.uOpacity.value = v; },
    setExplode(v) {
      for (const p of parts) {
        if (p.offset) p.obj.position.copy(p.base).addScaledVector(p.offset, v);
        else {
          const k = (0.30 + Math.min(0.95, p.dist * 1.5)) / s;
          p.obj.position.copy(p.base).addScaledVector(p.dir, v * k);
        }
      }
    },
    update(t) { shared.uTime.value = t; },
    dispose() {
      mats.forEach(m => m.dispose());
      lines.forEach(m => m.dispose());
    }
  };
}
