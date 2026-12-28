// Decoración configurable de la oficina: cartel de marca, zonas de equipo y accesorios.
// Todo sale de la configuración (office.json y estilo); si falta algo, no se dibuja.
import * as THREE from './vendor/three.module.min.js';
import { shared } from './mesh.js';

const SPARK = 'M12 0c.6 5.9 5.5 10.8 11.4 11.4v.2C17.5 12.2 12.6 17.1 12 23h-.2C11.2 17.1 6.3 12.2.4 11.6v-.2C6.3 10.8 11.2 5.9 11.8 0h.2Z';

const SIGN_BACKGROUND = '#16161c'; // oscuro en todos los estilos: el texto es blanco

/** Texto oscuro sobre colores claros, blanco sobre oscuros. */
export function inkFor(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#fff';
  const n = parseInt(m[1], 16), lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.62 ? '#16161c' : '#fff';
}

function loadImage(src) {
  return new Promise(resolve => {
    if (!src) return resolve(null);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null); // sin logo: el cartel queda solo con texto
    img.src = src;
  });
}

const FONT_WAIT_MS = 2500;
/** Espera a que las fuentes indicadas estén cargadas (con tope), para no pintar con la de reserva. */
export function fontsReady(specs) {
  if (!document.fonts) return Promise.resolve();
  const load = Promise.all(specs.map(s => document.fonts.load(s).catch(() => {})));
  return Promise.race([load, new Promise(r => setTimeout(r, FONT_WAIT_MS))]);
}

/** Tamaño de letra (≤ size) con el que `measure(size)` no pasa de maxW. */
function fitSize(size, maxW, measure, min = 10) {
  const w = measure(size);
  return w <= maxW ? size : Math.max(min, Math.floor(size * maxW / w));
}

export function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Wordmark "Sol✦Mar": partes de texto separadas por el destello. Devuelve el ancho dibujado. */
function drawWordmark(ctx, parts, { x, y, size, font, color, spark }) {
  ctx.font = `700 ${size}px ${font}`;
  ctx.textBaseline = 'alphabetic';
  let cx = x;
  parts.forEach((p, i) => {
    ctx.fillStyle = color; ctx.fillText(p, cx, y); cx += ctx.measureText(p).width;
    if (i < parts.length - 1) {
      const s = size * 0.42;
      ctx.save(); ctx.translate(cx + size * 0.04, y - size * 0.62); ctx.scale(s / 24, s / 24);
      ctx.fillStyle = spark; ctx.fill(new Path2D(SPARK)); ctx.restore();
      cx += s + size * 0.08;
    }
  });
  return cx - x;
}

/**
 * Cartel luminoso de la marca en la pared del fondo.
 * @param {THREE.Scene} scene
 * @param {{ name?: string, wordmark?: string[], tagline?: string, logo?: string }} brand
 * @param {object} theme
 * @param {{ x: number, y: number, z: number, w: number, h: number }} at
 */
export async function brandSign(scene, brand, theme, at) {
  if (!brand || !brand.name) return null;
  const font = theme.displayFont || 'Georgia, serif', bodyFont = theme.font || 'sans-serif';
  await fontsReady([`700 120px ${font}`, `600 26px ${bodyFont}`]);
  const logo = await loadImage(brand.logo);
  const accent = theme.accent || '#d4a03a';
  const parts = Array.isArray(brand.wordmark) && brand.wordmark.length ? brand.wordmark.map(String) : [String(brand.name)];
  const tex = canvasTexture(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = SIGN_BACKGROUND;
    ctx.beginPath(); ctx.roundRect(4, 4, w - 8, h - 8, 28); ctx.fill();
    ctx.strokeStyle = accent; ctx.lineWidth = 4; ctx.stroke();
    const logoSize = logo ? 170 : 0, gap = logo ? 34 : 0, pad = 48;
    // ancho del wordmark: texto + destello y aire (igual que en drawWordmark)
    const wordW = s => { ctx.font = `700 ${s}px ${font}`; return parts.reduce((a, p) => a + ctx.measureText(p).width, 0) + (parts.length - 1) * s * 0.5; };
    const size = fitSize(120, w - 2 * pad - logoSize - gap, wordW, 36);
    const textW = wordW(size);
    const x0 = (w - (logoSize + gap + textW)) / 2;
    if (logo) ctx.drawImage(logo, x0, (h - logoSize) / 2 - 6, logoSize, logoSize);
    drawWordmark(ctx, parts, { x: x0 + logoSize + gap, y: 160, size, font, color: '#ffffff', spark: accent });
    if (brand.tagline) {
      const tag = String(brand.tagline).toUpperCase();
      const ts = fitSize(26, w - 2 * pad, s => { ctx.font = `600 ${s}px ${bodyFont}`; return ctx.measureText(tag).width; });
      ctx.font = `600 ${ts}px ${bodyFont}`; ctx.fillStyle = accent; ctx.textAlign = 'center';
      ctx.fillText(tag, w / 2, 214);
    }
  });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(at.w, at.h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  sign.position.set(at.x, at.y, at.z);
  scene.add(sign);
  const glow = new THREE.PointLight(accent, 4, 7);
  glow.position.set(at.x, at.y, at.z + 1.2);
  scene.add(glow);
  return sign;
}

