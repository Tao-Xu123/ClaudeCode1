import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { Sfx } from './audio.js';

/* ================================================================
   LAST LIGHT — wave survival arena shooter
   ================================================================ */
const params = new URLSearchParams(location.search);
const DEMO = params.has('demo');
const START_WAVE = parseInt(params.get('wave') || '1', 10);

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
const $ = (id) => document.getElementById(id);

const A = 38;                     // arena half extent
const sfx = new Sfx();

/* ---------------- renderer / scenes ---------------- */
const stage = $('stage');
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
let pixelRatio = Math.min(window.devicePixelRatio || 1, 1.75);
renderer.setPixelRatio(pixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.outputColorSpace = THREE.SRGBColorSpace;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const gunScene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(78, innerWidth / innerHeight, 0.05, 420);
camera.rotation.order = 'YXZ';
const gunCam = new THREE.PerspectiveCamera(52, innerWidth / innerHeight, 0.02, 10);
gunScene.add(gunCam);
scene.add(camera);

const FOG = new THREE.Color(0x4a3040);
scene.fog = new THREE.FogExp2(FOG, 0.0105);

/* ---------------- sky ---------------- */
const sunDir = new THREE.Vector3(-0.55, 0.16, -0.82).normalize();
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { sunDir: { value: sunDir } },
  vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
  fragmentShader: `varying vec3 vP; uniform vec3 sunDir;
  void main(){
    vec3 d = normalize(vP);
    float h = clamp(d.y, -0.3, 1.0);
    vec3 top = vec3(.025,.04,.11), mid = vec3(.20,.13,.27), hor = vec3(.95,.40,.20);
    vec3 c = mix(hor, mid, smoothstep(0., .22, h));
    c = mix(c, top, smoothstep(.18, .75, h));
    float s = max(dot(d, sunDir), 0.);
    c += vec3(1.,.5,.2) * pow(s, 18.) * .9 + vec3(1.,.8,.55) * pow(s, 500.) * 6.;
    if (d.y < 0.) c = mix(hor * .30, vec3(.04,.04,.07), smoothstep(0., .25, -d.y));
    vec3 g = floor(d * 240.);
    float r = fract(sin(dot(g, vec3(12.9898,78.233,37.719))) * 43758.5453);
    c += step(.9985, r) * smoothstep(.25, .6, h) * .9;
    gl_FragColor = vec4(c, 1.);
  }`,
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), skyMat);
sky.frustumCulled = false;
sky.renderOrder = -10;
scene.add(sky);
{
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMat));
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromScene(envScene).texture;
  scene.environment = env;
  gunScene.environment = env;
  pm.dispose();
}

/* ---------------- lights ---------------- */
const sun = new THREE.DirectionalLight(0xffa46a, 2.6);
sun.position.copy(sunDir).multiplyScalar(70);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -48, right: 48, top: 48, bottom: -48, near: 1, far: 160 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.04;
scene.add(sun);
scene.add(new THREE.HemisphereLight(0x7f8fc8, 0x4a3038, 1.05));
const fill = new THREE.DirectionalLight(0x6f8cff, 0.35);
fill.position.set(40, 30, 50);
scene.add(fill);
[[-26, -26, 0xff6a2b], [26, -26, 0x35d6e6], [-26, 26, 0x35d6e6], [26, 26, 0xff6a2b]].forEach(([x, z, c]) => {
  const l = new THREE.PointLight(c, 90, 48, 2);
  l.position.set(x, 6, z);
  scene.add(l);
});
const muzzleLight = new THREE.PointLight(0xffa860, 0, 18, 2);
scene.add(muzzleLight);
// gun scene lighting
gunScene.add(new THREE.HemisphereLight(0xaab8e8, 0x4a3030, 1.1));
const gunKey = new THREE.DirectionalLight(0xffb27a, 2.4);
gunKey.position.set(-1.5, 2, 1.5);
gunScene.add(gunKey);

/* ---------------- procedural textures ---------------- */
function canvasTex(w, h, fn, rep = 1, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  fn(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rep, rep);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function speckle(g, w, h, n, a) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = Math.random() < 0.5 ? `rgba(255,255,255,${Math.random() * a})` : `rgba(0,0,0,${Math.random() * a * 1.6})`;
    const s = 1 + Math.random() * 3;
    g.fillRect(Math.random() * w, Math.random() * h, s, s);
  }
}
const floorTex = canvasTex(512, 512, (g, w, h) => {
  g.fillStyle = '#383b46'; g.fillRect(0, 0, w, h);
  speckle(g, w, h, 9000, 0.07);
  for (let i = 0; i < 9; i++) {
    const x = Math.random() * w, y = Math.random() * h, r = 30 + Math.random() * 80;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(0,0,0,.28)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  g.strokeStyle = '#15171d'; g.lineWidth = 6; g.strokeRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,.07)'; g.lineWidth = 2; g.strokeRect(5, 5, w - 10, h - 10);
  g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, h); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
  g.fillStyle = '#25272f';
  [[40, 40], [w - 40, 40], [40, h - 40], [w - 40, h - 40]].forEach(([x, y]) => { g.beginPath(); g.arc(x, y, 7, 0, TAU); g.fill(); });
}, 19);
const floorGlowTex = canvasTex(512, 512, (g, w, h) => {
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,106,43,.55)'; g.lineWidth = 3; g.strokeRect(1.5, 1.5, w - 3, h - 3);
  g.strokeStyle = 'rgba(80,220,235,.16)'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, h); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
  g.fillStyle = 'rgba(255,106,43,.7)';
  [[40, 40], [w - 40, 40], [40, h - 40], [w - 40, h - 40]].forEach(([x, y]) => { g.beginPath(); g.arc(x, y, 5, 0, TAU); g.fill(); });
}, 19);
const signTex = (text, sub, hot) => canvasTex(1024, 256, (g, w, h) => {
  g.clearRect(0, 0, w, h);
  g.fillStyle = 'rgba(8,10,14,.82)'; g.fillRect(0, 0, w, h);
  g.strokeStyle = hot ? '#ff6a2b' : '#7ff3ff'; g.lineWidth = 8; g.strokeRect(10, 10, w - 20, h - 20);
  g.fillStyle = hot ? '#ff6a2b' : '#7ff3ff'; g.textAlign = 'center';
  g.font = '900 150px "Big Shoulders Display", Impact, "Arial Narrow", sans-serif'; g.fillText(text, w / 2, 160);
  g.font = '600 30px "IBM Plex Mono", monospace'; g.fillStyle = '#ece6da'; g.fillText(sub, w / 2, 220);
}, 1);
const concreteTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#5b5e69'; g.fillRect(0, 0, w, h);
  speckle(g, w, h, 6000, 0.09);
  g.strokeStyle = 'rgba(0,0,0,.4)'; g.lineWidth = 3; g.strokeRect(0, 0, w, h);
  g.fillStyle = 'rgba(0,0,0,.18)';
  for (let i = 0; i < 6; i++) g.fillRect(0, i * 43 + 30, w, 2);
}, 1);
const crateTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#6a4630'; g.fillRect(0, 0, w, h);
  speckle(g, w, h, 4000, 0.1);
  g.strokeStyle = '#2b1b12'; g.lineWidth = 14; g.strokeRect(7, 7, w - 14, h - 14);
  g.lineWidth = 8; g.beginPath(); g.moveTo(10, 10); g.lineTo(w - 10, h - 10); g.moveTo(w - 10, 10); g.lineTo(10, h - 10); g.stroke();
  g.fillStyle = '#ff6a2b'; g.fillRect(14, h - 40, 50, 12);
}, 1);
const wallTex = canvasTex(512, 256, (g, w, h) => {
  g.fillStyle = '#2a2c36'; g.fillRect(0, 0, w, h);
  speckle(g, w, h, 8000, 0.07);
  g.fillStyle = '#1b1d25';
  for (let x = 0; x < w; x += 128) g.fillRect(x, 0, 6, h);
  g.fillStyle = '#ffb02b';
  for (let x = -h; x < w; x += 36) { g.save(); g.beginPath(); g.moveTo(x, h); g.lineTo(x + 18, h); g.lineTo(x + 18 + 36, h - 36); g.lineTo(x + 36, h - 36); g.fill(); g.restore(); }
  g.fillStyle = '#15161c'; g.fillRect(0, h - 40, w, 4);
}, 1);
const winTex = canvasTex(256, 512, (g, w, h) => {
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  for (let y = 8; y < h; y += 16) for (let x = 6; x < w; x += 14) {
    if (Math.random() < 0.18) {
      g.fillStyle = Math.random() < 0.7 ? '#ffb86b' : '#6fe8ff';
      g.globalAlpha = 0.4 + Math.random() * 0.6;
      g.fillRect(x, y, 8, 9);
    }
  }
  g.globalAlpha = 1;
}, 1);
const glowTexC = canvasTex(64, 64, (g) => {
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
}, 1);
glowTexC.wrapS = glowTexC.wrapT = THREE.ClampToEdgeWrapping;
const flashTex = canvasTex(128, 128, (g) => {
  g.translate(64, 64);
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, 60);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.3, 'rgba(255,200,120,.8)'); gr.addColorStop(1, 'rgba(255,120,30,0)');
  g.fillStyle = gr; g.beginPath();
  for (let i = 0; i < 16; i++) { const r = i % 2 ? 18 : 60; const a = (i / 16) * TAU; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
  g.closePath(); g.fill();
}, 1);
flashTex.wrapS = flashTex.wrapT = THREE.ClampToEdgeWrapping;

