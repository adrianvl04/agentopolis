// Mobiliario de la planta: pantallas de los puestos, pizarra, balizas, flexos, café y plantas.
import * as THREE from './vendor/three.module.min.js';
import { mat, box, mix } from './mesh.js';
import { canvasTexture, fontsReady } from './decor.js';

// ---------------------------------------------------------------- pantallas
const line = (ctx, color, x, y, w, h = 9) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };
const SCREENS = {
  apagada: ['#0b1220', () => {}],
  leer: ['#f4efe2', ctx => { for (let i = 0; i < 6; i++) line(ctx, i ? '#8b8473' : '#3d3a33', 40, 24 + i * 19, i % 3 === 2 ? 120 : 176); }],
  buscar: ['#1e3a5f', ctx => {
    ctx.strokeStyle = '#bfdbfe'; ctx.lineWidth = 13;
    ctx.beginPath(); ctx.arc(116, 60, 32, 0, Math.PI * 2); ctx.moveTo(140, 84); ctx.lineTo(172, 116); ctx.stroke();
  }],
  editar: ['#1b1f2a', ctx => {
    [['#c084fc', 28, 60], ['#fbbf24', 48, 110], ['#4ade80', 48, 150], ['#60a5fa', 68, 90], ['#4ade80', 48, 70], ['#c084fc', 28, 40]]
      .forEach(([c, x, w], i) => { line(ctx, c, x, 20 + i * 19, w); if (i % 2) line(ctx, '#e5e7eb', x + w + 10, 20 + i * 19, 34); });
  }],
  ejecutar: ['#05140b', ctx => {
    ctx.strokeStyle = '#4ade80'; ctx.lineWidth = 13;
    ctx.beginPath(); ctx.moveTo(44, 40); ctx.lineTo(82, 72); ctx.lineTo(44, 104); ctx.stroke();
    line(ctx, '#4ade80', 100, 96, 84, 13);
  }],
  web: ['#0e7490', ctx => {
    ctx.strokeStyle = '#cffafe'; ctx.lineWidth = 8;
    ctx.beginPath(); ctx.arc(128, 72, 50, 0, Math.PI * 2); ctx.moveTo(78, 72); ctx.lineTo(178, 72); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(128, 72, 22, 50, 0, 0, Math.PI * 2); ctx.stroke();
  }],
  otra: ['#14532d', ctx => { for (let i = 0; i < 3; i++) { ctx.fillStyle = '#86efac'; ctx.beginPath(); ctx.arc(80 + i * 48, 72, 13, 0, Math.PI * 2); ctx.fill(); } }],
  espera: ['#b45309', ctx => { ctx.fillStyle = '#fff7ed'; ctx.font = '800 112px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('?', 128, 78); }],
  terminado: ['#1e3a8a', ctx => { ctx.strokeStyle = '#dbeafe'; ctx.lineWidth = 16; ctx.beginPath(); ctx.moveTo(82, 74); ctx.lineTo(116, 106); ctx.lineTo(178, 40); ctx.stroke(); }],
  fallido: ['#7f1d1d', ctx => { ctx.strokeStyle = '#fecaca'; ctx.lineWidth = 16; ctx.beginPath(); ctx.moveTo(92, 36); ctx.lineTo(164, 108); ctx.moveTo(164, 36); ctx.lineTo(92, 108); ctx.stroke(); }],
  interrumpido: ['#334155', ctx => { ctx.fillStyle = '#e2e8f0'; ctx.fillRect(98, 40, 20, 64); ctx.fillRect(138, 40, 20, 64); }]
};
// una textura por tipo de pantalla, compartida por todos los puestos
const screenTextures = Object.fromEntries(Object.entries(SCREENS).map(([kind, [background, draw]]) => [kind,
  canvasTexture(256, 144, (ctx, w, h) => { ctx.fillStyle = background; ctx.fillRect(0, 0, w, h); ctx.lineCap = ctx.lineJoin = 'round'; draw(ctx); })]));

/** Pantalla de un puesto; por detrás del monitor se ve lo mismo, que es lo que mira la cámara. */
export function makeScreen(scene, x, z) {
  const material = new THREE.MeshBasicMaterial({ map: screenTextures.apagada, toneMapped: false });
  const geo = new THREE.PlaneGeometry(0.82, 0.47);
  for (const [dz, turn] of [[-0.04, Math.PI], [0.04, 0]]) {
    const face = new THREE.Mesh(geo, material);
    face.position.set(x, 1.38, z + dz); face.rotation.y = turn; scene.add(face);
  }
  return { show(kind) { material.map = screenTextures[kind] || screenTextures.otra; } };
}

// ---------------------------------------------------------------- balizas y flexos
const beaconMat = new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#ff2020', emissiveIntensity: 1.6 });
const alarmMat = new THREE.MeshBasicMaterial({ color: '#ff3030', transparent: true, opacity: 0.6, depthWrite: false });
const alarmGeo = new THREE.RingGeometry(0.8, 1, 36);
/** Aviso de un puesto cuyo agente ha fallado: luz sobre el monitor y anillo en el suelo, alrededor de la silla. */
export function makeBeacon(scene, x, z) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.visible = false;
  const glow = new THREE.Mesh(alarmGeo, alarmMat); glow.rotation.x = -Math.PI / 2; glow.position.set(0, 0.068, -0.55);
  const lamp = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.08, 4, 12), beaconMat); lamp.position.set(0, 1.74, 0.7);
  g.add(glow, lamp); scene.add(g);
  return g;
}
export function pulseBeacons(t) {
  const k = Math.sin(t * 5);
  beaconMat.emissiveIntensity = 1.2 + k * 0.8; alarmMat.opacity = 0.55 + k * 0.3;
}

