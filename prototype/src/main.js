import * as THREE from 'three';
import { createVoiceControls } from './voice.js';

const $ = (id) => document.getElementById(id);
const viewport = $('viewport');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const settings = { float: 60, scatter: 0, depth: 100, paused: false, rotate: true };
const voice = createVoiceControls();
let renderer, scene, camera, points, material, count = 0;
let time = 0, last = 0, dragging = false, previousX = 0, previousY = 0;
let yaw = 0, pitch = 0, zoom = 4.4, manualPose = null;
let nextBlink = 2.8, blinkStart = -10, blink = 0;
// Particle colour. Additive blending adds up overlapping points, so the palettes keep the non-dominant
// channels low: dense areas saturate towards the colour instead of towards white.
const TINTS = {
  blue: { dark: [.10, .28, .85], bright: [.30, .60, 1.0] },
  green: { dark: [.06, .58, .28], bright: [.32, 1.0, .52] },
  cyan: { dark: [.13, .67, .82], bright: [.62, .97, 1.0] }
};
let tint = 'blue';
try { tint = localStorage.getItem('aria-tint') || 'blue'; } catch { /* storage can be blocked */ }
if (!TINTS[tint]) tint = 'blue';
function applyTint(name) {
  if (!TINTS[name]) return;
  tint = name;
  try { localStorage.setItem('aria-tint', name); } catch { /* storage can be blocked */ }
  if (!material) return;
  material.uniforms.uTintDark.value.set(...TINTS[name].dark);
  material.uniforms.uTintBright.value.set(...TINTS[name].bright);
}
const expression = { name: 'auto', smile: 0, left: 0, right: 0, eyes: 0 };
const target = { yaw: 0, pitch: 0 };

async function closedEyeTones(positions, attributes) {
  const photo = new Image(); photo.src = new URL('../reference/ojos.webp', import.meta.url).href; await photo.decode();
  const canvas = document.createElement('canvas'); canvas.width = Math.floor(photo.width/3); canvas.height = Math.floor(photo.height/2);
  const ctx = canvas.getContext('2d', { willReadFrequently:true });
  ctx.drawImage(photo,photo.width*2/3,0,photo.width/3,photo.height/2,0,0,canvas.width,canvas.height);
  const pixels = ctx.getImageData(0,0,canvas.width,canvas.height).data;
  const lum = (x,y) => { const i=(Math.max(0,Math.min(canvas.height-1,Math.round(y)))*canvas.width+Math.max(0,Math.min(canvas.width-1,Math.round(x))))*4; return (pixels[i]*.2126+pixels[i+1]*.7152+pixels[i+2]*.0722)/255; };
  const closed = new Float32Array(positions.length/3);
  for(let i=0;i<closed.length;i++) {
    const px=positions[i*3]*330+395, py=358-positions[i*3+1]*330;
    const x=(px-395)/1.80+250, y=(py-358.5)/1.80+211;
    const value=lum(x,y), blur=(lum(x-5,y)+lum(x+5,y)+lum(x,y-5)+lum(x,y+5))/4;
    closed[i]=Math.pow(Math.max(0,Math.min(1,value+1.1*(value-blur))),1.2);
  }
  return closed;
}

