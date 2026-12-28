// La ciudad: tu edificio, con una planta por proyecto y General en el ático, rodeado de calles y edificios de adorno.
// Solo el edificio cuenta algo: ventanas encendidas y siluetas = trabajando; luz roja = algo ha fallado.
import * as THREE from './vendor/three.module.min.js';
import { mat, box, mix } from './mesh.js';
import { brandSign } from './decor.js';

const FLOOR_H = 2.1, BASE_H = 0.9;
const BODY = { w: 9.6, d: 7.4 }, ATTIC = { w: 7.4, d: 5.6 };
const ISLAND_R = 28, ROAD = 7.6, OUTER_ROAD = 18;
const MAX_PEOPLE = 6; // siluetas por fachada
const COLORS = { windowOff: '#5b6b7a', lit: '#ffd98a', failed: '#ff4a4a' };

/** Números pseudoaleatorios siempre iguales: la ciudad no cambia de una vez a otra. */
function seeded(seed) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}

/** Muchas copias de una pieza en una sola llamada de dibujo. items: { p, s, c? } */
function instanced(parent, geometry, material, items, shadow = true) {
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const dummy = new THREE.Object3D();
  items.forEach(({ p, s, c }, i) => {
    dummy.position.set(...p); dummy.scale.set(...s); dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    if (c) mesh.setColorAt(i, c);
  });
  mesh.castShadow = mesh.receiveShadow = shadow;
  parent.add(mesh);
  return mesh;
}
const unitBox = new THREE.BoxGeometry(1, 1, 1);

// ---------------------------------------------------------------- decorado
function addStreets(scene, theme) {
  const ground = new THREE.Mesh(new THREE.CylinderGeometry(ISLAND_R, ISLAND_R, 0.6, 72), mat(mix(theme.floor, '#5f9a5a', 0.55)));
  ground.position.y = -0.3; ground.receiveShadow = true; scene.add(ground);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(ISLAND_R + 0.3, ISLAND_R - 0.6, 1, 72), mat(theme.plinth));
  rim.position.y = -0.85; scene.add(rim);
  const asphalt = mat(mix(theme.metal, '#3b3f46', 0.6)), dashes = [];
  for (const [at, width] of [[ROAD, 2.4], [OUTER_ROAD, 1.8]]) for (const s of [-1, 1]) {
    const len = 2 * Math.sqrt(ISLAND_R ** 2 - (at + width / 2) ** 2);
    box(scene, width, 0.04, len, asphalt, s * at, 0.02, 0).castShadow = false;
    box(scene, len, 0.04, width, asphalt, 0, 0.025, s * at).castShadow = false;
    for (let d = -len / 2 + 1; d < len / 2 - 1; d += 2) {
      if ([ROAD, OUTER_ROAD].some(r => Math.abs(Math.abs(d + 0.4) - r) < 1.6)) continue; // cruces
      dashes.push({ p: [s * at, 0.05, d + 0.4], s: [0.1, 0.02, 0.8] }, { p: [d + 0.4, 0.05, s * at], s: [0.8, 0.02, 0.1] });
    }
  }
  instanced(scene, unitBox, new THREE.MeshBasicMaterial({ color: '#e8e4d8' }), dashes, false);
  // acera alrededor del edificio
  box(scene, 12.6, 0.12, 12.6, mat(mix(theme.wall, '#9aa3a8', 0.4)), 0, 0.06, 0);
}