const LAMP_GLOW = '#ffd58a';
/** Flexos de todos los puestos; se encienden con setNight(0..1). */
export function createLamps(scene, desks, theme) {
  const metal = mat(theme.metal), poolGeo = new THREE.CircleGeometry(0.62, 24);
  const head = mat(theme.accent, { emissive: LAMP_GLOW, emissiveIntensity: 0 });
  const pool = new THREE.MeshBasicMaterial({ color: LAMP_GLOW, transparent: true, opacity: 0, depthWrite: false });
  for (const [x, z] of desks) {
    box(scene, 0.22, 0.04, 0.22, metal, x - 0.85, 1.02, z + 0.65);
    box(scene, 0.04, 0.5, 0.04, metal, x - 0.85, 1.27, z + 0.65);
    box(scene, 0.3, 0.09, 0.2, head, x - 0.74, 1.53, z + 0.58);
    const light = new THREE.Mesh(poolGeo, pool); light.rotation.x = -Math.PI / 2; light.position.set(x - 0.5, 1.006, z + 0.36); light.scale.set(1, 0.8, 1); scene.add(light);
  }
  return { setNight(night) { head.emissiveIntensity = night * 1.4; pool.opacity = night * 0.4; } };
}

// ---------------------------------------------------------------- pizarra
const BOARD = { w: 1200, h: 520 };
/** Recorta un texto para que quepa en maxW con la fuente actual. */
function clipText(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}
/**
 * Pizarra en la pared izquierda con la tarea actual, el progreso y los encargos.
 * update() solo redibuja si cambia el contenido; devuelve si lo ha hecho.
 */