/* ---------------- materials ---------------- */
const spriteMat = (r, g, b) => new THREE.SpriteMaterial({ map: glowTexC, color: new THREE.Color(r, g, b), blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, transparent: true });
const glow = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), toneMapped: false });
const M = {
  floor: new THREE.MeshStandardMaterial({ map: floorTex, bumpMap: floorTex, bumpScale: 0.6, roughness: 0.6, metalness: 0.3, emissive: 0xffffff, emissiveMap: floorGlowTex, emissiveIntensity: 0.85 }),
  concrete: new THREE.MeshStandardMaterial({ map: concreteTex, roughness: 0.9, metalness: 0.05 }),
  crate: new THREE.MeshStandardMaterial({ map: crateTex, roughness: 0.6, metalness: 0.35 }),
  wall: new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.55, metalness: 0.5 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x14161c, roughness: 0.6, metalness: 0.6 }),
  armor: new THREE.MeshStandardMaterial({ color: 0x454b5c, emissive: 0x0b2630, roughness: 0.4, metalness: 0.75 }),
  armor2: new THREE.MeshStandardMaterial({ color: 0x6a7288, emissive: 0x0e2f3a, roughness: 0.35, metalness: 0.8 }),
  hot: new THREE.MeshStandardMaterial({ color: 0x7a2c16, emissive: 0x3a0e04, roughness: 0.4, metalness: 0.7 }),
  neonHot: glow(1.9, 0.7, 0.18),
  neonIce: glow(0.3, 1.5, 1.8),
  white: glow(3.5, 3.5, 3.5),
  city: new THREE.MeshStandardMaterial({ color: 0x0b0d14, roughness: 0.9, emissive: 0xffffff, emissiveMap: winTex, emissiveIntensity: 0.9 }),
};
const geoCache = new Map();
const boxGeo = (w, h, d) => {
  const k = w + ',' + h + ',' + d;
  let g = geoCache.get(k);
  if (!g) { g = new THREE.BoxGeometry(w, h, d); geoCache.set(k, g); }
  return g;
};
function mbox(w, h, d, mat, x, y, z, parent, shadow = true) {
  const m = new THREE.Mesh(boxGeo(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = shadow; m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}
function tiledBox(w, h, d, mat, tile = 4) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) {
    const i = f * 4 + v;
    uv.setXY(i, uv.getX(i) * dims[f][0] / tile, uv.getY(i) * dims[f][1] / tile);
  }
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

/* ---------------- world ---------------- */
const colliders = [];
function addSolid(cx, cz, w, d, h, mat, neon) {
  const m = tiledBox(w, h, d, mat);
  m.position.set(cx, h / 2, cz);
  scene.add(m);
  colliders.push({ x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2, top: h });
  if (neon) {
    const t = 0.1;
    mbox(w + 0.06, t, t, M.neonHot, cx, h + 0.0, cz - d / 2, scene, false);
    mbox(w + 0.06, t, t, M.neonHot, cx, h + 0.0, cz + d / 2, scene, false);
    mbox(t, t, d + 0.06, M.neonHot, cx - w / 2, h + 0.0, cz, scene, false);
    mbox(t, t, d + 0.06, M.neonHot, cx + w / 2, h + 0.0, cz, scene, false);
  }
  return m;
}
{
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(A * 2, A * 2), M.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(400, 24), new THREE.MeshStandardMaterial({ color: 0x0b0c11, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.05;
  scene.add(ground);

  // center emblem
  const ring = new THREE.Mesh(new THREE.RingGeometry(3.3, 3.6, 64), M.neonHot);
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; scene.add(ring);
  const ring2 = new THREE.Mesh(new THREE.RingGeometry(1.4, 1.5, 48), M.neonIce);
  ring2.rotation.x = -Math.PI / 2; ring2.position.y = 0.02; scene.add(ring2);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + Math.PI / 4;
    const tick = mbox(0.25, 0.02, 2.2, M.neonHot, Math.cos(a) * 5.2, 0.02, Math.sin(a) * 5.2, scene, false);
    tick.rotation.y = -a + Math.PI / 2;
  }

  // perimeter walls with a neon rail
  const wallH = 8;
  [[0, -A - 1, A * 2 + 4, 2], [0, A + 1, A * 2 + 4, 2]].forEach(([x, z, w, d]) => {
    const m = tiledBox(w, wallH, d, M.wall, 6); m.position.set(x, wallH / 2, z); scene.add(m);
  });
  [[-A - 1, 0, 2, A * 2 + 4], [A + 1, 0, 2, A * 2 + 4]].forEach(([x, z, w, d]) => {
    const m = tiledBox(w, wallH, d, M.wall, 6); m.position.set(x, wallH / 2, z); scene.add(m);
  });
  const railY = 5.2;
  mbox(A * 2, 0.16, 0.1, M.neonHot, 0, railY, -A + 0.02, scene, false);
  mbox(A * 2, 0.16, 0.1, M.neonHot, 0, railY, A - 0.02, scene, false);
  mbox(0.1, 0.16, A * 2, M.neonIce, -A + 0.02, railY, 0, scene, false);
  mbox(0.1, 0.16, A * 2, M.neonIce, A - 0.02, railY, 0, scene, false);

  // skyline
  for (let i = 0; i < 70; i++) {
    const a = Math.random() * TAU, r = 80 + Math.random() * 90;
    const w = rand(8, 22), h = rand(18, 80), d = rand(8, 22);
    const m = new THREE.Mesh(boxGeo(w, h, d), M.city);
    m.position.set(Math.cos(a) * r, h / 2 - 1, Math.sin(a) * r);
    scene.add(m);
  }

  // cover
  [[6, 6], [-6, 6], [6, -6], [-6, -6]].forEach(([x, z]) => {
    addSolid(x, z, 1.7, 1.7, 7, M.concrete, false);
    mbox(1.9, 0.14, 1.9, M.neonIce, x, 5.6, z, scene, false);
    mbox(1.9, 0.14, 1.9, M.neonIce, x, 0.3, z, scene, false);
  });
  [[14, 5], [14, -5], [-14, 5], [-14, -5]].forEach(([x, z]) => addSolid(x, z, 1.3, 6, 1.2, M.concrete, true));
  [[5, 14], [-5, 14], [5, -14], [-5, -14]].forEach(([x, z]) => addSolid(x, z, 6, 1.3, 1.2, M.concrete, true));
  [[26, 26], [-26, 26], [26, -26], [-26, -26]].forEach(([x, z]) => addSolid(x, z, 7, 7, 3.6, M.concrete, true));
  [[22, 9], [-22, -9], [9, -21], [-9, 21]].forEach(([x, z]) => addSolid(x, z, 2.2, 2.2, 2.2, M.crate, false));
  [[20, 0.5], [-20, -0.5], [0.5, -20], [-0.5, 20]].forEach(([x, z]) => addSolid(x, z, 1.5, 1.5, 1.0, M.crate, false));
  [[12, 31], [-12, -31], [-12, 31], [12, -31]].forEach(([x, z]) => addSolid(x, z, 10, 1.4, 2.4, M.concrete, true));
  [[31, 12], [-31, -12], [31, -12], [-31, 12]].forEach(([x, z]) => addSolid(x, z, 1.4, 10, 2.4, M.concrete, true));
}

// wall signage, light masts and gates
[[0, -A + 0.08, 0, 'LAST LIGHT', 'ARENA 07 / HOLD UNTIL DAWN', true], [0, A - 0.08, Math.PI, 'NO RETREAT', 'SECTOR BLACKOUT / ALL UNITS HOSTILE', false],
 [-A + 0.08, 0, Math.PI / 2, 'SECTOR 07', 'GRID FAILURE IN PROGRESS', false], [A - 0.08, 0, -Math.PI / 2, 'HOLD THE LINE', 'SENTRY NETWORK COMPROMISED', true]].forEach(([x, z, ry, t, sub, hot]) => {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(16, 4), new THREE.MeshBasicMaterial({ map: signTex(t, sub, hot), toneMapped: false, color: new THREE.Color(1.25, 1.25, 1.25) }));
  m.position.set(x, 3.0, z); m.rotation.y = ry; scene.add(m);
});
[[-A + 1.2, -A / 2], [-A + 1.2, A / 2], [A - 1.2, -A / 2], [A - 1.2, A / 2], [-A / 2, -A + 1.2], [A / 2, -A + 1.2], [-A / 2, A - 1.2], [A / 2, A - 1.2]].forEach(([x, z], i) => {
  const hot = i % 2 === 0;
  mbox(0.25, 9, 0.25, M.dark, x, 4.5, z, scene);
  mbox(1.3, 0.22, 0.5, hot ? M.neonHot : M.neonIce, x, 9.1, z, scene, false);
  const s = new THREE.Sprite(spriteMat(hot ? 1.5 : 0.35, hot ? 0.6 : 1.3, hot ? 0.16 : 1.5)); s.scale.setScalar(7); s.position.set(x, 9, z); scene.add(s);
});
// containers, barriers, pipes, hologram, towers
const containerTex = (col) => canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = col; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(0,0,0,.28)'; for (let x = 0; x < w; x += 16) g.fillRect(x, 0, 6, h);
  g.fillStyle = 'rgba(255,255,255,.07)'; for (let x = 6; x < w; x += 16) g.fillRect(x, 0, 2, h);
  speckle(g, w, h, 3000, 0.1);
  g.fillStyle = 'rgba(236,230,218,.75)'; g.font = '700 22px monospace'; g.fillText('LL-07  22G1', 20, 40);
  g.fillStyle = 'rgba(0,0,0,.4)'; g.fillRect(0, h - 14, w, 14);
}, 1);
const contMats = [new THREE.MeshStandardMaterial({ map: containerTex('#2f5f70'), roughness: 0.6, metalness: 0.5 }), new THREE.MeshStandardMaterial({ map: containerTex('#8a3f1e'), roughness: 0.6, metalness: 0.5 })];
[[-10, -25, 12, 2.6, 0], [10, 25, 12, 2.6, 1], [26, -9, 2.6, 12, 0], [-26, 9, 2.6, 12, 1]].forEach(([x, z, w, d, m]) => {
  addSolid(x, z, w, d, 2.7, contMats[m], false);
  mbox(w * 0.9, 0.08, d * 0.9, m ? M.neonHot : M.neonIce, x, 2.74, z, scene, false);
});
[[9.5, 9.5], [-9.5, 9.5], [9.5, -9.5], [-9.5, -9.5]].forEach(([x, z]) => addSolid(x, z, 3.4, 0.9, 1.0, M.concrete, true));
const pipeGeoX = new THREE.CylinderGeometry(0.16, 0.16, A * 2 - 6, 10);
[[0, 1.5, -A + 0.5, 0], [0, 1.5, A - 0.5, 0], [-A + 0.5, 1.9, 0, 1], [A - 0.5, 1.9, 0, 1]].forEach(([x, y, z, rot], i) => {
  const p = new THREE.Mesh(pipeGeoX, M.armor2); p.position.set(x, y, z); if (rot) p.rotation.x = Math.PI / 2; else p.rotation.z = Math.PI / 2; p.castShadow = true; scene.add(p);
  for (let k = -3; k <= 3; k++) {
    const b = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.04, 6, 14), k % 2 ? M.neonHot : M.dark);
    b.position.set(rot ? x : k * 10, y, rot ? k * 10 : z); b.rotation.y = rot ? 0 : Math.PI / 2; b.rotation.x = rot ? Math.PI / 2 : 0; scene.add(b);
  }
});
const holo = new THREE.Group();
holo.add(new THREE.Mesh(new THREE.IcosahedronGeometry(1.1, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 1.5, 1.8), wireframe: true, toneMapped: false })));
const hr1 = new THREE.Mesh(new THREE.TorusGeometry(1.8, 0.03, 6, 48), M.neonHot); holo.add(hr1);
const hr2 = new THREE.Mesh(new THREE.TorusGeometry(2.3, 0.03, 6, 48), M.neonIce); hr2.rotation.x = 1.2; holo.add(hr2);
holo.position.set(0, 4.6, 0); scene.add(holo);
const towers = [];
for (let i = 0; i < 9; i++) {
  const a = (i / 9) * TAU + 0.3, r = 62 + (i % 3) * 8, h = 38 + (i % 4) * 12;
  const tw = mbox(0.5, h, 0.5, M.dark, Math.cos(a) * r, h / 2, Math.sin(a) * r, scene, false);
  const sp = new THREE.Sprite(spriteMat(3, 0.3, 0.2)); sp.scale.setScalar(5); sp.position.set(Math.cos(a) * r, h + 0.5, Math.sin(a) * r); scene.add(sp);
  towers.push({ s: sp });
}
// floating dust motes
const MOTES = 260;
const moteGeo = new THREE.BufferGeometry();
const motePos = new Float32Array(MOTES * 3);
for (let i = 0; i < MOTES; i++) { motePos[i * 3] = rand(-26, 26); motePos[i * 3 + 1] = rand(0.2, 12); motePos[i * 3 + 2] = rand(-26, 26); }
moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
const motes = new THREE.Points(moteGeo, new THREE.PointsMaterial({ map: glowTexC, size: 0.22, color: new THREE.Color(1.8, 1.0, 0.55), transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, sizeAttenuation: true }));
motes.frustumCulled = false; scene.add(motes);

// spawn pads
const spawnPads = [];
for (let i = 0; i < 8; i++) {
  const a = (i / 8) * TAU + Math.PI / 8;
  const x = Math.cos(a) * 32, z = Math.sin(a) * 32;
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.5, 1.8, 32), M.neonHot);
  ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0.03, z); scene.add(ring);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 14, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 0.8, 0.25), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false }));
  beam.position.set(x, 7, z); scene.add(beam);
  spawnPads.push({ x, z, beam, t: 0 });
}

/* ---------------- collision helpers ---------------- */
function resolveCircle(pos, r, feetY) {
  let ground = 0;
  for (let i = 0; i < colliders.length; i++) {
    const b = colliders[i];
    const cx = clamp(pos.x, b.x0, b.x1), cz = clamp(pos.z, b.z0, b.z1);
    const dx = pos.x - cx, dz = pos.z - cz, d2 = dx * dx + dz * dz;
    if (d2 < r * r) {
      if (feetY >= b.top - 0.3) { if (b.top > ground) ground = b.top; }
      else if (d2 > 1e-6) { const d = Math.sqrt(d2); pos.x += dx / d * (r - d); pos.z += dz / d * (r - d); }
      else {
        const l = pos.x - b.x0, rr = b.x1 - pos.x, t = pos.z - b.z0, bt = b.z1 - pos.z, m = Math.min(l, rr, t, bt);
        if (m === l) pos.x = b.x0 - r; else if (m === rr) pos.x = b.x1 + r; else if (m === t) pos.z = b.z0 - r; else pos.z = b.z1 + r;
      }
    }
  }
  const L = A - 1.1;
  pos.x = clamp(pos.x, -L, L); pos.z = clamp(pos.z, -L, L);
  return ground;
}
function rayBox(ox, oy, oz, dx, dy, dz, b) {
  let t0 = 0, t1 = 1e9;
  const sl = (o, d, lo, hi) => {
    if (Math.abs(d) < 1e-8) return o >= lo && o <= hi;
    let a = (lo - o) / d, c = (hi - o) / d;
    if (a > c) { const s = a; a = c; c = s; }
    if (a > t0) t0 = a; if (c < t1) t1 = c;
    return t0 <= t1;
  };
  if (!sl(ox, dx, b.x0, b.x1)) return Infinity;
  if (!sl(oy, dy, 0, b.top)) return Infinity;
  if (!sl(oz, dz, b.z0, b.z1)) return Infinity;
  return t0 > 0 ? t0 : (t1 > 0 ? 0.001 : Infinity);
}
function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
  const mx = ox - cx, my = oy - cy, mz = oz - cz;
  const b = mx * dx + my * dy + mz * dz;
  const c = mx * mx + my * my + mz * mz - r * r;
  if (c > 0 && b > 0) return Infinity;
  const disc = b * b - c;
  if (disc < 0) return Infinity;
  const t = -b - Math.sqrt(disc);
  return t < 0 ? 0 : t;
}
function worldRay(ox, oy, oz, dx, dy, dz, max) {
  let t = max;
  // arena bounds
  const L = A - 0.05;
  if (dx > 1e-6) t = Math.min(t, (L - ox) / dx); else if (dx < -1e-6) t = Math.min(t, (-L - ox) / dx);
  if (dz > 1e-6) t = Math.min(t, (L - oz) / dz); else if (dz < -1e-6) t = Math.min(t, (-L - oz) / dz);
  if (dy < -1e-6) t = Math.min(t, -oy / dy);
  for (let i = 0; i < colliders.length; i++) { const tb = rayBox(ox, oy, oz, dx, dy, dz, colliders[i]); if (tb < t) t = tb; }
  return t;
}
const hasLOS = (a, b) => {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, d = Math.hypot(dx, dy, dz);
  return worldRay(a.x, a.y, a.z, dx / d, dy / d, dz / d, d) >= d - 0.05;
};

/* ---------------- particles ---------------- */
const PMAX = 900;
const pMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ toneMapped: false }), PMAX);
pMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
pMesh.frustumCulled = false;
scene.add(pMesh);
const parts = [];
for (let i = 0; i < PMAX; i++) parts.push({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s: 0.1, g: 0, drag: 0 });
let pHead = 0;
const _c = new THREE.Color(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);
for (let i = 0; i < PMAX; i++) { pMesh.setMatrixAt(i, ZERO_M); pMesh.setColorAt(i, _c.setRGB(1, 1, 1)); }
function emit(x, y, z, n, o) {
  const col = o.col || [3, 1.4, 0.4];
  const spread = o.spread == null ? 1 : o.spread;
  const dir = o.dir;
  for (let i = 0; i < n; i++) {
    const idx = pHead; pHead = (pHead + 1) % PMAX;
    const p = parts[idx];
    let dx = rand(-1, 1), dy = rand(-1, 1), dz = rand(-1, 1);
    const l = Math.hypot(dx, dy, dz) || 1;
    dx = dx / l * spread; dy = dy / l * spread; dz = dz / l * spread;
    if (dir) { dx += dir.x; dy += dir.y; dz += dir.z; }
    const sp = o.speed * (0.35 + Math.random() * 0.8);
    p.x = x; p.y = y; p.z = z;
    p.vx = dx * sp; p.vy = dy * sp; p.vz = dz * sp;
    p.max = p.life = (o.life || 0.5) * (0.6 + Math.random() * 0.7);
    p.s = (o.size || 0.1) * (0.6 + Math.random() * 0.8);
    p.g = o.gravity == null ? 12 : o.gravity;
    p.drag = o.drag == null ? 1.5 : o.drag;
    const k = 0.7 + Math.random() * 0.6;
    pMesh.setColorAt(idx, _c.setRGB(col[0] * k, col[1] * k, col[2] * k));
  }
  pMesh.instanceColor.needsUpdate = true;
}
function updateParticles(dt) {
  for (let i = 0; i < PMAX; i++) {
    const p = parts[i];
    if (p.life <= 0) continue;
    p.life -= dt;
    if (p.life <= 0) { pMesh.setMatrixAt(i, ZERO_M); continue; }
    p.vy -= p.g * dt;
    const dr = Math.max(0, 1 - p.drag * dt);
    p.vx *= dr; p.vy *= dr; p.vz *= dr;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    if (p.y < 0.03) { p.y = 0.03; p.vy *= -0.35; p.vx *= 0.7; p.vz *= 0.7; }
    const s = p.s * (p.life / p.max);
    _v.set(p.x, p.y, p.z); _s.set(s, s, s);
    _m.compose(_v, _q, _s);
    pMesh.setMatrixAt(i, _m);
  }
  pMesh.instanceMatrix.needsUpdate = true;
}

/* ---------------- tracers / glow sprites ---------------- */
const tracers = [];
const tracerGeo = new THREE.BoxGeometry(1, 1, 1);
for (let i = 0; i < 28; i++) {
  const m = new THREE.Mesh(tracerGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.6, 1.6), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  m.visible = false; m.frustumCulled = false; scene.add(m);
  tracers.push({ m, life: 0 });
}
let trHead = 0;
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
function spawnTracer(from, to, w = 0.022) {
  const t = tracers[trHead]; trHead = (trHead + 1) % tracers.length;
  _a.copy(from); _b.copy(to);
  const len = _a.distanceTo(_b);
  t.m.position.copy(_a).lerp(_b, 0.5);
  t.m.scale.set(w, w, len);
  t.m.lookAt(_b);
  t.m.material.opacity = 1;
  t.m.visible = true; t.life = 0.18;
}
const shockwaves = [];
function shockwave(x, z, color = [3, 1.1, 0.3], max = 6, dur = 0.5) {
  const m = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color(...color), transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false }));
  m.rotation.x = -Math.PI / 2; m.position.set(x, 0.06, z); scene.add(m);
  shockwaves.push({ m, t: 0, dur, max });
}
function updateShockwaves(dt) {
  for (let i = shockwaves.length - 1; i >= 0; i--) {
    const s = shockwaves[i]; s.t += dt;
    const k = s.t / s.dur;
    if (k >= 1) { scene.remove(s.m); s.m.geometry.dispose(); s.m.material.dispose(); shockwaves.splice(i, 1); continue; }
    s.m.scale.setScalar(0.3 + k * s.max);
    s.m.material.opacity = (1 - k) * 0.9;
  }
}