/** Manzanas de adorno: edificios bajos cerca y más altos lejos, para no tapar el tuyo. */
function addBlocks(scene, theme) {
  const rnd = seeded(20261), buildings = [], windows = [], trunks = [], crowns = [];
  const tints = [theme.wall, theme.wood, theme.chair, theme.window, theme.plinth].map(c => mix(c, '#c9c5bb', 0.45));
  const tree = (x, z, k = 0.8 + rnd() * 0.5) => {
    trunks.push({ p: [x, 0.35 * k, z], s: [0.16 * k, 0.7 * k, 0.16 * k] });
    crowns.push({ p: [x, 1.2 * k, z], s: [0.65 * k, 0.8 * k, 0.65 * k], c: mix('#3f9d58', '#7aa84a', rnd()) });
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
      const bw = 2.1 + rnd() * 0.9, bd = 2.1 + rnd() * 0.9, bh = 1.6 + rnd() * dist * 0.2;
      buildings.push({ p: [x, bh / 2, z], s: [bw, bh, bd], c: tints[Math.floor(rnd() * tints.length)] });
      for (let y = 0.8; y < bh - 0.4; y += 0.9) for (const o of [-0.25, 0.25]) for (const s of [-1, 1]) {
        windows.push({ p: [x + o * bw, y, z + s * bd / 2], s: [bw * 0.26, 0.42, 0.05] }, { p: [x + s * bw / 2, y, z + o * bd], s: [0.05, 0.42, bd * 0.26] });
      }
    }
  }
  for (const s of [-1, 1]) for (const o of [-5.5, -2.8, 2.8, 5.5]) { tree(s * 5.7, o, 0.8); if (Math.abs(o) < 5) tree(o, s * 5.7, 0.8); }
  instanced(scene, unitBox, mat('#ffffff'), buildings);
  instanced(scene, unitBox, mat(mix(theme.chair, '#4b5a68', 0.5), { roughness: 0.3 }), windows, false);
  instanced(scene, unitBox, mat('#6b4a35'), trunks);
  instanced(scene, new THREE.IcosahedronGeometry(1, 0), mat('#ffffff', { flatShading: true }), crowns);
}

function addStreetLamps(scene, theme) {
  const posts = [], heads = [];
  for (const a of [-14, -5, 5, 14]) for (const s of [-1, 1]) for (const [x, z] of [[a, s * (ROAD + 1.5)], [s * (ROAD + 1.5), a]]) {
    posts.push({ p: [x, 0.8, z], s: [0.08, 1.6, 0.08] }); heads.push({ p: [x, 1.65, z], s: [0.26, 0.14, 0.26] });
  }
  instanced(scene, unitBox, mat(theme.metal), posts, false);
  const glow = mat('#fff3d0', { emissive: '#ffd58a', emissiveIntensity: 0 });
  instanced(scene, unitBox, glow, heads, false);
  return glow;
}

const LANE = 2 * Math.sqrt(ISLAND_R ** 2 - (ROAD + 1.2) ** 2) - 2;
function addCars(scene) {
  const glass = mat('#26313d'), wheels = mat('#15181c');
  return [['#e4572e', 0, 1, 2.6], ['#f3c13a', 1, -1, 2.1], ['#3a86c8', 0, -1, 1.8], ['#f5f5f0', 1, 1, 2.9], ['#58a55c', 0, 1, 2.3]].map(([color, axis, side, speed], i) => {
    const g = new THREE.Group();
    box(g, 0.6, 0.26, 1.2, mat(color), 0, 0.28, 0); box(g, 0.52, 0.22, 0.6, glass, 0, 0.5, -0.05); box(g, 0.64, 0.14, 0.9, wheels, 0, 0.13, 0);
    g.traverse(o => { o.castShadow = false; }); // se mueven: no obligan a recalcular las sombras
    scene.add(g);
    const place = d => {
      const lane = side * ROAD + (i % 2 ? 0.55 : -0.55), dir = i % 2 ? 1 : -1;
      const along = dir * (((d * speed + i * 11) % LANE) - LANE / 2);
      if (axis) { g.position.set(along, 0.04, lane); g.rotation.y = dir * Math.PI / 2; } else { g.position.set(lane, 0.04, along); g.rotation.y = dir > 0 ? 0 : Math.PI; }
    };
    place(0);
    return place;
  });
}

// ---------------------------------------------------------------- edificio
const bodyGeo = new THREE.CapsuleGeometry(0.2, 0.42, 3, 8), headGeo = new THREE.SphereGeometry(0.17, 10, 8);

