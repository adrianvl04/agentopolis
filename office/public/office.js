// Oficina Virtual: escena isométrica 3D + paneles en directo.
import * as THREE from './vendor/three.module.min.js';
import { brandSign, teamZones, addAccessory, inkFor } from './decor.js';
import { mat, box as addBox } from './mesh.js';
import { ACTIVITIES, activityOf, turnProgress, floorsOf, lightAt, deskRoute, cafeRoute } from './model.js';
import { makeScreen, makeBeacon, pulseBeacons, createLamps, createBoard, addCafe, addShelf, addPlant, CAFE_SPOTS } from './furniture.js';
import { createCity } from './city.js';
import { connected, loadConfig, on, pickFolder, send } from './bridge.js';
import { showProject } from './terminal.js';
import { freeRect, frustum, isFolded } from './viewport.js';
import { openSetup } from './setup.js';
import { providerOf } from './providers.js';
import { setBoardProjects } from './board.js';
import './chat.js';
import { GENERAL, generalRoom, showGeneral } from './general.js';

// ---------------------------------------------------------------- utilidades
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hash = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };

// ---------------------------------------------------------------- configuración (office.json)
const CFG = await loadConfig();
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
// reserva por si falta algún valor = estilo «Clásico» de styles.json
const DEFAULT_THEME = {
  background: ['#1f3a2a', '#0f1d15', '#080f0b'], floor: '#ead9bf', plinth: '#7a5a44', wall: '#f3f1ec',
  window: '#a9d3ee', windowGlow: '#7ab8de', wood: '#b98a62', woodDark: '#6b4a35', metal: '#4a4a4a', chair: '#2f3640',
  glass: '#cfe8f0', keyboard: '#d9d9d9', accent: '#4ade80', lanes: ['#f87171', '#fbbf24', '#4ade80', '#60a5fa'],
  hemiLight: ['#ffffff', '#9a8a70', 1.6], sunLight: ['#ffffff', 2.2]
};
// solo se acepta un valor del usuario si tiene la misma forma que el de por defecto
const TEXT_KEYS = new Set(['font', 'displayFont', 'fontsUrl']);
function validTheme(user) {
  const out = { ...DEFAULT_THEME };
  for (const [k, v] of Object.entries(user && typeof user === 'object' ? user : {})) {
    const d = DEFAULT_THEME[k];
    const ok = k === 'panel' ? isObj(v)
      : TEXT_KEYS.has(k) ? typeof v === 'string'
      : Array.isArray(d) ? Array.isArray(v) && v.length >= (k === 'lanes' ? 1 : d.length)
      : d !== undefined && typeof v === typeof d;
    if (ok) out[k] = v;
  }
  return out;
}
const T = validTheme(CFG.theme);
const PEOPLE = isObj(CFG.people) ? CFG.people : {};
const BRAND = isObj(CFG.brand) ? CFG.brand : {};
const TEAMS = Array.isArray(CFG.teams) ? CFG.teams.filter(isObj) : [];
try { applyPageTheme(); } catch (err) { console.error('Tema de la página no aplicado:', err); }

function applyPageTheme() {
  const root = document.documentElement.style, p = T.panel || {};
  const vars = { glass: p.glass, 'glass-2': p.glass2, line: p.line, text: p.text, muted: p.muted, accent: p.accent, 'accent-soft': p.accentSoft, label: p.label, 'label-boss': p.labelBoss, font: T.font, 'display-font': T.displayFont };
  for (const [k, v] of Object.entries(vars)) if (v) root.setProperty(`--${k}`, v);
  const [b0, b1, b2] = T.background;
  root.setProperty('--bg', `radial-gradient(ellipse at 50% 30%, ${b0} 0%, ${b1} 55%, ${b2} 100%)`);
  // solo fuentes servidas por la propia oficina (100 % local): rutas que empiezan por "/"
  if (T.fontsUrl && /^\/(?!\/)/.test(T.fontsUrl)) {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = T.fontsUrl; document.head.appendChild(l);
  }
  if (BRAND.name) {
    document.title = `${BRAND.name} · Oficina`;
    $('#brandName').textContent = BRAND.name;
  }
  if (typeof BRAND.tagline === 'string') $('#brandTagline').textContent = BRAND.tagline;
  if (typeof BRAND.logo === 'string' && BRAND.logo) {
    const img = $('#brandLogo'), def = $('#defaultLogo');
    img.onerror = () => { img.hidden = true; def.hidden = false; }; // logo roto: vuelve el de por defecto
    img.onload = () => { $('#favicon').href = BRAND.logo; };
    img.alt = BRAND.name || ''; img.src = BRAND.logo; img.hidden = false; def.hidden = true;
  }
}

