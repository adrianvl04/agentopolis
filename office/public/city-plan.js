// El plano de la ciudad: qué va en cada sitio. Sin Three.js ni DOM, para poder comprobarlo con tests.
export const ISLAND_R = 28, ROAD = 7.6, OUTER_ROAD = 18;
export const ROADS = [{ at: ROAD, width: 2.4 }, { at: OUTER_ROAD, width: 1.8 }];
const EDGE = 0.4; // aire entre lo construido y el borde de la isla

/** Números pseudoaleatorios siempre iguales: la ciudad no cambia de una vez a otra. */
function seeded(seed) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}

const CORNERS = 6; // tramos con los que se redondea cada extremo
/** Contorno [x, z] de una calle a lo largo de z, con los extremos cortados por el borde redondo de la isla. */
export function roadOutline({ at, width }) {
  const end = Array.from({ length: CORNERS + 1 }, (_, i) => {
    const x = at - width / 2 + width * i / CORNERS;
    return [x, Math.sqrt(ISLAND_R ** 2 - x ** 2)];
  });
  return [...end, ...end.map(([x, z]) => [x, -z]).reverse()];
}

export const farCorner = b => Math.hypot(Math.abs(b.x) + b.w / 2, Math.abs(b.z) + b.d / 2);
export const treeRadius = t => 0.65 * t.k;
/**
 * Manzanas de adorno: edificios bajos cerca y más altos lejos, para no tapar el tuyo.
 * @returns {{ buildings: Array<{ x, z, w, d, h, tint }>, trees: Array<{ x, z, k, hue }> }} tint y hue van de 0 a 1
 */
export function planBlocks() {
  const rnd = seeded(20261), buildings = [], trees = [];
  const tree = (x, z, k = 0.8 + rnd() * 0.5) => {
    const t = { x, z, k, hue: rnd() };
    if (Math.hypot(x, z) + treeRadius(t) <= ISLAND_R - EDGE) trees.push(t);
  };
  const centers = [-22, -12.8, 0, 12.8, 22];
  for (const cx of centers) for (const cz of centers) {
    const dist = Math.hypot(cx, cz);
    if (!dist || dist > 26) continue;
    const sizeOf = c => (c === 0 ? 11 : Math.abs(c) > 20 ? 5 : 7);
    const w = sizeOf(cx), d = sizeOf(cz);
    const nx = Math.max(1, Math.round(w / 3.7)), nz = Math.max(1, Math.round(d / 3.7));
    const park = rnd() < 0.22;
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const x = cx - w / 2 + (i + 0.5) * w / nx, z = cz - d / 2 + (j + 0.5) * d / nz;
      if (park || rnd() < 0.2) { for (let k = 0; k < 3; k++) tree(x + (rnd() - 0.5) * 2.4, z + (rnd() - 0.5) * 2.4); continue; }
      const b = { x, z, w: 2.1 + rnd() * 0.9, d: 2.1 + rnd() * 0.9, h: 1.6 + rnd() * dist * 0.2, tint: rnd() };
      if (farCorner(b) <= ISLAND_R - EDGE) buildings.push(b);
    }
  }
  for (const s of [-1, 1]) for (const o of [-5.5, -2.8, 2.8, 5.5]) { tree(s * 5.7, o, 0.8); if (Math.abs(o) < 5) tree(o, s * 5.7, 0.8); }
  return { buildings, trees };
}

// ---------------------------------------------------------------- coches
const SPEED = 2.3, FADE = 2.5;
const HALF_LANE = Math.sqrt(ISLAND_R ** 2 - (ROAD + 1.2) ** 2) - 1;
const LANE = 2 * HALF_LANE;
export const LAP_S = LANE / SPEED;
/** Cada coche tiene su carril (eje, lado y sentido). Van igual de rápido, con salidas elegidas para no coincidir en los cruces. */
export const CARS = [
  { color: '#e4572e', axis: 0, side: 1, dir: 1, start: 0 },
  { color: '#f3c13a', axis: 1, side: -1, dir: 1, start: 31 },
  { color: '#3a86c8', axis: 0, side: -1, dir: -1, start: 24 },
  { color: '#f5f5f0', axis: 1, side: 1, dir: -1, start: 13 },
  { color: '#58a55c', axis: 0, side: 1, dir: -1, start: 47 }
];
/** Dónde está un coche tras `driven` segundos. size va de 0 a 1: aparece y desaparece poco a poco en los extremos. */
export function carAt({ axis, side, dir, start }, driven) {
  const done = (driven * SPEED + start) % LANE, along = dir * (done - HALF_LANE);
  const lane = side * ROAD + (axis ? 1 : -1) * dir * 0.55; // por la derecha
  const size = Math.min(1, done / FADE, (LANE - done) / FADE);
  return axis ? { x: along, z: lane, turn: dir * Math.PI / 2, size } : { x: lane, z: along, turn: dir > 0 ? 0 : Math.PI, size };
}

// ---------------------------------------------------------------- siluetas
/** Las dos fachadas que se ven con la cámara girada `theta`. */
export const facing = theta => [`z${Math.cos(theta) < 0 ? -1 : 1}`, `x${Math.sin(theta) < 0 ? -1 : 1}`];
/**
 * Reparte a la gente entre las fachadas que se ven: una ventana para cada uno y nadie repetido.
 * @param {string[]} names
 * @param {Array<{ side: string }>} spots ventanas de las cuatro fachadas
 * @param {string[]} sides fachadas a la vista
 */
export function seatPeople(names, spots, sides) {
  const free = sides.map(side => spots.filter(s => s.side === side));
  const order = Array.from({ length: Math.max(...free.map(f => f.length)) }, (_, i) => free.flatMap(f => f.slice(i, i + 1))).flat();
  return names.slice(0, order.length).map((name, i) => ({ name, spot: order[i] }));
}