/** Ventanas de las cuatro fachadas: { p, s, front } y, por fachada, dónde se pone cada silueta. */
function facade({ w, d }, y) {
  const windows = [], spots = [];
  const nx = Math.floor(w / 1.75), nz = Math.floor(d / 1.75);
  for (const s of [-1, 1]) {
    for (let i = 0; i < nx; i++) {
      const x = (i + 0.5) * w / nx - w / 2;
      windows.push({ p: [x, y, s * d / 2], s: [w / nx - 0.35, 1.25, 0.1] }); spots.push({ side: `z${s}`, p: [x, y - 0.25, s * (d / 2 + 0.06)] });
    }
    for (let i = 0; i < nz; i++) {
      const z = (i + 0.5) * d / nz - d / 2;
      windows.push({ p: [s * w / 2, y, z], s: [0.1, 1.25, d / nz - 0.35] }); spots.push({ side: `x${s}`, p: [s * (w / 2 + 0.06), y - 0.25, z] });
    }
  }
  return { windows, spots };
}

/**
 * @param {object} theme tema de la oficina
 * @param {object} brand marca, para el cartel de la azotea
 * @param {{ colorFor: (name: string) => string, onReady: () => void }} o
 */
export function createCity(theme, brand, { colorFor, onReady }) {
  const scene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight(...theme.hemiLight);
  const sun = new THREE.DirectionalLight(...theme.sunLight);
  sun.position.set(24, 40, 14); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006;
  Object.assign(sun.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, near: 1, far: 110 });
  scene.add(hemi, sun);
  addStreets(scene, theme); addBlocks(scene, theme);
  const streetGlow = addStreetLamps(scene, theme), cars = addCars(scene);

  const wall = mat(theme.wall), slab = mat(theme.plinth), base = mat(theme.woodDark);
  box(scene, BODY.w + 0.6, BASE_H, BODY.d + 0.6, base, 0, BASE_H / 2, 0);
  for (const [x, z, w, d] of [[0, BODY.d / 2 + 0.31, 2, 0.1], [BODY.w / 2 + 0.31, 0, 0.1, 2]]) box(scene, w, 0.72, d, mat(theme.glass, { emissive: theme.accent, emissiveIntensity: 0.25 }), x, 0.42, z);

  // azotea: sube y baja con el número de plantas
  const roof = new THREE.Group(); scene.add(roof);
  box(roof, ATTIC.w + 0.5, 0.2, ATTIC.d + 0.5, slab, 0, 0.1, 0);
  box(roof, 1.6, 0.8, 1.4, wall, 1.8, 0.6, -1.2); box(roof, 0.06, 1.8, 0.06, base, -2.8, 1.1, -1.8);
  for (const x of [-2.2, 2.2]) box(roof, 0.12, 0.5, 0.12, base, x, 0.4, ATTIC.d / 2);
  brandSign(roof, brand, theme, { x: 0, y: 1.3, z: ATTIC.d / 2 + 0.02, w: 6, h: 1.5 }).then(onReady).catch(err => console.error('Cartel de la azotea no dibujado:', err));

  const shirts = new Map();
  const shirt = name => { const c = colorFor(name); if (!shirts.has(c)) shirts.set(c, new THREE.MeshBasicMaterial({ color: mix(c, '#000000', 0.15) })); return shirts.get(c); };
  const headMat = new THREE.MeshBasicMaterial({ color: '#5a3a22' });

  let built = [], signature = null, height = 0, night = 0;

  function buildFloor(key, i, attic) {
    const size = attic ? ATTIC : BODY, y = BASE_H + i * FLOOR_H;
    const group = new THREE.Group(); scene.add(group);
    const edge = mat(theme.plinth), lamp = mat(COLORS.failed, { emissive: COLORS.failed, emissiveIntensity: 2 }), glass = mat(COLORS.windowOff, { roughness: 0.3 });
    // la losa del ático es la terraza, del ancho del edificio
    box(group, BODY.w + 0.4, 0.22, BODY.d + 0.4, edge, 0, y + 0.11, 0);
    const body = box(group, size.w, FLOOR_H - 0.22, size.d, wall, 0, y + 0.22 + (FLOOR_H - 0.22) / 2, 0);
    if (attic) for (const x of [-1, 1]) for (const z of [-1, 1]) box(group, 0.6, 0.5, 0.6, mat('#3f9d58'), x * (BODY.w / 2 - 0.35), y + 0.47, z * (BODY.d / 2 - 0.35));
    const { windows, spots } = facade(size, y + 0.22 + (FLOOR_H - 0.22) / 2);
    const panes = instanced(group, unitBox, glass, windows, false);
    const alarms = [-1, 1].flatMap(x => [-1, 1].map(z => box(group, 0.3, 0.3, 0.3, lamp, x * (BODY.w / 2 + 0.2), y + 0.4, z * (BODY.d / 2 + 0.2))));
    const people = new THREE.Group(); group.add(people);
    group.traverse(o => { o.userData.key = key; });
    return { key, group, edge, glass, panes, alarms, people, spots, y, body, shown: null };
  }
  function dropFloor(f) {
    f.people.clear(); // sus piezas son compartidas
    f.group.traverse(o => {
      if (!o.isMesh) return;
      if (o.geometry !== unitBox) o.geometry.dispose();
      if (o.material !== wall) o.material.dispose();
    });
    f.panes.dispose();
    scene.remove(f.group);
  }
  function showPeople(f, names) {
    f.people.clear();
    const used = {};
    for (const { side, p } of f.spots) {
      const i = used[side] = (used[side] ?? -1) + 1;
      if (i >= Math.min(names.length, MAX_PEOPLE)) continue;
      const torso = new THREE.Mesh(bodyGeo, shirt(names[i])), head = new THREE.Mesh(headGeo, headMat);
      torso.position.set(...p); head.position.set(p[0], p[1] + 0.56, p[2]);
      const flat = side[0] === 'z' ? [1, 1, 0.25] : [0.25, 1, 1];
      torso.scale.set(...flat); head.scale.set(...flat);
      torso.userData.key = head.userData.key = f.key;
      f.people.add(torso, head);
    }
  }
  function paint(f) {
    const { people, failed } = f.state, on = people.length > 0;
    f.glass.color.set(on ? COLORS.lit : failed ? '#7a3b3b' : COLORS.windowOff);
    f.glass.emissive.set(on ? COLORS.lit : failed ? COLORS.failed : '#000000');
    f.glass.emissiveIntensity = on ? 0.55 + night * 0.35 : 0.25;
    for (const a of f.alarms) a.visible = failed;
  }

  /** Pone el edificio al día. @returns {boolean} si ha cambiado su forma (hay que rehacer sombras y encuadre) */
  function update(floors) {
    const next = JSON.stringify(floors.map(f => f.key)), rebuilt = next !== signature;
    if (rebuilt) {
      signature = next;
      built.forEach(dropFloor);
      built = floors.map((f, i) => buildFloor(f.key, i, i === floors.length - 1));
      height = BASE_H + floors.length * FLOOR_H;
      roof.position.y = height;
    }
    floors.forEach((state, i) => {
      const f = built[i], names = state.people.join('|');
      f.state = state;
      if (f.shown !== names) { f.shown = names; showPeople(f, state.people); }
      paint(f);
    });
    return rebuilt;
  }
  /** Resalta la planta elegida y la que está bajo el ratón. */
  function mark(selected, hover) {
    for (const f of built) {
      const on = f.key === hover || f.key === selected;
      f.edge.emissive.set(on ? theme.accent : '#000000');
      f.edge.emissiveIntensity = f.key === hover ? 0.9 : 0.45;
    }
  }

  const ray = new THREE.Raycaster();
  return {
    scene, hemi, sun, update, mark,
    get height() { return height; },
    /** Clave de la planta en ese punto de la ventana (coordenadas -1..1), o null. */
    pick(ndc, camera) {
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObjects(built.map(f => f.group), true)[0];
      return hit ? hit.object.userData.key : null;
    },
    /** Esquinas de cada planta, para colocar su rótulo al lado del edificio. */
    anchors: () => built.map(f => ({ key: f.key, y: f.y + FLOOR_H / 2, x: BODY.w / 2 + 0.4, z: BODY.d / 2 + 0.4 })),
    setNight(n) { night = n; streetGlow.emissiveIntensity = n * 1.6; for (const f of built) paint(f); },
    /** Mueve los coches: `driven` son los segundos que llevan circulando. */
    drive(driven) { for (const place of cars) place(driven); }
  };
}