/* ---------------- player ---------------- */
const P = {
  pos: new THREE.Vector3(0, 0, 10), vel: new THREE.Vector3(), yaw: 0, pitch: 0,
  onGround: true, hp: 100, maxHp: 100, alive: true, god: DEMO,
  kick: 0, kickYaw: 0, trauma: 0, bobT: 0, bobAmp: 0, landDip: 0, stepPhase: 0,
  weap: 0, cool: 0, bloom: 0, reloading: 0, reloadTotal: 0, shellTimer: 0, swap: 0, nextWeap: 0, swapped: true,
  ads: 0, wantAds: false, mag: [30, 6, 6, 4], res: [210, 42, 36, 12], hitFlash: 0, sprint: false, trackOn: true, lock: null,
  score: 0, kills: 0, shots: 0, hitsLanded: 0, heads: 0, streak: 0, streakT: 0,
};
const WEAPONS = [
  { name: 'VK-7 CARBINE', auto: true, rate: 0.088, dmg: 24, pellets: 1, spread: 0.0045, bloomPer: 0.0045, bloomMax: 0.045, recoil: 0.014, recoilYaw: 0.006, magSize: 30, resMax: 300, reload: 1.65, shake: 0.1, snd: 'rifle', flashSize: 0.34 },
  { name: 'BREACH-12', auto: false, rate: 0.82, dmg: 13, pellets: 9, spread: 0.046, bloomPer: 0, bloomMax: 0, recoil: 0.075, recoilYaw: 0.012, magSize: 6, resMax: 60, reload: 0.45, shake: 0.38, snd: 'shotgun', flashSize: 0.6 },
  { name: 'PULSE-6 REVOLVER', auto: false, rate: 0.38, dmg: 68, pellets: 1, spread: 0.0025, bloomPer: 0, bloomMax: 0, recoil: 0.05, recoilYaw: 0.01, magSize: 6, resMax: 72, reload: 1.7, shake: 0.25, snd: 'pulse', flashSize: 0.5 },
  { name: 'HALO-X RAIL', auto: false, rate: 1.25, dmg: 150, pellets: 1, spread: 0, bloomPer: 0, bloomMax: 0, recoil: 0.09, recoilYaw: 0.01, magSize: 4, resMax: 32, reload: 2.1, shake: 0.5, snd: 'rail', flashSize: 0.8, pierce: true },
];
const input = { keys: {}, fire: false, fireEdge: false };

/* ---------------- viewmodel ---------------- */
const vm = { groups: [], muzzle: [], flashes: [], mags: [], root: new THREE.Group(), flash: 0, kz: 0, kr: 0, swayX: 0, swayY: 0, reloadT: 0 };
gunCam.add(vm.root);
vm.root.scale.setScalar(0.86);
const gm = {
  body: new THREE.MeshStandardMaterial({ color: 0x23262e, roughness: 0.38, metalness: 0.85 }),
  body2: new THREE.MeshStandardMaterial({ color: 0x3a3f4c, roughness: 0.3, metalness: 0.9 }),
  glove: new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.85, metalness: 0.1 }),
  accent: glow(1.5, 0.55, 0.12),
  ice: glow(0.25, 1.3, 1.6),
};
function buildRifle() {
  const g = new THREE.Group();
  mbox(0.07, 0.1, 0.4, gm.body, 0, 0, 0, g, false);
  mbox(0.058, 0.07, 0.26, gm.body2, 0, -0.005, -0.31, g, false);
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.3, 12), gm.body2); bar.rotation.x = Math.PI / 2; bar.position.set(0, 0.01, -0.58); g.add(bar);
  const brake = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.07, 12), gm.body); brake.rotation.x = Math.PI / 2; brake.position.set(0, 0.01, -0.74); g.add(brake);
  mbox(0.05, 0.1, 0.22, gm.body, 0, -0.035, 0.3, g, false).rotation.x = -0.12;
  mbox(0.04, 0.1, 0.05, gm.body, 0, -0.09, 0.1, g, false).rotation.x = 0.35;
  const mag = mbox(0.05, 0.15, 0.075, gm.body2, 0, -0.12, -0.03, g, false); mag.rotation.x = 0.12; vm.mags[0] = mag;
  mbox(0.03, 0.03, 0.2, gm.body2, 0, 0.065, -0.02, g, false);
  mbox(0.012, 0.045, 0.012, gm.body2, 0, 0.06, -0.62, g, false);
  mbox(0.034, 0.05, 0.012, gm.body, 0, 0.08, 0.08, g, false);
  mbox(0.004, 0.02, 0.28, gm.accent, 0.036, 0.015, -0.28, g, false);
  mbox(0.004, 0.02, 0.28, gm.accent, -0.036, 0.015, -0.28, g, false);
  mbox(0.05, 0.012, 0.07, gm.ice, 0, 0.052, 0.12, g, false);
  // hands
  mbox(0.075, 0.075, 0.18, gm.glove, 0.0, -0.085, -0.3, g, false);              // left hand
  const arm = mbox(0.09, 0.09, 0.5, gm.glove, 0.0, -0.17, -0.1, g, false); arm.rotation.x = 0.35; arm.position.set(-0.01, -0.2, -0.14);
  mbox(0.075, 0.12, 0.09, gm.glove, 0.0, -0.1, 0.1, g, false);                   // right hand on grip
  const arm2 = mbox(0.09, 0.09, 0.5, gm.glove, 0.09, -0.2, 0.34, g, false); arm2.rotation.set(0.1, -0.3, 0);
  g.userData.muzzle = new THREE.Vector3(0, 0.01, -0.78);
  return g;
}
function buildShotgun() {
  const g = new THREE.Group();
  mbox(0.075, 0.1, 0.34, gm.body, 0, 0, 0.02, g, false);
  [-0.014, 0.014].forEach((x, i) => { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.7, 14), gm.body2); b.rotation.x = Math.PI / 2; b.position.set(x * 0 + (i ? 0.0 : 0), 0.025 - i * 0.04, -0.46); g.add(b); });
  mbox(0.07, 0.07, 0.24, gm.body, 0, -0.045, -0.4, g, false);                    // pump
  mbox(0.055, 0.11, 0.3, gm.body, 0, -0.04, 0.34, g, false).rotation.x = -0.16;
  mbox(0.04, 0.1, 0.05, gm.body, 0, -0.09, 0.12, g, false).rotation.x = 0.35;
  mbox(0.004, 0.02, 0.5, gm.accent, 0.04, 0.01, -0.3, g, false);
  mbox(0.004, 0.02, 0.5, gm.accent, -0.04, 0.01, -0.3, g, false);
  mbox(0.012, 0.04, 0.012, gm.white, 0, 0.065, -0.78, g, false);
  mbox(0.085, 0.085, 0.16, gm.glove, 0, -0.07, -0.4, g, false);
  const arm = mbox(0.095, 0.095, 0.5, gm.glove, 0, -0.2, -0.15, g, false); arm.rotation.x = 0.35; arm.position.set(-0.01, -0.2, -0.15);
  mbox(0.075, 0.12, 0.09, gm.glove, 0, -0.1, 0.12, g, false);
  const arm2 = mbox(0.09, 0.09, 0.5, gm.glove, 0.09, -0.2, 0.36, g, false); arm2.rotation.set(0.1, -0.3, 0);
  g.userData.muzzle = new THREE.Vector3(0, 0.0, -0.84);
  return g;
}
[buildRifle(), buildShotgun(), buildRevolver(), buildRail()].forEach((g, i) => {
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTex, color: new THREE.Color(3, 2.2, 1.4), blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, transparent: true }));
  flash.position.copy(g.userData.muzzle); flash.visible = false; g.add(flash);
  vm.flashes[i] = flash;
  g.visible = i === 0;
  vm.groups[i] = g; vm.root.add(g);
});

function buildRevolver() {
  const g = new THREE.Group();
  mbox(0.06, 0.1, 0.22, gm.body, 0, 0, 0.02, g, false);
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.12, 12), gm.body2); drum.rotation.x = Math.PI / 2; drum.position.set(0, 0.0, -0.12); g.add(drum);
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.36, 12), gm.body2); bar.rotation.x = Math.PI / 2; bar.position.set(0, 0.03, -0.38); g.add(bar);
  mbox(0.05, 0.06, 0.3, gm.body, 0, -0.005, -0.34, g, false);
  mbox(0.045, 0.13, 0.07, gm.body, 0, -0.09, 0.1, g, false).rotation.x = 0.4;
  mbox(0.004, 0.02, 0.3, gm.ice, 0.03, 0.0, -0.32, g, false);
  mbox(0.004, 0.02, 0.3, gm.ice, -0.03, 0.0, -0.32, g, false);
  mbox(0.012, 0.03, 0.012, gm.accent, 0, 0.06, -0.52, g, false);
  mbox(0.075, 0.12, 0.09, gm.glove, 0, -0.1, 0.12, g, false);
  const arm = mbox(0.09, 0.09, 0.5, gm.glove, 0, -0.2, 0.36, g, false); arm.rotation.set(0.1, -0.2, 0);
  mbox(0.07, 0.08, 0.12, gm.glove, -0.04, -0.07, -0.02, g, false);
  g.userData.muzzle = new THREE.Vector3(0, 0.03, -0.58);
  return g;
}
function buildRail() {
  const g = new THREE.Group();
  mbox(0.085, 0.11, 0.5, gm.body, 0, 0, 0.0, g, false);
  mbox(0.1, 0.06, 0.34, gm.body2, 0, 0.08, -0.05, g, false);
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.62, 14), gm.body2); bar.rotation.x = Math.PI / 2; bar.position.set(0, 0.015, -0.52); g.add(bar);
  for (let i = 0; i < 5; i++) { const c = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.009, 6, 16), gm.ice); c.position.set(0, 0.015, -0.28 - i * 0.12); g.add(c); }
  mbox(0.012, 0.02, 0.5, gm.ice, 0.045, 0.0, -0.1, g, false);
  mbox(0.012, 0.02, 0.5, gm.ice, -0.045, 0.0, -0.1, g, false);
  mbox(0.06, 0.12, 0.28, gm.body, 0, -0.03, 0.34, g, false).rotation.x = -0.1;
  mbox(0.045, 0.11, 0.06, gm.body, 0, -0.09, 0.1, g, false).rotation.x = 0.35;
  mbox(0.05, 0.05, 0.18, gm.accent, 0, 0.125, 0.0, g, false);
  mbox(0.08, 0.08, 0.2, gm.glove, 0, -0.07, -0.3, g, false);
  const arm = mbox(0.095, 0.095, 0.5, gm.glove, 0, -0.2, -0.1, g, false); arm.rotation.x = 0.35; arm.position.set(-0.01, -0.2, -0.12);
  mbox(0.075, 0.12, 0.09, gm.glove, 0, -0.1, 0.1, g, false);
  const arm2 = mbox(0.09, 0.09, 0.5, gm.glove, 0.09, -0.2, 0.36, g, false); arm2.rotation.set(0.1, -0.3, 0);
  g.userData.muzzle = new THREE.Vector3(0, 0.015, -0.86);
  return g;
}