/**
 * Alfombra de cada equipo con su nombre pintado en el suelo, donde no lo tapan las etiquetas de los agentes.
 * @param {THREE.Scene} scene
 * @param {Array<{ label: string, color: string, pod: number }>} teams
 * @param {Array<[number, number]>} pods centro [x, z] de cada isla
 */
const NAME = { w: 5.6, h: 0.96 }; // rótulo del equipo, a continuación de la alfombra
export async function teamZones(scene, teams, pods, theme) {
  const font = theme.font || 'sans-serif';
  await fontsReady([`800 118px ${font}`]);
  for (const t of teams || []) {
    const p = pods[t.pod];
    if (!p) continue;
    const [px, pz] = p;
    const rug = new THREE.Mesh(new THREE.PlaneGeometry(8.4, 3.4),
      new THREE.MeshStandardMaterial({ color: t.color, transparent: true, opacity: 0.32, roughness: 1 }));
    rug.rotation.x = -Math.PI / 2; rug.position.set(px, 0.056, pz - 0.15); rug.receiveShadow = true;
    scene.add(rug);
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(rug.geometry), new THREE.LineBasicMaterial({ color: t.color }));
    edge.rotation.x = -Math.PI / 2; edge.position.set(px, 0.058, pz - 0.15);
    scene.add(edge);

    const tex = canvasTexture(1024, 176, (ctx, w, h) => {
      ctx.fillStyle = t.color; ctx.beginPath(); ctx.roundRect(0, -40, w, h + 40, 36); ctx.fill();
      const text = String(t.label ?? ''), font1 = s => `800 ${s}px ${font}`;
      const size = fitSize(118, w - 90, s => { ctx.font = font1(s); return ctx.measureText(text).width; });
      ctx.font = font1(size); ctx.fillStyle = inkFor(t.color); ctx.textBaseline = 'middle';
      ctx.fillText(text, 45, h / 2 + 4);
    });
    const label = new THREE.Mesh(new THREE.PlaneGeometry(NAME.w, NAME.h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false, depthWrite: false }));
    label.rotation.x = -Math.PI / 2; label.position.set(px - 4.2 + NAME.w / 2, 0.064, pz + 1.55 + NAME.h / 2);
    scene.add(label);
  }
}

/**
 * Añade un accesorio a un personaje de makePerson (cara hacia +z, cabeza en y≈1.38).
 * @param {THREE.Group} person
 * @param {'gafas'|'auriculares'|'gorra'|'corbata'|'lazo'|undefined} kind
 * @param {{ accent: string, hair: THREE.Material, shirt: string }} c
 */
// materiales compartidos por color: todos los personajes reutilizan los mismos
const accessoryMats = new Map();
function accessoryMat(color) {
  if (!accessoryMats.has(color)) accessoryMats.set(color, shared(new THREE.MeshStandardMaterial({ color, roughness: 0.6 })));
  return accessoryMats.get(color);
}

export function addAccessory(person, kind, c) {
  const m = accessoryMat;
  const add = (geo, mat, x, y, z) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = true; person.add(o); return o; };
  const dark = m('#111114'), gold = m(c.accent);
  switch (kind) {
    case 'gafas':
      // por delante de la cara (esfera r=0.24 centrada en y=1.38)
      for (const x of [-0.09, 0.09]) add(new THREE.TorusGeometry(0.06, 0.014, 6, 16), dark, x, 1.4, 0.245);
      add(new THREE.BoxGeometry(0.06, 0.015, 0.015), dark, 0, 1.41, 0.25);
      break;
    case 'auriculares':
      // el medio toro ya forma el arco de oreja a oreja (plano XY), por encima de la cabeza
      add(new THREE.TorusGeometry(0.27, 0.025, 6, 20, Math.PI), dark, 0, 1.4, 0);
      for (const x of [-0.26, 0.26]) add(new THREE.BoxGeometry(0.07, 0.14, 0.12), gold, x, 1.36, 0);
      break;
    case 'gorra':
      // copa por encima del pelo (llega a y≈1.66) y visera al frente
      add(new THREE.CylinderGeometry(0.27, 0.275, 0.14, 20), m(c.shirt), 0, 1.6, 0);
      add(new THREE.BoxGeometry(0.34, 0.025, 0.2), m(c.shirt), 0, 1.54, 0.28);
      break;
    case 'corbata':
      add(new THREE.BoxGeometry(0.09, 0.32, 0.03), gold, 0, 0.92, 0.265);
      add(new THREE.BoxGeometry(0.11, 0.06, 0.035), gold, 0, 1.1, 0.26);
      break;
    case 'lazo':
      for (const x of [-0.07, 0.07]) add(new THREE.BoxGeometry(0.11, 0.08, 0.05), gold, x, 1.58, -0.17).rotation.z = x > 0 ? -0.4 : 0.4;
      add(new THREE.SphereGeometry(0.035, 8, 6), gold, 0, 1.58, -0.17);
      break;
    default:
      break;
  }
}
