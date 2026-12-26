/* Hookline's 3D stage. The cover art lights the room, the music moves it.
   Everything here is drawn from code: no model or texture files. three.js (MIT) does the plumbing. */
import {
  WebGLRenderer, Scene, PerspectiveCamera, OrthographicCamera, WebGLRenderTarget, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, NearestFilter,
  RepeatWrapping, ClampToEdgeWrapping, SRGBColorSpace, NoToneMapping, LinearSRGBColorSpace, DataTexture, RGBAFormat, RedFormat, UnsignedByteType, Texture, CanvasTexture,
  ShaderMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Mesh, Group, Points, Object3D, PMREMGenerator,
  BufferGeometry, BufferAttribute, InstancedBufferGeometry, InstancedBufferAttribute, ExtrudeGeometry, Shape, CircleGeometry, RingGeometry, TorusGeometry, BoxGeometry, CylinderGeometry, SphereGeometry, PlaneGeometry, TubeGeometry, CatmullRomCurve3,
  Vector2, Vector3, Vector4, Matrix4, Quaternion, Euler, Color, DirectionalLight, PointLight, AdditiveBlending, DoubleSide, BackSide, NormalBlending,
} from 'three';

const FLOOR = -1.25, REC_R = 0.94, TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3), smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const back = (t) => { t = clamp(t, 0, 1); const c = 1.35; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));

/* the studio that everything shiny reflects: a warm softbox, two strips and a ceiling light in the cover's colours */
const STUDIO = /* glsl */`
uniform vec3 uAcc, uAcc2, uGlow; uniform float uLit, uBass;
float sbox(vec3 d, vec3 c, vec2 s, float soft) {
  vec3 u = normalize(cross(vec3(0., 1., .01), c)), v = cross(c, u); float z = dot(d, c);
  vec2 p = abs(vec2(dot(d, u), dot(d, v)) / max(z, 1e-3)) - s;
  return step(0., z) * (1. - smoothstep(-soft, soft, max(p.x, p.y)));
}
vec3 studio(vec3 d) {
  vec3 c = uGlow * .16 * (.7 + .5 * d.y);
  c += vec3(1., .95, .88) * 5.2 * sbox(d, normalize(vec3(-.62, .6, .62)), vec2(.40, .24), .07);
  c += uAcc * 7. * sbox(d, normalize(vec3(.92, .1, .42)), vec2(.07, .85), .05);
  c += uAcc2 * 5. * sbox(d, normalize(vec3(-.95, -.04, .28)), vec2(.05, .8), .06);
  c += mix(uAcc, vec3(1.), .5) * 3.2 * sbox(d, normalize(vec3(.12, .97, -.2)), vec2(.7, .13), .1);
  c += vec3(.92, .95, 1.) * 1.9 * sbox(d, normalize(vec3(-.42, .72, -.60)), vec2(.20, .05), .09) + uAcc * 1.6 * sbox(d, normalize(vec3(.42, .70, -.60)), vec2(.10, .30), .10);
  c += (uAcc * .55 + uAcc2 * .25) * exp(-abs(d.y + .02) * 7.) * .35 * (.6 + uBass);
  return c * uLit;
}
vec3 windows(vec3 d) { float x = d.x + d.y * .42, z = smoothstep(.1, .5, d.z) * smoothstep(-.75, .1, d.y) * smoothstep(1., .5, d.y); float a = smoothstep(.042, .026, abs(x - .30)) + .55 * smoothstep(.016, .006, abs(x - .39)) + .6 * smoothstep(.08, .05, abs(x + .24)); return (vec3(1., .97, .92) * a + mix(uAcc, vec3(1.), .4) * .10 * smoothstep(1.1, 0., length(d.xy - vec2(.1, .5)))) * z * 10.; }`;
const NOISEFN = /* glsl */`uniform sampler2D uNoise;`;

function tileNoise(n = 256) { // four channels of tileable fractal noise
  const out = new Uint8Array(n * n * 4), acc = [0, 1, 2, 3].map(() => new Float32Array(n * n));
  for (let c = 0; c < 4; c++) for (let o = 0, amp = 0.5, g = 4 + c; o < 5; o++, amp *= 0.55, g *= 2) {
    const r = new Float32Array(g * g).map(() => Math.random());
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const fx = (x / n) * g, fy = (y / n) * g, ix = fx | 0, iy = fy | 0, u = smooth(fx - ix), v = smooth(fy - iy), x1 = (ix + 1) % g, y1 = (iy + 1) % g;
      acc[c][y * n + x] += amp * lerp(lerp(r[iy * g + ix], r[iy * g + x1], u), lerp(r[y1 * g + ix], r[y1 * g + x1], u), v);
    }
  }
  for (let c = 0; c < 4; c++) { let lo = 9, hi = -9; for (const v of acc[c]) { if (v < lo) lo = v; if (v > hi) hi = v; } acc[c].forEach((v, i) => { out[i * 4 + c] = (255 * (v - lo)) / (hi - lo); }); }
  const t = new DataTexture(out, n, n, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping; t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}
function wrapNormals(n = 512) { // cellophane: creases pulled in from the corners, gentle bubbles, and the ring a record wears into its sleeve
  const h = new Float32Array(n * n), out = new Uint8Array(n * n * 4), cr = [];
  for (let i = 0; i < 34; i++) { const c = i % 4, cx = c & 1, cy = c >> 1, a = Math.atan2(0.5 - cy, 0.5 - cx) + (Math.random() - 0.5) * 1.5; cr.push([cx, cy, Math.cos(a), Math.sin(a), 0.12 + Math.random() * 0.42, 0.012 + Math.random() * 0.022, 0.5 + Math.random()]); }
  const ph = [...Array(8)].map(() => [Math.random() * 9, Math.random() * 9, Math.random() * TAU]);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x / n, v = y / n; let s = 0;
    for (const [cx, cy, dx, dy, len, w, a] of cr) { const px = u - cx, py = v - cy, al = px * dx + py * dy; if (al < 0 || al > len) continue; const d = Math.abs(px * dy - py * dx + Math.sin(al * 22 + a * 9) * 0.004) / (w * (0.6 + al * 3)); if (d < 1) s += a * (0.5 + 0.5 * Math.cos(d * Math.PI)) * (1 - al / len) * Math.min(1, al * 14) * 0.0085; }
    for (const [a, b, p] of ph) s += 0.00075 * Math.sin((u * a + v * b) * 6.283 + p);
    const r = Math.hypot(u - 0.5, v - 0.5); s *= 0.35 + 0.9 * smooth((r - 0.22) / 0.42); s += 0.0026 * Math.exp(-(((r - 0.455) / 0.013) ** 2));
    h[y * n + x] = s;
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, dx = (h[y * n + Math.min(n - 1, x + 1)] - h[y * n + Math.max(0, x - 1)]) * n * 0.5, dy = (h[Math.min(n - 1, y + 1) * n + x] - h[Math.max(0, y - 1) * n + x]) * n * 0.5, l = 1 / Math.hypot(dx, dy, 1);
    out[i * 4] = 127.5 - 127.5 * dx * l; out[i * 4 + 1] = 127.5 - 127.5 * dy * l; out[i * 4 + 2] = 127.5 + 127.5 * l; out[i * 4 + 3] = 255;
  }
  const t = new DataTexture(out, n, n, RGBAFormat, UnsignedByteType); t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
}
function houseCover() { // Hookline's own sleeve, for the start screen
  const c = document.createElement('canvas'); c.width = c.height = 640; const x = c.getContext('2d');
  let g = x.createLinearGradient(0, 0, 0, 640); g.addColorStop(0, '#1b0b2e'); g.addColorStop(0.45, '#7a1746'); g.addColorStop(0.72, '#ff5a36'); g.addColorStop(1, '#ffc23d'); x.fillStyle = g; x.fillRect(0, 0, 640, 640);
  for (let i = 0; i < 9; i++) { x.fillStyle = `rgba(255,${190 - i * 14},${70 + i * 8},${0.1 + i * 0.1})`; x.beginPath(); x.arc(320, 300, 232 - i * 23, 0, 7); x.fill(); }
  x.fillStyle = '#17091f'; for (let i = 0; i < 47; i++) { const u = i / 46, h = 20 + 190 * Math.abs(Math.sin(i * 0.9) * Math.sin(i * 0.31 + 0.6)) * (1 - Math.abs(u - 0.5) * 1.2); x.fillRect(40 + u * 552, 640 - h, 8, h); }
  return c;
}