/* ---------------- enemies ---------------- */
const TYPES = {
  grunt: { hp: 70, speed: 3.6, r: 0.5, score: 100, spheres: [{ y: 1.62, r: 0.3, head: true }, { y: 1.1, r: 0.52 }, { y: 0.45, r: 0.42 }] },
  rusher: { hp: 42, speed: 7.2, r: 0.45, score: 80, spheres: [{ y: 0.8, r: 0.3, head: true, z: 0.55 }, { y: 0.55, r: 0.45 }] },
  drone: { hp: 48, speed: 5.0, r: 0.5, score: 120, spheres: [{ y: 0, r: 0.38, head: true }, { y: 0, r: 0.62 }] },
  sniper: { hp: 55, speed: 2.6, r: 0.45, score: 170, spheres: [{ y: 1.9, r: 0.28, head: true }, { y: 1.25, r: 0.5 }, { y: 0.5, r: 0.4 }] },
  bomber: { hp: 45, speed: 5.4, r: 0.55, score: 110, spheres: [{ y: 0.95, r: 0.68 }] },
  brute: { hp: 650, speed: 2.5, r: 1.2, score: 1500, spheres: [{ y: 3.6, r: 0.62, head: true }, { y: 2.4, r: 1.3 }, { y: 0.9, r: 1.1 }] },
};
const flashMat = glow(5, 5, 5);
const laserMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.15, 0.15), transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
const laserHot = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.9, 0.7), transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
function setLaser(e, from, to, on) {
  if (!e.laser) { if (!on) return; e.laser = new THREE.Mesh(tracerGeo, laserMat); e.laser.frustumCulled = false; scene.add(e.laser); }
  e.laser.visible = on;
  if (on) {
    _a.copy(from); _b.copy(to);
    e.laser.position.copy(_a).lerp(_b, 0.5);
    e.laser.scale.set(0.03, 0.03, _a.distanceTo(_b));
    e.laser.lookAt(_b);
  }
}
function collectParts(group) {
  const list = [];
  group.traverse((o) => { if (o.isMesh) { o.castShadow = true; list.push({ m: o, mat: o.material }); } });
  return list;
}
function buildHumanoid(heavy) {
  const root = new THREE.Group(), body = new THREE.Group();
  root.add(body);
  const armor = heavy ? M.hot : M.armor;
  const legL = new THREE.Group(), legR = new THREE.Group();
  legL.position.set(-0.17, 0.85, 0); legR.position.set(0.17, 0.85, 0);
  mbox(0.2, 0.85, 0.24, armor, 0, -0.42, 0, legL); mbox(0.24, 0.12, 0.34, M.dark, 0, -0.86, 0.05, legL);
  mbox(0.2, 0.85, 0.24, armor, 0, -0.42, 0, legR); mbox(0.24, 0.12, 0.34, M.dark, 0, -0.86, 0.05, legR);
  body.add(legL, legR);
  mbox(0.62, 0.72, 0.4, armor, 0, 1.2, 0, body);
  mbox(0.5, 0.2, 0.42, M.armor2, 0, 1.46, 0, body);
  const core = mbox(0.22, 0.2, 0.06, heavy ? M.neonHot : M.neonIce, 0, 1.22, 0.22, body, false);
  mbox(0.46, 0.5, 0.18, M.dark, 0, 1.25, -0.28, body);
  mbox(0.1, 0.06, 0.05, M.neonIce, 0.12, 1.38, -0.37, body, false);
  const head = new THREE.Group(); head.position.set(0, 1.72, 0); body.add(head);
  mbox(0.3, 0.28, 0.3, M.armor2, 0, 0, 0, head);
  const eye = mbox(0.24, 0.07, 0.06, heavy ? M.neonHot : M.neonIce, 0, 0.02, 0.15, head, false);
  [-1, 1].forEach((sd) => {
    mbox(0.28, 0.2, 0.42, M.armor2, sd * 0.44, 1.46, 0, body);
    const arm = new THREE.Group(); arm.position.set(sd * 0.44, 1.4, 0);
    const a = mbox(0.14, 0.62, 0.15, armor, 0, -0.3, 0, arm); a.rotation.x = 0;
    arm.rotation.x = -1.25; arm.rotation.z = -sd * 0.12;
    if (sd > 0) { mbox(0.12, 0.14, 0.62, M.dark, 0, -0.66, 0.06, arm).rotation.x = 1.25; mbox(0.05, 0.05, 0.05, M.neonIce, 0, -0.9, 0.3, arm, false); }
    body.add(arm);
    if (sd > 0) root.userData.armR = arm; else root.userData.armL = arm;
  });
  root.userData.legL = legL; root.userData.legR = legR; root.userData.body = body; root.userData.eye = eye; root.userData.core = core;
  return root;
}
function buildRusher() {
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const torso = new THREE.Mesh(new THREE.SphereGeometry(0.5, 14, 10), M.armor); torso.scale.set(0.8, 0.5, 1.3); torso.position.set(0, 0.6, -0.1); body.add(torso);
  mbox(0.34, 0.26, 0.4, M.armor2, 0, 0.72, 0.62, body);
  const eye = mbox(0.3, 0.07, 0.05, M.neonHot, 0, 0.76, 0.84, body, false);
  for (let i = 0; i < 4; i++) {
    const c = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.34, 6), M.neonHot); c.position.set(0, 0.98, -0.4 + i * 0.2); c.rotation.x = -0.4; body.add(c);
  }
  const legs = [];
  [[-1, 0.3], [1, 0.3], [-1, -0.3], [1, -0.3]].forEach(([sd, z], i) => {
    const l = new THREE.Group(); l.position.set(sd * 0.4, 0.55, z);
    const m = mbox(0.07, 0.7, 0.07, M.dark, sd * 0.12, -0.3, 0, l); m.rotation.z = sd * 0.35;
    body.add(l); legs.push(l);
  });
  mbox(0.1, 0.1, 0.5, M.neonHot, 0, 0.55, -0.85, body, false);
  root.userData.legs = legs; root.userData.body = body; root.userData.eye = eye;
  return root;
}
function buildDrone() {
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.34, 16, 12), M.neonIce); body.add(core);
  const shell = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.08, 8, 24), M.armor2); body.add(shell);
  const shell2 = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.05, 8, 24), M.armor); shell2.rotation.y = Math.PI / 2; body.add(shell2);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU; const w = mbox(0.08, 0.5, 0.2, M.armor, Math.cos(a) * 0.62, 0, Math.sin(a) * 0.62, body); w.rotation.y = -a;
    mbox(0.12, 0.12, 0.12, M.neonHot, Math.cos(a) * 0.62, -0.32, Math.sin(a) * 0.62, body, false);
  }
  root.userData.shell = shell; root.userData.shell2 = shell2; root.userData.body = body; root.userData.eye = core;
  return root;
}
function buildSniper() {
  const root = buildHumanoid(false);
  root.userData.body.scale.set(0.9, 1.14, 0.9);
  mbox(0.07, 0.07, 1.6, M.dark, 0.3, 1.45, 0.75, root.userData.body);
  mbox(0.05, 0.05, 0.12, M.neonHot, 0.3, 1.45, 1.6, root.userData.body, false);
  mbox(0.06, 0.06, 0.2, M.armor2, 0.3, 1.53, 0.3, root.userData.body);
  return root;
}
function buildBomber() {
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.62, 16, 12), M.hot); shell.position.y = 0.98; body.add(shell);
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.3, 14, 10), M.neonHot); core.position.set(0, 1.0, 0.45); body.add(core);
  for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU + 0.6; const c = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.5, 10), M.armor2); c.position.set(Math.cos(a) * 0.6, 1.1, Math.sin(a) * 0.5 - 0.2); c.rotation.z = Math.cos(a) * 0.4; body.add(c); mbox(0.14, 0.06, 0.14, M.neonHot, c.position.x, 1.38, c.position.z, body, false); }
  const legL = new THREE.Group(), legR = new THREE.Group();
  legL.position.set(-0.22, 0.4, 0); legR.position.set(0.22, 0.4, 0);
  mbox(0.16, 0.5, 0.18, M.armor, 0, -0.2, 0, legL); mbox(0.16, 0.5, 0.18, M.armor, 0, -0.2, 0, legR);
  body.add(legL, legR);
  root.userData.legL = legL; root.userData.legR = legR; root.userData.body = body; root.userData.core = core; root.userData.eye = core;
  return root;
}
function buildBrute() {
  const root = buildHumanoid(true);
  root.userData.body.scale.setScalar(2.1);
  root.userData.body.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  for (let i = 0; i < 3; i++) [-1, 1].forEach((sd) => {
    const c = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.4, 6), M.neonHot);
    c.position.set(sd * 0.46, 1.74 + i * 0.01, -0.12 + i * 0.12); c.rotation.z = -sd * 0.5; root.userData.body.add(c);
  });
  return root;
}

const enemies = [], projectiles = [], pickups = [];
const flashSet = new Set();
class Enemy {
  constructor(type, x, z, wave) {
    this.type = type; const T = TYPES[type]; this.T = T;
    this.hp = this.maxHp = T.hp * (1 + (wave - 1) * 0.07) * (type === 'brute' ? 1 + (wave / 5 - 1) * 0.3 : 1);
    this.pos = new THREE.Vector3(x, type === 'drone' ? 4 : 0, z);
    this.vel = new THREE.Vector3();
    this.group = ({ grunt: () => buildHumanoid(false), rusher: buildRusher, drone: buildDrone, sniper: buildSniper, bomber: buildBomber, brute: buildBrute })[type]();
    this.parts = collectParts(this.group);
    const gc = type === 'rusher' || type === 'brute' || type === 'bomber' ? [1.6, 0.45, 0.12] : [0.25, 1.2, 1.5];
    if (type === 'drone') { const h = new THREE.Sprite(spriteMat(...gc)); h.scale.setScalar(2.6); this.group.add(h); }
    else {
      const d = new THREE.Mesh(new THREE.CircleGeometry(T.r * 2.1, 28), new THREE.MeshBasicMaterial({ map: glowTexC, color: new THREE.Color(...gc), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
      d.rotation.x = -Math.PI / 2; d.position.y = 0.05; d.userData.keep = true; this.group.add(d);
    }
    this.u = this.group.userData;
    scene.add(this.group);
    this.group.position.copy(this.pos);
    this.spawnT = 0; this.dying = 0; this.flash = 0; this.t = rand(0, 10);
    this.cool = rand(1.2, 2.6); this.strafe = Math.random() < 0.5 ? 1 : -1; this.strafeT = rand(1.5, 3.5);
    this.laser = null; this.detonated = false;
    this.windup = 0; this.burst = 0; this.lunge = 0; this.lungeCool = rand(1, 3); this.meleeCool = 0;
    this.slam = 0; this.slamCool = 4;
    this.yaw = 0; this.dead = false; this.hover = rand(0, TAU);
    this.scaleBase = 1;
  }
  sphereY(s) { return this.type === 'drone' ? this.pos.y : this.pos.y + s.y; }
  detonate() {
    if (this.detonated) return;
    this.detonated = true; this.dying = 0.01; this.group.visible = false;
    explode(this.pos.x, this.pos.z, 5.5, 40, 40);
  }
  hurt(dmg, head, point) {
    if (this.dying > 0 || this.spawnT < 0.4) return false;
    const d = head ? dmg * 2 : dmg;
    this.hp -= d; this.flash = 0.07; flashSet.add(this);
    this.group.traverse((o) => { if (o.isMesh && !o.userData.keep) o.material = flashMat; });
    spawnDamageNumber(point || this.pos, Math.round(d), head);
    sfx.play(head ? 'head' : 'hit', 1, 0);
    if (this.hp <= 0) { this.die(head); return true; }
    return false;
  }
  die(head) {
    this.dying = 0.5;
    const T = this.T, p = this.pos;
    if (this.laser) this.laser.visible = false;
    if (this.type === 'bomber' && !this.detonated) { this.detonated = true; explode(p.x, p.z, 5, 35, 40); }
    const cy = this.type === 'drone' ? p.y : p.y + (this.type === 'brute' ? 2.4 : 1);
    emit(p.x, cy, p.z, this.type === 'brute' ? 120 : 34, { speed: this.type === 'brute' ? 14 : 8, col: [0.6, 2.6, 3.2], size: 0.16, life: 0.9, gravity: 9 });
    emit(p.x, cy, p.z, this.type === 'brute' ? 80 : 22, { speed: this.type === 'brute' ? 12 : 7, col: [3.4, 1.2, 0.3], size: 0.12, life: 0.8, gravity: 10 });
    shockwave(p.x, p.z, [0.6, 2.4, 3], this.type === 'brute' ? 12 : 3.5, 0.45);
    sfx.play(this.type === 'brute' ? 'boom' : 'kill', 1, panFor(p));
    P.kills++; if (head) P.heads++;
    P.streak++; P.streakT = 4;
    const mult = 1 + Math.min(P.streak - 1, 20) * 0.1;
    const pts = Math.round(T.score * mult * (head ? 1.5 : 1));
    P.score += pts;
    feed(`${this.type === 'brute' ? 'WARDEN DOWN' : head ? 'HEADSHOT' : 'ELIMINATED'} +${pts}`, head);
    ui.hit.className = 'on kill';
    hitT = 0.18;
    if (this.type === 'brute') { shake(1); }
    // drops
    const r = Math.random();
    if (this.type === 'brute') { dropPickup('health', p.x - 1, p.z); dropPickup('ammo', p.x + 1, p.z); }
    else if (r < 0.17) dropPickup('health', p.x, p.z);
    else if (r < 0.42) dropPickup('ammo', p.x, p.z);
  }
}
function panFor(p) {
  const dx = p.x - P.pos.x, dz = p.z - P.pos.z;
  const rx = Math.cos(P.yaw), rz = -Math.sin(P.yaw);
  const d = Math.hypot(dx, dz) || 1;
  return clamp((dx * rx + dz * rz) / d, -1, 1) * 0.8;
}
const volFor = (p) => clamp(1.2 - Math.hypot(p.x - P.pos.x, p.z - P.pos.z) / 45, 0.12, 1);

/* explosions + barrels */
const boomLight = new THREE.PointLight(0xff8a40, 0, 45, 2);
scene.add(boomLight);
const barrels = [];
function explode(x, z, radius, dmgP, dmgE) {
  emit(x, 0.8, z, 90, { speed: 14, col: [3.4, 1.3, 0.35], size: 0.22, life: 0.9, gravity: 6 });
  emit(x, 1.0, z, 26, { speed: 3.2, col: [0.22, 0.2, 0.19], size: 0.6, life: 1.3, gravity: -1.2, drag: 2 });
  emit(x, 0.8, z, 20, { speed: 9, col: [0.6, 2.2, 2.8], size: 0.1, life: 0.6, gravity: 8 });
  shockwave(x, z, [3.2, 1.1, 0.3], radius * 1.6, 0.55);
  shockwave(x, z, [3, 2.4, 1.2], radius, 0.3);
  boomLight.position.set(x, 2, z); boomLight.intensity = 500;
  sfx.play('boom', 1, panFor({ x, z }));
  const d = Math.hypot(P.pos.x - x, P.pos.z - z);
  shake(clamp(1.1 - d / (radius * 3), 0.1, 1));
  if (d < radius && P.alive) hurtPlayer(dmgP * (1 - d / radius * 0.6), { x, z });
  for (const e of enemies.slice()) {
    if (e.dying > 0) continue;
    const dd = Math.hypot(e.pos.x - x, e.pos.z - z);
    if (dd < radius) e.hurt(dmgE * (1 - dd / radius * 0.6), false, e.pos);
  }
  for (const b of barrels) {
    if (b.fuse > 0 || b.dead) continue;
    const dd = Math.hypot(b.x - x, b.z - z);
    if (dd < radius && dd > 0.2) b.fuse = 0.1 + dd * 0.025;
  }
}
const barrelBody = new THREE.CylinderGeometry(0.45, 0.45, 1.15, 16);
const barrelRing = new THREE.CylinderGeometry(0.47, 0.47, 0.07, 16);
const barrelMat = new THREE.MeshStandardMaterial({ color: 0xc23a1c, roughness: 0.45, metalness: 0.45, emissive: 0x2a0600 });
function buildBarrels() {
  for (const b of barrels) { scene.remove(b.g); const i = colliders.indexOf(b.col); if (i >= 0) colliders.splice(i, 1); }
  barrels.length = 0;
  [[-3, 17], [3, 17.8], [17, 13], [-17, -13], [19, -14], [-19, 14], [0, -10], [9, 3], [-9, -3], [12, -24], [-12, 24], [24, 20], [-24, -20], [-31, 0], [31, 0]].forEach(([x, z]) => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(barrelBody, barrelMat); body.position.y = 0.6; body.castShadow = true; body.receiveShadow = true; g.add(body);
    [0.18, 1.02].forEach((y) => { const r = new THREE.Mesh(barrelRing, M.dark); r.position.y = y; g.add(r); });
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.455, 0.018, 6, 20), M.neonHot); band.rotation.x = Math.PI / 2; band.position.y = 0.6; g.add(band);
    const mark = mbox(0.2, 0.2, 0.02, M.neonHot, 0, 0.6, 0.46, g, false);
    g.position.set(x, 0, z); scene.add(g);
    const col = { x0: x - 0.45, x1: x + 0.45, z0: z - 0.45, z1: z + 0.45, top: 1.15 };
    const b = { g, x, z, hp: 30, fuse: 0, dead: false, col, body };
    col.ref = b; colliders.push(col); barrels.push(b);
  });
}
function hurtBarrel(b, dmg) {
  if (b.dead || b.fuse > 0) return;
  b.hp -= dmg;
  emit(b.x, 0.8, b.z, 5, { speed: 3, col: [3, 1.2, 0.3], size: 0.07, life: 0.3 });
  if (b.hp <= 0) b.fuse = 0.06;
}
function updateBarrels(dt) {
  boomLight.intensity = damp(boomLight.intensity, 0, 7, dt);
  for (let i = barrels.length - 1; i >= 0; i--) {
    const b = barrels[i];
    if (b.fuse > 0) {
      b.fuse -= dt;
      b.body.material = M.white;
      if (b.fuse <= 0) {
        b.dead = true; scene.remove(b.g);
        const k = colliders.indexOf(b.col); if (k >= 0) colliders.splice(k, 1);
        barrels.splice(i, 1);
        explode(b.x, b.z, 6.5, 45, 95);
      }
    }
  }
}