// The cloud is baked from the frontal + profile photo pair by tools/build_head.py:
// row cross-sections from both silhouettes, plus nose / lip / chin relief, per-point
// normals and mouth-rig weights. Facial contours are calibrated to the reference.
async function makeCloud() {
  const [meta, positions, attributes, viewTones] = await Promise.all([
    fetch('/head_meta.json').then((r) => r.json()),
    fetch('/head_pos.bin').then((r) => r.arrayBuffer()),
    fetch('/head_attr.bin').then((r) => r.arrayBuffer()),
    fetch('/head_views.bin').then((r) => r.arrayBuffer())
  ]);
  count = meta.count;
  const geometry = new THREE.BufferGeometry();
  const positionData = new Float32Array(positions);
  geometry.setAttribute('position', new THREE.BufferAttribute(positionData, 3));
  geometry.setAttribute('aViews', new THREE.BufferAttribute(new Uint8Array(viewTones), 4, true));
  geometry.setAttribute('aClosedTone',new THREE.BufferAttribute(await closedEyeTones(positionData,new Uint8Array(attributes)),1));
  // 12 bytes per point: normal(3) tone seed size upper jaw corner freedom kind aux
  const packed = new THREE.InterleavedBuffer(new Uint8Array(attributes), 12);
  const bytes = (name, offset, size = 1) => geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(packed, size, offset, true));
  bytes('aNrm', 0, 3); bytes('aTone', 3); bytes('aSeed', 4); bytes('aSize', 5); bytes('aUpper', 6);
  bytes('aJaw', 7); bytes('aCorner', 8); bytes('aFreedom', 9); bytes('aKind', 10); bytes('aAux', 11);
  const { mouth, jawHinge } = meta;
  material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: {
      uViewAngle: { value: 0 }, uTime: { value: 0 }, uFloat: { value: .35 }, uScatter: { value: 1.4 }, uDepth: { value: 1 },
      uPixel: { value: Math.min(devicePixelRatio, 2) }, uScale: { value: 1 }, uTwinkle: { value: reducedMotion ? 0 : 1 },
      uOpen: { value: 0 }, uWide: { value: 0 }, uRound: { value: 0 }, uTeeth: { value: 0 },
      uMouthY: { value: mouth.centreY }, uLipZ: { value: mouth.lipZ }, uInner: { value: mouth.innerHalfWidth },
      uHingeY: { value: jawHinge.y },
      uTintDark: { value: new THREE.Color(...TINTS[tint].dark) }, uTintBright: { value: new THREE.Color(...TINTS[tint].bright) },
      uBlink: { value: 0 }, uBrowL: { value: 0 }, uBrowR: { value: 0 }, uSmile: { value: 0 }, uEyeWide: { value: 0 }
    },
    vertexShader: `
      attribute vec4 aViews; uniform float uViewAngle;
      attribute vec3 aNrm; attribute float aTone; attribute float aSeed; attribute float aSize; attribute float aUpper;
      attribute float aJaw; attribute float aCorner; attribute float aFreedom; attribute float aKind; attribute float aAux; attribute float aClosedTone;
      uniform float uTime; uniform float uFloat; uniform float uScatter; uniform float uDepth; uniform float uPixel; uniform float uScale;
      uniform float uOpen; uniform float uWide; uniform float uRound; uniform float uTeeth;
      uniform float uMouthY; uniform float uLipZ; uniform float uInner; uniform float uHingeY;
      uniform float uBlink; uniform float uBrowL; uniform float uBrowR; uniform float uSmile; uniform float uEyeWide;
      varying float vTone; varying float vSeed; varying float vFreedom;
      vec2 jaw(vec2 rel, float angle){ float c = cos(angle), s = sin(angle); return vec2(rel.x * c - rel.y * s, rel.x * s + rel.y * c); }
      void main(){
        vec3 p = position; p.z *= uDepth;
        vec3 n = normalize(vec3(aNrm.xy * 255. - 128., (aNrm.z * 255. - 128.) / uDepth));
        float angle = uOpen * .085;
        float vis = 1.; float viewAngle=abs(uViewAngle);
        // One texture for every angle. aTone already takes each point from the frontal or the profile photo
        // according to its own normal; crossfading three different photos by yaw moved eyes and mouth ("three faces").
        float surfaceTone = aTone;
        if (aKind > .5) {
          // Mouth interior: spans the live gap between upper and lower lip edges.
          vec2 lower = jaw(vec2(uMouthY - uHingeY, uLipZ * uDepth), angle);
          float yUpper = uMouthY + uOpen * .006, yLower = uHingeY + lower.x;
          float shrink = max(.3, 1. - uOpen * .04 - uRound * .25 + uWide * .075);
          float across = aAux * 2. - 1.;
          p.x = across * uInner * shrink;
          float lens = sqrt(max(0.,1.-across*across));
          p.y = mix(yUpper, mix(yUpper,yLower,lens), aUpper);
          p.z = lower.y - .06 * uDepth;
          vis = smoothstep(.004, .03, yUpper - yLower);
          // Upper (and a little lower) teeth show for E / I and for S / Z hiss, hidden in rounded sounds.
          float band = (1. - smoothstep(.18, .32, aUpper)) + .6 * smoothstep(.78, .9, aUpper);
          vis *= (1. + band * uTeeth * .5) * (1. - band * .8 * uRound);
        } else {
          vec2 rel = vec2(p.y - uHingeY, p.z);
          p.yz += aJaw * (vec2(uHingeY, 0.) + jaw(rel, angle) - vec2(p.y, p.z));
          float lowerLip = aJaw * (1. - smoothstep(.03, .12, uMouthY - p.y));
          p.y += aUpper * uOpen * .006;
          // Proportions measured on the vowel sheet: E is ~10 % wider than rest, O / U under half as wide, A unchanged.
          float seam = uMouthY + .009;
          float nearCorner = exp(-pow((abs(position.x)-.185)/.065,2.)-pow((position.y-seam)/.055,2.));
          // Corners stay attached; opening smoothly falls to zero at the corners.
          p.yz = mix(p.yz, vec2(position.y,position.z*uDepth), nearCorner*.78);
          float lipBand = exp(-pow((position.y-uMouthY)/.065,2.));
          p.x *= 1. + aCorner * (uWide * .075 - uRound * .25);
          p.y += nearCorner * uSmile * .021 + aCorner*uWide*.004;
          p.z += (aUpper + lowerLip) * uRound * .024;
          float frontGate = smoothstep(.42,.66,position.z)*(1.-step(.1,aKind));
          float eyeX = abs(position.x)-.235;
          float eyeRegion = exp(-pow(eyeX/.10,4.)-pow(position.y/.052,4.))*frontGate;
          // Closed-eye appearance is sampled from the supplied reference sheet.
          // Preserve lid surface area instead of collapsing every point into a line.
          surfaceTone = mix(surfaceTone,aClosedTone,uBlink*eyeRegion);
          p.y -= uBlink*.007*exp(-pow(eyeX/.10,4.)-pow((position.y-.04)/.03,2.))*frontGate;
          p.y += position.y*uEyeWide*.2*eyeRegion;
          float brow = exp(-pow(eyeX/.14,4.)-pow((position.y-.096)/.044,2.))*frontGate;
          p.y += brow*(position.x<0.?uBrowL:uBrowR);
          float cheek = exp(-pow((abs(position.x)-.31)/.11,2.)-pow((position.y+.22)/.14,2.))*frontGate;
          p.y += (uSmile*.018+uWide*.006-uOpen*.004)*cheek;
          p.z += (uSmile*.007+uWide*.004)*cheek;
          float upperFace = exp(-pow(position.x/.17,4.)-pow((position.y-uMouthY-.085)/.09,2.))*frontGate;
          p.y -= uOpen*.007*upperFace;
        }
        float t = uTime * .6;
        vec3 drift = vec3(sin(t + aSeed * 6.28 + p.y * 3.), cos(t * .8 + aSeed * 10.7 + p.x * 2.), sin(t * .65 + aSeed * 14.4));
        p += drift * uFloat * (.0015 + aFreedom * aFreedom * aFreedom * .06);
        vec3 disperse = vec3(sin(aSeed * 19.5), cos(aSeed * 10.7), sin(aSeed * 17.));
        p += disperse * uScatter * (1. + aFreedom) * .9 + drift * uScatter * .15;
        vec4 mv = modelViewMatrix * vec4(p, 1.);
        gl_Position = projectionMatrix * mv;
        vec3 nv = normalize(normalMatrix * n);
        float lambert = max(dot(nv, normalize(vec3(-.35, .55, .75))), 0.);
        float rim = pow(1. - abs(nv.z), 3.);
        float facing = smoothstep(-.05, .4, nv.z);
        // The reference already contains facial shading; strong relighting changes identity.
        float light = (.78 + .18 * lambert + .04 * rim) * facing;
        if (aKind > .5) light = .55;
        gl_PointSize = clamp((.45 + aSize * 1.9) * 1.25 * uPixel * uScale, .85, 4.);
        vTone = surfaceTone * light * vis * (1. - min(uScatter, 1.) * .32);
        vSeed = aSeed;
        vFreedom = aFreedom;
      }`,
    fragmentShader: `
      varying float vTone; varying float vSeed; varying float vFreedom;
      uniform float uTime; uniform float uTwinkle; uniform vec3 uTintDark; uniform vec3 uTintBright;
      void main(){
        float d = length(gl_PointCoord - .5) * 2.;
        if(d > 1.) discard;
        float core = exp(-d * d * 3.3);
        vec3 cyan = mix(uTintDark, uTintBright, clamp(vTone, 0., 1.));
        float pulse = pow(max(0., sin(uTime * (.55 + fract(vSeed * 7.3) * .8) + vSeed * 80.)), 18.);
        float twinkle = mix(1., mix(.95+pulse*.35,.6+pulse*1.8,vFreedom), uTwinkle);
        gl_FragColor = vec4(cyan * 1.05, core * vTone * .8 * twinkle);
      }`
  });
  points = new THREE.Points(geometry, material);
  points.position.y = .1;
  scene.add(points);
}

