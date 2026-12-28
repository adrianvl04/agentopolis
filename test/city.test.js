'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '../office/public/city-plan.js')).href);

test('ningún edificio ni árbol se sale de la isla ni pisa una calle', async () => {
  const { planBlocks, farCorner, treeRadius, ISLAND_R, ROADS } = await load();
  const { buildings, trees } = planBlocks();
  assert.ok(buildings.length > 20 && trees.length > 50, 'la ciudad no se queda vacía');
  for (const b of buildings) {
    assert.ok(farCorner(b) < ISLAND_R, JSON.stringify(b));
    for (const { at, width } of ROADS) for (const [c, half] of [[b.x, b.w / 2], [b.z, b.d / 2]]) assert.ok(Math.abs(Math.abs(c) - at) > half + width / 2, JSON.stringify(b));
  }
  for (const t of trees) assert.ok(Math.hypot(t.x, t.z) + treeRadius(t) < ISLAND_R, JSON.stringify(t));
});

test('las calles llegan justo al borde de la isla', async () => {
  const { roadOutline, ROADS, ISLAND_R } = await load();
  for (const road of ROADS) for (const [x, z] of roadOutline(road)) assert.ok(Math.abs(Math.hypot(x, z) - ISLAND_R) < 1e-9);
});

test('los coches no se tocan, no salen de la isla y aparecen y desaparecen poco a poco', async () => {
  const { CARS, carAt, LAP_S, ISLAND_R } = await load();
  const lanes = CARS.map(c => [c.axis, c.side, c.dir].join());
  assert.equal(new Set(lanes).size, CARS.length, 'un carril por coche');
  for (let t = 0; t < LAP_S; t += 0.05) {
    const at = CARS.map(c => carAt(c, t)), next = CARS.map(c => carAt(c, t + 0.05));
    at.forEach((p, i) => {
      assert.ok(Math.hypot(p.x, p.z) < ISLAND_R);
      if (Math.hypot(p.x - next[i].x, p.z - next[i].z) > 1) assert.ok(p.size < 0.1 && next[i].size < 0.1, 'solo salta cuando no se ve');
      for (const q of at.slice(0, i)) assert.ok(Math.hypot(p.x - q.x, p.z - q.z) > 1 || Math.min(p.size, q.size) < 0.1);
    });
  }
});

test('cada persona sale una sola vez y en una fachada que se ve', async () => {
  const { facing, seatPeople } = await load();
  const spots = ['z-1', 'z1', 'x-1', 'x1'].flatMap(side => [0, 1, 2, 3].map(i => ({ side, i })));
  for (const [theta, sides] of [[Math.PI / 4, ['z1', 'x1']], [3 * Math.PI / 4, ['z-1', 'x1']], [-3 * Math.PI / 4, ['z-1', 'x-1']], [-Math.PI / 4, ['z1', 'x-1']]]) {
    assert.deepEqual(facing(theta), sides);
    const seated = seatPeople(['Iris', 'Leo', 'Mia'], spots, sides);
    assert.deepEqual(seated.map(s => s.name), ['Iris', 'Leo', 'Mia']);
    assert.equal(new Set(seated.map(s => s.spot)).size, 3);
    assert.ok(seated.every(s => sides.includes(s.spot.side)));
  }
  assert.equal(seatPeople(Array(20).fill('x'), spots, ['z1', 'x1']).length, 8, 'los que no caben se cuentan en el rótulo');
  assert.deepEqual(seatPeople([], spots, ['z1', 'x1']), []);
});