/* projectiles */
const boltGeo = new THREE.SphereGeometry(0.13, 10, 8);
const boltMat = glow(4, 1.4, 0.3);
function fireBolt(from, target, speed, dmg, spreadAng = 0) {
  const m = new THREE.Mesh(boltGeo, boltMat);
  m.position.copy(from);
  const glowS = new THREE.Sprite(spriteMat(2.4, 0.8, 0.2)); glowS.scale.setScalar(0.75); m.add(glowS);
  scene.add(m);
  const d = new THREE.Vector3().subVectors(target, from).normalize();
  if (spreadAng) {
    d.applyAxisAngle(new THREE.Vector3(0, 1, 0), spreadAng);
  }
  projectiles.push({ m, pos: m.position, vel: d.multiplyScalar(speed), life: 5, dmg, trail: 0, from: from.clone() });
  sfx.play('zap', volFor(from), panFor(from));
}
function updateProjectiles(dt) {
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i];
    p.pos.addScaledVector(p.vel, dt);
    p.life -= dt;
    p.trail -= dt;
    if (p.trail <= 0) { p.trail = 0.025; emit(p.pos.x, p.pos.y, p.pos.z, 1, { speed: 0.6, col: [2.5, 0.8, 0.2], size: 0.09, life: 0.3, gravity: 0, drag: 2 }); }
    let hit = p.life <= 0 || Math.abs(p.pos.x) > A || Math.abs(p.pos.z) > A || p.pos.y < 0;
    if (!hit) for (let k = 0; k < colliders.length; k++) {
      const b = colliders[k];
      if (p.pos.x > b.x0 && p.pos.x < b.x1 && p.pos.z > b.z0 && p.pos.z < b.z1 && p.pos.y < b.top) { hit = true; if (b.ref) hurtBarrel(b.ref, 40); break; }
    }
    if (!hit && P.alive) {
      const dx = p.pos.x - P.pos.x, dz = p.pos.z - P.pos.z, dy = p.pos.y - P.pos.y;
      if (dx * dx + dz * dz < 0.45 * 0.45 && dy > -0.1 && dy < 1.85) { hurtPlayer(p.dmg, p.from); hit = true; }
    }
    if (hit) {
      emit(p.pos.x, p.pos.y, p.pos.z, 10, { speed: 4, col: [3.4, 1.2, 0.3], size: 0.1, life: 0.35 });
      scene.remove(p.m); p.m.children.forEach((c) => c.material.dispose());
      projectiles.splice(i, 1);
    }
  }
}

/* pickups */
const pickGeo = { health: null, ammo: null };
function dropPickup(kind, x, z) {
  const g = new THREE.Group();
  if (kind === 'health') {
    mbox(0.5, 0.16, 0.16, glow(0.5, 3, 1.2), 0, 0, 0, g, false); mbox(0.16, 0.5, 0.16, glow(0.5, 3, 1.2), 0, 0, 0, g, false);
    mbox(0.62, 0.62, 0.62, new THREE.MeshStandardMaterial({ color: 0x1b2a22, roughness: 0.4, metalness: 0.5, transparent: true, opacity: 0.55 }), 0, 0, 0, g, false);
  } else {
    mbox(0.5, 0.32, 0.32, M.crate, 0, 0, 0, g, true);
    mbox(0.52, 0.06, 0.34, M.neonHot, 0, 0.0, 0, g, false);
  }
  const s = new THREE.Sprite(spriteMat(kind === 'health' ? 0.3 : 1.6, kind === 'health' ? 1.6 : 0.7, kind === 'health' ? 0.7 : 0.15)); s.scale.setScalar(2); g.add(s);
  g.position.set(clamp(x, -A + 2, A - 2), 0.7, clamp(z, -A + 2, A - 2));
  scene.add(g);
  pickups.push({ kind, g, life: 24, t: rand(0, 6) });
}
function updatePickups(dt) {
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i];
    p.life -= dt; p.t += dt;
    p.g.rotation.y += dt * 2;
    p.g.position.y = 0.75 + Math.sin(p.t * 3) * 0.12;
    p.g.visible = p.life > 4 || Math.floor(p.life * 6) % 2 === 0;
    const dx = P.pos.x - p.g.position.x, dz = P.pos.z - p.g.position.z, d = Math.hypot(dx, dz);
    if (d < 5 && P.alive) { p.g.position.x += dx / d * 7 * dt; p.g.position.z += dz / d * 7 * dt; }
    if (d < 1.3 && P.alive) {
      if (p.kind === 'health') {
        if (P.hp >= P.maxHp) continue;
        P.hp = Math.min(P.maxHp, P.hp + 30); feed('+30 INTEGRITY');
      } else {
        W_ammo_give(0.4); feed('AMMO RESUPPLY');
      }
      sfx.play('pickup', 1, 0);
      scene.remove(p.g); pickups.splice(i, 1); continue;
    }
    if (p.life <= 0) { scene.remove(p.g); pickups.splice(i, 1); }
  }
}
function W_ammo_give(frac) {
  for (let i = 0; i < WEAPONS.length; i++) P.res[i] = Math.min(WEAPONS[i].resMax, P.res[i] + Math.ceil(WEAPONS[i].magSize * [3, 2.5, 2, 1.5][i] * frac * 2.5));
}

/* ---------------- UI helpers ---------------- */
const ui = {
  hpNum: $('hp-num'), hpFill: $('hp-fill'), hpLag: $('hp-lag'), mag: $('ammo-mag'), res: $('ammo-res'), name: $('weap-name'), ammo: $('ammo'),
  wave: $('wave-num'), sub: $('wave-sub'), score: $('score'), mult: $('mult'), cross: $('cross'), hit: $('hit'), vig: $('vig'), ind: $('ind'),
  banner: $('banner'), bh: $('banner-h'), bp: $('banner-p'), feed: $('feed'), hint: $('hint'), boss: $('boss'), bossFill: $('boss-fill'), dn: $('dnums'),
  radar: $('radar').getContext('2d'), slots: [0, 1, 2, 3].map((i) => $('slot' + i)), pips: $('pips'), prog: $('wave-prog'),
};
let hitT = 0, vigT = 0;
const cache = {};
function setText(el, key, v) { if (cache[key] !== v) { cache[key] = v; el.textContent = v; } }
function feed(text, hs) {
  const d = document.createElement('div'); d.textContent = text; if (hs) d.className = 'hs';
  ui.feed.appendChild(d);
  while (ui.feed.children.length > 4) ui.feed.firstChild.remove();
  setTimeout(() => d.remove(), 1600);
}
function banner(h, p) {
  ui.bh.textContent = h; ui.bp.textContent = p || '';
  ui.banner.classList.remove('show'); void ui.banner.offsetWidth; ui.banner.classList.add('show');
}
const _p = new THREE.Vector3();
let dnCount = 0;
function spawnDamageNumber(point, val, crit) {
  if (dnCount > 14) return;
  _p.set(point.x, point.y + 0.4, point.z).project(camera);
  if (_p.z > 1) return;
  const el = document.createElement('div');
  el.className = 'dnum' + (crit ? ' crit' : '');
  el.textContent = val;
  el.style.left = ((_p.x * 0.5 + 0.5) * innerWidth + rand(-14, 14)) + 'px';
  el.style.top = ((-_p.y * 0.5 + 0.5) * innerHeight) + 'px';
  ui.dn.appendChild(el); dnCount++;
  setTimeout(() => { el.remove(); dnCount--; }, 800);
}
function damageIndicator(from) {
  const dx = from.x - P.pos.x, dz = from.z - P.pos.z;
  const f = [-Math.sin(P.yaw), -Math.cos(P.yaw)], r = [Math.cos(P.yaw), -Math.sin(P.yaw)];
  const ang = Math.atan2(dx * r[0] + dz * r[1], dx * f[0] + dz * f[1]);
  const el = document.createElement('div'); el.className = 'dmg-ind'; el.style.transform = `rotate(${ang}rad)`;
  ui.ind.appendChild(el); setTimeout(() => el.remove(), 1100);
}
let pipWeap = -1;
function updatePips() {
  const W = WEAPONS[P.weap];
  if (pipWeap !== P.weap) { pipWeap = P.weap; ui.pips.innerHTML = '<i></i>'.repeat(W.magSize); ui.pips.className = W.magSize > 12 ? 'dense' : ''; cache.pm = -1; }
  const m = P.mag[P.weap];
  if (cache.pm !== m) { cache.pm = m; const kids = ui.pips.children; for (let i = 0; i < kids.length; i++) kids[i].classList.toggle('off', i >= m); }
}
function drawRadar() {
  const g = ui.radar, S = 150, c = S / 2, range = 38, k = (c - 8) / range;
  g.clearRect(0, 0, S, S);
  g.strokeStyle = 'rgba(236,230,218,.14)'; g.lineWidth = 1;
  g.beginPath(); g.arc(c, c, c * 0.5, 0, TAU); g.stroke();
  g.beginPath(); g.moveTo(c, 6); g.lineTo(c, S - 6); g.moveTo(6, c); g.lineTo(S - 6, c); g.stroke();
  const f = [-Math.sin(P.yaw), -Math.cos(P.yaw)], r = [Math.cos(P.yaw), -Math.sin(P.yaw)];
  const sw = G.time * 2.4;
  const grd = g.createConicGradient ? g.createConicGradient(sw, c, c) : null;
  if (grd) { grd.addColorStop(0, 'rgba(255,106,43,.0)'); grd.addColorStop(0.9, 'rgba(255,106,43,.0)'); grd.addColorStop(1, 'rgba(255,106,43,.28)'); g.fillStyle = grd; g.beginPath(); g.arc(c, c, c - 3, 0, TAU); g.fill(); }
  g.fillStyle = '#ff6a2b'; g.font = '700 10px monospace'; g.textAlign = 'center';
  g.fillText('N', c + Math.sin(P.yaw) * (c - 10), c + Math.cos(P.yaw) * (c - 10) + 3);
  for (const e of enemies) {
    if (e.dying > 0) continue;
    const dx = e.pos.x - P.pos.x, dz = e.pos.z - P.pos.z;
    let sx = (dx * r[0] + dz * r[1]) * k, sy = -(dx * f[0] + dz * f[1]) * k;
    const d = Math.hypot(sx, sy), lim = c - 7;
    if (d > lim) { sx = sx / d * lim; sy = sy / d * lim; }
    g.fillStyle = ({ brute: '#ff3b3b', drone: '#7ff3ff', sniper: '#ff4fd8', bomber: '#ffd23d' })[e.type] || '#ff6a2b';
    const rr = e.type === 'brute' ? 5 : 3;
    g.beginPath(); g.arc(c + sx, c + sy, rr, 0, TAU); g.fill();
  }
  for (const p of pickups) {
    const dx = p.g.position.x - P.pos.x, dz = p.g.position.z - P.pos.z;
    const sx = (dx * r[0] + dz * r[1]) * k, sy = -(dx * f[0] + dz * f[1]) * k;
    if (Math.hypot(sx, sy) > c - 7) continue;
    g.fillStyle = p.kind === 'health' ? '#5dff9c' : '#ffd23d'; g.fillRect(c + sx - 2, c + sy - 2, 4, 4);
  }
  g.fillStyle = '#ece6da'; g.beginPath(); g.moveTo(c, c - 6); g.lineTo(c + 4, c + 4); g.lineTo(c - 4, c + 4); g.closePath(); g.fill();
}

/* ---------------- game state ---------------- */
const G = { state: 'menu', wave: 0, queue: [], spawnT: 0, interT: 0, intermission: true, noLock: false, time: 0, best: 0, waveStartScore: 0 };
try { G.best = parseInt(localStorage.getItem('lastlight.best') || '0', 10) || 0; } catch (e) { /* storage may be blocked */ }
let shakeAmt = 0;
function shake(v) { P.trauma = Math.min(1, P.trauma + v); }

function buildWave(n) {
  const q = [];
  const total = Math.min(5 + n * 3, 38);
  const boss = n % 5 === 0;
  const count = boss ? Math.floor(total * 0.55) : total;
  for (let i = 0; i < count; i++) {
    const r = Math.random();
    const pd = n >= 2 ? Math.min(0.08 + n * 0.015, 0.2) : 0;
    const pb = n >= 3 ? Math.min(0.05 + n * 0.012, 0.13) : 0;
    const ps = n >= 4 ? Math.min(0.04 + n * 0.01, 0.1) : 0;
    const pr = Math.min(0.2 + n * 0.015, 0.32);
    q.push(r < pd ? 'drone' : r < pd + pb ? 'bomber' : r < pd + pb + ps ? 'sniper' : r < pd + pb + ps + pr ? 'rusher' : 'grunt');
  }
  if (boss) for (let i = 0; i < Math.min(Math.ceil(n / 5), 3); i++) q.splice(Math.floor(q.length * (0.2 + i * 0.25)), 0, 'brute');
  return q;
}
function startWave(n) {
  G.wave = n; G.queue = buildWave(n); G.waveTotal = G.queue.length; G.spawnT = 1.5; G.intermission = false; G.waveStartScore = P.score;
  const boss = n % 5 === 0;
  banner(boss ? 'WARDEN INBOUND' : 'WAVE ' + String(n).padStart(2, '0'), boss ? `Wave ${n}  /  heavy hostile signature` : `${G.queue.length} hostiles inbound`);
  sfx.play('horn', 1, 0);
  sfx.setIntensity(clamp(0.2 + n * 0.1 + (boss ? 0.25 : 0), 0, 1));
}
function pickSpawn() {
  let best = null, bd = -1;
  for (let i = 0; i < 3; i++) {
    const pad = spawnPads[Math.floor(Math.random() * spawnPads.length)];
    const d = Math.hypot(pad.x - P.pos.x, pad.z - P.pos.z);
    if (d > bd) { bd = d; best = pad; }
  }
  return best;
}
function spawnEnemy(type) {
  const pad = pickSpawn();
  const e = new Enemy(type, pad.x + rand(-1, 1), pad.z + rand(-1, 1), G.wave);
  e.group.scale.setScalar(0.01);
  enemies.push(e);
  pad.t = 0.8;
  emit(pad.x, 0.5, pad.z, 26, { speed: 6, col: [3.4, 1.2, 0.3], size: 0.12, life: 0.7, dir: { x: 0, y: 1.2, z: 0 }, spread: 0.7, gravity: 6 });
  shockwave(pad.x, pad.z, [3, 1, 0.3], 4, 0.5);
  sfx.play('spawn', volFor(pad), panFor(pad));
}
function updateWaves(dt) {
  pads(dt);
  if (G.intermission) {
    G.interT -= dt;
    if (G.interT <= 0) startWave(G.wave + 1);
    return;
  }
  const maxAlive = Math.min(8 + G.wave * 1.5, 22);
  G.spawnT -= dt;
  if (G.queue.length && G.spawnT <= 0 && enemies.filter((e) => e.dying <= 0).length < maxAlive) {
    spawnEnemy(G.queue.shift());
    G.spawnT = Math.max(0.55, 1.5 - G.wave * 0.07);
  }
  if (!G.queue.length && enemies.length === 0) {
    G.intermission = true; G.interT = 5.5;
    const bonus = 250 * G.wave; P.score += bonus;
    P.hp = Math.min(P.maxHp, P.hp + 25);
    W_ammo_give(0.5);
    banner('WAVE CLEARED', `+${bonus} bonus  /  integrity restored`);
    feed('RESUPPLY INBOUND');
    sfx.setIntensity(0.15);
  }
}
function pads(dt) {
  for (const p of spawnPads) {
    p.t = Math.max(0, p.t - dt * 1.4);
    p.beam.material.opacity = p.t * 0.35;
  }
}