function resize() {
  const { width, height } = viewport.getBoundingClientRect();
  renderer.setSize(width, height);
  const aspect = width / height;
  const halfHeight = zoom * Math.tan(THREE.MathUtils.degToRad(21)) * Math.max(1, .95 / aspect);
  camera.left = -halfHeight * aspect; camera.right = halfHeight * aspect;
  camera.top = halfHeight; camera.bottom = -halfHeight;
  camera.updateProjectionMatrix();
  // Keep the whole portrait in view even on a narrow phone screen.
  camera.position.z = 6;
  if (material) material.uniforms.uScale.value = Math.min(width, height) / 650;
}
function animate(now) {
  requestAnimationFrame(animate);
  const delta = last ? Math.min((now - last) / 1000, .05) : 0;
  last = now;
  if (!settings.paused) time += delta;
  if (points) {
    const speech = voice.tick();
    if (!settings.paused) {
      const pose = manualPose || speech;
      material.uniforms.uOpen.value = pose.open; material.uniforms.uWide.value = pose.wide; material.uniforms.uRound.value = pose.round; material.uniforms.uTeeth.value = pose.teeth ?? 0;
      if (time >= nextBlink) { blinkStart = time; nextBlink = time + 3.2 + Math.random()*3.4; }
      const elapsed = time-blinkStart;
      blink = elapsed<.065 ? Math.max(0,elapsed/.065) : elapsed<.10 ? 1 : elapsed<.24 ? 1-(elapsed-.10)/.14 : 0;
      const speaking = voice.state.mode==='playing', listening = voice.state.mode==='recording';
      const poses = { neutral:[0,0,0,0], smile:[.7,.005,.005,0], curious:[.12,.035,-.008,.1], surprised:[0,.04,.04,.7] };
      const desired = expression.name==='auto' ? [speaking?.25:.10,listening?.016:0,speaking?Math.max(0,Math.sin(time*.85))*.012:0,listening?.12:0] : poses[expression.name] || poses.neutral;
      for (const [i,key] of ['smile','left','right','eyes'].entries()) expression[key]+=(desired[i]-expression[key])*.06;
      material.uniforms.uBlink.value = manualPose?.blink ?? blink;
      material.uniforms.uBrowL.value = manualPose?.browL ?? expression.left;
      material.uniforms.uBrowR.value = manualPose?.browR ?? expression.right;
      material.uniforms.uSmile.value = manualPose?.smile ?? expression.smile;
      material.uniforms.uEyeWide.value = expression.eyes;
    }
    material.uniforms.uTime.value = time;
    material.uniforms.uViewAngle.value = points.rotation.y;
    // Pause freezes the simulation, including interpolation and automatic turn.
    if (!settings.paused || dragging) {
      const turn = settings.rotate ? Math.sin(time * .25) * .10 : 0;
      yaw += (target.yaw + turn - yaw) * .055;
      pitch += (target.pitch - pitch) * .055;
      points.rotation.set(pitch, yaw, Math.sin(time * .31) * (settings.rotate ? .012 : 0));
    }
    material.uniforms.uFloat.value = settings.float / 100;
    const entry = Math.pow(Math.max(0, 1 - time / 1.8), 2) * 1.4;
    material.uniforms.uScatter.value += (settings.scatter / 100 + entry - material.uniforms.uScatter.value) * (reducedMotion ? 1 : .14);
    material.uniforms.uDepth.value = Math.max(.05, settings.depth / 100);
  }
  renderer.render(scene, camera);
}
function syncUI() {
  for (const key of ['float', 'scatter', 'depth']) { $(key).value = settings[key]; $(`${key}-value`).value = `${settings[key]} %`; }
  $('rotate').checked = settings.rotate;
  $('pause').textContent = settings.paused ? 'Reanudar' : 'Pausar';
  $('pause').setAttribute('aria-pressed', String(settings.paused));
  $('state').textContent = settings.paused ? 'Animación en pausa' : `${count.toLocaleString('es')} partículas en suspensión`;
}

