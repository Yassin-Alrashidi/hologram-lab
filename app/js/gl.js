import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const CYAN = new THREE.Color(0x8fe9ff);

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uVignette: { value: 1.0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime; uniform vec2 uRes; uniform float uVignette;
    varying vec2 vUv;
    void main(){
      vec2 uv = vUv; vec2 d = uv - 0.5; float r2 = dot(d,d);
      vec2 off = d * r2 * 0.0038;
      vec3 c;
      c.r = texture2D(tDiffuse, uv + off).r;
      c.g = texture2D(tDiffuse, uv).g;
      c.b = texture2D(tDiffuse, uv - off).b;
      float v = 1.0 - smoothstep(0.28, 0.92, length(d)*1.32);
      c *= mix(1.0, mix(0.42, 1.0, v), uVignette);
      float g = fract(sin(dot(uv*uRes + vec2(uTime*0.7, uTime*1.3), vec2(12.9898,78.233)))*43758.5453);
      c += (g-0.5)*0.014;
      gl_FragColor = vec4(c, 1.0);
    }`
};

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false });
    this.renderer.setClearColor(0x04060a, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.info.autoReset = false;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
    this.camera.position.set(0, 2.0, 5.2);
    this.camera.lookAt(0, 1.45, 0);

    this.clock = new THREE.Clock();
    this.elapsed = 0;
    this.holoRoot = new THREE.Group();
    this.scene.add(this.holoRoot);

    this.buildBackdrop();
    this.buildFloor();
    this.buildBeam();
    this.buildRings();
    this.buildParticles();

    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.34, 0.40, 0.78);
    this.outputPass = new OutputPass();
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.outputPass);
    this.composer.addPass(this.grade);

    this.frameMs = [];
    this.fps = 0;
    this._acc = 0; this._n = 0;
    this._resize();
    window.addEventListener('resize', () => this._resize());
  }

  buildBackdrop() {
    const geo = new THREE.SphereGeometry(70, 24, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `
        varying vec3 vP;
        void main(){
          vec3 n = normalize(vP); float h = n.y;
          vec3 col = mix(vec3(0.012,0.019,0.024), vec3(0.003,0.005,0.007), smoothstep(-0.08,0.65,h));
          col += vec3(0.006,0.016,0.020) * exp(-pow(h*6.0,2.0));
          gl_FragColor = vec4(col,1.0);
        }`
    });
    this.scene.add(new THREE.Mesh(geo, mat));
  }

  buildFloor() {
    const geo = new THREE.PlaneGeometry(160, 160, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.floorMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uBase: { value: new THREE.Color(0.016, 0.023, 0.027) },
        uLine: { value: new THREE.Color(0.085, 0.30, 0.37) },
        uPool: { value: new THREE.Color(0.10, 0.34, 0.42) }
      },
      vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
      fragmentShader: `
        uniform float uTime; uniform vec3 uBase; uniform vec3 uLine; uniform vec3 uPool;
        varying vec3 vW;
        float gridLine(vec2 p, float scale, float w){
          vec2 q = p*scale;
          vec2 d = abs(fract(q-0.5)-0.5) / max(fwidth(q), vec2(1e-5)) / w;
          return 1.0 - min(min(d.x,d.y),1.0);
        }
        void main(){
          float dist = length(vW.xz);
          float fadeNear = exp(-dist*0.085);
          float fadeFar = exp(-dist*0.042);
          float g1 = gridLine(vW.xz, 1.0, 1.0)*0.075*fadeNear;
          float g2 = gridLine(vW.xz, 5.0, 1.3)*0.36*fadeFar;
          float pool = exp(-dot(vW.xz,vW.xz)/7.0);
          vec3 col = uBase*(0.55+1.1*pool);
          col += uLine*(g1+g2);
          col += uPool*pool*0.030;
          col *= smoothstep(62.0, 6.0, dist);
          gl_FragColor = vec4(col,1.0);
        }`
    });
    this.floor = new THREE.Mesh(geo, this.floorMat);
    this.scene.add(this.floor);

    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(0.72, 64).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
        fragmentShader: `varying vec2 vUv; void main(){ float r = length(vUv-0.5)*2.0; float a = smoothstep(1.0,0.0,r)*0.07 + smoothstep(0.98,0.86,r)*smoothstep(1.0,0.92,r)*0.30; gl_FragColor = vec4(vec3(0.35,0.80,0.92)*a, 1.0); }`
      })
    );
    disc.position.y = 0.004;
    this.scene.add(disc);
  }

  buildBeam() {
    const geo = new THREE.CylinderGeometry(0.10, 0.46, 5.2, 64, 1, true);
    this.beamMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0.36, 0.78, 0.92) }, uIntensity: { value: 0.0 } },
      vertexShader: `
        varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main(){ vUv = uv; vN = normalize(normalMatrix*normal); vec4 mv = modelViewMatrix*vec4(position,1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `
        uniform float uTime; uniform vec3 uColor; uniform float uIntensity;
        varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main(){
          float rim = pow(1.0-abs(dot(normalize(vN), normalize(vV))), 2.4);
          float vert = smoothstep(0.0,0.06,vUv.y)*smoothstep(1.0,0.30,vUv.y);
          float bands = 0.88+0.12*sin(vUv.y*64.0 - uTime*3.2);
          float a = rim*vert*bands*uIntensity;
          gl_FragColor = vec4(uColor*a, 1.0);
        }`
    });
    this.beam = new THREE.Mesh(geo, this.beamMat);
    this.beam.position.y = 2.5;
    this.scene.add(this.beam);
  }

  buildRings() {
    const mk = (r, t, o) => new THREE.Mesh(
      new THREE.TorusGeometry(r, t, 6, 160),
      new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    this.ringA = mk(0.66, 0.0035, 0.55); this.ringA.rotation.x = Math.PI / 2; this.ringA.position.y = 0.02;
    this.ringB = mk(0.86, 0.0022, 0.22); this.ringB.rotation.x = Math.PI / 2; this.ringB.position.y = 0.012;
    this.ringC = mk(0.42, 0.0020, 0.30); this.ringC.rotation.x = Math.PI / 2; this.ringC.position.y = 0.03;
    this.scene.add(this.ringA, this.ringB, this.ringC);
  }

  buildParticles() {
    const N = 760;
    const pos = new Float32Array(N * 3);
    const seed = new Float32Array(N), spd = new Float32Array(N), size = new Float32Array(N), y0 = new Float32Array(N), rr = new Float32Array(N), aa = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      seed[i] = Math.random(); spd[i] = 0.06 + Math.random() * 0.14;
      size[i] = 0.9 + Math.random() * 1.8; y0[i] = Math.random() * 3.1;
      rr[i] = Math.pow(Math.random(), 0.7) * 0.62; aa[i] = Math.random() * Math.PI * 2;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    g.setAttribute('aSpeed', new THREE.BufferAttribute(spd, 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aY0', new THREE.BufferAttribute(y0, 1));
    g.setAttribute('aR', new THREE.BufferAttribute(rr, 1));
    g.setAttribute('aA', new THREE.BufferAttribute(aa, 1));
    this.partMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uH: { value: 3.1 }, uIntensity: { value: 1.0 }, uScale: { value: 6.0 } },
      vertexShader: `
        attribute float aSeed; attribute float aSpeed; attribute float aSize; attribute float aY0; attribute float aR; attribute float aA;
        uniform float uTime; uniform float uH; uniform float uScale; varying float vA;
        void main(){
          float y = mod(aY0 + uTime*aSpeed, uH);
          float ang = aA + uTime*0.06*(aSeed-0.5);
          float spread = 0.55 + y*0.20;
          vec3 p = vec3(cos(ang)*aR*spread, y, sin(ang)*aR*spread);
          vec4 mv = modelViewMatrix*vec4(p,1.0);
          gl_Position = projectionMatrix*mv;
          float fade = smoothstep(uH, uH*0.55, y) * smoothstep(0.0,0.25,y);
          gl_PointSize = aSize * uScale / max(0.1,-mv.z) * (0.4+0.6*fade);
          vA = fade*(0.25+0.75*aSeed);
        }`,
      fragmentShader: `
        uniform float uIntensity; varying float vA;
        void main(){
          vec2 c = gl_PointCoord - 0.5; float d = length(c);
          float a = smoothstep(0.5,0.0,d)*vA*uIntensity;
          gl_FragColor = vec4(vec3(0.45,0.86,0.98)*a*0.42, 1.0);
        }`
    });
    this.particles = new THREE.Points(g, this.partMat);
    this.particles.frustumCulled = false;
    this.scene.add(this.particles);

    const M = 420, dpos = new Float32Array(M * 3);
    for (let i = 0; i < M; i++) {
      const r = 3 + Math.random() * 26, a = Math.random() * Math.PI * 2;
      dpos[i * 3] = Math.cos(a) * r; dpos[i * 3 + 1] = 0.15 + Math.random() * 7; dpos[i * 3 + 2] = Math.sin(a) * r - 4;
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(dpos, 3));
    this.dust = new THREE.Points(dg, new THREE.PointsMaterial({ color: 0x2f6a7a, size: 0.035, sizeAttenuation: true, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.scene.add(this.dust);
  }

  _resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.dpr);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.pointScale = (h * this.dpr / 2) / Math.tan(this.camera.fov * Math.PI / 360) * 0.0055;
    if (this.partMat) this.partMat.uniforms.uScale.value = this.pointScale * 0.62;
    this.grade.uniforms.uRes.value.set(w * this.dpr, h * this.dpr);
  }

  setQuality(dpr, bloomOn) {
    if (dpr) this.dpr = dpr;
    if (bloomOn !== undefined) this.bloom.enabled = bloomOn;
    this._resize();
  }

  setHolo(group) {
    while (this.holoRoot.children.length) this.holoRoot.remove(this.holoRoot.children[0]);
    if (group) this.holoRoot.add(group);
  }

  setBeamIntensity(v, instant) {
    this._beamTarget = v;
    if (instant) this.beamMat.uniforms.uIntensity.value = v;
  }

  start(onFrame) {
    const tick = () => {
      requestAnimationFrame(tick);
      const t0 = performance.now();
      const dt = Math.min(this.clock.getDelta(), 0.1);
      this.elapsed += dt;
      const u = this.elapsed;
      this.floorMat.uniforms.uTime.value = u;
      this.beamMat.uniforms.uTime.value = u;
      this.partMat.uniforms.uTime.value = u;
      this.grade.uniforms.uTime.value = u;
      if (this._beamTarget !== undefined) {
        const cur = this.beamMat.uniforms.uIntensity.value;
        this.beamMat.uniforms.uIntensity.value += (this._beamTarget - cur) * Math.min(1, dt * 4.0);
      }
      this.ringA.rotation.z += dt * 0.16;
      this.ringB.rotation.z -= dt * 0.09;
      this.ringC.rotation.z += dt * 0.24;
      this.ringA.material.opacity = 0.5 * (0.9 + 0.1 * Math.sin(u * 1.4));
      this.camera.position.x = Math.sin(u * 0.13) * 0.06;
      this.camera.position.y = 2.0 + Math.sin(u * 0.21) * 0.018;
      this.camera.lookAt(0, 1.45, 0);
      if (onFrame) onFrame(dt, u);
      this.renderer.info.reset();
      this.composer.render();
      const ms = performance.now() - t0;
      this.frameMs.push(ms);
      if (this.frameMs.length > 90) this.frameMs.shift();
      this._acc += dt; this._n++;
      if (this._acc >= 0.5) {
        this.fps = this._n / this._acc;
        this._acc = 0; this._n = 0;
        if (this.onFps) this.onFps(this.fps);
      }
    };
    tick();
  }
}

export { THREE };