function hurtPlayer(dmg, from) {
  if (!P.alive || P.god) { if (P.god) shake(0.2); return; }
  P.hp -= dmg;
  vigT = 0.5; shake(clamp(dmg / 30, 0.2, 0.7));
  sfx.play('hurt', 1, 0);
  if (from) damageIndicator(from);
  P.streak = 0;
  if (P.hp <= 0) { P.hp = 0; die(); }
}

function die() {
  P.alive = false; G.state = 'dead';
  sfx.play('death', 1, 0); sfx.stopMusic();
  if (document.pointerLockElement) document.exitPointerLock();
  document.body.classList.remove('playing', 'ads', 'lowhp');
  const newBest = P.score > G.best;
  if (newBest) { G.best = P.score; try { localStorage.setItem('lastlight.best', String(G.best)); } catch (e) { /* ignore */ } }
  setTimeout(() => showOverlay('dead', newBest), 900);
}

/* ---------------- overlay ---------------- */
const ov = { root: $('overlay'), go: $('go'), title: $('title'), kick: $('kick'), lede: $('lede'), stats: $('stats'), best: $('best'), note: $('note') };
function showOverlay(mode, newBest) {
  ov.root.classList.remove('hidden');
  ov.root.dataset.mode = mode;
  ov.best.textContent = G.best ? 'BEST SCORE ' + G.best.toLocaleString() : '';
  ov.note.textContent = 'Needs a keyboard and mouse. Desktop browsers only.';
  if (mode === 'menu') {
    ov.kick.textContent = 'Arena 07 / Sector Blackout';
    ov.title.innerHTML = 'Last<span>Light</span>';
    ov.lede.textContent = 'The grid is failing and the sentries have turned. Hold the arena while the sun goes down. Every wave hits harder than the last.';
    ov.stats.hidden = true; ov.go.textContent = 'Deploy';
  } else if (mode === 'pause') {
    ov.kick.textContent = 'Signal paused';
    ov.title.innerHTML = 'Hold<span>Position</span>';
    ov.lede.textContent = 'Wave ' + G.wave + ' is waiting. Click to take control again.';
    ov.stats.hidden = true; ov.go.textContent = 'Resume';
  } else {
    ov.kick.textContent = newBest ? 'New best score' : 'Integrity zero';
    ov.title.innerHTML = 'Signal<span>Lost</span>';
    ov.lede.textContent = 'You held the arena until wave ' + G.wave + '.';
    const acc = P.shots ? Math.round((P.hitsLanded / P.shots) * 100) : 0;
    ov.stats.innerHTML = [['Score', P.score.toLocaleString()], ['Wave', G.wave], ['Kills', P.kills], ['Headshots', P.heads], ['Accuracy', acc + '%']].map(([l, v]) => `<div><div class="lab">${l}</div><div class="v">${v}</div></div>`).join('');
    ov.stats.hidden = false; ov.go.textContent = 'Redeploy';
  }
  ov.go.focus({ preventScroll: true });
}
function hideOverlay() { ov.root.classList.add('hidden'); }

function requestLock() {
  const el = renderer.domElement;
  if (!el.requestPointerLock) { G.noLock = true; return; }
  try {
    const r = el.requestPointerLock();
    if (r && r.catch) r.catch(() => { G.noLock = true; ov.note.textContent = ''; });
  } catch (e) { G.noLock = true; }
}
function resetGame() {
  buildBarrels();
  for (const e of enemies) { scene.remove(e.group); if (e.laser) scene.remove(e.laser); }
  enemies.length = 0;
  for (const p of projectiles) scene.remove(p.m);
  projectiles.length = 0;
  for (const p of pickups) scene.remove(p.g);
  pickups.length = 0;
  Object.assign(P, { hp: 100, alive: true, score: 0, kills: 0, shots: 0, hitsLanded: 0, heads: 0, streak: 0, streakT: 0, weap: 0, mag: [30, 6, 6, 4], res: [210, 42, 36, 12], cool: 0, reloading: 0, bloom: 0, kick: 0, trauma: 0, swap: 0, ads: 0 });
  P.pos.set(0, 0, 10); P.vel.set(0, 0, 0); P.yaw = 0; P.pitch = 0;
  vm.groups.forEach((g, i) => { g.visible = i === 0; });
  ui.slots.forEach((el, i) => el.classList.toggle('on', i === 0));
  G.queue = []; G.intermission = true; G.interT = 2.2; G.wave = START_WAVE - 1;
}
function start() {
  sfx.init();
  sfx.play('ui', 1, 0);
  const resumed = G.state === 'pause';
  if (!resumed) resetGame();
  G.state = 'play';
  hideOverlay();
  document.body.classList.add('playing');
  requestLock();
  sfx.startMusic();
  if (!resumed) { sfx.setIntensity(0.15); banner('LAST LIGHT', 'Arena 07  /  hold until dawn'); }
}
ov.go.addEventListener('click', () => start());
document.addEventListener('pointerlockerror', () => { G.noLock = true; });
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === renderer.domElement) { G.noLock = false; return; }
  if (G.state === 'play' && !G.noLock && !DEMO) pause();
});
function pause() {
  if (G.state !== 'play') return;
  G.state = 'pause';
  document.body.classList.remove('playing');
  input.fire = false; P.wantAds = false;
  showOverlay('pause');
}
window.addEventListener('blur', () => { input.keys = {}; input.fire = false; });

/* ---------------- input ---------------- */
const GAME_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyR', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'KeyP', 'KeyT']);
window.addEventListener('keydown', (e) => {
  if (G.state === 'menu' || G.state === 'dead' || G.state === 'pause') {
    if ((e.code === 'Enter' || e.code === 'Space') && document.activeElement !== ov.go) { e.preventDefault(); ov.go.click(); }
    return;
  }
  if (GAME_KEYS.has(e.code)) e.preventDefault();
  if (e.repeat) return;
  input.keys[e.code] = true;
  if (e.code === 'KeyR') startReload();
  if (e.code === 'Digit1') switchWeapon(0);
  if (e.code === 'Digit2') switchWeapon(1);
  if (e.code === 'KeyT') { P.trackOn = !P.trackOn; feed(P.trackOn ? 'BULLET TRACKING ON' : 'BULLET TRACKING OFF'); sfx.play('ui', 1, 0); }
  if (e.code === 'Digit3') switchWeapon(2);
  if (e.code === 'Digit4') switchWeapon(3);
  if (e.code === 'Escape' && !document.pointerLockElement) pause();
  if (e.code === 'KeyP') { if (document.pointerLockElement) document.exitPointerLock(); else pause(); }
});
window.addEventListener('keyup', (e) => { input.keys[e.code] = false; });
window.addEventListener('mousedown', (e) => {
  if (G.state !== 'play') return;
  if (e.button === 0) { input.fire = true; input.fireEdge = true; if (!document.pointerLockElement) requestLock(); }
  if (e.button === 2) P.wantAds = true;
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) input.fire = false;
  if (e.button === 2) P.wantAds = false;
});
window.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('wheel', (e) => { if (G.state === 'play') switchWeapon((P.weap + (e.deltaY > 0 ? 1 : 3)) % 4); }, { passive: true });
window.addEventListener('mousemove', (e) => {
  if (G.state !== 'play') return;
  if (!document.pointerLockElement && !G.noLock) return;
  const s = 0.0022 * lerp(1, 0.55, P.ads);
  P.yaw -= e.movementX * s; P.pitch -= e.movementY * s;
  P.pitch = clamp(P.pitch, -1.5, 1.5);
  vm.swayX += -e.movementX * 0.00012; vm.swayY += e.movementY * 0.00012;
});
window.addEventListener('resize', onResize);
function onResize() {
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  gunCam.aspect = camera.aspect; gunCam.updateProjectionMatrix();
}

/* ---------------- weapons ---------------- */
function switchWeapon(i) {
  if (i === P.weap || P.swap > 0 || !P.alive) return;
  P.nextWeap = i; P.swap = 0.36; P.swapped = false; P.reloading = 0;
  sfx.play('swap', 1, 0);
}
function startReload() {
  const W = WEAPONS[P.weap];
  if (P.reloading > 0 || P.swap > 0 || P.mag[P.weap] >= W.magSize || P.res[P.weap] <= 0) return;
  if (P.weap !== 1) { P.reloading = W.reload; P.reloadTotal = W.reload; sfx.play('magout', 1, 0); setTimeout(() => sfx.play('magin', 1, 0), 700); }
  else { P.reloading = 0.5; P.reloadTotal = 0.5; P.shellTimer = 0.3; }
}
const _tk = new THREE.Vector3(), _dir = new THREE.Vector3(), _o = new THREE.Vector3(), _fwd = new THREE.Vector3(), _end = new THREE.Vector3(), _start = new THREE.Vector3();
function shoot() {
  const W = WEAPONS[P.weap];
  P.mag[P.weap]--; P.cool = W.rate; P.shots++;
  P.reloading = 0;
  const spread = W.spread * lerp(1, 0.45, P.ads) + P.bloom;
  P.bloom = Math.min(W.bloomMax, P.bloom + W.bloomPer);
  camera.getWorldDirection(_fwd);
  _o.copy(camera.position);
  camera.updateMatrixWorld();
  let anyHit = false, headHit = false, killed = false;
  for (let p = 0; p < W.pellets; p++) {
    const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * spread;
    _dir.set(Math.cos(a) * r, Math.sin(a) * r, -1).normalize().applyQuaternion(camera.quaternion);
    if (P.lock && P.lock.e.dying <= 0) {
      _tk.copy(P.lock.pt).sub(_o).normalize();
      _dir.lerp(_tk, lerp(0.35, 0.7, P.ads) * (W.pellets > 1 ? 0.5 : 1)).normalize();
    }
    // world
    let tMax = worldRay(_o.x, _o.y, _o.z, _dir.x, _dir.y, _dir.z, 160);
    let best = null, bestT = tMax, bestHead = false;
    if (W.pierce) {
      for (const e of enemies) {
        if (e.dying > 0) continue;
        let bt = Infinity, bh = false;
        for (const s of e.T.spheres) {
          const t = raySphere(_o.x, _o.y, _o.z, _dir.x, _dir.y, _dir.z, s.z ? e.pos.x + Math.sin(e.yaw) * s.z : e.pos.x, e.sphereY(s), s.z ? e.pos.z + Math.cos(e.yaw) * s.z : e.pos.z, s.r);
          if (t < bt) { bt = t; bh = !!s.head; }
        }
        if (bt < tMax) {
          anyHit = true; if (bh) headHit = true;
          _end.copy(_o).addScaledVector(_dir, bt);
          emit(_end.x, _end.y, _end.z, 16, { speed: 6, col: [0.7, 2.6, 3.2], size: 0.1, life: 0.4 });
          if (e.hurt(W.dmg, bh, _end)) killed = true;
        }
      }
    }
    for (const e of (W.pierce ? [] : enemies)) {
      if (e.dying > 0) continue;
      for (const s of e.T.spheres) {
        const sc = e.type === 'brute' ? 1 : 1;
        const cz = s.z ? e.pos.z + Math.sin(e.yaw) * s.z : e.pos.z, cx = s.z ? e.pos.x + Math.cos(e.yaw) * 0 + Math.sin(e.yaw) * s.z : e.pos.x;
        const t = raySphere(_o.x, _o.y, _o.z, _dir.x, _dir.y, _dir.z, s.z ? e.pos.x + Math.sin(e.yaw) * s.z : e.pos.x, e.sphereY(s), s.z ? e.pos.z + Math.cos(e.yaw) * s.z : e.pos.z, s.r * sc);
        if (t < bestT) { bestT = t; best = e; bestHead = !!s.head; }
      }
    }
    let bBar = null;
    for (const b of barrels) { const t = raySphere(_o.x, _o.y, _o.z, _dir.x, _dir.y, _dir.z, b.x, 0.6, b.z, 0.55); if (t < bestT) { bestT = t; bBar = b; best = null; } }
    _end.copy(_o).addScaledVector(_dir, W.pierce ? tMax : bestT);
    if (bBar) hurtBarrel(bBar, W.dmg * (W.pellets > 1 ? 1 : 1));
    if (best) {
      anyHit = true; if (bestHead) headHit = true;
      emit(_end.x, _end.y, _end.z, bestHead ? 12 : 7, { speed: 5, col: bestHead ? [3.4, 2.6, 0.6] : [0.7, 2.6, 3], size: 0.08, life: 0.3 });
      if (best.hurt(W.dmg, bestHead, _end)) killed = true;
    } else {
      emit(_end.x, _end.y, _end.z, 6, { speed: 4.5, col: [3.4, 1.5, 0.5], size: 0.07, life: 0.35, dir: { x: -_dir.x * 0.6, y: 0.5, z: -_dir.z * 0.6 }, spread: 0.7 });
      emit(_end.x, _end.y, _end.z, 2, { speed: 1.2, col: [0.9, 0.85, 0.8], size: 0.22, life: 0.6, gravity: -0.5, drag: 2 });
    }
    if (W.pellets === 1 || p < 3) {
      const ox = lerp(0.2, 0.0, P.ads), oy = lerp(-0.13, -0.06, P.ads), oz = -0.85;
      _start.set(ox, oy, oz).applyMatrix4(camera.matrixWorld);
      spawnTracer(_start, _end, W.pellets > 1 ? 0.012 : 0.02);
    }
  }
  if (anyHit) {
    P.hitsLanded++;
    if (!killed) { ui.hit.className = 'on' + (headHit ? ' head' : ''); hitT = 0.09; }
  }
  // feel
  const adsK = lerp(1, 0.55, P.ads);
  P.kick += W.recoil * adsK; P.kickYaw += rand(-1, 1) * W.recoilYaw;
  P.yaw += P.kickYaw * 0.35; P.kickYaw *= 0.6;
  shake(W.shake * 0.35 * adsK);
  vm.kz += W.recoil * 9; vm.kr += W.recoil * 6; vm.flash = 0.055;
  vm.flashes[P.weap].material.rotation = rand(0, TAU);
  vm.flashes[P.weap].scale.setScalar(W.flashSize * rand(0.8, 1.2));
  muzzleLight.intensity = 55; muzzleLight.color.setHex(0xffa860);
  muzzleLight.position.copy(_o).addScaledVector(_fwd, 1.2);
  sfx.play(W.snd, 1, 0);
  if (P.weap === 1) setTimeout(() => sfx.play('pump', 1, 0), 330);
}
function updateWeapon(dt) {
  const W = WEAPONS[P.weap];
  P.cool -= dt;
  P.bloom = Math.max(0, P.bloom - dt * (P.weap === 0 ? 0.08 : 0.2));
  if (P.swap > 0) {
    P.swap -= dt;
    if (!P.swapped && P.swap < 0.18) {
      P.swapped = true; P.weap = P.nextWeap;
      vm.groups.forEach((g, i) => { g.visible = i === P.weap; });
      ui.slots.forEach((el, i) => el.classList.toggle('on', i === P.weap));
    }
  }
  if (P.reloading > 0 && P.swap <= 0) {
    if (P.weap !== 1) {
      P.reloading -= dt;
      if (P.reloading <= 0) {
        const need = W.magSize - P.mag[0], take = Math.min(need, P.res[0]);
        P.mag[0] += take; P.res[0] -= take; P.reloading = 0;
      }
    } else {
      P.shellTimer -= dt;
      if (P.shellTimer <= 0) {
        if (P.mag[1] < W.magSize && P.res[1] > 0) { P.mag[1]++; P.res[1]--; P.shellTimer = W.reload; sfx.play('shell', 1, 0); }
        if (P.mag[1] >= W.magSize || P.res[1] <= 0) P.reloading = 0;
      }
    }
  }
  const wantFire = W.auto ? input.fire : input.fireEdge;
  if (wantFire && P.swap <= 0 && P.cool <= 0 && P.alive && G.state === 'play') {
    if (P.mag[P.weap] > 0) {
      if (P.weap !== 1 && P.reloading > 0) { /* cannot fire mid reload */ } else shoot();
    } else if (input.fireEdge || P.cool < -0.2) {
      sfx.play('empty', 1, 0); P.cool = 0.25; startReload();
    }
  }
  input.fireEdge = false;
  if (P.mag[P.weap] === 0 && P.reloading <= 0 && P.res[P.weap] > 0 && P.swap <= 0) startReload();
}