export function createStage(canvas, opt = {}) {
  const still = !!opt.still; // reduced motion
  const renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  renderer.toneMapping = NoToneMapping; renderer.outputColorSpace = LinearSRGBColorSpace; renderer.autoClear = false; renderer.info.autoReset = false;
  const log = []; renderer.debug.onShaderError = (gl, p, vs, fs) => { log.push(`${gl.getProgramInfoLog(p)} | ${gl.getShaderInfoLog(vs)} | ${gl.getShaderInfoLog(fs)}`.slice(0, 900)); };
  const scene = new Scene(), cam = new PerspectiveCamera(34, 1, 0.1, 90), rcam = new PerspectiveCamera(34, 1, 0.1, 90);
  const noise = tileNoise(), wrapN = wrapNormals();

  /* ---- shared by every shader ---- */
  const U = {
    uAcc: { value: new Color('#ffb224') }, uAcc2: { value: new Color('#ff5d5d') }, uGlow: { value: new Color('#4a2350') }, uLit: { value: 0.25 },
    uBass: { value: 0 }, uMid: { value: 0 }, uKick: { value: 0 }, uTime: { value: 0 }, uImm: { value: 0 }, uNoise: { value: noise },
    uSpec: { value: new Float32Array(32) }, uPos: { value: 0 }, uHs: { value: 0.3 }, uHe: { value: 0.72 }, uPlay: { value: 0 },
    uArt: { value: null }, uArtB: { value: null }, uMix: { value: 1 }, uPx: { value: 800 }, uRes: { value: new Vector2(1, 1) }, uHero: { value: new Vector3(0.5, 0.5, 0.3) },
  };
  const want = { acc: new Color('#ffb224'), acc2: new Color('#ff5d5d'), glow: new Color('#4a2350') };
  const mat = (o) => { const m = new ShaderMaterial(o); m.uniforms = Object.assign({}, U, o.uniforms); return m; };

  /* ---- art ---- */
  const house = new CanvasTexture(houseCover()); house.colorSpace = SRGBColorSpace; house.generateMipmaps = true; house.minFilter = LinearMipmapLinearFilter; house.anisotropy = 8;
  U.uArt.value = U.uArtB.value = house;
  const cache = new Map();
  function artTex(url) {
    if (!url) return Promise.resolve(house);
    if (cache.has(url)) return cache.get(url);
    const p = new Promise((res) => {
      const im = new Image(); im.crossOrigin = 'anonymous'; im.decoding = 'async';
      im.onload = () => { const t = new Texture(im); t.colorSpace = SRGBColorSpace; t.generateMipmaps = true; t.minFilter = LinearMipmapLinearFilter; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); t.needsUpdate = true; try { renderer.initTexture(t); } catch {} res(t); };
      im.onerror = () => { cache.delete(url); res(null); }; im.src = url;
    });
    cache.set(url, p);
    if (cache.size > 7) { const [k, v] = cache.entries().next().value; cache.delete(k); v.then((t) => { if (t && t !== U.uArt.value && t !== U.uArtB.value) t.dispose(); }); }
    return p;
  }

  /* ---- backdrop: the cover turned to smoke ---- */
  const tri = new BufferGeometry(); tri.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const backdrop = new Mesh(tri, mat({
    depthWrite: false, depthTest: false,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 1., 1.); }',
    fragmentShader: /* glsl */`varying vec2 vUv; uniform sampler2D uArt, uArtB, uNoise; uniform float uMix, uTime, uBass, uMid, uKick, uLit, uImm; uniform vec2 uRes; uniform vec3 uGlow, uAcc, uAcc2, uHero;
    void main() {
      vec2 q = vUv * vec2(uRes.x / uRes.y, 1.);
      vec4 n1 = texture2D(uNoise, q * .33 + vec2(uTime * .006, -uTime * .011));
      vec4 n2 = texture2D(uNoise, q * .75 + n1.xy * .42 + vec2(-uTime * .009, uTime * .004));
      vec4 n3 = texture2D(uNoise, q * 2.1 + n2.zw * .5 + vec2(uTime * .013, 0.));
      vec2 w = (n2.xy - .5) * (.62 + uBass * .35);
      vec2 a = (vUv - .5) * .75 + .5 + w;
      vec3 c = mix(textureLod(uArtB, a, 5.).rgb, textureLod(uArt, a, 5.).rgb, uMix);
      float l = dot(c, vec3(.3, .6, .1)); c = max(vec3(0.), mix(vec3(l), c, 1.55));
      float smoke = smoothstep(.28, .82, n2.x * .55 + n1.y * .35 + n3.z * .22);
      vec2 h = (vUv - uHero.xy) * vec2(uRes.x / uRes.y, 1.); float r = length(h) / uHero.z;
      float halo = exp(-r * r * .55);
      vec3 col = c * smoke * (.13 + halo * .92) * (1. + uKick * .8);
      col += mix(uAcc2, uAcc, n1.z) * pow(smoke, 3.) * halo * (.10 + uBass * .34);
      col += uGlow * (.05 + .1 * halo);
      gl_FragColor = vec4(col * uLit * (1. - uImm * .45), 1.);
    }`,
  })); backdrop.frustumCulled = false; backdrop.renderOrder = -10; scene.add(backdrop);

  /* ---- light the physical materials ---- */
  const envScene = new Scene(), envMat = mat({ side: BackSide, depthWrite: false, vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: `varying vec3 vD; ${STUDIO} void main(){ vec3 d = normalize(vD); gl_FragColor = vec4(studio(d) + windows(d), 1.); }` });
  envScene.add(new Mesh(new SphereGeometry(10, 48, 24), envMat));
  const pmrem = new PMREMGenerator(renderer); let envRT = null, envStale = true;
  function bakeEnv() {
    const keep = [U.uLit.value, U.uBass.value, U.uAcc.value, U.uAcc2.value, U.uGlow.value]; U.uLit.value = 1; U.uBass.value = 0.3; U.uAcc.value = want.acc; U.uAcc2.value = want.acc2; U.uGlow.value = want.glow;
    const rt = pmrem.fromScene(envScene, 0, 0.1, 50);
    [U.uLit.value, U.uBass.value, U.uAcc.value, U.uAcc2.value, U.uGlow.value] = keep;
    scene.environment = faceMat.envMap = rt.texture; if (envRT) envRT.dispose(); envRT = rt; envStale = false;
  }
  const key = new DirectionalLight('#fff1e0', 1.7); key.position.set(-3, 4, 6); scene.add(key);
  const rim = new PointLight('#ffb224', 14, 12, 2); rim.position.set(2.6, 0.8, 1.6); scene.add(rim);
  const flash = new PointLight('#ffffff', 0, 14, 2); flash.position.set(0, 0.6, 2.2); scene.add(flash);

  /* ---- sleeve: a real cardboard jacket in cellophane ---- */
  const shape = new Shape(); { const r = 0.035, s = 1; shape.moveTo(-s + r, -s); shape.lineTo(s - r, -s); shape.quadraticCurveTo(s, -s, s, -s + r); shape.lineTo(s, s - r); shape.quadraticCurveTo(s, s, s - r, s); shape.lineTo(-s + r, s); shape.quadraticCurveTo(-s, s, -s, s - r); shape.lineTo(-s, -s + r); shape.quadraticCurveTo(-s, -s, -s + r, -s); }
  const sg = new ExtrudeGeometry(shape, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 2, curveSegments: 6 }); sg.translate(0, 0, -0.025);
  { const p = sg.attributes.position, uv = sg.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 2.012 + 0.5, p.getY(i) / 2.012 + 0.5); }
  const Dis = { uDis: { value: 0 }, uGold: { value: 0 } };
  const burn = (m) => {
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, Dis, { uNoise: U.uNoise, uAcc: U.uAcc, uAcc2: U.uAcc2 });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvP = position;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vP; uniform float uDis, uGold; uniform sampler2D uNoise; uniform vec3 uAcc, uAcc2;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          float bn = texture2D(uNoise, vP.xy * .31 + .13).r * .72 + texture2D(uNoise, vP.xy * 1.3).g * .28; float bd = bn + .18 - uDis * 1.35 - (1. - vP.y) * .06;
          if (uDis > .001 && bd < 0.) discard;
          diffuseColor.rgb *= mix(.62, 1.12, smoothstep(-1.5, 1.2, vP.y * .8 - vP.x * .5)) * (1. - .22 * smoothstep(.9, 1.01, max(abs(vP.x), abs(vP.y))));`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          if (uDis > .001) { float e = smoothstep(.1, 0., bd); totalEmissiveRadiance += mix(uAcc2 * 3., vec3(1., .85, .6) * 9., e * e) * e; diffuseColor.rgb *= smoothstep(.0, .22, bd); }
          totalEmissiveRadiance += uAcc * uGold * (.35 + 6. * smoothstep(.16, 0., abs(vP.x + vP.y - uGold * 5. + 2.6)));`);
    };
    return m;
  };
  const faceMat = burn(new MeshPhysicalMaterial({ map: house, roughness: 0.5, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.055, clearcoatNormalMap: wrapN, clearcoatNormalScale: new Vector2(0.24, 0.24), envMapIntensity: 0.3, emissive: '#ffffff', emissiveMap: house, emissiveIntensity: 0.12 }));
  const sideMat = burn(new MeshPhysicalMaterial({ color: '#c9c2b8', roughness: 0.7, clearcoat: 0.6, clearcoatRoughness: 0.2, envMapIntensity: 0.6 }));
  const sleeve = new Group(), jacket = new Mesh(sg, [faceMat, sideMat]); sleeve.add(jacket); scene.add(sleeve);

  /* ---- odds badge: an enamel pin whose rim is the gauge ---- */
  const badge = new Group(), bc = document.createElement('canvas'); bc.width = bc.height = 512; const bx = bc.getContext('2d'), btex = new CanvasTexture(bc); btex.colorSpace = SRGBColorSpace; btex.generateMipmaps = true; btex.minFilter = LinearMipmapLinearFilter; btex.anisotropy = 8;
  const bface = new Mesh(new CircleGeometry(0.3, 64), new MeshPhysicalMaterial({ map: btex, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 0.55, emissive: '#fff', emissiveMap: btex, emissiveIntensity: 0.32 })); bface.position.z = 0.034;
  const steel = new MeshStandardMaterial({ color: '#d8d6dc', metalness: 1, roughness: 0.2, envMapIntensity: 1.1 }), darkSteel = new MeshStandardMaterial({ color: '#2b2a30', metalness: 0.95, roughness: 0.32 });
  const bback = new Mesh(new CylinderGeometry(0.375, 0.385, 0.05, 72), darkSteel); bback.rotation.x = Math.PI / 2;
  const btor = new Mesh(new TorusGeometry(0.375, 0.016, 14, 72), steel); btor.position.z = 0.025;
  const gauge = new Mesh(new RingGeometry(0.312, 0.352, 96, 1), mat({ uniforms: { uP: { value: 0.5 } }, vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec2 vP; uniform float uP, uTime; uniform vec3 uAcc; void main(){ float a = fract(.25 - atan(vP.y, vP.x) / 6.28318); float on = 1. - smoothstep(uP - .004, uP + .004, a); float tick = .72 + .28 * smoothstep(.1, .2, abs(fract(a * 40.) - .5)); vec3 c = mix(vec3(.02), mix(uAcc, vec3(1.), .55) * 2.6 * tick + vec3(6.) * exp(-abs(a - uP) * 90.), on); gl_FragColor = vec4(c, 1.); }` })); gauge.position.z = 0.03;
  badge.add(bback, btor, gauge, bface); badge.position.set(0.86, 0.86, 0.12); badge.rotation.set(0, 0, 0.16); sleeve.add(badge);
  let oddsNow = 0.5, oddsWant = 0.5, badgeInk = '', badgePct = -1;
  function drawBadge(pct) {
    if (pct === badgePct && badgeInk === want.acc.getHexString()) return; badgePct = pct; badgeInk = want.acc.getHexString();
    const css = '#' + want.acc.getHexString(SRGBColorSpace), g = bx.createRadialGradient(190, 150, 20, 256, 256, 280); g.addColorStop(0, css); g.addColorStop(1, css);
    bx.fillStyle = g; bx.fillRect(0, 0, 512, 512); bx.globalCompositeOperation = 'multiply'; const s = bx.createRadialGradient(256, 256, 150, 256, 256, 262); s.addColorStop(0, '#fff'); s.addColorStop(1, '#a89a90'); bx.fillStyle = s; bx.fillRect(0, 0, 512, 512); bx.globalCompositeOperation = 'source-over';
    bx.fillStyle = '#140d08'; bx.textAlign = 'center'; bx.textBaseline = 'alphabetic';
    let px = 218; do { px -= 6; bx.font = `900 ${px}px Anybody, "Arial Black", Arial, sans-serif`; } while (bx.measureText(`${pct}%`).width > 410 && px > 60);
    bx.fillText(`${pct}%`, 256, 300); bx.font = '700 74px "Hanken Grotesk", system-ui, sans-serif'; bx.fillText('odds', 256, 384); btex.needsUpdate = true;
  }

  /* ---- the record ---- */
  const waveData = new Uint8Array(256), waveTex = new DataTexture(waveData, 256, 1, RedFormat, UnsignedByteType); waveTex.minFilter = waveTex.magFilter = LinearFilter; waveTex.unpackAlignment = 1;
  const setWave = (w) => { for (let i = 0; i < 256; i++) waveData[i] = 255 * clamp(w ? w[Math.min(w.length - 1, Math.floor((i / 256) * w.length))] : 0.42 + 0.34 * Math.sin(i * 0.41) * Math.sin(i * 0.11 + 1) + 0.2 * Math.sin(i * 1.7), 0.05, 1); waveTex.needsUpdate = true; }; setWave(null);
  const Rec = { uWave: { value: waveTex }, uLabel: { value: house }, uPic: { value: 0 }, uEdge: { value: 0 }, uShade: { value: 1 }, uDisR: { value: 0 } };
  const recMat = mat({ uniforms: Rec, side: DoubleSide,
    vertexShader: /* glsl */`varying vec2 vP; varying vec3 vW, vN, vT; void main(){ vP = position.xy / ${REC_R.toFixed(2)}; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; mat3 m = mat3(modelMatrix); vN = m * vec3(0., 0., 1.); vT = m * vec3(position.xy, 0.); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */`varying vec2 vP; varying vec3 vW, vN, vT; ${STUDIO} uniform sampler2D uWave, uLabel, uNoise; uniform float uPic, uEdge, uShade, uPos, uHs, uHe, uPlay, uTime, uKick, uDisR;
    void main() {
      float r = length(vP); if (r > 1. || r < .022) discard;
      float burn = 0.;
      if (uDisR > .001) { float bn = texture2D(uNoise, vP * .3 + .4).r * .7 + texture2D(uNoise, vP * 1.2).g * .3 + .18 - uDisR * 1.35; if (bn < 0.) discard; burn = smoothstep(.1, 0., bn); }
      vec3 N = normalize(vN), V = normalize(cameraPosition - vW); if (dot(N, V) < 0.) N = -N;
      vec3 T = normalize(vT - N * dot(N, vT)); float nv = max(dot(N, V), 0.);
      float F = .05 + .95 * pow(1. - nv, 5.);
      float aa = fwidth(r) + 1e-4;
      // the label, or the whole cover when it's a picture disc
      float lab = 1. - smoothstep(.34 - aa, .34 + aa, r);
      vec3 pic = texture2D(uLabel, vP / mix(.34, 1., uPic) * .5 + .5).rgb;
      vec3 Rf = reflect(-V, N);
      // grooves smear every light into a long radial streak
      vec3 sp = vec3(0.); float ws = 0.;
      for (int i = -4; i <= 4; i++) { float t = float(i) / 4.; float w = exp(-t * t * 1.4); sp += studio(reflect(-V, normalize(N + T * (t * .62 + .02)))) * w; ws += w; }
      sp /= ws;
      float g = texture2D(uNoise, vec2(r * 3.1, .37)).r * .6 + texture2D(uNoise, vec2(r * 11., .71)).g * .4; // loud and quiet passages shine differently
      float gw = fwidth(r * 260.); g *= 1. + .55 * (sin(r * 260. * 6.2832) * .5) * (1. - smoothstep(.25, .6, gw)); // single grooves, when you're close enough to see them
      float land = smoothstep(.0, .006, abs(r - .985)) * smoothstep(.0, .005, abs(r - .655)) * smoothstep(.0, .004, abs(r - .535)) * smoothstep(.0, .004, abs(r - .425));
      float zone = smoothstep(.36, .375, r);
      vec3 vinyl = vec3(.0045) + sp * (.10 + .20 * g) * (F * 2.2 + .55) * mix(1.6, 1., land);
      vinyl += (.5 + .5 * cos(6.283 * (dot(T, normalize(vec3(-.6, .6, .6))) * 1.4 + r * .8 + vec3(0., .33, .67)))) * dot(sp, vec3(.33)) * .05; // a breath of rainbow
      vec3 paper = pic * (.55 + .5 * uLit) + studio(Rf) * F * .5;
      vec3 col = mix(vinyl, paper, lab);
      vec3 disc = pic * (.42 + .4 * uLit) * (.82 + .3 * g) + sp * (.10 + .10 * g) * (F * 2. + .4);
      col = mix(col, disc, uPic * zone + uPic * (1. - zone));
      col *= 1. - .75 * smoothstep(.02, 0., abs(r - .355)) * (1. - uPic) ;
      col *= mix(1., smoothstep(-.02, .62, vW.x - uEdge) * .85 + .15, uShade); // the sleeve's shadow
      // the song's waveform cut into the grooves; the hook burns
      float f = fract(.25 - atan(vP.y, vP.x) / 6.28318), n = 150., id = floor(f * n), x = abs(fract(f * n) - .5);
      float v = texture2D(uWave, vec2((id + .5) / n, .5)).r, hf = .010 + .088 * v, mid = mix(.80, .82, uPic);
      float wpx = fwidth(f * n); wpx = min(wpx, .2);
      float bar = (1. - smoothstep(.27 - wpx, .27 + wpx, x)) * (1. - smoothstep(hf - aa, hf + aa, abs(r - mid)));
      float ff = (id + .5) / n, lit = step(uHs, ff) * step(ff, uHe), done = step(ff, uPos);
      vec3 hot = mix(uAcc2, uAcc, smoothstep(.0, 1., v + .2));
      vec3 bc = lit * mix(uAcc * .55, hot * 2.6 + .25, done) + (1. - lit) * vec3(.10) * (1. + done);
      bc += lit * (uAcc + .5) * 7. * exp(-abs(ff - uPos) * 70.) * uPlay * (.5 + uBass);
      col = mix(col, bc * (.45 + .55 * uLit), bar * (.95 - .25 * uPic * (1. - lit)));
      col += uAcc * lit * done * exp(-pow(abs(r - mid) * 9., 2.)) * .10 * (1. + 2. * uBass) * (1. - bar); // glow on the vinyl around it
      col += mix(uAcc2 * 3., vec3(1., .85, .6) * 9., burn * burn) * burn;
      gl_FragColor = vec4(col, 1.);
    }` });
  const record = new Group(), disc = new Mesh(new CircleGeometry(REC_R, 128), recMat), rimMesh = new Mesh(new TorusGeometry(REC_R - 0.004, 0.011, 10, 128), new MeshPhysicalMaterial({ color: '#08070a', roughness: 0.22, clearcoat: 1, envMapIntensity: 1 }));
  record.add(disc, rimMesh); scene.add(record);

  /* ---- turntable, risen from the floor in full screen ---- */
  const table = new Group();
  { const body = new Mesh(new CylinderGeometry(1.34, 1.42, 0.2, 128), new MeshPhysicalMaterial({ color: '#0c0b10', roughness: 0.16, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.1 })); body.position.y = 0.1;
    const band = new Mesh(new CylinderGeometry(1.405, 1.41, 0.035, 128, 1, true), darkSteel); band.position.y = 0.06;
    const trim = new Mesh(new TorusGeometry(1.345, 0.011, 10, 160), mat({ vertexShader: 'varying vec3 vL; void main(){ vL = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'varying vec3 vL; uniform vec3 uAcc; uniform float uBass, uKick; void main(){ gl_FragColor = vec4(uAcc * (1.2 + uBass * 3. + uKick * 6.), 1.); }' })); trim.rotation.x = Math.PI / 2; trim.position.y = 0.2;
    const plat = new Mesh(new CylinderGeometry(0.985, 0.99, 0.085, 128), new MeshStandardMaterial({ color: '#9c9aa2', metalness: 1, roughness: 0.24 })); plat.position.y = 0.242;
    const spin = new Mesh(new CylinderGeometry(0.016, 0.02, 0.07, 20), steel); spin.position.y = 0.31; table.add(body, band, trim, plat, spin); }
  const armG = new Group(), PIV = new Vector3(1.13, 0.2, -0.62);
  { const post = new Mesh(new CylinderGeometry(0.115, 0.13, 0.12, 40), darkSteel); post.position.y = 0.06; const cap = new Mesh(new CylinderGeometry(0.07, 0.07, 0.16, 32), steel); cap.position.y = 0.12;
    const tube = new Mesh(new TubeGeometry(new CatmullRomCurve3([[-0.2, 0.17, 0], [0.1, 0.17, 0], [0.5, 0.168, 0.035], [0.86, 0.158, 0.02], [1.06, 0.146, -0.04]].map((p) => new Vector3(...p))), 60, 0.024, 16), steel);
    const wt = new Mesh(new CylinderGeometry(0.075, 0.075, 0.17, 40), steel); wt.rotation.z = Math.PI / 2; wt.position.set(-0.24, 0.17, 0);
    const shell = new Mesh(new BoxGeometry(0.22, 0.045, 0.105), steel); shell.position.set(1.12, 0.142, -0.055); shell.rotation.y = 0.32;
    const lampM = new Mesh(new BoxGeometry(0.05, 0.026, 0.03), mat({ vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'uniform vec3 uAcc; uniform float uPlay, uKick; void main(){ gl_FragColor = vec4((uAcc + .3) * (1. + uPlay * 5. + uKick * 5.), 1.); }' })); lampM.position.set(1.18, 0.112, -0.075);
    armG.add(tube, wt, shell, lampM); const fixed = new Group(); fixed.add(post, cap); fixed.position.copy(PIV); armG.position.copy(PIV); table.add(fixed, armG); }
  scene.add(table);

  /* ---- light columns that follow the music ---- */
  const N = 128, colG = new InstancedBufferGeometry(); { const b = new BoxGeometry(1, 1, 1); b.translate(0, 0.5, 0); colG.index = b.index; colG.attributes.position = b.attributes.position; colG.attributes.normal = b.attributes.normal; colG.setAttribute('aI', new InstancedBufferAttribute(Float32Array.from({ length: N }, (_, i) => i), 1)); colG.instanceCount = N; }
  const cols = new Mesh(colG, mat({ uniforms: { uShow: { value: 1 } }, transparent: true, depthWrite: false, blending: AdditiveBlending,
    vertexShader: /* glsl */`attribute float aI; uniform float uSpec[32], uImm, uShow; varying float vY, vV, vE, vN2; void main(){
      float s = abs(aI - 63.5) * .5, si = min(30.99, s), v = mix(uSpec[int(si)], uSpec[int(min(31., si + 1.))], fract(si)); vV = v; vY = position.y;
      float x = (aI - 63.5) * .5; vec3 pa = vec3(x * .15, 0., -3.6 - .004 * x * x); float ha = .03 + v * 3.1;
      float a = (aI + .5) / 128. * 6.28318 + 1.5708; vec3 pb = vec3(cos(a), 0., sin(a)) * 1.56; float hb = .02 + v * 1.15 * mix(.4, 1., .5 - .5 * sin(a));
      float h = mix(ha, hb, uImm); vec3 l = position * vec3(mix(.026, .017, uImm), h, mix(.026, .017, uImm)); float c = cos(-a * uImm), n = sin(-a * uImm); l.xz = mat2(c, n, -n, c) * l.xz;
      vE = abs(normal.x) ; vN2 = abs(normal.y);
      vec3 w = mix(pa, pb, uImm) + l; w.y += ${FLOOR.toFixed(2)}; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }`,
    fragmentShader: /* glsl */`varying float vY, vV, vE, vN2; uniform vec3 uAcc, uAcc2; uniform float uShow, uLit, uKick, uImm; void main(){
      vec3 c = mix(uAcc2, uAcc, smoothstep(0., .8, vY)); float b = (.12 + vV * 2.2) * mix(.10, 1.6, vY * vY * vY) + smoothstep(.965, 1., vY) * (.6 + vV * 7.); float fl = exp(-vY * 9.) * .8; c = mix(c, vec3(1.), smoothstep(.95, 1., vY) * .6);
      gl_FragColor = vec4(c * (b + fl + uKick * .3) * uShow * uLit * mix(.75, .9, uImm), 1.); }` })); cols.frustumCulled = false; scene.add(cols);

  /* ---- beams ---- */
  const beamM = mat({ uniforms: { uShow: { value: 1 } }, transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
    vertexShader: 'varying vec3 vW, vN; varying vec2 vUv; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `varying vec3 vW, vN; varying vec2 vUv; uniform sampler2D uNoise; uniform vec3 uAcc, uAcc2; uniform float uTime, uMid, uKick, uLit, uShow, uTint; void main(){ float e = pow(abs(dot(normalize(vN), normalize(cameraPosition - vW))), 2.4); float n = texture2D(uNoise, vW.xy * .12 + vec2(uTime * .02, uTime * .013)).r * .6 + texture2D(uNoise, vW.zy * .31 - uTime * .017).g * .4; vec3 c = mix(uAcc, uAcc2, uTint); gl_FragColor = vec4(c * e * pow(vUv.y, 1.6) * (.3 + n) * (.16 + uMid * .5 + uKick * .5) * uLit * uShow, 1.); }` });
  const beams = [[-2.6, 0.2, 0.0], [2.9, -0.25, 1.0], [0.4, 0.02, 0.45]].map(([x, t, tint], i) => { const g = new CylinderGeometry(0.06, 1.05, 7.5, 40, 1, true); g.translate(0, -3.75, 0); const m = beamM.clone(); m.uniforms = Object.assign({}, U, { uShow: { value: 1 }, uTint: { value: tint } }); const b = new Mesh(g, m); b.position.set(x, 5.6, -2.2 - i * 0.5); b.userData = { x, t, i }; scene.add(b); return b; });

  /* ---- dust in the light ---- */
  const DN = 420, dg = new BufferGeometry(); { const p = new Float32Array(DN * 3), r = new Float32Array(DN * 2); for (let i = 0; i < DN; i++) { p[i * 3] = (Math.random() - 0.5) * 7; p[i * 3 + 1] = Math.random() * 5 - 1.2; p[i * 3 + 2] = Math.random() * 9 - 4; r[i * 2] = Math.random(); r[i * 2 + 1] = Math.random(); } dg.setAttribute('position', new BufferAttribute(p, 3)); dg.setAttribute('aR', new BufferAttribute(r, 2)); }
  const dust = new Points(dg, mat({ transparent: true, depthWrite: false, blending: AdditiveBlending,
    vertexShader: `attribute vec2 aR; uniform float uTime, uPx, uBass; varying float vA; varying vec2 vR; void main(){ vec3 p = position; float t = uTime * (.05 + aR.x * .1); p += vec3(sin(t * 1.7 + aR.y * 40.), sin(t * 1.1 + aR.x * 30.), cos(t + aR.y * 20.)) * .35; p.y = mod(p.y + 1.2 + t * .6, 5.) - 1.2; vec4 m = viewMatrix * vec4(p, 1.); float z = -m.z; float big = step(.965, aR.x); gl_PointSize = clamp(uPx * mix(.010 + aR.y * .014, .13, big) / max(z, .4) * (1. + uBass * .4), 1., 90.); vA = mix(.9, .055, big) * smoothstep(.6, 2.2, z) * (.35 + .65 * aR.y); vR = aR; gl_Position = projectionMatrix * m; }`,
    fragmentShader: 'varying float vA; varying vec2 vR; uniform vec3 uAcc, uAcc2; uniform float uLit, uTime; void main(){ float d = length(gl_PointCoord - .5) * 2.; if (d > 1.) discard; float big = step(.965, vR.x); float a = mix(pow(1. - d, 1.8), smoothstep(1., .86, d) * (.7 + .5 * d), big); gl_FragColor = vec4(mix(mix(uAcc, uAcc2, vR.y), vec3(1.), .25) * a * vA * uLit * (.6 + .4 * sin(uTime * (1. + vR.y * 2.) + vR.x * 50.)), 1.); }' })); dust.frustumCulled = false; scene.add(dust);

  /* ---- covers streaming past ---- */
  const TILE = 128, AT = 8, atlas = document.createElement('canvas'); atlas.width = atlas.height = TILE * AT; const ax = atlas.getContext('2d'), atex = new CanvasTexture(atlas); atex.colorSpace = SRGBColorSpace; atex.generateMipmaps = false; atex.minFilter = LinearFilter;
  { const P = ['#e4572e', '#2e86ab', '#f6d55c', '#7b2d5b', '#3caea3', '#f08a4b', '#5b5f97', '#d7263d']; for (let i = 0; i < 64; i++) { const x = (i % 8) * TILE, y = (i >> 3) * TILE; ax.fillStyle = P[i % 8]; ax.fillRect(x, y, TILE, TILE); ax.fillStyle = P[(i * 3 + 5) % 8]; ax.beginPath(); ax.arc(x + 38 + (i * 37) % 60, y + 40 + (i * 53) % 50, 18 + (i * 29) % 22, 0, 7); ax.fill(); } }
  const seenCovers = new Set(); let tile = 0, atlasDirty = false, atlasAt = 0;
  function covers(urls) { for (const u of urls) { if (!u || seenCovers.has(u) || seenCovers.size > 63) continue; seenCovers.add(u); const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => { const i = tile++ % 64; ax.drawImage(im, (i % 8) * TILE, (i >> 3) * TILE, TILE, TILE); atlasDirty = true; }; im.src = u; } }
  const CN = 52, cg = new InstancedBufferGeometry(); { const b = new PlaneGeometry(1, 1); cg.index = b.index; cg.attributes.position = b.attributes.position; cg.attributes.uv = b.attributes.uv; const r = new Float32Array(CN * 4); for (let i = 0; i < CN; i++) { r[i * 4] = i; r[i * 4 + 1] = Math.random(); r[i * 4 + 2] = Math.random(); r[i * 4 + 3] = Math.random(); } cg.setAttribute('aR', new InstancedBufferAttribute(r, 4)); cg.instanceCount = CN; }
  const Cloud = { uAtlas: { value: atex }, uShow: { value: 0 }, uFly: { value: 0 }, uHero: { value: 1 } };
  const cloud = new Mesh(cg, mat({ uniforms: Cloud, side: DoubleSide, alphaToCoverage: true,
    vertexShader: /* glsl */`attribute vec4 aR; uniform float uFly, uTime, uHero; varying vec2 vUv, vL; varying float vF, vS; void main(){ vS = sin(uTime * .3 + aR.y * 9.);
      float z = mod(aR.x * .42 + uFly, 22.) - 18.; float a = aR.x * 2.399 + z * .05 + aR.y; float rad = 1.75 + aR.z * 2.1;
      vec3 p = vec3(cos(a) * rad, sin(a) * rad * .95 + .35, z); p.y = p.y < -.55 ? -1.1 - p.y : p.y; float s = .62 + aR.w * .5; float ry = -cos(a) * .85 + sin(uTime * .3 + aR.y * 9.) * .15, rx = sin(a) * .5;
      vec3 l = vec3(position.xy * s, 0.); l = vec3(l.x * cos(ry), l.y * cos(rx) , -l.x * sin(ry) + l.y * sin(rx)); 
      float t = floor(mod(aR.x * 7. + floor((aR.x * .42 + uFly) / 22.) * 13., 64.)); vUv = (vec2(mod(t, 8.), 7. - floor(t / 8.)) + uv * .97 + .015) / 8.; vL = uv; vF = smoothstep(-18., -11., z) * (1. - smoothstep(mix(1.5, -2.6, uHero), mix(4., -1.5, uHero), z)); gl_Position = projectionMatrix * viewMatrix * vec4(p + l, 1.); }`,
    fragmentShader: 'varying vec2 vUv, vL; varying float vF, vS; uniform sampler2D uAtlas; uniform float uShow, uLit, uKick; uniform vec3 uAcc; void main(){ vec3 c = texture2D(uAtlas, vUv).rgb; float al = vF * uShow, ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))); al += (ign - .5) * .25; if (al < .12) discard; vec2 e = min(vL, 1. - vL); c *= mix(.45, 1.15, smoothstep(0., 1., vL.y * .7 + (1. - vL.x) * .4)); c += vec3(1., .96, .9) * .16 * smoothstep(.12, 0., abs(vL.x + vL.y * .6 - .8 - vS * .5)) + uAcc * exp(-min(e.x, e.y) * 90.) * .25; gl_FragColor = vec4(c * (.35 + uLit * .55), clamp(al * 1.4, 0., 1.)); }' })); cloud.frustumCulled = false; scene.add(cloud);

  /* ---- sparks for a keep, embers for a toss ---- */
  const SN = 460, spg = new BufferGeometry(); { const p = new Float32Array(SN * 3), r = new Float32Array(SN * 4); for (let i = 0; i < SN; i++) { const a = Math.random() * TAU, u = Math.random() * 2 - 1, q = Math.sqrt(1 - u * u); p[i * 3] = q * Math.cos(a); p[i * 3 + 1] = q * Math.sin(a) + 0.35; p[i * 3 + 2] = u * 0.8 + 0.25; for (let k = 0; k < 4; k++) r[i * 4 + k] = Math.random(); } spg.setAttribute('position', new BufferAttribute(p, 3)); spg.setAttribute('aR', new BufferAttribute(r, 4)); }
  const Burst = { uB: { value: 99 }, uFrom: { value: new Vector3() } };
  const sparks = new Points(spg, mat({ uniforms: Burst, transparent: true, depthWrite: false, blending: AdditiveBlending,
    vertexShader: `attribute vec4 aR; uniform float uB, uPx; uniform vec3 uFrom; varying float vA, vC; void main(){ float t = uB, life = .8 + aR.x * 1.3; vec3 v = position * (2.4 + aR.y * 5.5); vec3 p = uFrom + position * .5 + v * (1. - exp(-2.1 * t)) / 2.1; p.y -= 1.9 * t * t; float f = ${FLOOR.toFixed(2)} + .01; if (p.y < f) p.y = f + abs(sin((p.y - f) * 3.)) * .12; vA = max(0., 1. - t / life); vC = aR.z; vec4 m = viewMatrix * vec4(p, 1.); gl_PointSize = min(60., uPx * (.018 + aR.w * .034) * vA / max(.3, -m.z)) * step(t, life); gl_Position = projectionMatrix * m; }`,
    fragmentShader: 'varying float vA, vC; uniform vec3 uAcc, uAcc2; void main(){ float d = length(gl_PointCoord - .5) * 2.; if (d > 1.) discard; vec3 c = mix(uAcc, uAcc2, step(.7, vC)); gl_FragColor = vec4((c * 3.5 + vec3(3.) * pow(1. - d, 4.)) * pow(1. - d, 1.4) * vA * 1.6, 1.); }' })); sparks.frustumCulled = false; sparks.visible = false; scene.add(sparks);
  const bg2 = new InstancedBufferGeometry(); { const b = new PlaneGeometry(1, 1); bg2.index = b.index; bg2.attributes.position = b.attributes.position; bg2.attributes.uv = b.attributes.uv; const r = new Float32Array(110 * 4); for (let i = 0; i < r.length; i++) r[i] = Math.random(); bg2.setAttribute('aR', new InstancedBufferAttribute(r, 4)); bg2.instanceCount = 110; }
  const shards = new Mesh(bg2, mat({ uniforms: Burst, transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
    vertexShader: `attribute vec4 aR; uniform float uB; uniform vec3 uFrom; varying vec2 vU; varying float vC, vA; vec3 at(float t, vec3 d){ vec3 p = uFrom + d * .7 + d * (3. + aR.z * 7.5) * (1. - exp(-2.4 * t)) / 2.4; p.y -= 1.2 * t * t; return p; } void main(){ float t = uB, a = aR.x * 6.283, u = aR.y * 2. - 1.; vec3 d = normalize(vec3(cos(a), sin(a) + .2, u * .8 + .3)); float life = .45 + aR.w * .75; vA = max(0., 1. - t / life); vec4 h = projectionMatrix * viewMatrix * vec4(at(t, d), 1.), q = projectionMatrix * viewMatrix * vec4(at(max(0., t - .085 - aR.w * .06), d), 1.); vec2 dir = h.xy / h.w - q.xy / q.w; float asp = projectionMatrix[1][1] / projectionMatrix[0][0]; dir.x *= asp; dir = normalize(dir + 1e-5); vec2 n = vec2(-dir.y / asp, dir.x) * (.010 + aR.z * .012) * vA; vec4 p = mix(q, h, position.x + .5); p.xy += n * position.y * p.w; vU = uv; vC = aR.w; gl_Position = p; }`,
    fragmentShader: 'varying vec2 vU; varying float vC, vA; uniform vec3 uAcc, uAcc2; void main(){ float x = 1. - abs(vU.y - .5) * 2.; vec3 c = vC < .5 ? uAcc : vC < .75 ? uAcc2 : vec3(1., .95, .88); gl_FragColor = vec4((c * 5. + 4. * pow(x, 4.)) * x * pow(vU.x, 2.) * vA, 1.); }' })); shards.frustumCulled = false; shards.visible = false; scene.add(shards);
  const EN = 520, eg = new BufferGeometry(); { const p = new Float32Array(EN * 3), r = new Float32Array(EN * 3); for (let i = 0; i < EN; i++) { p[i * 3] = Math.random() * 2 - 1; p[i * 3 + 1] = Math.random() * 2 - 1; for (let k = 0; k < 3; k++) r[i * 3 + k] = Math.random(); } eg.setAttribute('position', new BufferAttribute(p, 3)); eg.setAttribute('aR', new BufferAttribute(r, 3)); }
  const Emb = { uB: { value: 99 }, uM: { value: new Matrix4() } };
  const embers = new Points(eg, mat({ uniforms: Emb, transparent: true, depthWrite: false, blending: AdditiveBlending,
    vertexShader: 'attribute vec3 aR; uniform float uB, uPx; uniform mat4 uM; uniform sampler2D uNoise; varying float vA; void main(){ float bn = textureLod(uNoise, position.xy * .31 + .13, 0.).r * .72 + textureLod(uNoise, position.xy * 1.3, 0.).g * .28; float born = clamp((bn + .18) / 1.35, 0., 1.) * .62; float t = uB - born; vec3 p = (uM * vec4(position, 1.)).xyz; p += vec3(sin(t * 5. + aR.x * 20.) * .12, 1., .5 + sin(t * 4. + aR.y * 20.) * .2) * vec3(1., .5 + aR.z * 1.5, 1.) * max(t, 0.); float life = .5 + aR.x * .8; vA = step(0., t) * max(0., 1. - t / life); vec4 m = viewMatrix * vec4(p, 1.); gl_PointSize = min(40., uPx * (.012 + aR.y * .03) * vA / max(.3, -m.z)); gl_Position = projectionMatrix * m; }',
    fragmentShader: 'varying float vA; uniform vec3 uAcc2; void main(){ float d = length(gl_PointCoord - .5) * 2.; if (d > 1.) discard; gl_FragColor = vec4(mix(uAcc2 * 3., vec3(6., 4., 2.), pow(1. - d, 3.)) * pow(1. - d, 1.5) * vA, 1.); }' })); embers.frustumCulled = false; embers.visible = false; scene.add(embers);

  /* ---- wet black floor ---- */
  const refl = { rt: null }, Fl = { uRef: { value: null }, uTM: { value: new Matrix4() }, uRip: { value: [0, 1, 2, 3].map(() => new Vector4(0, 0, 9, 0)) }, uShow: { value: 1 }, uMip: { value: 1 }, uSh: { value: 1 } };
  const floor = new Mesh(new PlaneGeometry(60, 60), mat({ uniforms: Fl, transparent: true,
    vertexShader: 'varying vec3 vW; varying vec4 vR; uniform mat4 uTM; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; vR = uTM * w; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: /* glsl */`varying vec3 vW; varying vec4 vR; uniform sampler2D uRef, uNoise; uniform vec4 uRip[4]; uniform vec3 uAcc, uAcc2, uGlow; uniform float uTime, uBass, uKick, uLit, uImm, uMip, uSh;
    void main() {
      vec3 V = normalize(cameraPosition - vW); vec2 p = vW.xz; float d0 = length(p);
      vec4 n1 = texture2D(uNoise, p * .21 + uTime * .004), n2 = texture2D(uNoise, p * .9 - uTime * .006); float near = clamp((p.y + .1) * .42, 0., 1.); vec2 nm = (n1.xy - .5) * mix(.5, .25, near) + (n2.zw - .5) * mix(.16, .03, near);
      float crest = 0.;
      for (int i = 0; i < 4; i++) { vec2 q = p - uRip[i].xy; float d = length(q) + 1e-3, age = uRip[i].z, w = d - age * 2.6; float a = uRip[i].w * exp(-w * w * 9.) * exp(-age * 1.5); float cr = 1. / (1. + pow(fwidth(d) * 16., 2.)); nm += q / d * sin(w * 13.) * a * .8 * cr; crest += a * (.5 + .5 * cos(w * 13.)); }
      float wet = smoothstep(.32, .62, n1.z); float dist = length(cameraPosition - vW);
      vec2 uv = vR.xy / vR.w + nm * vec2(.045, .10) * (1. - uImm * .4);
      float lod = mix(2.6, .4, wet) + near * 2.4 + uImm * .8;
      vec3 rf = uMip > .5 ? textureLod(uRef, uv, lod).rgb * .65 + textureLod(uRef, uv, lod * .35).rgb * .35 * wet : texture2D(uRef, uv).rgb;
      float F = .10 + .9 * pow(1. - max(V.y, 0.), 4.); 
      vec3 c = rf * F * mix(.62, 1.05, wet);
      vec3 pool = mix(uAcc2, uAcc, .5 + .5 * n1.w); c += pool * exp(-d0 * d0 * mix(.26, .30, uImm)) * (.055 + uBass * .13 + uKick * .16) * (.5 + n2.x);
      c += uAcc * crest * (.18 + .5 * uBass);
      c += uGlow * .03 * exp(-d0 * .3) * (1. - .6 * uImm); c *= 1. - uImm * .55 * smoothstep(1.5, 3.4, d0);
      float sh = 1. - .8 * exp(-pow(abs(p.y + .02) * 5., 2.)) * smoothstep(1.7, .9, abs(p.x)) * uSh; c *= mix(sh, 1. - .7 * smoothstep(1.62, 1.4, d0), uImm);
      c *= mix(1., .45, near * (1. - uImm));
      float far = length(p - vec2(0., 1.)); gl_FragColor = vec4(c * (.25 + .75 * uLit), 1. - smoothstep(4., mix(11., 7.5, uImm), far));
    }` })); floor.rotation.x = -Math.PI / 2; floor.position.y = FLOOR; floor.renderOrder = -5; scene.add(floor);

  /* ---- lens and film ---- */
  const quadCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1), quadScene = new Scene(), quad = new Mesh(tri); quad.frustumCulled = false; quadScene.add(quad);
  const VS = 'varying vec2 vUv; void main(){ vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }';
  const pass = (u, f) => new ShaderMaterial({ uniforms: u, vertexShader: VS, fragmentShader: f, depthTest: false, depthWrite: false });
  const down = pass({ t: { value: null }, px: { value: new Vector2() }, first: { value: 0 } }, `varying vec2 vUv; uniform sampler2D t; uniform vec2 px; uniform float first; vec3 s(vec2 o){ return min(texture2D(t, vUv + o * px).rgb, vec3(40.)); }
    vec3 k(vec3 c){ return c / (1. + max(c.r, max(c.g, c.b)) * first); }
    void main(){ vec3 a = k(s(vec2(-1., -1.))) + k(s(vec2(1., -1.))) + k(s(vec2(-1., 1.))) + k(s(vec2(1., 1.))); vec3 b = k(s(vec2(-2., 0.))) + k(s(vec2(2., 0.))) + k(s(vec2(0., -2.))) + k(s(vec2(0., 2.))); vec3 c = a * .1875 + b * .0625; if (first > 0.) { float m = max(c.r, max(c.g, c.b)); c *= smoothstep(.32, .75, m) ; c /= max(.25, 1. - max(c.r, max(c.g, c.b)) * .75); } gl_FragColor = vec4(c, 1.); }`);
  const up = pass({ t: { value: null }, px: { value: new Vector2() }, a: { value: 1 } }, 'varying vec2 vUv; uniform sampler2D t; uniform vec2 px; uniform float a; void main(){ vec3 c = texture2D(t, vUv).rgb * .25; for (int i = 0; i < 4; i++) { float x = float(i) * 1.5708; vec2 o = vec2(cos(x), sin(x)); c += texture2D(t, vUv + o * px * 1.3).rgb * .125 + texture2D(t, vUv + vec2(o.x - o.y, o.x + o.y) * px).rgb * .0625; } gl_FragColor = vec4(c * a, 1.); }'); up.blending = AdditiveBlending; up.transparent = true;
  const streak = pass({ t: { value: null }, px: { value: new Vector2() } }, 'varying vec2 vUv; uniform sampler2D t; uniform vec2 px; void main(){ vec3 c = vec3(0.); float w = 0.; for (int i = -12; i <= 12; i++) { float k = exp(-abs(float(i)) * .2); c += max(texture2D(t, vUv + vec2(float(i) * 2.2 * px.x, 0.)).rgb - .35, 0.) * k; w += k; } gl_FragColor = vec4(c / w, 1.); }');
  const film = pass({ t: { value: null }, b: { value: null }, s: { value: null }, uTime: U.uTime, uAcc: U.uAcc, uScrim: { value: new Vector4(0.45, 0.25, 0, 0) }, uSide: { value: 0 }, uFlash: { value: 0 }, uVig: { value: 1 }, px: { value: new Vector2() }, uDim: { value: 0 } }, `varying vec2 vUv; uniform sampler2D t, b, s; uniform float uTime, uFlash, uVig, uSide, uDim; uniform vec4 uScrim; uniform vec3 uAcc; uniform vec2 px;
    vec3 tone(vec3 c){ float x = min(c.r, min(c.g, c.b)); float o = x < .08 ? x - 6.25 * x * x : .04; c -= o; float p = max(c.r, max(c.g, c.b)); if (p < .72) return c; float d = 1. - .72; float np = 1. - d * d / (p + d - .72); c *= np / p; float g = 1. - 1. / (.12 * (p - np) + 1.); return mix(c, vec3(np), g); }
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){ vec2 q = vUv - .5; float r2 = dot(q, q); vec2 ca = q * r2 * .010;
      vec3 c = vec3(texture2D(t, vUv + ca).r, texture2D(t, vUv).g, texture2D(t, vUv - ca).b);
      vec3 n = texture2D(t, vUv + vec2(px.x, 0.)).rgb + texture2D(t, vUv - vec2(px.x, 0.)).rgb + texture2D(t, vUv + vec2(0., px.y)).rgb + texture2D(t, vUv - vec2(0., px.y)).rgb; c = max(vec3(0.), c + clamp(c - n * .25, -.12, .12) * .55);
      c += texture2D(b, vUv).rgb * .115 + texture2D(s, vUv).rgb * mix(uAcc, vec3(1.), .3) * .42 + uAcc * uFlash;
      c *= mix(1., 1. - 1.35 * r2, uVig);
      c *= 1. - uScrim.z * smoothstep(uScrim.x, uScrim.y, vUv.y) * (1. - uSide); c *= 1. - .72 * uSide * smoothstep(.37, .53, vUv.x);
      c *= 1. - uDim;
      c = tone(max(vec3(0.), c * 1.16 - .006)); c = mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1. / 2.4)) - .055, step(.0031308, c));
      c += (h(gl_FragCoord.xy + fract(uTime) * 91.) - .5) * .022; gl_FragColor = vec4(c, 1.); }`);
  const draw = (m, target) => { quad.material = m; renderer.setRenderTarget(target); renderer.render(quadScene, quadCam); };

  /* ---- size and quality ---- */
  const TIERS = { smooth: { pr: 1.15, ms: 0, ref: 0.22 }, balanced: { pr: 1.6, ms: 4, ref: 0.4 }, full: { pr: 2.6, ms: 4, ref: 0.6 } }, STEPS = [0.9, 1.1, 1.35, 1.6, 1.85, 2.1, 2.4];
  let tier = 'auto', step = 4, W = 1, H = 1, dpr = 1, main = null, mips = [], stk = null, sizeDue = false;
  const rtOpt = { type: HalfFloatType, depthBuffer: false, stencilBuffer: false, magFilter: LinearFilter, minFilter: LinearFilter };
  const conf = () => (tier === 'auto' ? { pr: STEPS[step], ms: step > 0 ? 4 : 0, ref: step > 3 ? 0.5 : step > 1 ? 0.36 : 0.22 } : TIERS[tier]);
  function allocate() {
    sizeDue = false; const c = conf(), pr = Math.min(c.pr, Math.max(1, dpr)), w = Math.max(2, Math.round(W * pr)), h = Math.max(2, Math.round(H * pr));
    const out = Math.min(dpr, 2.5), cw = Math.round(W * out), ch = Math.round(H * out);
    if (canvas.width !== cw || canvas.height !== ch) { renderer.setPixelRatio(1); renderer.setSize(cw, ch, false); }
    if (main) main.dispose(); main = new WebGLRenderTarget(w, h, { ...rtOpt, depthBuffer: true, samples: c.ms });
    for (const m of mips) m.dispose(); mips = []; let bw = w >> 1, bh = h >> 1; if (w * h > 1.6e6) { bw = w >> 2; bh = h >> 2; }
    for (let i = 0; i < 6 && Math.min(bw, bh) > 6; i++, bw >>= 1, bh >>= 1) mips.push(new WebGLRenderTarget(bw, bh, rtOpt));
    if (stk) stk.dispose(); stk = new WebGLRenderTarget(Math.max(8, mips[1].width), Math.max(8, mips[1].height), rtOpt);
    if (refl.rt) refl.rt.dispose(); refl.rt = new WebGLRenderTarget(Math.max(64, Math.round(w * c.ref)), Math.max(64, Math.round(h * c.ref)), { type: HalfFloatType, depthBuffer: true, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter });
    Fl.uRef.value = refl.rt.texture; U.uRes.value.set(w, h);
  }
  function resize(w, h, ratio) { if (w === W && h === H && ratio === dpr && main) return; W = w; H = h; dpr = ratio; sizeDue = true; }

  /* ---- direction: poses, anchors, moods ---- */
  const S = { song: false, enter: 1, exit: 0, kind: 0, drag: 0, dragW: 0, slide: 0, playing: false, mode: 'intro', k: { imm: 0, dig: 0, sheet: 0, intro: 1 }, spin: 0, armA: 0.846, shake: 0 };
  const A = { x: 200, y: 200, k: 120 }, AW = { x: 200, y: 200, k: 120 }; let anchored = false, side = 0, sideW = 0;
  const T0 = new Vector3(-0.36, 0, 0), T1 = new Vector3(0, FLOOR + 0.3, 0), look = new Vector3(), qA = new Quaternion(), qB = new Quaternion(), eu = new Euler(), v1 = new Vector3(), v2 = new Vector3();
  let time = 0, slow = 0, lastKick = -9, rip = 0, lx = 0, ly = 0, px = 0, py = 0;
  const ripple = (x, z, a) => { const r = Fl.uRip.value[rip++ % 4]; r.set(x, z, 0, a); };
  function setPalette(a, b, g) { want.acc.set(a); want.acc2.set(b); want.glow.set(g); envStale = true; }
  let ticket = 0;
  const api = {
    log, renderer, S,
    resize,
    anchor(x, y, k, landscape) { AW.x = x; AW.y = y; AW.k = Math.max(20, k); sideW = landscape ? 1 : 0; if (!anchored) { Object.assign(A, AW); side = sideW; anchored = true; } },
    scrim(y0, y1, s) { film.uniforms.uScrim.value.set(1 - y0 / H, 1 - y1 / H, s, 0); },
    palette: setPalette,
    warm(url) { artTex(url); },
    song(t) { // {art, wave, hs, he, p}
      const me = ++ticket; S.song = true; S.enter = 0; S.exit = 0; S.drag = S.dragW = 0; S.slide = 0; Dis.uDis.value = Rec.uDisR.value = Dis.uGold.value = 0;
      U.uHs.value = t.hs; U.uHe.value = t.he; setWave(t.wave); oddsWant = t.p; oddsNow = 0; drawBadge(Math.round(t.p * 100));
      jacket.visible = false; artTex(t.art).then((x) => { if (me !== ticket) return; x = x || house; U.uArtB.value = U.uArt.value; U.uArt.value = x; U.uMix.value = 0; faceMat.map = faceMat.emissiveMap = x; Rec.uLabel.value = x; jacket.visible = true; });
    },
    cover(url) { artTex(url).then((x) => { if (!x || S.song) return; U.uArtB.value = U.uArt.value; U.uArt.value = x; U.uMix.value = 0; faceMat.map = faceMat.emissiveMap = x; Rec.uLabel.value = x; }); },
    hook(hs, he) { U.uHs.value = hs; U.uHe.value = he; },
    empty() { S.song = false; },
    vote(liked) {
      S.exit = 1e-4; S.kind = liked ? 1 : -1;
      if (still) return;
      if (liked) { Burst.uB.value = 0; Burst.uFrom.value.set(lerp(-0.1, 0, S.k.imm), lerp(0, FLOOR + 0.5, S.k.imm), 0.2); sparks.visible = shards.visible = true; flash.intensity = 26; flash.color.copy(want.acc); film.uniforms.uFlash.value = 0.12; S.shake = 1; ripple(0, 0, 2.4); }
      else { Emb.uB.value = 0; embers.visible = true; S.shake = 0.4; }
    },
    drag(d) { S.dragW = d; },
    mode(m) { S.mode = m; },
    start() { S.k.intro = 1; film.uniforms.uFlash.value = 0.3; ripple(0, 0, 2); S.shake = 0.6; },
    covers, tilt(x, y) { px = x; py = y; },
    setTier(q) { if (q !== tier) { tier = q; if (q === 'auto') step = 4; sizeDue = true; gov.reset(); } },
    getTier: () => tier, info: () => ({ tier, step, w: main && main.width, h: main && main.height, ms: gov.ms, tris: renderer.info.render.triangles, calls: renderer.info.render.calls, log }),
    frame, fonts() { badgePct = -1; drawBadge(Math.round(oddsWant * 100)); },
    async ready() { bakeEnv(); try { await renderer.compileAsync(scene, cam); } catch {} },
  };

  /* keeps it smooth: watches real frame times and trades sharpness for speed, never the other way in a hurry */
  const gov = { t: [], ms: 16, last: 0, calm: 0, floorStep: 0, reset() { this.t.length = 0; this.calm = 0; this.floorStep = 0; },
    tick(now) {
      const d = now - this.last; this.last = now; if (d > 200 || d < 2) return; this.t.push(d); if (this.t.length < 45) return;
      const s = this.t.slice().sort((a, b) => a - b), med = s[22], bad = s[38]; this.ms = med; this.t.length = 0; if (tier !== 'auto') return;
      if (med > 21 || bad > 30) { if (this.capped) return; this.calm = 0; if (step > 0) { this.tried = (this.tried || 0) + 1; this.before = this.before || med; step--; sizeDue = true; if (this.tried >= 4 && med > this.before * 0.93) { this.capped = true; step = 3; } } } // Low Power Mode holds every page at 30: dropping quality can't help, so give it back
      else { this.tried = 0; this.before = 0; if (med < 17.5 && bad < 20 && ++this.calm > 9 && step < STEPS.length - 1 && STEPS[step] < dpr && !this.floorStep) { step++; sizeDue = true; this.calm = 0; this.floorStep = 1; } }
    } };

  function levels(a, dt) {
    const sp = U.uSpec.value; let bass = 0, mid = 0;
    for (let i = 0; i < 32; i++) {
      let v = 0; if (a.freq && a.playing) { const lo = Math.floor(1.6 * Math.pow(150, i / 32)), hi = Math.max(lo + 1, Math.floor(1.6 * Math.pow(150, (i + 1) / 32))); let s = 0; for (let b = lo; b < hi; b++) s += a.freq[b]; v = clamp((s / (hi - lo) / 255 - 0.34) / 0.6, 0, 1) * (1 + i / 60); v = Math.pow(v, 1.5); }
      else if (a.playing) v = 0.3 + 0.25 * Math.sin(time * 6 + i * 0.7);
      else v = 0.045 + 0.04 * Math.sin(time * 1.4 + i * 0.45);
      sp[i] = v > sp[i] ? lerp(sp[i], v, 0.65) : sp[i] + (v - sp[i]) * Math.min(1, dt * 7); if (i < 6) bass += sp[i] / 6; else if (i < 20) mid += sp[i] / 14;
    }
    U.uBass.value = bass; U.uMid.value = mid; slow = damp(slow, bass, 2.2, dt);
    const hit = a.playing && !still && bass > slow + 0.075 && bass > 0.2 && time - lastKick > 0.24;
    if (hit) { lastKick = time; U.uKick.value = Math.min(1, 0.35 + (bass - slow) * 3); ripple(S.k.imm > 0.5 ? 0 : 0.1, 0, 0.35 + bass * 0.9); }
    U.uKick.value *= Math.exp(-dt * 7);
  }

  function pose(dt, a) {
    const k = S.k, imm = smooth(k.imm), en = S.enter, t = time;
    S.enter = Math.min(1, S.enter + dt / 0.95); if (S.exit > 0) S.exit += dt / 0.62; const ex = clamp(S.exit, 0, 1.6), x2 = ex * ex;
    S.drag = damp(S.drag, S.dragW, 22, dt); S.slide = damp(S.slide, (S.playing || S.mode === 'intro') && S.enter > 0.45 ? 1 : 0, 4.2, dt);
    const dr = S.drag, sway = still ? 0 : 1, e1 = back(en), far = 1 - ease(en), kp = S.kind > 0 ? 1 : 0, ts = S.kind < 0 ? 1 : 0;
    const on = S.song || (S.mode === 'intro' || k.intro > 0.02);
    sleeve.visible = on && k.imm < 0.98 && !(ts && ex > 1.05) && !(kp && ex > 1.25); record.visible = (on || k.imm > 0.4) && !(ts && ex > 1.05) && !(kp && ex > 1.25);
    // sleeve
    sleeve.position.set(-0.36 + dr * 2.2 + kp * x2 * 4.6 - imm * imm * 6 + ts * -0.25 * ex, Math.sin(t * 0.9) * 0.022 * sway - far * 0.9 + kp * (ex * 0.35 + x2 * 0.9) - Math.abs(dr) * 0.08, -far * 9 + kp * ex * 1.1 - ts * ex * 0.7);
    sleeve.rotation.set(-0.03 + Math.sin(t * 0.63) * 0.035 * sway - ly * 0.12 + ts * ex * -0.25, 0.17 + Math.sin(t * 0.47) * 0.10 * sway + lx * 0.22 - dr * 0.7 + (1 - e1) * 3.6 + kp * ex * -1.9, -dr * 0.22 + kp * ex * -0.35);
    const pop = 1 + U.uKick.value * 0.018 + (S.exit > 0 && ex < 0.25 ? Math.sin((ex / 0.25) * Math.PI) * 0.05 : 0); sleeve.scale.setScalar(pop);
    Dis.uDis.value = ts ? smooth(ex) : 0; Dis.uGold.value = kp ? Math.sin(clamp(ex, 0, 1) * Math.PI) * 0.75 : 0;
    badge.scale.setScalar(Math.max(0.001, back((en - 0.45) / 0.4) * (1 - k.intro) * (S.song ? 1 : 0) * (1 - clamp(ts * ex * 3, 0, 1)))); badge.rotation.y = -sleeve.rotation.y * 0.6 + Math.sin(t * 0.8) * 0.12 * sway; badge.scale.multiplyScalar(1 + U.uKick.value * 0.05);
    // record: standing behind the sleeve, or lying on the turntable
    const sl = S.slide; v1.set(lerp(0.12, 0.92, sl), 0.0, -0.07).multiplyScalar(pop).applyEuler(sleeve.rotation).add(sleeve.position); eu.set(sleeve.rotation.x, sleeve.rotation.y * 0.9, sleeve.rotation.z); qA.setFromEuler(eu);
    const thr = kp ? x2 : ts ? -x2 : 0; v2.set(dr * 1.7 + thr * 4, FLOOR + 0.294 + (1 - ease(en)) * 1.7 * imm + Math.abs(dr) * 0.35 + Math.abs(thr) * 1.2, 0); eu.set(-Math.PI / 2, 0, 0); qB.setFromEuler(eu); eu.set(0, 0, -(dr * 0.5 + thr * 0.9)); qB.premultiply(new Quaternion().setFromEuler(eu));
    record.position.lerpVectors(v1, v2, imm); record.position.y += Math.sin(imm * Math.PI) * 0.7; record.quaternion.slerpQuaternions(qA, qB, imm);
    const rpm = (S.playing ? 1 : 0) * 3.49 + (k.dig > 0.5 && k.imm > 0.5 ? 3.49 : 0) + k.intro * 0.55; S.vel = damp(S.vel || 0, rpm, 3, dt); S.spin -= S.vel * dt * (still ? 0.25 : 1); disc.rotation.z = S.spin;
    Rec.uPic.value = smooth(clamp((k.imm - 0.2) / 0.6, 0, 1)) * (S.song ? 1 : 0); Rec.uShade.value = 1 - imm; Rec.uEdge.value = sleeve.position.x + Math.cos(sleeve.rotation.y); Rec.uDisR.value = ts ? smooth(ex) : 0; rimMesh.visible = !(ts && ex > 0.12); Fl.uSh.value = on ? 1 - far : 0;
    // turntable
    table.visible = k.imm > 0.01; table.position.set(0, FLOOR - (1 - ease(k.imm)) * 0.6, 0);
    const onRec = S.playing && en > 0.6 ? 1 : 0, r = lerp(0.86, 0.42, clamp(a.pos || 0, 0, 1)), th = onRec ? Math.acos(clamp((1.392 + 1.662 - r * r) / 3.042, -1, 1)) : 0.9; S.armA = damp(S.armA, th, 5, dt); armG.rotation.y = 3.643 + S.armA + (onRec && !still ? Math.sin(t * 11) * 0.0012 : 0); armG.rotation.z = damp(armG.rotation.z, onRec ? 0 : 0.05, 5, dt);
    // odds climb to their number
    oddsNow = damp(oddsNow, S.enter > 0.5 ? oddsWant : 0, 5, dt); gauge.material.uniforms.uP.value = oddsNow;
  }

  function camera(dt) {
    const k = S.k, imm = smooth(k.imm), sway = still ? 0 : 1, q = 6;
    A.x = damp(A.x, AW.x, q, dt); A.y = damp(A.y, AW.y, q, dt); A.k = damp(A.k, AW.k, q, dt); side = damp(side, sideW, 8, dt);
    lx = damp(lx, px, 4, dt); ly = damp(ly, py, 4, dt); S.shake *= Math.exp(-dt * 5);
    const el = lerp(0.075 + k.intro * 0.05 + ly * 0.05, 0.80 + ly * 0.12, imm) + Math.sin(time * 0.31) * 0.014 * sway, az = lerp(Math.sin(time * 0.23) * 0.055 + lx * 0.10 - k.intro * 0.10, Math.sin(time * 0.11) * 0.42 + lx * 0.25, imm) * (still ? 0 : 1);
    look.lerpVectors(T0, T1, imm); const fov = 34, d = (H / A.k) / (2 * Math.tan((fov * Math.PI) / 360)) * (1 - U.uKick.value * 0.012 - S.shake * 0.03 + k.dig * 0.0);
    cam.position.set(look.x + d * Math.cos(el) * Math.sin(az), look.y + d * Math.sin(el), look.z + d * Math.cos(el) * Math.cos(az)); cam.up.set(Math.sin(S.shake * 9 + time * 30) * S.shake * 0.01, 1, 0); cam.lookAt(look);
    cam.fov = fov; cam.aspect = W / H; cam.near = Math.max(0.1, d * 0.05); cam.far = 90; cam.setViewOffset(W, H, W / 2 - A.x, H / 2 - A.y, W, H); cam.updateMatrixWorld();
    U.uPx.value = (main.height / 2) / Math.tan((fov * Math.PI) / 360); U.uHero.value.set(A.x / W, 1 - A.y / H, (A.k * 1.55) / H);
    // the same view from under the floor
    v1.copy(cam.position); v1.y = 2 * FLOOR - v1.y; rcam.position.copy(v1); v2.copy(look); v2.y = 2 * FLOOR - v2.y; rcam.up.set(cam.up.x, -1, 0); rcam.lookAt(v2); rcam.updateMatrixWorld(); rcam.projectionMatrix.copy(cam.projectionMatrix); rcam.projectionMatrix.elements[8] *= -1; rcam.projectionMatrixInverse.copy(rcam.projectionMatrix).invert();
    Fl.uTM.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(rcam.projectionMatrix).multiply(rcam.matrixWorldInverse);
  }

  let last = 0, lost = false;
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; opt.onlost && opt.onlost(); });
  canvas.addEventListener('webglcontextrestored', () => { lost = false; sizeDue = true; envStale = true; opt.onback && opt.onback(); });
  function frame(now, a) {
    if (lost || W < 2) return;
    const dt = clamp((now - last) / 1000, 0.001, 0.05); last = now; gov.tick(now); time += dt; U.uTime.value = time % 1000;
    S.playing = !!a.playing; U.uPlay.value = damp(U.uPlay.value, a.playing ? 1 : 0, 8, dt); U.uPos.value = S.mode === 'intro' ? 0.3 + 0.42 * (0.5 + 0.5 * Math.sin(time * 0.5)) : a.pos || 0;
    const k = S.k, m = S.mode; k.imm = clamp(k.imm + (a.immersive ? dt : -dt) / 0.85, 0, 1); if (still) k.imm = a.immersive ? 1 : 0;
    k.dig = damp(k.dig, m === 'dig' ? 1 : 0, 5, dt); k.sheet = damp(k.sheet, m === 'sheet' ? 1 : 0, 6, dt); k.intro = damp(k.intro, m === 'intro' ? 1 : 0, 4, dt);
    const c = 1 - Math.exp(-dt * 3.4); U.uAcc.value.lerp(want.acc, c); U.uAcc2.value.lerp(want.acc2, c); U.uGlow.value.lerp(want.glow, c); U.uMix.value = Math.min(1, U.uMix.value + dt / 1.1); U.uImm.value = smooth(k.imm);
    U.uLit.value = damp(U.uLit.value, m === 'intro' ? 0.95 : 1, 2.6, dt); rim.color.copy(U.uAcc.value); rim.intensity = 4.5 * U.uLit.value * (1 + U.uKick.value); key.intensity = 1.7 * U.uLit.value; flash.intensity *= Math.exp(-dt * 6); film.uniforms.uFlash.value *= Math.exp(-dt * 7);
    if (sizeDue || !main) allocate();
    levels(a, dt); camera(dt); pose(dt, a);
    for (const r of Fl.uRip.value) r.z += dt;
    Burst.uB.value += dt; if (Burst.uB.value > 2.2) sparks.visible = shards.visible = false; Emb.uB.value += dt; if (Emb.uB.value > 2) embers.visible = false; else if (Emb.uB.value < 0.1) Emb.uM.value.copy(sleeve.matrixWorld);
    Cloud.uShow.value = Math.max(k.dig, k.intro * 1.05, k.sheet * 0.5); Cloud.uHero.value = k.intro; cloud.visible = Cloud.uShow.value > 0.01; Cloud.uFly.value += dt * (k.dig * 9 + 0.35) * (still ? 0.1 : 1);
    cols.material.uniforms.uShow.value = 1 - k.dig * 0.6; for (const b of beams) { const u = b.userData; b.rotation.z = u.t + Math.sin(time * (0.21 + u.i * 0.07) + u.i * 2) * 0.17 * (still ? 0 : 1); b.material.uniforms.uShow.value = 1 - 0.4 * U.uImm.value; }
    film.uniforms.uSide.value = side; film.uniforms.uDim.value = k.sheet * 0.55;
    if (atlasDirty && now - atlasAt > 300) { atlasDirty = false; atlasAt = now; atex.needsUpdate = true; }
    if (envStale) bakeEnv();
    renderer.info.reset();
    // 1 the reflection, 2 the scene, 3 the glow, 4 the film
    floor.visible = false; const dv = dust.visible; dust.visible = false; renderer.setRenderTarget(refl.rt); renderer.setClearColor(0x000000, 1); renderer.clear(); renderer.render(scene, rcam); floor.visible = true; dust.visible = dv;
    renderer.setRenderTarget(main); renderer.clear(); renderer.render(scene, cam);
    let src = main; mips.forEach((mm, i) => { down.uniforms.t.value = src.texture; down.uniforms.px.value.set(1 / src.width, 1 / src.height); down.uniforms.first.value = i ? 0 : 1; draw(down, mm); src = mm; });
    streak.uniforms.t.value = mips[1].texture; streak.uniforms.px.value.set(1 / mips[1].width, 1 / mips[1].height); draw(streak, stk);
    for (let i = mips.length - 1; i > 0; i--) { up.uniforms.t.value = mips[i].texture; up.uniforms.px.value.set(1 / mips[i].width, 1 / mips[i].height); up.uniforms.a.value = 1; draw(up, mips[i - 1]); }
    film.uniforms.t.value = main.texture; film.uniforms.b.value = mips[0].texture; film.uniforms.s.value = stk.texture; film.uniforms.px.value.set(1 / main.width, 1 / main.height); draw(film, null);
  }
  return api;
}
