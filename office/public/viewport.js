// Encuadre de la cámara: la oficina se centra en el hueco que dejan libre la cabecera,
// los paneles laterales y la terminal, y se aleja lo justo para caber entera en él.

/** Ancho de la sala proyectada respecto a su alto (28×22 en isométrica, con margen). */
export const ROOM_ASPECT = 1.25;
/** Por debajo de esto el hueco no sirve (terminal maximizada, ventana estrecha) y se usa la ventana. */
const MIN_FREE_W = 320;
const MIN_FREE_H = 60;

/**
 * @typedef {{ left: number, top: number, right: number, bottom: number }} Box  // como DOMRect
 * @param {{ w: number, h: number, header?: Box|null, left?: Box|null, right?: Box|null, term?: Box|null }} m
 * @returns {{ x: number, y: number, w: number, h: number }} hueco libre en píxeles
 */
export function freeRect({ w, h, header = null, left = null, right = null, term = null }) {
  let x0 = left ? left.right : 0, x1 = right ? right.left : w;
  if (x1 - x0 < MIN_FREE_W) { x0 = 0; x1 = w; }
  const y0 = header ? header.bottom : 0;
  let y1 = term ? term.top : h;
  if (y1 - y0 < MIN_FREE_H) y1 = h;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Límites de una cámara ortográfica que pinta en toda la ventana (w×h) pero centra el
 * origen de la escena en `rect` y garantiza que quepan viewSize × (viewSize·ROOM_ASPECT) unidades.
 * @returns {{ left: number, right: number, top: number, bottom: number }}
 */
export function frustum({ w, h, rect, viewSize, roomAspect = ROOM_ASPECT }) {
  const unitsPerPx = Math.max(viewSize / rect.h, viewSize * roomAspect / rect.w);
  const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
  return { left: -cx * unitsPerPx, right: (w - cx) * unitsPerPx, top: cy * unitsPerPx, bottom: -(h - cy) * unitsPerPx };
}

/**
 * Alturas para una columna de rótulos: cada uno lo más cerca posible de la suya, sin pisarse y dentro de [min, max].
 * @param {number[]} ys alturas deseadas, de arriba abajo
 */
export function stackLabels(ys, gap, min, max) {
  const out = [];
  for (const y of ys) out.push(Math.max(y, out.length ? out.at(-1) + gap : min));
  for (let i = out.length - 1, limit = max; i >= 0; i--, limit = out[i + 1] - gap) out[i] = Math.min(out[i], limit);
  return out;
}

/**
 * ¿Va plegado un panel lateral? Lo que el usuario haga a mano manda; si no, el modo foco
 * los pliega y, sin modo foco, se pliegan solos mientras no haya subagentes que mostrar.
 * @param {{ manual: 'open'|'closed'|null, focus: boolean, hasAgents: boolean }} s
 */
export function isFolded({ manual, focus, hasAgents }) {
  if (manual) return manual === 'closed';
  return focus || !hasAgents;
}