/* ---------------- bullet tracking (soft lock-on) ---------------- */
const lockEl = $('lock'), lockTxt = $('lock-txt'), trkEl = $('trk');
function updateTrack() {
  P.lock = null;
  if (!P.trackOn || !P.alive || P.swap > 0) return;
  camera.getWorldDirection(_fwd);
  const cone = lerp(0.994, 0.975, P.ads);
  let bestDot = cone, pick = null;
  for (const e of enemies) {
    if (e.dying > 0 || e.spawnT < 0.5) continue;
    const s = e.T.spheres[Math.min(1, e.T.spheres.length - 1)];
    _tk.set(e.pos.x, e.sphereY(s), e.pos.z).sub(camera.position);
    const d = _tk.length();
    if (d > 70 || d < 0.5) continue;
    const dot = _tk.dot(_fwd) / d;
    if (dot < bestDot) continue;
    _tk.add(camera.position);
    if (!hasLOS(camera.position, _tk)) continue;
    bestDot = dot; pick = { e, pt: _tk.clone(), d };
  }
  P.lock = pick;
}
function updateLockUI() {
  trkEl.textContent = P.trackOn ? 'TRACKING ON [T]' : 'TRACKING OFF [T]';
  trkEl.classList.toggle('off', !P.trackOn);
  if (!P.lock) { lockEl.classList.remove('on'); return; }
  _p.copy(P.lock.pt).project(camera);
  if (_p.z > 1) { lockEl.classList.remove('on'); return; }
  const size = clamp(1100 / P.lock.d, 44, 130);
  lockEl.style.width = lockEl.style.height = size + 'px';
  lockEl.style.transform = `translate(${(_p.x * 0.5 + 0.5) * innerWidth - size / 2}px, ${(-_p.y * 0.5 + 0.5) * innerHeight - size / 2}px)`;
  lockTxt.textContent = Math.round(P.lock.d) + ' M';
  lockEl.classList.add('on');
}

/* ---------------- player update ---------------- */
function updatePlayer(dt) {
  const k = input.keys;
  // arrow-key look (fallback when pointer capture is unavailable)
  const al = (k.ArrowLeft ? 1 : 0) - (k.ArrowRight ? 1 : 0), au = (k.ArrowUp ? 1 : 0) - (k.ArrowDown ? 1 : 0);
  if (al) P.yaw += al * 2.2 * dt;
  if (G.noLock && au) P.pitch = clamp(P.pitch + au * 1.6 * dt, -1.5, 1.5);
  let mz = (k.KeyW || (!G.noLock && k.ArrowUp) ? 1 : 0) - (k.KeyS || (!G.noLock && k.ArrowDown) ? 1 : 0);
  let mx = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0);
  if (DEMO) { mx = P.demoMx || 0; mz = P.demoMz || 0; }
  const sy = Math.sin(P.yaw), cy = Math.cos(P.yaw);
  let wx = -sy * mz + cy * mx, wz = -cy * mz - sy * mx;
  const wl = Math.hypot(wx, wz); if (wl > 1) { wx /= wl; wz /= wl; }
  P.ads = damp(P.ads, P.wantAds && P.swap <= 0 && P.reloading <= 0 ? 1 : 0, 14, dt);
  const sprint = (k.ShiftLeft || k.ShiftRight) && mz > 0 && P.ads < 0.3 && P.cool < -0.1;
  P.sprint = sprint;
  const speed = (sprint ? 8.4 : 5.6) * lerp(1, 0.6, P.ads);
  const a = 1 - Math.exp(-(P.onGround ? 13 : 2.5) * dt);
  P.vel.x += (wx * speed - P.vel.x) * a; P.vel.z += (wz * speed - P.vel.z) * a;
  if ((k.Space || P.demoJump) && P.onGround) { P.vel.y = 7.4; P.onGround = false; sfx.play('jump', 1, 0); }
  P.vel.y -= 23 * dt;
  P.pos.x += P.vel.x * dt; P.pos.z += P.vel.z * dt;
  const ground = resolveCircle(P.pos, 0.42, P.pos.y);
  P.pos.y += P.vel.y * dt;
  if (P.pos.y <= ground) {
    if (!P.onGround && P.vel.y < -7) { P.landDip = Math.min(0.16, -P.vel.y * 0.011); sfx.play('land', 1, 0); shake(0.08); }
    P.pos.y = ground; P.vel.y = 0; P.onGround = true;
  } else P.onGround = false;
  const sp = Math.hypot(P.vel.x, P.vel.z);
  P.bobAmp = damp(P.bobAmp, P.onGround ? Math.min(sp / 5.6, 1.5) : 0, 8, dt);
  P.bobT += sp * dt * 1.55 * (P.onGround ? 1 : 0);
  P.landDip = damp(P.landDip, 0, 9, dt);
  const ph = Math.floor(P.bobT / Math.PI);
  if (ph !== P.stepPhase) { P.stepPhase = ph; if (P.onGround && sp > 2) sfx.play('step', clamp(sp / 8, 0.4, 1), 0); }
  // recoil recovery & shake
  P.kick = damp(P.kick, 0, 7, dt);
  P.trauma = Math.max(0, P.trauma - dt * 1.6);
  // streak
  if (P.streakT > 0) { P.streakT -= dt; if (P.streakT <= 0) P.streak = 0; }
}
function updateCamera(dt) {
  const t = G.time;
  const tr = P.trauma * P.trauma;
  const bob = Math.sin(P.bobT * 2) * 0.045 * P.bobAmp, sway = Math.cos(P.bobT) * 0.028 * P.bobAmp;
  camera.position.set(P.pos.x, P.pos.y + 1.65 - P.landDip + bob, P.pos.z);
  const sx = Math.sin(t * 43) * tr * 0.035 + Math.sin(t * 71) * tr * 0.02;
  const sy = Math.sin(t * 37 + 1) * tr * 0.035;
  const sz = Math.sin(t * 29 + 2) * tr * 0.045;
  camera.rotation.set(P.pitch + P.kick + sx, P.yaw + sy + sway * 0.1, sz + sway * 0.3);
  const fovT = lerp(78, 52, P.ads) + (P.sprint ? 6 : 0);
  camera.fov = damp(camera.fov, fovT, 12, dt); camera.updateProjectionMatrix();
  gunCam.fov = lerp(52, 42, P.ads); gunCam.updateProjectionMatrix();
  sky.position.copy(camera.position);
  // view model
  gunCam.position.copy(camera.position); gunCam.quaternion.copy(camera.quaternion);
  vm.swayX = damp(vm.swayX, 0, 8, dt); vm.swayY = damp(vm.swayY, 0, 8, dt);
  vm.kz = damp(vm.kz, 0, 14, dt); vm.kr = damp(vm.kr, 0, 12, dt);
  const r = vm.root, ads = P.ads;
  const swapLower = P.swap > 0 ? Math.sin(clamp(P.swap / 0.36, 0, 1) * Math.PI) : 0;
  let rl = 0;
  if (P.reloading > 0 && P.weap !== 1) rl = Math.sin((1 - P.reloading / P.reloadTotal) * Math.PI);
  else if (P.reloading > 0 && P.weap === 1) rl = 0.5 + Math.sin(t * 14) * 0.08;
  r.position.set(
    lerp(0.2, 0.0, ads) + vm.swayX + Math.cos(P.bobT) * 0.012 * P.bobAmp * (1 - ads * 0.8) + (P.sprint ? 0.05 : 0),
    lerp(-0.21, -0.145, ads) + vm.swayY + Math.sin(P.bobT * 2) * 0.01 * P.bobAmp * (1 - ads * 0.8) - swapLower * 0.35 - rl * 0.12 - P.landDip * 0.6,
    lerp(-0.4, -0.3, ads) + vm.kz * 0.5 + Math.sin(t * 1.4) * 0.002
  );
  r.rotation.set(vm.kr * 0.5 + rl * 0.35 + (P.sprint ? 0.1 : 0), (P.sprint ? 0.35 : 0) + vm.swayX * 6, -rl * 0.5 - (P.sprint ? 0.2 : 0) - vm.swayX * 5);
  const mag = vm.mags[0];
  if (mag) mag.position.y = -0.12 - (P.weap === 0 && P.reloading > 0 ? Math.sin(clamp((1 - P.reloading / P.reloadTotal) * 2, 0, 1) * Math.PI) * 0.12 : 0);
  // flash
  const fl = vm.flashes[P.weap];
  vm.flash = Math.max(0, vm.flash - dt);
  fl.visible = vm.flash > 0;
  muzzleLight.intensity = damp(muzzleLight.intensity, 0, 30, dt);
  P.demoJump = false;
}

/* ---------------- enemy AI ---------------- */
const _t = new THREE.Vector3(), _f = new THREE.Vector3();
function updateEnemies(dt) {
  const target = _t.set(P.pos.x, P.pos.y + 1.2, P.pos.z);
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i], T = e.T, u = e.u;
    e.t += dt;
    if (e.flash > 0) { e.flash -= dt; if (e.flash <= 0) { for (const p of e.parts) p.m.material = p.mat; flashSet.delete(e); } }
    if (e.dying > 0) {
      e.dying -= dt;
      const k = 1 - e.dying / 0.5;
      e.group.rotation.x = -k * 1.2; e.group.position.y = e.pos.y - k * 0.6;
      e.group.scale.setScalar(Math.max(0.01, 1 - k * 0.9));
      if (e.dying <= 0) { scene.remove(e.group); if (e.laser) scene.remove(e.laser); enemies.splice(i, 1); }
      continue;
    }
    e.spawnT += dt;
    const sp = clamp(e.spawnT / 0.5, 0.01, 1);
    e.group.scale.setScalar(sp);
    const dx = P.pos.x - e.pos.x, dz = P.pos.z - e.pos.z, dist = Math.hypot(dx, dz) || 0.01;
    const nx = dx / dist, nz = dz / dist;
    let mvx = 0, mvz = 0, speed = T.speed;
    const active = e.spawnT >= 0.5;
    const yawT = Math.atan2(nx, nz);
    let dyaw = yawT - e.yaw; while (dyaw > Math.PI) dyaw -= TAU; while (dyaw < -Math.PI) dyaw += TAU;
    e.yaw += dyaw * Math.min(1, dt * (e.type === 'brute' ? 4 : 9));
    e.strafeT -= dt; if (e.strafeT <= 0) { e.strafe = -e.strafe; e.strafeT = rand(1.5, 3.5); }
    e.cool -= dt;
    if (active && P.alive) {
      if (e.type === 'grunt') {
        const want = 13;
        const rad = dist > want + 3 ? 1 : dist < want - 4 ? -0.8 : 0.1;
        mvx = nx * rad + -nz * e.strafe * 0.9; mvz = nz * rad + nx * e.strafe * 0.9;
        if (e.windup > 0) { e.windup -= dt; mvx *= 0.1; mvz *= 0.1; u.eye.scale.setScalar(1 + (0.4 - e.windup) * 3); if (e.windup <= 0) { u.eye.scale.setScalar(1); e.burst = 2; e.burstT = 0; } }
        else if (e.burst > 0) { e.burstT -= dt; mvx *= 0.2; mvz *= 0.2; if (e.burstT <= 0) { e.burst--; e.burstT = 0.16; gruntFire(e); } }
        else if (e.cool <= 0 && dist < 32) {
          _f.set(e.pos.x, 1.5, e.pos.z);
          if (hasLOS(_f, target)) { e.windup = 0.4; e.cool = rand(1.6, 2.6) - Math.min(G.wave * 0.05, 0.8); }
          else e.cool = 0.4;
        }
      } else if (e.type === 'rusher') {
        e.lungeCool -= dt; e.meleeCool -= dt;
        const zig = Math.sin(e.t * 3 + e.hover) * 0.5;
        mvx = nx + -nz * zig; mvz = nz + nx * zig;
        if (e.lunge > 0) { e.lunge -= dt; speed *= 2.1; mvx = nx; mvz = nz; }
        else if (dist < 6 && e.lungeCool <= 0) { e.lunge = 0.45; e.lungeCool = rand(2.5, 4); }
        if (dist < 1.5 && e.meleeCool <= 0) { e.meleeCool = 0.8; hurtPlayer(14 + G.wave, e.pos); emit(P.pos.x, 1.2, P.pos.z, 8, { speed: 4, col: [3, 0.6, 0.3], size: 0.08, life: 0.3 }); }
      } else if (e.type === 'drone') {
        e.hover += dt;
        const want = 12 + Math.sin(e.hover * 0.6) * 3;
        const rad = dist > want + 2 ? 1 : dist < want - 3 ? -1 : 0;
        mvx = nx * rad + -nz * e.strafe; mvz = nz * rad + nx * e.strafe;
        e.pos.y = damp(e.pos.y, 3.6 + Math.sin(e.hover * 1.7) * 0.7, 3, dt);
        if (e.burst > 0) { e.burstT -= dt; if (e.burstT <= 0) { e.burst--; e.burstT = 0.14; fireBolt(e.pos, target, 21, 9 + G.wave * 0.5); } }
        else if (e.cool <= 0 && dist < 30) { _f.copy(e.pos); if (hasLOS(_f, target)) { e.burst = 3; e.burstT = 0; e.cool = rand(2.2, 3.4); } else e.cool = 0.4; }
      } else if (e.type === 'sniper') {
        const want = 26;
        const rad = dist > want + 4 ? 1 : dist < want - 8 ? -1 : 0;
        mvx = nx * rad - nz * e.strafe * 0.35; mvz = nz * rad + nx * e.strafe * 0.35;
        if (e.windup > 0) {
          e.windup -= dt; mvx = 0; mvz = 0;
          _f.set(e.pos.x + Math.sin(e.yaw) * 0.5, 1.9, e.pos.z + Math.cos(e.yaw) * 0.5);
          setLaser(e, _f, target, true);
          e.laser.material = e.windup < 0.35 ? laserHot : laserMat;
          if (e.windup <= 0) {
            setLaser(e, _f, target, false);
            fireBolt(_f, target, 58, 22 + G.wave * 0.8);
            e.cool = rand(3, 4.5);
          }
        } else if (e.cool <= 0 && dist < 48) {
          _f.set(e.pos.x, 1.9, e.pos.z);
          if (hasLOS(_f, target)) { e.windup = 1.2; sfx.play('charge', volFor(e.pos), panFor(e.pos)); } else e.cool = 0.5;
        }
      } else if (e.type === 'bomber') {
        mvx = nx; mvz = nz;
        const near = dist < 8;
        u.core.scale.setScalar(1 + Math.sin(e.t * (near ? 34 : 11)) * 0.28);
        e.beep = (e.beep || 0) - dt;
        if (near && e.beep <= 0) { e.beep = 0.18; sfx.play('beep', volFor(e.pos), panFor(e.pos)); }
        if (dist < 2.4 && e.spawnT > 0.8) { e.detonate(); continue; }
      } else if (e.type === 'brute') {
        e.slamCool -= dt;
        const rad = dist > 9 ? 1 : dist < 4 ? 0.2 : 0;
        mvx = nx * rad; mvz = nz * rad;
        if (e.slam > 0) {
          e.slam -= dt; mvx = 0; mvz = 0;
          u.body.rotation.x = -Math.sin((1 - e.slam / 0.9) * Math.PI) * 0.25;
          if (e.slam <= 0) {
            u.body.rotation.x = 0;
            shockwave(e.pos.x, e.pos.z, [3, 1, 0.3], 11, 0.6);
            emit(e.pos.x, 0.3, e.pos.z, 60, { speed: 9, col: [3, 1.2, 0.4], size: 0.14, life: 0.6, dir: { x: 0, y: 0.6, z: 0 }, spread: 1 });
            sfx.play('boom', 1, panFor(e.pos)); shake(0.5);
            if (Math.hypot(P.pos.x - e.pos.x, P.pos.z - e.pos.z) < 6 && P.pos.y < 0.7) { hurtPlayer(32, e.pos); }
          }
        } else if (dist < 6 && e.slamCool <= 0) { e.slam = 0.9; e.slamCool = rand(3.5, 5); }
        else if (e.cool <= 0 && dist > 5) {
          _f.set(e.pos.x, 3.4, e.pos.z);
          if (hasLOS(_f, target)) {
            for (let n = -2; n <= 2; n++) fireBolt(_f, target, 17, 11 + G.wave * 0.4, n * 0.11);
            e.cool = rand(3, 4.2);
          } else e.cool = 0.5;
        }
        if (e.burst < 0) e.burst = 0;
      }
    }
    // separation
    for (let j = 0; j < enemies.length; j++) {
      if (j === i) continue; const o = enemies[j];
      if (o.type === 'drone' !== (e.type === 'drone')) continue;
      const ox = e.pos.x - o.pos.x, oz = e.pos.z - o.pos.z, d2 = ox * ox + oz * oz, rr = e.T.r + o.T.r;
      if (d2 < rr * rr && d2 > 1e-4) { const d = Math.sqrt(d2); mvx += ox / d * 1.5; mvz += oz / d * 1.5; }
    }
    const ml = Math.hypot(mvx, mvz);
    if (ml > 1) { mvx /= ml; mvz /= ml; }
    e.vel.x = damp(e.vel.x, mvx * speed, 8, dt); e.vel.z = damp(e.vel.z, mvz * speed, 8, dt);
    e.pos.x += e.vel.x * dt; e.pos.z += e.vel.z * dt;
    if (e.type !== 'drone') resolveCircle(e.pos, T.r, -999);
    else { e.pos.x = clamp(e.pos.x, -A + 1, A - 1); e.pos.z = clamp(e.pos.z, -A + 1, A - 1); }
    const moveF = clamp(Math.hypot(e.vel.x, e.vel.z) / T.speed, 0, 1.6);
    // animation
    e.group.position.copy(e.pos);
    e.group.rotation.y = e.yaw;
    if (e.type === 'grunt' || e.type === 'brute' || e.type === 'sniper' || e.type === 'bomber') {
      const sw = Math.sin(e.t * (e.type === 'brute' ? 4 : e.type === 'bomber' ? 13 : 8)) * 0.7 * moveF;
      u.legL.rotation.x = sw; u.legR.rotation.x = -sw;
      u.body.position.y = Math.abs(Math.sin(e.t * (e.type === 'brute' ? 4 : 8))) * 0.06 * moveF;
    } else if (e.type === 'rusher') {
      u.legs.forEach((l, n) => { l.rotation.x = Math.sin(e.t * 20 + n * 1.6) * 0.8 * moveF; });
      u.body.rotation.x = e.lunge > 0 ? -0.5 : 0.05;
    } else if (e.type === 'drone') {
      u.shell.rotation.x += dt * 3; u.shell2.rotation.z += dt * 4;
      e.group.rotation.z = -e.vel.x * 0.04; e.group.rotation.x = e.vel.z * 0.04;
    }
  }
}
function gruntFire(e) {
  _f.set(e.pos.x + Math.sin(e.yaw) * 0.6, 1.3, e.pos.z + Math.cos(e.yaw) * 0.6);
  const tg = new THREE.Vector3(P.pos.x + rand(-0.4, 0.4), P.pos.y + 1.1, P.pos.z + rand(-0.4, 0.4));
  fireBolt(_f, tg, 19, 9 + G.wave * 0.6);
  emit(_f.x, _f.y, _f.z, 5, { speed: 3, col: [3.2, 1.1, 0.3], size: 0.07, life: 0.2 });
}