async function init() {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setClearColor(0x050b10, 1);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  viewport.appendChild(renderer.domElement);
  scene = new THREE.Scene();
  camera = new THREE.OrthographicCamera(-2, 2, 2, -2, .1, 50);
  await makeCloud();
  resize();
  new ResizeObserver(resize).observe(viewport);
  $('loading').hidden = true;
  syncUI();
  requestAnimationFrame(animate);
  window.avatarDebug = { settings, voice: voice.state, get count() { return count; }, get time() { return time; }, setPose(pose) { manualPose = pose; }, get expression() { return {blink:material.uniforms.uBlink.value,left:expression.left,right:expression.right,smile:expression.smile}; }, get mouth() { return [material.uniforms.uOpen.value, material.uniforms.uWide.value, material.uniforms.uRound.value]; }, get scatter() { return material.uniforms.uScatter.value; }, get rotation() { return points.rotation.toArray(); }, renderer };
}

for (const key of ['float', 'scatter', 'depth']) $(key).addEventListener('input', (e) => { settings[key] = Number(e.target.value); syncUI(); });
$('rotate').addEventListener('change', (e) => { settings.rotate = e.target.checked; });
$('expression').addEventListener('change', e => { expression.name=e.target.value; });
$('tint').value = tint;
$('tint').addEventListener('change', e => applyTint(e.target.value));
$('pause').addEventListener('click', () => { settings.paused = !settings.paused; syncUI(); });
$('reset').addEventListener('click', () => {
  Object.assign(settings, { float: 60, scatter: 0, depth: 100, paused: false, rotate: true });
  target.yaw = target.pitch = yaw = pitch = 0; time = 0; zoom = 4.4;
  nextBlink = 2.8; blinkStart = -10; blink = 0;
  if (points) points.rotation.set(0, 0, 0);
  resize(); syncUI();
});
$('reference-toggle').addEventListener('click', () => {
  const show = $('reference').hidden;
  $('reference').hidden = !show;
  $('reference-toggle').setAttribute('aria-pressed', String(show));
  $('reference-toggle').textContent = show ? 'Ocultar referencia' : 'Ver referencia';
});
$('capture').addEventListener('click', () => {
  if (!renderer || !points) return;
  renderer.render(scene, camera);
  const link = document.createElement('a');
  link.download = 'avatar-particulas.png'; link.href = renderer.domElement.toDataURL('image/png'); link.click();
});
viewport.addEventListener('pointerdown', (e) => { dragging = true; previousX = e.clientX; previousY = e.clientY; viewport.setPointerCapture(e.pointerId); });
viewport.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  target.yaw = THREE.MathUtils.clamp(target.yaw + (e.clientX - previousX) * .004, -1.57, 1.57);
  target.pitch = THREE.MathUtils.clamp(target.pitch + (e.clientY - previousY) * .003, -.18, .18);
  previousX = e.clientX; previousY = e.clientY;
});
viewport.addEventListener('pointerup', () => { dragging = false; });
viewport.addEventListener('pointercancel', () => { dragging = false; });
viewport.addEventListener('wheel', (e) => { e.preventDefault(); zoom = THREE.MathUtils.clamp(zoom + e.deltaY * .002, 2.8, 7); resize(); }, { passive: false });
// Keyboard equivalents for optional direct manipulation.
viewport.tabIndex = 0;
viewport.addEventListener('keydown', (e) => {
  const moves = { ArrowLeft: [-.06, 0], ArrowRight: [.06, 0], ArrowUp: [0, -.04], ArrowDown: [0, .04] };
  if (moves[e.key]) { e.preventDefault(); target.yaw = THREE.MathUtils.clamp(target.yaw + moves[e.key][0], -1.57, 1.57); target.pitch = THREE.MathUtils.clamp(target.pitch + moves[e.key][1], -.18, .18); if (settings.paused && points) { points.rotation.set(target.pitch, target.yaw, 0); yaw = target.yaw; pitch = target.pitch; } }
});
init().catch((error) => {
  console.error(error);
  $('loading').className = 'error';
  $('loading').textContent = 'No se pudo crear el avatar. Comprueba que WebGL esté disponible y recarga la página.';
  $('state').textContent = 'Error al cargar';
  for (const element of document.querySelectorAll('aside input, aside button')) element.disabled = true;
});
