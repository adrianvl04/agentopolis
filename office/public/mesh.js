// Piezas básicas que comparten la planta y la ciudad.
import * as THREE from './vendor/three.module.min.js';

export const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...o });

/** Marca un material que usan varias piezas: no se libera al quitar una de ellas. */
export function shared(material) { material.userData.shared = true; return material; }

/** Caja con sombras, añadida a `parent`. */
export function box(parent, w, h, d, material, x = 0, y = 0, z = 0) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  b.position.set(x, y, z); b.castShadow = true; b.receiveShadow = true;
  parent.add(b); return b;
}

/** Mezcla de dos colores (0 = a, 1 = b). */
export const mix = (a, b, k) => new THREE.Color(a).lerp(new THREE.Color(b), k);