/* ---------------- demo bot (for ?demo=1) ---------------- */
let botT = 0;
function demoBot(dt) {
  botT += dt;
  let best = null, bd = 1e9;
  for (const e of enemies) {
    if (e.dying > 0 || e.spawnT < 0.5) continue;
    _f.set(e.pos.x, e.sphereY(e.T.spheres[0]), e.pos.z);
    if (!hasLOS(_o.set(P.pos.x, P.pos.y + 1.65, P.pos.z), _f)) continue;
    const d = Math.hypot(e.pos.x - P.pos.x, e.pos.z - P.pos.z);
    if (d < bd) { bd = d; best = e; }
  }
  if (best) {
    const s0 = best.T.spheres[0];
    const dx = best.pos.x - P.pos.x, dz = best.pos.z - P.pos.z, dy = best.sphereY(s0) - (P.pos.y + 1.65);
    const ty = Math.atan2(-dx, -dz), tp = Math.atan2(dy, Math.hypot(dx, dz));
    let dyaw = ty - P.yaw; while (dyaw > Math.PI) dyaw -= TAU; while (dyaw < -Math.PI) dyaw += TAU;
    P.yaw += dyaw * Math.min(1, dt * 7); P.pitch += (tp - P.pitch) * Math.min(1, dt * 7);
    input.fire = Math.abs(dyaw) < 0.25;
    if (P.weap === 0 && bd < 7) switchWeapon(1); else if (P.weap === 1 && bd > 12) switchWeapon(0);
    P.demoMz = bd > 14 ? 0.7 : bd < 9 ? -1 : 0; P.demoMx = Math.sin(botT * 0.9) > 0 ? 1 : -1;
    if (Math.sin(botT * 0.5) > 0.97) P.demoJump = true;
  } else {
    input.fire = false;
    P.yaw += dt * 0.6; P.pitch = damp(P.pitch, 0, 3, dt);
    P.demoMz = 0.6; P.demoMx = 0;
  }
  if (P.mag[P.weap] < 3) startReload();
}

/* ---------------- HUD per frame ---------------- */
function updateHUD(dt) {
  setText(ui.hpNum, 'hp', String(Math.ceil(P.hp)));
  const hpPct = (P.hp / P.maxHp * 100).toFixed(1) + '%';
  ui.hpFill.style.width = hpPct; ui.hpLag.style.width = hpPct;
  document.body.classList.toggle('lowhp', P.hp < 30 && P.alive);
  setText(ui.mag, 'mag', String(P.mag[P.weap]));
  setText(ui.res, 'res', '/ ' + P.res[P.weap]);
  setText(ui.name, 'wn', WEAPONS[P.weap].name);
  ui.ammo.classList.toggle('empty', P.mag[P.weap] === 0);
  ui.hint.classList.toggle('on', P.mag[P.weap] <= Math.ceil(WEAPONS[P.weap].magSize * 0.27) && P.reloading <= 0 && P.res[P.weap] > 0);
  ui.hint.textContent = P.mag[P.weap] === 0 ? 'RELOADING' : 'RELOAD [R]';
  setText(ui.wave, 'wv', String(Math.max(G.wave, 1)).padStart(2, '0'));
  const alive = enemies.filter((e) => e.dying <= 0).length + G.queue.length;
  setText(ui.sub, 'sub', G.intermission ? 'NEXT WAVE IN ' + Math.max(0, Math.ceil(G.interT)) : 'HOSTILES ' + alive);
  { const alive2 = enemies.filter((e) => e.dying <= 0).length + G.queue.length; const tot = Math.max(G.waveTotal || 1, 1); ui.prog.style.width = (G.intermission ? 100 : Math.max(0, (tot - alive2) / tot * 100)) + '%'; }
  updatePips();
  setText(ui.score, 'sc', P.score.toLocaleString());
  setText(ui.mult, 'mu', P.streak > 1 ? 'STREAK x' + (1 + Math.min(P.streak - 1, 20) * 0.1).toFixed(1) : '');
  // crosshair gap
  const sp = (WEAPONS[P.weap].spread * lerp(1, 0.45, P.ads) + P.bloom) * 900 + Math.hypot(P.vel.x, P.vel.z) * 0.9;
  ui.cross.style.setProperty('--gap', (6 + sp) + 'px');
  document.body.classList.toggle('ads', P.ads > 0.5);
  if (hitT > 0) { hitT -= dt; if (hitT <= 0) ui.hit.className = ''; }
  vigT = Math.max(0, vigT - dt); ui.vig.style.opacity = String(vigT * 1.6);
  const brute = enemies.find((e) => e.type === 'brute' && e.dying <= 0);
  ui.boss.classList.toggle('on', !!brute);
  if (brute) ui.bossFill.style.width = (brute.hp / brute.maxHp * 100) + '%';
  drawRadar();
}

/* ---------------- loop ---------------- */
const rt = new THREE.WebGLRenderTarget(innerWidth * pixelRatio, innerHeight * pixelRatio, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, rt);
composer.setPixelRatio(pixelRatio);
composer.setSize(innerWidth, innerHeight);
composer.addPass(new RenderPass(scene, camera));
const gunPass = new RenderPass(gunScene, gunCam);
gunPass.clear = false; gunPass.clearDepth = true;
composer.addPass(gunPass);
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.38, 0.5, 1.15);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const gradePass = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, aber: { value: 0.0006 }, vig: { value: 0.42 }, hurt: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float time, aber, vig, hurt; varying vec2 vUv;
  float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
  void main(){
    vec2 c = vUv - .5; float r2 = dot(c, c);
    vec2 off = c * (aber + hurt * .006) * (1. + r2 * 6.);
    vec3 col = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);
    float l = dot(col, vec3(.299,.587,.114));
    col = mix(vec3(l), col, 1.12);                                   // saturation
    col = mix(col * vec3(.92,.98,1.1), col * vec3(1.1,1.0,.88), smoothstep(.15,.75,l)); // teal shadows, warm highlights
    col = (col - .5) * 1.06 + .5;
    col *= 1. - vig * smoothstep(.18, .85, r2 * 2.2);
    col += (h(vUv * 900. + time) - .5) * .028;                       // film grain
    col = mix(col, col * vec3(1.3,.55,.55), hurt * .35);
    gl_FragColor = vec4(col, 1.);
  }`,
});
composer.addPass(gradePass);

let last = performance.now(), slowT = 0, fpsAcc = 0, fpsN = 0;
function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (now - last) / 1000); last = now;
  G.time += dt;
  // adaptive resolution
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 2) {
    const avg = fpsAcc / fpsN; fpsAcc = 0; fpsN = 0;
    if (avg > 0.026 && pixelRatio > 0.7) { pixelRatio = Math.max(0.7, pixelRatio - 0.15); applyPR(); }
    else if (avg < 0.014 && pixelRatio < Math.min(devicePixelRatio || 1, 1.75)) { pixelRatio = Math.min(Math.min(devicePixelRatio || 1, 1.75), pixelRatio + 0.1); applyPR(); }
  }
  if (G.state === 'play') {
    if (DEMO) demoBot(dt);
    if (P.alive) { updatePlayer(dt); updateTrack(); updateWeapon(dt); }
    updateWaves(dt);
    updateEnemies(dt);
    updateProjectiles(dt);
    updatePickups(dt);
    updateBarrels(dt);
    sfx.setIntensity(clamp(sfx.intensity, 0, 1));
    updateHUD(dt);
    updateLockUI();
  } else if (G.state === 'dead') {
    P.trauma = Math.max(0, P.trauma - dt);
    updateEnemies(dt); updateProjectiles(dt);
    P.pitch = damp(P.pitch, -0.3, 2, dt);
  } else {
    // menu / pause idle: slow orbit
    if (G.state === 'menu') { P.yaw += dt * 0.08; P.pos.set(0, 0, 10); P.pitch = -0.05; }
  }
  // heartbeat when low
  if (G.state === 'play' && P.hp < 30 && P.alive) { P.beat = (P.beat || 0) - dt; if (P.beat <= 0) { sfx.play('beat', 1, 0); P.beat = 0.85; } }
  updateParticles(dt);
  updateShockwaves(dt);
  holo.rotation.y += dt * 0.5; holo.children[1].rotation.x += dt * 0.9; holo.children[2].rotation.z -= dt * 0.7;
  holo.position.y = 4.6 + Math.sin(G.time * 1.2) * 0.25;
  towers.forEach((t, i) => { t.s.material.opacity = Math.sin(G.time * 1.6 + i * 2.1) > 0.55 ? 1 : 0.1; });
  { const a = motes.geometry.attributes.position, c = camera.position;
    for (let i = 0; i < MOTES; i++) {
      let x = a.getX(i), y = a.getY(i), z = a.getZ(i);
      x += Math.sin(G.time * 0.3 + i) * 0.25 * dt; y += (0.15 + Math.sin(i * 1.7) * 0.1) * dt; z += Math.cos(G.time * 0.25 + i * 2) * 0.25 * dt;
      if (y > 12) y = 0.2;
      if (x - c.x > 26) x -= 52; else if (x - c.x < -26) x += 52;
      if (z - c.z > 26) z -= 52; else if (z - c.z < -26) z += 52;
      a.setXYZ(i, x, y, z);
    }
    a.needsUpdate = true; }
  for (const t of tracers) if (t.life > 0) { t.life -= dt; t.m.material.opacity = Math.max(0, t.life / 0.18); if (t.life <= 0) t.m.visible = false; }
  updateCamera(dt);
  gradePass.uniforms.time.value = G.time % 100;
  gradePass.uniforms.hurt.value = vigT;
  composer.render();
}
function applyPR() {
  renderer.setPixelRatio(pixelRatio);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(innerWidth, innerHeight);
}

/* boot */
buildBarrels();
showOverlay('menu');
requestAnimationFrame((t) => { last = t; frame(t); });
if (DEMO) { G.noLock = true; setTimeout(() => ov.go.click(), 200); }
window.__game = { P, G, enemies, barrels, explode, switchWeapon, buildBarrels, get state() { return G.state; }, shoot, startWave, spawnEnemy, projectiles };