const SHIRTS = ['#3b82f6', '#ef4444', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316', '#6366f1', '#84cc16', '#06b6d4', '#e11d48'];
const HAIRS = ['#2b1d14', '#5a3a22', '#111111', '#a0522d', '#d4a056', '#6b4423', '#3a2a20'];
const SKINS = ['#f1c7a5', '#e0ac85', '#c68863', '#8d5a3b', '#f5d0b5'];
const colorFor = name => (PEOPLE[name] && PEOPLE[name].shirt) || SHIRTS[hash(name) % SHIRTS.length];
const roleOf = name => (PEOPLE[name] && PEOPLE[name].role) || '';
const STATUS = {
  repartiendo: { c: '#4ade80', t: 'repartiendo' },
  pensando: { c: '#67e8f9', t: 'pensando' },
  trabajando: { c: '#4ade80', t: 'trabajando' },
  revisando: { c: '#fbbf24', t: 'revisando' },
  esperando: { c: '#94a3b8', t: 'esperando' },
  terminado: { c: '#60a5fa', t: 'terminado' },
  fallido: { c: '#f87171', t: 'con error' },
  fuera: { c: '#64748b', t: 'fuera' }
};
const st = s => STATUS[s] || { c: '#94a3b8', t: s || '—' };
const ago = t => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h`; };
const hhmm = t => new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

// ---------------------------------------------------------------- escena
const canvas = $('#scene');
// Rendimiento: resolución limitada, sombras simples que solo se recalculan cuando algo se mueve,
// y bucle con fps variables (ver tick). La captura 📷 renderiza y lee en el mismo frame.
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;
let shadowsDirty = true;
const markShadows = () => { shadowsDirty = true; };
const scene = new THREE.Scene();

// la cámara sobrevive a la recarga por cambio de office.json
const CAM_KEY = 'agentopolis.camera';
// una cámara por vista; en la ciudad, la altura y el tamaño dependen del edificio hasta que se toque la rueda
const cams = {
  office: { viewSize: 30, theta: Math.PI / 4, phi: 0.62, targetY: 0 },
  city: { viewSize: 40, theta: Math.PI / 4, phi: 0.5, targetY: 0, zoomed: false }
};
let view = 'office';
let viewChosen = false; // ya se sabe con qué vista se abre
const inCity = () => view === 'city';
const validCam = c => c && ['viewSize', 'theta', 'phi', 'targetY'].every(k => Number.isFinite(c[k]));
try {
  const saved = JSON.parse(sessionStorage.getItem(CAM_KEY) || 'null');
  sessionStorage.removeItem(CAM_KEY); // solo para la recarga por config, no para un F5 manual
  if (saved && validCam(saved.office) && validCam(saved.city)) {
    Object.assign(cams.office, saved.office); Object.assign(cams.city, saved.city);
    if (saved.view === 'city') view = 'city';
    viewChosen = true;
  }
} catch { /* sin sessionStorage: cámara por defecto */ }
const saveCamera = () => { try { sessionStorage.setItem(CAM_KEY, JSON.stringify({ view, ...cams, city: { ...cams.city, ...(tween && tween.from) } })); } catch { /* ignorado */ } };
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 300);
function placeCamera() {
  const r = 90, { theta, phi, targetY } = cams[view];
  camera.position.set(r * Math.cos(phi) * Math.sin(theta), targetY + r * Math.sin(phi), r * Math.cos(phi) * Math.cos(theta));
  camera.lookAt(0, targetY, 0);
  camera.updateMatrixWorld();
}
// la escena se centra en el hueco que dejan la cabecera, los paneles y la terminal
const boxOf = el => (el && el.getClientRects().length ? el.getBoundingClientRect() : null); // null si está oculto
let lastSize = '';
function resize() {
  const w = innerWidth, h = innerHeight;
  if (!w || !h) return; // ventana minimizada: no hay hueco que encuadrar
  if (lastSize !== `${w}x${h}`) { lastSize = `${w}x${h}`; renderer.setSize(w, h, false); }
  const header = boxOf($('header'));
  const rect = freeRect(inCity() ? { w, h, header } // paneles y terminal están ocultos
    : { w, h, header, left: boxOf($('#left')), right: boxOf($('#right')), term: boxOf($('#term')) || boxOf($('#talk')) });
  Object.assign(camera, frustum({ w, h, rect, viewSize: cams[view].viewSize }));
  camera.updateProjectionMatrix();
}
addEventListener('resize', () => { resize(); wake(); });
// plegar paneles o cambiar el alto de la terminal también cambia el hueco libre
let relayoutFrame = 0;
const relayout = new ResizeObserver(() => {
  cancelAnimationFrame(relayoutFrame);
  relayoutFrame = requestAnimationFrame(() => { resize(); wake(); });
});
for (const s of ['#left', '#right', '#term', '#talk']) relayout.observe($(s));
placeCamera(); resize();

// controles: arrastrar gira, rueda acerca y, en la ciudad, un clic entra en la planta
const CLICK_PX = 5;
let drag = null;
const ndcOf = e => new THREE.Vector2(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2);
canvas.addEventListener('pointerdown', e => { const { theta, phi } = cams[view]; drag = { x: e.clientX, y: e.clientY, theta, phi, moved: false }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => {
  if (!drag) { if (inCity()) hoverFloor(city.pick(ndcOf(e), camera)); return; }
  if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < CLICK_PX) return;
  drag.moved = true;
  cams[view].theta = drag.theta - (e.clientX - drag.x) * 0.006;
  cams[view].phi = Math.min(1.35, Math.max(0.25, drag.phi + (e.clientY - drag.y) * 0.004));
  placeCamera(); wake();
});
canvas.addEventListener('pointerup', e => {
  const click = drag && !drag.moved && e.button === 0;
  drag = null;
  if (!click || !inCity()) return;
  const key = city.pick(ndcOf(e), camera);
  if (key) enterFloor(key);
});
canvas.addEventListener('pointercancel', () => { drag = null; });
canvas.addEventListener('pointerleave', () => hoverFloor(null));
function zoom(e) {
  const cam = cams[view];
  cam.viewSize = Math.min(inCity() ? 80 : 60, Math.max(12, cam.viewSize * (e.deltaY > 0 ? 1.1 : 0.9)));
  if (inCity()) cam.zoomed = true;
  resize(); wake();
}
for (const s of ['#scene', '#cityLabels']) $(s).addEventListener('wheel', zoom, { passive: true });

// luces
const hemi = new THREE.HemisphereLight(...T.hemiLight);
scene.add(hemi);
const sun = new THREE.DirectionalLight(T.sunLight[0], T.sunLight[1]);
sun.position.set(14, 26, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 22, bottom: -22, near: 1, far: 80 });
sun.shadow.bias = -0.0005;
scene.add(sun);

const box = (w, h, d, m, x = 0, y = 0, z = 0, parent = scene) => addBox(parent, w, h, d, m, x, y, z);

// planta
const W = 28, D = 22;
box(W + 0.8, 0.5, D + 0.8, mat(T.plinth), 0, -0.3, 0);          // zócalo
const floor = box(W, 0.1, D, mat(T.floor), 0, 0, 0);            // suelo
floor.castShadow = false;
// muros traseros con ventanas (las centrales dejan sitio a la pizarra y al cartel de la marca)
const wallM = mat(T.wall), winM = mat(T.window, { emissive: T.windowGlow, emissiveIntensity: 0.25 });
box(0.35, 3.2, D, wallM, -W / 2, 1.6, 0);
box(W, 3.2, 0.35, wallM, 0, 1.6, -D / 2);
for (let i = -2; i <= 2; i++) {
  if (i !== 0) box(0.05, 1.1, 2.2, winM, -W / 2 + 0.2, 2.0, i * 4.2);
  if (i !== 0 || !BRAND.name) box(2.6, 1.1, 0.05, winM, i * 5.2, 2.0, -D / 2 + 0.2);
}
const decorReady = () => { markShadows(); wake(); };
brandSign(scene, BRAND, T, { x: 0, y: 1.95, z: -D / 2 + 0.2, w: 5.6, h: 1.4 }).then(decorReady).catch(err => console.error('Cartel de marca no dibujado:', err));
// líneas de color en el suelo (como "carriles" de la oficina): dos a cada lado del centro
const laneCols = T.lanes.length >= 4 ? T.lanes.slice(0, 4) : [...T.lanes, ...T.lanes].slice(0, 4);
laneCols.forEach((c, i) => box(W - 2, 0.02, 0.06, mat(c, { emissive: c, emissiveIntensity: 0.3 }), 0, 0.06, -1.6 + i * 0.12 + (i > 1 ? 3 : 0)).castShadow = false);

const board = createBoard(scene, T, { x: -W / 2 + 0.26, y: 1.85, z: 0, w: 5.7, h: 2.47 });
board.ready.then(decorReady);
[[-13, -10], [13, -10], [-13, 10], [13, 10], [-13, 3.6]].forEach(([x, z]) => addPlant(scene, x, z));
for (const x of [-10.4, 10.4]) addShelf(scene, T, x, -D / 2 + 0.5);
addCafe(scene, T);
box(1, 1.1, 0.8, mat('#5f6b78'), 10.5, 0.6, 10.2); box(0.8, 0.06, 0.5, mat('#dfe5ea'), 10.5, 1.18, 10.2); // fotocopiadora

// mesa de reuniones central
const tableM = mat(T.wood), chairM = mat(T.chair), legM = mat(T.woodDark);
box(6.4, 0.18, 2.8, tableM, 0, 1.0, 0);
box(0.4, 0.9, 0.4, legM, -2.4, 0.5, 0); box(0.4, 0.9, 0.4, legM, 2.4, 0.5, 0);
for (let i = -2; i <= 2; i++) {
  if (i === 0) continue;
  for (const s of [-1, 1]) { box(0.6, 0.1, 0.6, chairM, i * 1.3, 0.6, s * 2.0); box(0.6, 0.7, 0.1, chairM, i * 1.3, 0.95, s * 2.3); }
}
// holograma
const holo = new THREE.Group(); holo.position.set(0, 1.1, 0); scene.add(holo);
const holoMat = new THREE.MeshStandardMaterial({ color: '#67e8f9', emissive: '#22d3ee', emissiveIntensity: 1.2, transparent: true, opacity: 0.35, depthWrite: false });
const holoCone = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.9, 1.6, 24, 1, true), holoMat);
holoCone.position.y = 0.8; holo.add(holoCone);
const holoCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.35), new THREE.MeshStandardMaterial({ color: '#a5f3fc', emissive: '#22d3ee', emissiveIntensity: 1.5 }));
holoCore.position.y = 0.95; holo.add(holoCore);
const holoLight = new THREE.PointLight('#22d3ee', 6, 8); holoLight.position.y = 1; holo.add(holoLight);

// puestos (12): 4 islas de 3 mesas
const DESKS = [];
// índice de puesto siempre válido (también si llega uno negativo o raro de un estado antiguo)
const deskIndex = n => { const L = DESKS.length, i = Number.isInteger(n) ? n : 0; return ((i % L) + L) % L; };
const pods = [[-8.5, -6.2], [8.5, -6.2], [-8.5, 6.2], [8.5, 6.2]];
const glassM = new THREE.MeshStandardMaterial({ color: T.glass, transparent: true, opacity: 0.28, roughness: 0.1, depthWrite: false });
const deskM = mat(T.wood), metalM = mat(T.metal), keyM = mat(T.keyboard), monitorM = mat('#1f2328');
teamZones(scene, TEAMS, pods, T).then(decorReady).catch(err => console.error('Zonas de equipo no dibujadas:', err));
for (const [px, pz] of pods) {
  // mamparas de cristal
  const g1 = box(8.2, 1.5, 0.06, glassM, px, 0.8, pz + 1.15); g1.castShadow = false;
  const g2 = box(0.06, 1.5, 3.6, glassM, px + (px < 0 ? 4.1 : -4.1), 0.8, pz - 0.6); g2.castShadow = false;
  for (const dx of [-2.6, 0, 2.6]) {
    const x = px + dx, z = pz;
    box(2.2, 0.1, 1.1, deskM, x, 0.95, z + 0.35);                             // tablero
    box(0.1, 0.9, 1.0, metalM, x - 1.0, 0.45, z + 0.35);
    box(0.1, 0.9, 1.0, metalM, x + 1.0, 0.45, z + 0.35);
    box(0.9, 0.55, 0.06, monitorM, x, 1.38, z + 0.7);                         // monitor
    box(0.12, 0.25, 0.12, monitorM, x, 1.1, z + 0.7);
    const screen = makeScreen(scene, x, z + 0.7), beacon = makeBeacon(scene, x, z + 0.35);
    box(0.5, 0.03, 0.18, keyM, x, 1.02, z + 0.15);                            // teclado
    box(0.65, 0.1, 0.65, chairM, x, 0.55, z - 0.55);                          // silla
    box(0.65, 0.75, 0.1, chairM, x, 0.95, z - 0.9);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.75, 32), new THREE.MeshBasicMaterial({ color: '#64748b', transparent: true, opacity: 0, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0.07, z - 0.55); scene.add(ring);
    DESKS.push({ at: [x, z], seat: new THREE.Vector3(x, 0, z - 0.55), screen, beacon, ring, target: new THREE.Vector3(x, 1.4, z + 0.5) });
  }
}

const lamps = createLamps(scene, DESKS.map(d => d.at), T);

// ---------------------------------------------------------------- personas
function makePerson(name, { boss = false } = {}) {
  const h = hash(name), look = PEOPLE[name] || {};
  const shirt = look.shirt || (boss ? '#16a34a' : colorFor(name));
  const g = new THREE.Group();
  const skin = mat(look.skin || SKINS[h % SKINS.length]), hair = mat(look.hair || HAIRS[(h >> 3) % HAIRS.length]);
  const legs = new THREE.Group(); legs.position.y = 0.56; g.add(legs);
  box(0.18, 0.55, 0.2, mat('#2d3748'), -0.12, -0.28, 0, legs); box(0.18, 0.55, 0.2, mat('#2d3748'), 0.12, -0.28, 0, legs);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.4, 4, 10), mat(shirt)); torso.position.y = 0.88; torso.castShadow = true; g.add(torso);
  const armL = box(0.12, 0.48, 0.14, mat(shirt), -0.36, 0.85, 0, g), armR = box(0.12, 0.48, 0.14, mat(shirt), 0.36, 0.85, 0, g);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12), skin); head.position.y = 1.38; head.castShadow = true; g.add(head);
  const hairM = new THREE.Mesh(new THREE.SphereGeometry(0.255, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), hair); hairM.position.y = 1.4; hairM.rotation.x = -0.25; g.add(hairM);
  if (boss) { // coleta + insignia
    box(0.14, 0.35, 0.14, hair, 0, 1.25, -0.22, g);
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.12), new THREE.MeshStandardMaterial({ color: '#facc15', emissive: '#facc15', emissiveIntensity: 0.6 }));
    star.position.y = 1.9; g.add(star); g.userData.star = star;
  }
  addAccessory(g, look.accessory, { accent: T.accent, shirt });
  Object.assign(g.userData, { legs, armL, armR, head, torso });
  g.scale.setScalar(1.15);
  scene.add(g);
  return g;
}

function sit(p, seated) {
  const u = p.userData;
  u.legs.rotation.x = seated ? -1.45 : 0;
  p.userData.seated = seated;
}

// paquetes de datos holograma → puesto
const packetGeo = new THREE.SphereGeometry(0.09, 8, 6);
function makeLink(desk, color) {
  const a = new THREE.Vector3(0, 2.2, 0), b = desk.target.clone(), mid = a.clone().lerp(b, 0.5); mid.y += 3.2;
  const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(40)),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.45 }));
  scene.add(line);
  const packets = [0, 0.33, 0.66].map(o => { const m = new THREE.Mesh(packetGeo, new THREE.MeshBasicMaterial({ color })); m.userData.o = o; scene.add(m); return m; });
  return { curve, line, packets };
}
function dropLink(l) {
  if (!l) return;
  scene.remove(l.line); l.line.geometry.dispose(); l.line.material.dispose();
  l.packets.forEach(p => { scene.remove(p); p.material.dispose(); }); // packetGeo es común: no se libera
}
function dropEntity(e) {
  scene.remove(e.person);
  e.person.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  e.label.remove();
  dropLink(e.link);
}

// Iris
const IRIS_POS = new THREE.Vector3(-3.9, 0, 0);
const iris = makePerson('Iris', { boss: true });
iris.position.copy(IRIS_POS); iris.rotation.y = Math.PI / 2;
const irisRing = new THREE.Mesh(new THREE.RingGeometry(0.6, 0.82, 32), new THREE.MeshBasicMaterial({ color: T.accent, transparent: true, opacity: 0.8 }));
irisRing.rotation.x = -Math.PI / 2; irisRing.position.set(IRIS_POS.x, 0.07, IRIS_POS.z); scene.add(irisRing);

// ---------------------------------------------------------------- etiquetas HTML
const labelsEl = $('#labels'), cityLabelsEl = $('#cityLabels');
function makeLabel(boss) { const d = document.createElement('div'); d.className = 'lbl' + (boss ? ' boss' : ''); labelsEl.appendChild(d); return d; }
const irisLabel = makeLabel(true);
const tmpV = new THREE.Vector3();
function placeLabel(el, obj, y = 2.3) {
  tmpV.set(obj.position.x, obj.position.y + y, obj.position.z).project(camera);
  const x = Math.round((tmpV.x + 1) / 2 * innerWidth), py = Math.round((1 - tmpV.y) / 2 * innerHeight);
  if (el._x === x && el._y === py) return;
  el._x = x; el._y = py;
  el.style.transform = `translate3d(${x}px, ${py}px, 0) translate(-50%, -100%)`;
}

// ---------------------------------------------------------------- estado
const rooms = {};
let projects = []; // [{ key, name, cwd, rooms, live, term }], lo calcula la aplicación
let selected = localStorage.getItem('oficina.project') || null; // clave de proyecto; null = el más reciente
let session = null; // sesión elegida a mano dentro del proyecto
const ents = new Map(); // agent.id -> { person, label, desk, link, walk }

const inGeneral = () => selected === GENERAL;
const currentProject = () => (inGeneral() ? null : projects.find(p => p.key === selected)
  || [...projects].sort((a, b) => b.lastAt - a.lastAt)[0] || null);
function currentRoom() {
  if (inGeneral()) return generalRoom(rooms);
  const p = currentProject();
  if (!p) return null;
  return rooms[p.rooms.includes(session) ? session : p.rooms[0]] || null;
}
function select(key) {
  if (inCity()) setView('office');
  selected = key; session = null;
  if (key === GENERAL) { refresh(); return; } // no se recuerda: la oficina se abre siempre en un proyecto
  if (key) localStorage.setItem('oficina.project', key); else localStorage.removeItem('oficina.project');
  refresh();
}

// con más agentes que puestos se comparte mesa: cada uno se aparta un poco del anterior
function seatFor(di) {
  const used = new Set([...ents.values()].filter(e => e.desk === di).map(e => e.slot));
  let slot = 0; while (used.has(slot)) slot++;
  const side = slot % 2 ? 1 : -1, step = Math.ceil(slot / 2);
  return { slot, seat: DESKS[di].seat.clone().add(new THREE.Vector3(side * step * 0.7, 0, slot ? -0.5 : 0)) };
}

// recorridos: una lista de puntos que se camina a paso constante; al llegar, onEnd
const WALK_SPEED = 7; // unidades por segundo
const HANDOFF_MS = 700; // lo que tarda en dejar el resultado
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const folderMat = mat('#f6d27a');
const toVec = ([x, z]) => new THREE.Vector3(x, 0, z);
const seatXZ = e => [e.seat.x, e.seat.z];
function walk(e, route, onEnd) {
  sit(e.person, false);
  if (calm.matches) { e.person.position.copy(toVec(route.at(-1))); e.walk = null; onEnd(); return; }
  e.walk = { points: [e.person.position.clone().setY(0), ...route.map(toVec)], i: 0, onEnd };
  wake();
}
function takeSeat(e) {
  e.person.position.copy(e.seat); e.person.rotation.y = 0; e.at = 'desk'; sit(e.person, true);
  DESKS[e.desk].ring.material.opacity = 0.85;
}
function takeCafe(e) {
  const spot = CAFE_SPOTS[e.spot];
  e.person.position.set(spot.at[0], 0, spot.at[1]); e.person.rotation.y = spot.turn; e.at = 'cafe'; sit(e.person, !!spot.seated);
  if (e.agent) paintLabel(e);
}
/** Nombre, rol y qué hace. En el café están muy juntos: basta el nombre. */
function paintLabel(e) {
  const a = e.agent, act = ACTIVITIES[activityOf(a.lastTool)];
  const does = a.status === 'trabajando' ? `${act.icon} ${act.verb}`.trim() : `${a.status === 'terminado' ? '✓ ' : ''}${st(a.status).t}`;
  setHtml(e.label, e.at === 'cafe' ? `${esc(a.name)} <em>✓</em>`
    : `${esc(a.name)}${roleOf(a.name) ? ` <b>· ${esc(roleOf(a.name))}</b>` : ''} <em>· ${esc(does)}</em>`);
}
/** Reserva un sitio en el café; null si está lleno. */
function cafeSpot() {
  const used = new Set([...ents.values()].map(e => e.spot));
  const i = CAFE_SPOTS.findIndex((_, k) => !used.has(k));
  return i < 0 ? null : i;
}
function carry(e, on) {
  if (on && !e.folder) e.folder = addBox(e.person, 0.42, 0.06, 0.32, folderMat, 0, 0.92, 0.42);
  else if (!on && e.folder) { e.person.remove(e.folder); e.folder.geometry.dispose(); e.folder = null; }
}
/** Ha terminado bien: lleva el resultado a Iris y se va al café o, si no cabe, vuelve a su mesa. */
function deliver(e) {
  if (e.walk) { e.next = deliver; return; } // aún iba hacia su mesa
  e.at = 'fuera'; carry(e, true);
  walk(e, deskRoute(seatXZ(e)).reverse().slice(1), () => {
    e.person.rotation.y = Math.PI / 4; // hacia Iris
    e.pauseUntil = performance.now() + (calm.matches ? 0 : HANDOFF_MS);
    e.next = goRest;
  });
}
function goRest(e) {
  carry(e, false);
  e.spot = cafeSpot();
  if (e.spot === null) walk(e, deskRoute(seatXZ(e)).slice(1), () => takeSeat(e));
  else walk(e, cafeRoute(CAFE_SPOTS[e.spot].at).slice(1), () => takeCafe(e));
}

/** Al volver de la ciudad cada uno está ya en su sitio: no se repiten los paseos que no se han visto. */
function finishWalks() {
  for (const e of ents.values()) {
    if (!e.walk && !e.next) continue;
    e.walk = e.next = null;
    carry(e, false);
    if (e.agent.status === 'terminado') e.spot ??= cafeSpot();
    if (e.spot !== null) takeCafe(e); else { takeSeat(e); paintLabel(e); }
  }
}

function syncEntities(room) {
  const agents = room ? room.agents : {};
  for (const [id, e] of ents) {
    if (!agents[id]) { dropEntity(e); ents.delete(id); }
  }
  for (const d of DESKS) { d.ring.material.opacity = 0; d.beacon.visible = false; d.screen.show('apagada'); }
  // en un puesto compartido manda el último en el anillo y la pantalla: antes un fallo que un final, y antes quien trabaja
  const rank = a => ['fallido', 'trabajando'].indexOf(a.status);
  const ordered = Object.values(agents).sort((x, y) => rank(x) - rank(y));
  for (const a of ordered) {
    let e = ents.get(a.id);
    const di = deskIndex(a.desk), desk = DESKS[di];
    if (!e) {
      const person = makePerson(a.name), { slot, seat } = seatFor(di);
      const fresh = a.status === 'trabajando' && Date.now() - a.startedAt < 15000;
      e = { person, label: makeLabel(false), desk: di, slot, seat, link: null, walk: null, next: null, pauseUntil: 0, spot: null, folder: null, at: 'desk' };
      ents.set(a.id, e);
      if (fresh) { person.position.set(IRIS_POS.x + 0.2, 0, 1.1); walk(e, deskRoute(seatXZ(e)).slice(1), () => takeSeat(e)); }
      else if (a.status === 'terminado' && (e.spot = cafeSpot()) !== null) takeCafe(e);
      else takeSeat(e);
      placeLabel(e.label, person); // sin esperar al siguiente fotograma, que la dejaría un instante en la esquina
    }
    const finished = a.status === 'terminado' && e.agent && e.agent.status === 'trabajando';
    e.agent = a;
    if (finished) deliver(e);
    const s = st(a.status), col = colorFor(a.name), working = a.status === 'trabajando', kind = activityOf(a.lastTool);
    if (e.at === 'desk') { desk.ring.material.color.set(s.c); desk.ring.material.opacity = 0.85; }
    desk.screen.show(working ? kind : a.status === 'fallido' ? 'fallido' : 'terminado');
    if (a.status === 'fallido' && a.turn === room.turn) desk.beacon.visible = true; // como la luz roja de la ciudad
    if (a.status === 'trabajando' && !e.link) e.link = makeLink(desk, col);
    if (a.status !== 'trabajando' && e.link) { dropLink(e.link); e.link = null; }
    paintLabel(e);
  }
  const irisSt = room ? room.iris.status : 'fuera';
  irisRing.material.color.set(st(irisSt).c);
  irisLabel.innerHTML = `Iris${roleOf('Iris') ? ` <b>· ${esc(roleOf('Iris'))}</b>` : ''} <em>· ${esc(st(irisSt).t)}</em>`;
  iris.visible = !!room; irisRing.visible = !!room; irisLabel.style.display = room ? '' : 'none';
}

const BOARD_ITEMS = 5;
/** Contenido de la pizarra: la tarea y los encargos del turno, primero los que siguen en marcha. */
function boardData(room) {
  if (!room) return { title: 'PIZARRA', task: 'Sin tareas todavía', done: 0, total: 0, items: [] };
  const { agents, done, total } = turnProgress(room);
  const ordered = [...agents].sort((a, b) => (b.status === 'trabajando') - (a.status === 'trabajando') || b.startedAt - a.startedAt);
  const items = ordered.slice(0, BOARD_ITEMS).map(a => ({ text: `${a.name}: ${a.description}`, color: st(a.status).c, done: a.status !== 'trabajando' }));
  if (ordered.length > BOARD_ITEMS) items[BOARD_ITEMS - 1] = { text: `y ${ordered.length - BOARD_ITEMS + 1} encargos más`, color: '#cbd5e1', done: true };
  return { title: room.board ? 'TAREAS DE GENERAL' : 'TAREA ACTUAL', task: room.iris.task || (total ? 'En marcha' : 'Sin tareas todavía'), done, total, items };
}

// ---------------------------------------------------------------- la ciudad
const city = createCity(T, BRAND, { colorFor: name => (name === 'Iris' ? irisShirt() : colorFor(name)), onReady: decorReady });
const cityFloors = new Map(); // clave de planta -> rótulo
let floorsBusy = false, hovered = null, driven = 0;
const moreLabel = document.createElement('div'); moreLabel.className = 'floor more';
const selectedFloor = () => { const p = currentProject(); return inGeneral() ? GENERAL : p && p.key; };

function floorLabel(key) {
  if (cityFloors.has(key)) return cityFloors.get(key);
  const b = document.createElement('button');
  b.type = 'button';
  b.onclick = () => enterFloor(key);
  b.onpointerenter = b.onfocus = () => hoverFloor(key);
  b.onpointerleave = b.onblur = () => hoverFloor(null);
  cityFloors.set(key, b);
  return b;
}
function hoverFloor(key) {
  if (key === hovered) return;
  hovered = key;
  canvas.style.cursor = key ? 'pointer' : '';
  for (const [k, el] of cityFloors) el.classList.toggle('hover', k === key);
  city.mark(selectedFloor(), key); wake(300);
}
function refreshCity() {
  const { floors, hidden } = floorsOf(projects, rooms), keys = new Set(floors.map(f => f.key));
  floorsBusy = floors.some(f => f.people.length);
  const rebuilt = city.update(floors);
  for (const [key, el] of cityFloors) if (!keys.has(key)) { el.remove(); cityFloors.delete(key); }
  const selectedKey = selectedFloor(), focused = document.activeElement;
  for (const f of [...floors].reverse()) { // de arriba abajo también al recorrerlas con el tabulador
    const el = floorLabel(f.key), n = f.people.length;
    el.className = `floor ${n ? 'busy' : ''} ${f.failed ? 'failed' : ''} ${f.key === selectedKey ? 'on' : ''} ${f.key === hovered ? 'hover' : ''}`;
    const state = [n ? `${n} trabajando` : '', f.failed ? 'con error' : ''].filter(Boolean).join(', ');
    setHtml(el, `<span class="sd"></span><span class="name">${esc(f.name)}</span>${state ? `<em>· ${state}</em>` : ''}`);
    if (rebuilt || !el.isConnected) cityLabelsEl.append(el);
  }
  if (rebuilt && cityLabelsEl.contains(focused)) focused.focus(); // al recolocarlo pierde el foco
  moreLabel.textContent = `+${hidden} ${hidden === 1 ? 'proyecto' : 'proyectos'} en las pestañas`;
  if (hidden) cityLabelsEl.append(moreLabel); else moreLabel.remove();
  city.mark(selectedKey, hovered);
  if (rebuilt) frameCity();
}
/** Encuadra el edificio entero, salvo que el usuario haya elegido otro zoom. */
function frameCity() {
  if (tween) return;
  cams.city.targetY = city.height / 2;
  if (!cams.city.zoomed) cams.city.viewSize = Math.max(30, city.height + 13);
  if (inCity()) { placeCamera(); resize(); }
}
// los rótulos van a la derecha del edificio, gire como gire
function placeCityLabels() {
  const anchors = city.anchors();
  for (const { key, x, y, z } of anchors) {
    const el = cityFloors.get(key); if (!el) continue;
    let px = -Infinity, py = 0;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      tmpV.set(sx * x, y, sz * z).project(camera);
      if (tmpV.x > px) { px = tmpV.x; py = tmpV.y; }
    }
    const at = { x: Math.round((px + 1) / 2 * innerWidth) + 14, y: Math.round((1 - py) / 2 * innerHeight) };
    moveCityLabel(el, at);
    if (key === anchors[0].key) moveCityLabel(moreLabel, { x: at.x, y: at.y + 34 });
  }
}
function moveCityLabel(el, { x, y }) {
  if (el._x === x && el._y === y) return;
  el._x = x; el._y = y;
  el.style.transform = `translate3d(${x}px, ${y}px, 0) translateY(-50%)`;
}

let tween = null; // acercamiento a una planta antes de entrar
const ENTER_MS = 450;
function setView(next) {
  if (tween) Object.assign(cams.city, tween.from); // al volver, la ciudad entera
  tween = null;
  if (next === 'office') {
    finishWalks();
    if (cityLabelsEl.contains(document.activeElement)) $('#city').focus(); // los rótulos se van a ocultar
  }
  view = next;
  document.body.classList.toggle('city', inCity());
  $('#city').setAttribute('aria-pressed', String(inCity()));
  hoverFloor(null);
  if (inCity()) frameCity();
  placeCamera(); resize(); markShadows(); wake();
}
function enterFloor(key) {
  if (tween) return;
  const floor = city.anchors().find(f => f.key === key);
  if (calm.matches || !floor) { select(key); return; }
  const { viewSize, targetY } = cams.city;
  tween = { key, start: performance.now(), from: { viewSize, targetY }, to: { viewSize: 9, targetY: floor.y } };
  wake(ENTER_MS + 200);
}
function stepTween(now) {
  const { key, start, from, to } = tween, k = Math.min(1, Math.max(0, now - start) / ENTER_MS), ease = k * k * (3 - 2 * k);
  for (const p of ['viewSize', 'targetY']) cams.city[p] = from[p] + (to[p] - from[p]) * ease;
  placeCamera(); resize();
  if (k === 1) select(key);
}
$('#city').addEventListener('click', () => setView(inCity() ? 'office' : 'city'));

// ---------------------------------------------------------------- luz según la hora
const DAYLIGHT_MS = 5 * 60 * 1000;
const DUSK = new THREE.Color('#ff9d5c'), MOON = new THREE.Color('#9db8ff');
function applyDaylight() {
  const d = new Date(), { night, dusk, sun: sunK, hemi: hemiK } = lightAt(d.getHours() + d.getMinutes() / 60);
  for (const [s, h] of [[sun, hemi], [city.sun, city.hemi]]) {
    s.color.set(T.sunLight[0]).lerp(DUSK, dusk * 0.55).lerp(MOON, night * 0.5); s.intensity = T.sunLight[1] * sunK;
    h.intensity = T.hemiLight[2] * hemiK;
  }
  lamps.setNight(night); city.setNight(night); wake(300);
}

// ---------------------------------------------------------------- paneles
const irisShirt = () => (PEOPLE.Iris && PEOPLE.Iris.shirt) || '#16a34a';
function avatar(name, boss, status) {
  const bg = boss ? irisShirt() : colorFor(name), ink = inkFor(bg);
  const dot = status ? `<span class="sd" style="background:${st(status).c}"></span>` : '';
  return `<div class="avatar" style="background:${esc(bg)};color:${ink}${ink === '#fff' ? '' : ';text-shadow:none'}">${esc(name[0] || '?')}${dot}</div>`;
}

// ---------------------------------------------------------------- paneles plegables y modo foco
const FOCUS_KEY = 'agentopolis.focus';
const RAIL_AVATARS = 5; // más allá se resume con «+N»
let focusMode = localStorage.getItem(FOCUS_KEY) === '1';
let manualFold = { left: null, right: null }; // 'open' | 'closed' | null (automático)
let seen = { room: null, agents: 0 };
function applyFolds(roomId, agentCount) {
  // un subagente nuevo en la misma sala devuelve a lo automático (que abre) el panel cerrado a mano
  if (roomId === seen.room && agentCount > seen.agents) manualFold = Object.fromEntries(Object.entries(manualFold).map(([k, v]) => [k, v === 'closed' ? null : v]));
  seen = { room: roomId, agents: agentCount };
  document.body.classList.toggle('focus', focusMode);
  $('#focus').setAttribute('aria-pressed', String(focusMode));
  for (const side of ['left', 'right']) {
    const folded = isFolded({ manual: manualFold[side], focus: focusMode, hasAgents: agentCount > 0 || (side === 'right' && inGeneral()) });
    document.body.classList.toggle(`${side}-rail`, folded);
    $(`#${side}Rail`).setAttribute('aria-expanded', 'false');
    $(`#${side} .fold`).setAttribute('aria-expanded', String(!folded));
  }
}
function setFold(side, value) { manualFold = { ...manualFold, [side]: value }; renderPanels(); }
document.addEventListener('click', e => {
  const b = e.target.closest('.rail, .fold'); if (!b) return;
  const side = b.dataset.side, opening = b.classList.contains('rail');
  setFold(side, opening ? 'open' : 'closed');
  // el botón pulsado desaparece: el foco pasa a su pareja para no perderse
  $(opening ? `#${side} .fold` : `#${side}Rail`).focus();
});
$('#focus').addEventListener('click', () => {
  focusMode = !focusMode;
  localStorage.setItem(FOCUS_KEY, focusMode ? '1' : '0');
  manualFold = { left: null, right: null };
  renderPanels();
});
function railHtml(cur, agents) {
  const running = agents.filter(a => a.status === 'trabajando').length;
  const people = cur ? [avatar('Iris', true, cur.iris.status), ...agents.slice(0, RAIL_AVATARS - 1).map(a => avatar(a.name, false, a.status))] : [];
  const extra = agents.length > RAIL_AVATARS - 1 ? `<span class="more">+${agents.length - RAIL_AVATARS + 1}</span>` : '';
  const left = people.join('') + extra + '<span class="vlabel">Agentes</span>';
  const right = `<span class="ico" aria-hidden="true">☰</span><span class="badge ${running ? '' : 'idle'}" title="${running} en marcha">${running}</span><span class="vlabel">${running ? 'Tareas en marcha' : 'Sin tareas'}</span>`;
  return { left, right };
}
// solo toca la página si algo ha cambiado: así no se pierden clics al repintar cada segundo
function setHtml(el, html) { if (el._html !== html) { el._html = html; el.innerHTML = html; } }
function renderPanels() {
  const cur = currentRoom(), project = currentProject();
  const chips = projects.map(p => `<button class="chip ${project && p.key === project.key ? 'on' : ''}" data-key="${esc(p.key)}" title="${esc(p.cwd)}"><span class="dot ${p.live.length || p.term.open ? 'live' : ''}"></span>${esc(p.name)}${p.term.open ? ' ›_' : ''}<span class="x" data-remove title="Quitar de la oficina (no borra nada del disco)">×</span></button>`).join('');
  setHtml($('#rooms'), chips);
  fadeRooms();
  const live = project ? project.live.map(id => rooms[id]).filter(Boolean) : [];
  setHtml($('#sessions'), live.length > 1
    ? live.map(r => `<button class="chip ${cur && r.id === cur.id ? 'on' : ''}" data-id="${esc(r.id)}" title="${esc(r.iris.task)}">${esc(providerOf(r.provider).short)} · ${r.term ? 'Oficina' : 'IDE'} · ${hhmm(r.startedAt).slice(0, 5)}</button>`).join('') : '');
  $('#welcome').style.display = project || inGeneral() ? 'none' : 'block';

  const agents = cur ? Object.values(cur.agents).sort((a, b) => (a.status === 'trabajando' ? 0 : 1) - (b.status === 'trabajando' ? 0 : 1) || b.startedAt - a.startedAt) : [];
  applyFolds(cur ? cur.id : null, agents.length);
  const rails = railHtml(cur, agents);
  setHtml($('#leftRail'), rails.left);
  setHtml($('#rightRail'), rails.right);

  if (!cur) { setHtml($('#agents'), '<div class="empty">Sin sesiones todavía.</div>'); setHtml($('#tasks'), ''); setHtml($('#log'), ''); return; }

  const irisS = st(cur.iris.status);
  setHtml($('#agents'),
    `<div class="agent boss">${avatar('Iris', true)}<div><div class="n">Iris</div><div class="s"><span class="sd" style="background:${irisS.c}"></span>${esc(irisS.t)}${cur.iris.lastTool ? ` · ${esc(cur.iris.lastTool)}` : ''}</div><div class="t">${esc(roleOf('Iris') || 'Coordinadora')} · ${esc(cur.project)}${cur.board ? '' : ` · ${esc(providerOf(cur.provider).short)}`}</div></div></div>` +
    agents.map(a => { const s = st(a.status); return `<div class="agent ${a.status !== 'trabajando' ? 'done' : ''}">${avatar(a.name)}<div><div class="n">${esc(a.name)}</div><div class="s"><span class="sd" style="background:${s.c}"></span>${esc(s.t)}${a.status === 'trabajando' && a.lastTool ? ` · ${esc(a.lastTool)}` : ''}</div><div class="t" title="${esc(a.type)}">${roleOf(a.name) ? `${esc(roleOf(a.name))} · ` : ''}${esc(a.type)}</div></div></div>`; }).join(''));

  if (inGeneral()) return; // a la derecha está el tablón (board.js)
  const { done, total, pct } = turnProgress(cur);
  let html = cur.iris.task ? `<div class="prompt"><small>TAREA ACTUAL</small>${esc(cur.iris.task)}</div>` : '';
  if (total) html += `<div class="turnbar">Progreso del reparto: ${done}/${total}<div class="bar"><b style="width:${pct}%"></b></div></div>`;
  html += agents.map(a => {
    const running = a.status === 'trabajando';
    const time = running ? `<span data-since="${Number(a.startedAt)}"></span>` : (a.endedAt ? `${Math.round((a.endedAt - a.startedAt) / 1000)}s` : '');
    return `<div class="task" title="${esc(a.prompt)}"><div class="h"><span>${esc(a.description)}</span><span style="color:${st(a.status).c}">${running ? '⏳' : a.status === 'fallido' ? '✕' : '✓'} ${time}</span></div><div class="who">${esc(a.name)} · ${esc(a.type)}${a.tools ? ` · ${a.tools} acciones` : ''}</div><div class="bar ${running ? 'run' : ''} ${a.status === 'fallido' ? 'fail' : ''}"><b style="width:100%"></b></div></div>`;
  }).join('');
  if (!agents.length) html += `<div class="empty">${cur.iris.status === 'esperando' ? 'Sin tareas delegadas. Iris está libre.' : 'Iris trabaja sola en esta tarea (no ha hecho falta repartir).'}</div>`;
  setHtml($('#tasks'), html);
  // el tiempo en marcha cambia cada segundo: se escribe aparte para no rehacer el panel
  for (const el of $('#tasks').querySelectorAll('[data-since]')) el.textContent = ago(Number(el.dataset.since));
  setHtml($('#log'), cur.log.slice(-10).reverse().map(l => `<div><span>${hhmm(l.at)}</span>${esc(l.text)}</div>`).join(''));
}