export function createBoard(scene, theme, { x, y, z, w, h }) {
  const canvas = document.createElement('canvas');
  canvas.width = BOARD.w; canvas.height = BOARD.h;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  box(scene, 0.12, h + 0.2, w + 0.2, mat(theme.woodDark), x, y, z);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  face.position.set(x + 0.075, y, z); face.rotation.y = Math.PI / 2; scene.add(face);
  const font = theme.font || 'sans-serif';
  let shown = '', last = null;

  function draw({ title, task, done, total, items }) {
    ctx.fillStyle = '#fbfcfb'; ctx.fillRect(0, 0, BOARD.w, BOARD.h);
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#64748b'; ctx.font = `700 34px ${font}`; ctx.textAlign = 'left'; ctx.fillText(title, 44, 48);
    if (total) { ctx.textAlign = 'right'; ctx.fillStyle = '#111827'; ctx.font = `800 52px ${font}`; ctx.fillText(`${done}/${total}`, BOARD.w - 44, 52); ctx.textAlign = 'left'; }
    ctx.fillStyle = '#111827'; ctx.font = `700 50px ${font}`; ctx.fillText(clipText(ctx, task, BOARD.w - 88), 44, 112);
    ctx.fillStyle = '#dfe5e1'; ctx.beginPath(); ctx.roundRect(44, 154, BOARD.w - 88, 20, 10); ctx.fill();
    if (done) { ctx.fillStyle = '#16a34a'; ctx.beginPath(); ctx.roundRect(44, 154, (BOARD.w - 88) * done / total, 20, 10); ctx.fill(); }
    ctx.font = `600 38px ${font}`;
    items.forEach((it, i) => {
      const cy = 216 + i * 60;
      ctx.fillStyle = it.color; ctx.beginPath(); ctx.arc(62, cy, 15, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = it.done ? '#6b7280' : '#111827'; ctx.fillText(clipText(ctx, it.text, BOARD.w - 150), 98, cy);
    });
    tex.needsUpdate = true;
  }
  function update(data) {
    const key = JSON.stringify(data);
    if (key === shown) return false;
    shown = key; last = data; draw(data);
    return true;
  }
  const ready = fontsReady([`700 50px ${font}`]).then(() => { if (last) draw(last); });
  return { update, ready };
}

// ---------------------------------------------------------------- café, estantería y plantas
/** Sitios de la zona de café: { at: [x, z], turn, seated }. */
export const CAFE_SPOTS = [
  { at: [-6.9, 9.4], turn: Math.PI / 2 }, { at: [-5.1, 9.4], turn: -Math.PI / 2 },
  { at: [-10.1, 10.05], turn: Math.PI, seated: true }, { at: [-8.9, 10.05], turn: Math.PI, seated: true },
  { at: [-2.9, 9.4], turn: Math.PI / 2 }, { at: [-1.1, 9.4], turn: -Math.PI / 2 }
];
function cylinder(parent, r1, r2, h, material, x, y, z) {
  const c = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, 18), material);
  c.position.set(x, y, z); c.castShadow = c.receiveShadow = true; parent.add(c); return c;
}
export function addCafe(scene, theme) {
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(13.4, 2.9), mat(mix(theme.floor, theme.accent, 0.35)));
  rug.rotation.x = -Math.PI / 2; rug.position.set(-6.2, 0.056, 9.45); rug.receiveShadow = true; scene.add(rug);
  const sofa = mat('#8a9bb0'), sofaDark = mat('#7a8ba0');
  box(scene, 2.8, 0.5, 0.9, sofa, -9.5, 0.35, 10.2); box(scene, 2.8, 0.7, 0.25, sofaDark, -9.5, 0.7, 10.65);
  for (const x of [-11, -8]) box(scene, 0.25, 0.7, 0.95, sofaDark, x, 0.45, 10.25);
  const wood = mat(theme.wood), metal = mat(theme.metal), cup = mat('#ffffff');
  for (const x of [-6, -2]) {
    cylinder(scene, 0.6, 0.6, 0.07, wood, x, 1.05, 9.4); cylinder(scene, 0.06, 0.06, 1, metal, x, 0.55, 9.4); cylinder(scene, 0.35, 0.35, 0.05, metal, x, 0.08, 9.4);
    for (const dx of [-0.25, 0.25]) cylinder(scene, 0.07, 0.055, 0.13, cup, x + dx, 1.15, 9.4);
  }
  // barra con la cafetera
  box(scene, 2.6, 1, 0.8, wood, 1.9, 0.55, 10.2); box(scene, 2.8, 0.08, 0.95, mat(theme.woodDark), 1.9, 1.09, 10.2);
  box(scene, 0.6, 0.6, 0.5, mat('#30363d'), 1.4, 1.43, 10.2); box(scene, 0.4, 0.1, 0.06, mat(theme.accent, { emissive: theme.accent, emissiveIntensity: 0.6 }), 1.4, 1.6, 9.93);
  for (const dx of [0.6, 0.85, 1.1]) cylinder(scene, 0.08, 0.06, 0.14, cup, 1.4 + dx, 1.2, 10.2);
}

const BOOKS = ['#c2655a', '#d4a03a', '#6aa88a', '#5b7bb0', '#e5e0d5', '#8b5cf6'];
/** Estantería baja contra la pared del fondo, por debajo de las ventanas. */
export function addShelf(scene, theme, x, z) {
  const wood = mat(theme.woodDark), books = BOOKS.map(c => mat(c));
  box(scene, 3.4, 0.08, 0.5, wood, x, 1.3, z); box(scene, 3.4, 0.08, 0.5, wood, x, 0.7, z); box(scene, 3.4, 0.08, 0.5, wood, x, 0.1, z);
  for (const dx of [-1.66, 0, 1.66]) box(scene, 0.08, 1.25, 0.5, wood, x + dx, 0.7, z);
  for (let i = 0; i < 24; i++) {
    const row = i % 2, h = 0.34 + (i * 7 % 5) * 0.03;
    if (i % 9 === 4) continue; // huecos
    box(scene, 0.09, h, 0.32, books[i * 5 % books.length], x - 1.5 + (i >> 1) * 0.13 + (i > 11 ? 0.14 : 0) + (i > 11 ? 0.8 : 0), (row ? 0.74 : 0.14) + h / 2, z);
  }
}

export function addPlant(scene, x, z) {
  cylinder(scene, 0.34, 0.24, 0.5, mat('#c2703d'), x, 0.3, z);
  const greens = [mat('#3f9d58', { flatShading: true }), mat('#2f8048', { flatShading: true })];
  [[0, 1.15, 0, 0.5], [0.28, 0.85, 0.12, 0.34], [-0.24, 0.88, -0.18, 0.36], [-0.05, 0.82, 0.3, 0.3]].forEach(([dx, y, dz, r], i) => {
    const leaves = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), greens[i % 2]);
    leaves.position.set(x + dx, y, z + dz); leaves.rotation.y = i; leaves.castShadow = true; scene.add(leaves);
  });
}
