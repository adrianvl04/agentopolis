'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '../office/public/viewport.js')).href);
const box = (left, top, right, bottom) => ({ left, top, right, bottom });
const W = 1920, H = 1000;
const HEADER = box(14, 14, 1906, 72);

test('sin paneles ni terminal, el hueco libre es todo lo que queda bajo la cabecera', async () => {
  const { freeRect } = await load();
  assert.deepEqual(freeRect({ w: W, h: H, header: HEADER }), { x: 0, y: 72, w: W, h: H - 72 });
});

test('el hueco queda entre paneles asimétricos y encima de la terminal', async () => {
  const { freeRect } = await load();
  const r = freeRect({ w: W, h: H, header: HEADER, left: box(14, 86, 314, 986), right: box(1566, 86, 1906, 986), term: box(328, 540, 1552, 986) });
  assert.deepEqual(r, { x: 314, y: 72, w: 1566 - 314, h: 540 - 72 });
});

test('si la terminal lo tapa casi todo (maximizada), se ignora y se usa la ventana', async () => {
  const { freeRect } = await load();
  const r = freeRect({ w: W, h: H, header: HEADER, term: box(14, 86, 1906, 986) });
  assert.equal(r.y, 72);
  assert.equal(r.h, H - 72);
});

test('en una ventana estrecha con paneles anchos no se queda sin hueco horizontal', async () => {
  const { freeRect } = await load();
  const r = freeRect({ w: 600, h: 800, header: box(14, 14, 586, 72), left: box(14, 86, 300, 786), right: box(300, 86, 586, 786) });
  assert.equal(r.x, 0);
  assert.equal(r.w, 600);
});

test('el centro de la escena cae en el centro del hueco libre', async () => {
  const { frustum } = await load();
  const rect = { x: 314, y: 72, w: 1252, h: 468 };
  const f = frustum({ w: W, h: H, rect, viewSize: 30 });
  // el origen (0,0) proyecta en NDC x = (0 - left) / (right - left), igual que el centro del hueco en píxeles
  const ndcX = -f.left / (f.right - f.left), ndcY = f.top / (f.top - f.bottom);
  assert.ok(Math.abs(ndcX - (rect.x + rect.w / 2) / W) < 1e-9);
  assert.ok(Math.abs(ndcY - (rect.y + rect.h / 2) / H) < 1e-9);
  // misma escala en los dos ejes (píxeles cuadrados)
  assert.ok(Math.abs((f.right - f.left) / W - (f.top - f.bottom) / H) < 1e-9);
});

test('la sala entera (viewSize de alto) cabe en el hueco, tanto por alto como por ancho', async () => {
  const { frustum, ROOM_ASPECT } = await load();
  for (const rect of [{ x: 314, y: 72, w: 1252, h: 468 }, { x: 238, y: 72, w: 400, h: 600 }]) {
    const f = frustum({ w: W, h: H, rect, viewSize: 30 });
    const unitsPerPx = (f.top - f.bottom) / H;
    assert.ok(rect.h * unitsPerPx >= 30 - 1e-9);
    assert.ok(rect.w * unitsPerPx >= 30 * ROOM_ASPECT - 1e-9);
  }
});

test('sin paneles conserva el encuadre de siempre (viewSize de alto, centrado)', async () => {
  const { frustum } = await load();
  const f = frustum({ w: W, h: H, rect: { x: 0, y: 0, w: W, h: H }, viewSize: 30 });
  assert.ok(Math.abs(f.top - 15) < 1e-9 && Math.abs(f.bottom + 15) < 1e-9);
  assert.ok(Math.abs(f.left + f.right) < 1e-9);
});

test('los paneles se pliegan solos cuando no hay subagentes y se abren cuando aparecen', async () => {
  const { isFolded } = await load();
  assert.equal(isFolded({ manual: null, focus: false, hasAgents: false }), true);
  assert.equal(isFolded({ manual: null, focus: false, hasAgents: true }), false);
});

test('el modo foco los pliega siempre, salvo que se abran a mano', async () => {
  const { isFolded } = await load();
  assert.equal(isFolded({ manual: null, focus: true, hasAgents: true }), true);
  assert.equal(isFolded({ manual: 'open', focus: true, hasAgents: false }), false);
  assert.equal(isFolded({ manual: 'closed', focus: false, hasAgents: true }), true);
});

test('los rótulos de la ciudad no se pisan ni se salen de la ventana', async () => {
  const { stackLabels } = await load();
  assert.deepEqual(stackLabels([200, 300, 400], 30, 100, 800), [200, 300, 400], 'si caben no se mueven');
  assert.deepEqual(stackLabels([200, 205, 210], 30, 100, 800), [200, 230, 260]);
  assert.deepEqual(stackLabels([-50, 10, 790, 900], 30, 100, 800), [100, 130, 770, 800]);
  assert.deepEqual(stackLabels([], 30, 100, 800), []);
});