// ---------------------------------------------------------------- captura (📷)
// Compone en un PNG el fondo, la escena 3D y las etiquetas de nombre, y lo descarga.
function capture() {
  renderer.render(inCity() ? city.scene : scene, camera);
  const dpr = canvas.width / innerWidth;
  const out = document.createElement('canvas');
  out.width = canvas.width; out.height = canvas.height;
  const ctx = out.getContext('2d');
  const bg = ctx.createRadialGradient(out.width / 2, out.height * 0.3, 0, out.width / 2, out.height * 0.3, out.width * 0.75);
  bg.addColorStop(0, T.background[0]); bg.addColorStop(0.55, T.background[1]); bg.addColorStop(1, T.background[2]);
  ctx.fillStyle = bg; ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, 0, 0);
  ctx.font = `700 ${12 * dpr}px ${T.font || '"Segoe UI", system-ui, sans-serif'}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  for (const el of (inCity() ? cityLabelsEl : labelsEl).children) {
    if (el.style.display === 'none' || !el.textContent) continue;
    const r = el.getBoundingClientRect(), x = (r.left + r.width / 2) * dpr, y = r.bottom * dpr;
    const w = ctx.measureText(el.textContent).width + 18 * dpr;
    ctx.fillStyle = el.classList.contains('boss') ? ((T.panel || {}).labelBoss || 'rgba(22,101,52,.92)') : ((T.panel || {}).label || 'rgba(12,24,17,.82)');
    ctx.beginPath(); ctx.roundRect(x - w / 2, y - 22 * dpr, w, 20 * dpr, 10 * dpr); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(el.textContent, x, y - 5 * dpr);
  }
  const cur = currentRoom();
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
  const a = document.createElement('a');
  a.href = out.toDataURL('image/png');
  a.download = `agentopolis-${inCity() ? 'ciudad' : cur ? cur.project : 'oficina'}-${stamp}.png`;
  a.click();
}
$('#snap').addEventListener('click', capture);
$('#customize').addEventListener('click', () => openSetup(CFG));

$('#rooms').addEventListener('click', e => {
  const b = e.target.closest('.chip'); if (!b) return;
  if (e.target.hasAttribute('data-remove')) { askRemove(projects.find(p => p.key === b.dataset.key)); return; }
  select(b.dataset.key);
});
$('#addProject').onclick = pickFolder;
$('#openBoard').onclick = () => select(GENERAL);
// los chips que no caben: la rueda los desplaza en horizontal y los bordes se difuminan
function fadeRooms() {
  const r = $('#rooms');
  r.classList.toggle('fade-l', r.scrollLeft > 1);
  r.classList.toggle('fade-r', r.scrollLeft + r.clientWidth < r.scrollWidth - 1);
}
$('#rooms').addEventListener('wheel', e => {
  const r = e.currentTarget; if (r.scrollWidth <= r.clientWidth) return;
  r.scrollLeft += e.deltaY || e.deltaX; e.preventDefault();
}, { passive: false });
$('#rooms').addEventListener('scroll', fadeRooms, { passive: true });
addEventListener('resize', fadeRooms);
$('#sessions').addEventListener('click', e => {
  const b = e.target.closest('.chip'); if (!b) return;
  session = b.dataset.id; refresh();
});
function askRemove(p) {
  if (!p) return;
  if (!p.term.open) { send('removeProject', { key: p.key }); return; }
  $('#removeText').textContent = `${p.name} tiene una conversación abierta. Si lo quitas se cierra, y lo que esté haciendo se interrumpe.`;
  $('#removeOk').onclick = () => { $('#remove').close(); send('removeProject', { key: p.key }); };
  $('#remove').showModal();
}
$('#removeCancel').onclick = () => $('#remove').close();

let lastRoomId = null;
function refresh() {
  const cur = currentRoom();
  if ((cur && cur.id) !== lastRoomId) { // cambio de sala: limpiar
    for (const [, e] of ents) dropEntity(e);
    ents.clear(); // los puestos los limpia syncEntities
    lastRoomId = cur && cur.id;
  }
  syncEntities(cur);
  board.update(boardData(cur));
  showGeneral(inGeneral());
  renderPanels();
  showProject(currentProject(), key => (projects.find(p => p.key === key) || { name: key }).name);
  refreshCity();
  markShadows(); wake();
}
setInterval(renderPanels, 1000);
setInterval(applyDaylight, DAYLIGHT_MS);

// ---------------------------------------------------------------- conexión con la aplicación
function setLive(ok, text) { $('#live').classList.toggle('off', !ok); $('#live span').textContent = text; }
on('snapshot', m => {
  for (const k of Object.keys(rooms)) delete rooms[k];
  Object.assign(rooms, m.rooms);
  projects = m.projects;
  setBoardProjects(projects);
  setLive(true, 'EN DIRECTO');
  if (!viewChosen && !projects.length) setView('city'); // aún no hay ninguna planta donde entrar
  viewChosen = true;
  refresh();
});
on('projects', m => { projects = m.projects; setBoardProjects(projects); refresh(); });
on('room', m => { rooms[m.room.id] = m.room; }); // justo después llega 'projects', que repinta
on('remove', m => { delete rooms[m.id]; });
on('select', m => select(m.key));
on('reload', () => { saveCamera(); location.reload(); }); // office.json cambiado: se monta de nuevo
on('warning', m => setLive(false, m.text));
on('dead', () => setLive(false, 'SE HA PARADO: CIERRA Y ABRE LA OFICINA'));
if (CFG.setup) openSetup(CFG); // primera vez
if (connected) send('ready'); else setLive(false, 'ABRE LA APLICACIÓN');

// ---------------------------------------------------------------- animación
// fps según actividad: 30 con movimiento, 20 con agentes trabajando, 2 en reposo; 0 con la pestaña oculta.
const clock = new THREE.Clock();
let lastFrame = 0, wakeUntil = 0, lastShadow = 0;
function wake(ms = 1500) { wakeUntil = Math.max(wakeUntil, performance.now() + ms); }
function targetFps() {
  if (document.hidden) return 0;
  if (drag || performance.now() < wakeUntil) return 30;
  if (inCity()) return floorsBusy && !calm.matches ? 20 : 2;
  for (const [, e] of ents) if (e.walk || e.next) return 30;
  const cur = currentRoom();
  const st0 = cur ? cur.iris.status : 'fuera';
  if (st0 === 'repartiendo' || st0 === 'pensando') return 20;
  for (const [, e] of ents) if (e.agent && e.agent.status === 'trabajando') return 20;
  return 2;
}
function loop(now) {
  requestAnimationFrame(loop);
  const fps = targetFps();
  if (!fps || now - lastFrame < 1000 / fps - 2) return;
  lastFrame = now;
  tick(now);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
function tick(now) {
  const delta = clock.getDelta(), t = clock.elapsedTime;
  const dt = Math.min(delta, 0.05); // al caminar no se dan saltos
  const spin = Math.min(delta, 0.6); // en reposo hay un fotograma cada 0,5 s
  if (inCity()) { tickCity(now, dt); return; }
  pulseBeacons(t);
  const cur = currentRoom(), irisSt = cur ? cur.iris.status : 'fuera';
  const busy = irisSt === 'repartiendo' || irisSt === 'pensando';
  holoCone.rotation.y += spin * (busy ? 2.2 : 0.4);
  holoCore.rotation.y -= spin * (busy ? 3 : 0.6);
  holoCore.position.y = 0.95 + Math.sin(t * 2) * 0.08;
  holoMat.opacity = busy ? 0.45 + Math.sin(t * 6) * 0.12 : 0.22;
  holoLight.intensity = busy ? 10 + Math.sin(t * 6) * 3 : 3;
  // Iris: gesticula al repartir
  const iu = iris.userData;
  iu.armR.rotation.x = busy ? -1.2 + Math.sin(t * 5) * 0.5 : 0;
  iu.head.rotation.y = busy ? Math.sin(t * 1.5) * 0.4 : 0;
  if (iu.star) iu.star.rotation.y += spin * 2;
  irisRing.material.opacity = 0.55 + Math.sin(t * 3) * 0.25;
  placeLabel(irisLabel, iris, 2.55);

  for (const [, e] of ents) {
    const p = e.person, u = p.userData, desk = DESKS[e.desk], a = e.agent || {};
    if (e.walk) {
      stepWalk(e, dt, t);
      shadowsDirty = true;
    } else if (e.next) { // de pie junto a Iris, o recién llegado a su mesa con el trabajo ya hecho
      if (now >= e.pauseUntil) { const go = e.next; e.next = null; go(e); }
    } else if (a.status === 'trabajando') { // teclear
      u.armL.rotation.x = -1.1 + Math.sin(t * 14 + e.desk) * 0.15;
      u.armR.rotation.x = -1.1 + Math.cos(t * 14 + e.desk) * 0.15;
      u.head.rotation.x = Math.sin(t * 2 + e.desk) * 0.05;
      p.position.y = 0;
    } else { // terminado: relajado
      u.armL.rotation.x = -0.3;
      u.armR.rotation.x = e.at === 'cafe' ? -1.1 + Math.sin(t * 0.8 + e.desk) * 0.25 : -0.3; // toma café
      u.head.rotation.x = -0.15;
    }
    if (e.link) for (const pk of e.link.packets) pk.position.copy(e.link.curve.getPoint((t * 0.45 + pk.userData.o) % 1));
    if (a.status === 'trabajando') desk.ring.material.opacity = 0.6 + Math.sin(t * 4 + e.desk) * 0.3;
    placeLabel(e.label, p, 2.3);
  }
  draw(now, scene);
}
function stepWalk(e, dt, t) {
  const p = e.person, u = p.userData, w = e.walk;
  let left = WALK_SPEED * dt;
  while (left > 0 && w.i < w.points.length - 1) {
    const to = w.points[w.i + 1], dir = to.clone().sub(p.position).setY(0), dist = dir.length();
    if (dist > 0.001) p.rotation.y = Math.atan2(dir.x, dir.z);
    if (dist > left) { p.position.addScaledVector(dir.normalize(), left); left = 0; } else { p.position.copy(to); left -= dist; w.i += 1; }
  }
  p.position.y = Math.abs(Math.sin(t * 11)) * 0.08;
  u.legs.rotation.x = Math.sin(t * 11) * 0.5;
  u.armL.rotation.x = u.armR.rotation.x = e.folder ? -1.2 : Math.sin(t * 11) * 0.4;
  if (w.i < w.points.length - 1) return;
  p.position.y = 0; u.legs.rotation.x = 0;
  e.walk = null; w.onEnd();
}
function tickCity(now, dt) {
  if (tween) stepTween(now);
  if (!inCity()) return; // acaba de entrar en una planta
  if (floorsBusy && !calm.matches) { driven += dt; city.drive(driven); }
  placeCityLabels();
  draw(now, city.scene);
}
function draw(now, what) {
  // sombras: solo cuando algo se ha movido, y como mucho 4 veces por segundo
  if (shadowsDirty && now - lastShadow > 250) { renderer.shadowMap.needsUpdate = true; shadowsDirty = false; lastShadow = now; }
  renderer.render(what, camera);
}
applyDaylight();
if (inCity()) setView('city'); // recarga por config desde la ciudad
wake(); requestAnimationFrame(loop);
setTimeout(() => { $('#hint').hidden = true; }, 8000);
