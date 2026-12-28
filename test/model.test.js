'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '../office/public/model.js')).href);
const agent = (name, status, turn = 1) => ({ name, status, turn });
const room = (iris, agents = [], turn = 1) => ({ turn, iris: { status: iris }, agents: Object.fromEntries(agents.map((a, i) => [`a${i}`, a])) });
const project = (name, lastAt, live = []) => ({ key: name, name, lastAt, live, rooms: live });

test('la actividad se reconoce en los tres CLI, y lo desconocido es «otra»', async () => {
  const { activityOf, ACTIVITIES } = await load();
  const cases = {
    leer: ['Read', 'read_file'], buscar: ['Grep', 'Glob', 'search_file_content'], editar: ['Edit', 'Write', 'apply_patch', 'replace'],
    ejecutar: ['Bash', 'PowerShell', 'shell', 'run_shell_command'], web: ['WebSearch', 'WebFetch', 'google_web_search'],
    otra: ['mcp__algo__raro', '', undefined, 'constructor']
  };
  for (const [kind, tools] of Object.entries(cases)) for (const t of tools) assert.equal(activityOf(t), kind, String(t));
  for (const kind of Object.keys(cases)) assert.ok(ACTIVITIES[kind].verb);
});

test('el progreso solo cuenta los encargos del turno actual', async () => {
  const { turnProgress } = await load();
  const p = turnProgress(room('repartiendo', [agent('A', 'terminado', 1), agent('B', 'terminado', 2), agent('C', 'fallido', 2), agent('D', 'trabajando', 2)], 2));
  assert.deepEqual([p.done, p.total, p.pct], [2, 3, 67]);
  assert.equal(turnProgress(room('esperando')).pct, 100);
  assert.equal(turnProgress(room('pensando')).pct, 0);
});

test('una planta sabe quién trabaja y si algo ha fallado en este turno', async () => {
  const { floorStatus } = await load();
  assert.deepEqual(floorStatus([room('repartiendo', [agent('Leo', 'trabajando'), agent('Mia', 'terminado')])]), { people: ['Iris', 'Leo'], failed: false, waiting: 0 });
  assert.deepEqual(floorStatus([room('esperando', [agent('Leo', 'fallido')])]), { people: [], failed: true, waiting: 0 });
  assert.equal(floorStatus([room('esperando', [agent('Leo', 'fallido', 1)], 2)]).failed, false, 'un fallo de un turno anterior ya no cuenta');
  assert.deepEqual(floorStatus([]), { people: [], failed: false, waiting: 0 });
});

test('General está siempre en el ático, también sin proyectos', async () => {
  const { floorsOf } = await load();
  assert.deepEqual(floorsOf([], {}), { floors: [{ key: 'general', name: 'General', people: [], failed: false, waiting: 0 }], hidden: 0 });
  const { floors } = floorsOf([project('a', 1, ['s1']), project('b', 2, ['borrada'])], { s1: room('pensando'), general: room('esperando') });
  assert.deepEqual(floors.map(f => f.key), ['a', 'b', 'general']);
  assert.deepEqual(floors.map(f => f.people.length), [1, 0, 0]);
});

test('una planta sigue encendida durante un comando largo, y se apaga si la sesión se cierra', async () => {
  const { floorsOf } = await load();
  const p = { ...project('a', 1), rooms: ['s1', 'vieja'] }; // sin eventos recientes: ya no está en live
  const busy = room('repartiendo', [agent('Leo', 'trabajando')]);
  const people = rooms => floorsOf([p], rooms).floors[0].people;
  assert.deepEqual(people({ s1: busy, vieja: room('trabajando') }), ['Iris', 'Leo'], 'cuenta la sala que se ve al entrar, no las anteriores');
  assert.deepEqual(people({ s1: { ...busy, closed: true } }), []);
});

test('si no caben todos entran los que están en marcha y los más recientes, sin cambiar el orden', async () => {
  const { floorsOf, MAX_FLOORS } = await load();
  const many = Array.from({ length: 15 }, (_, i) => project(`p${String(i).padStart(2, '0')}`, i, i === 0 ? ['s'] : []));
  const { floors, hidden } = floorsOf(many, { s: room('pensando') });
  const names = floors.slice(0, -1).map(f => f.name);
  assert.equal(names.length, MAX_FLOORS);
  assert.equal(hidden, 15 - MAX_FLOORS);
  assert.equal(names[0], 'p00', 'el más antiguo entra porque está en marcha');
  assert.deepEqual(names, [...names].sort());
});

test('la luz baja de noche sin apagarse y el atardecer va en medio', async () => {
  const { lightAt } = await load();
  assert.deepEqual(lightAt(13), { night: 0, dusk: 0, sun: 1, hemi: 1 });
  for (const h of [0, 3, 23.9]) { assert.equal(lightAt(h).night, 1); assert.ok(lightAt(h).hemi >= 0.7); }
  assert.ok(lightAt(20.25).dusk > 0.9);
  assert.ok(lightAt(7).dusk > 0.9);
});

test('los recorridos empiezan junto a Iris, acaban en su sitio y no cruzan las mesas ni las mamparas', async () => {
  const { deskRoute, cafeRoute } = await load();
  const pods = [[-8.5, -6.2], [8.5, -6.2], [-8.5, 6.2], [8.5, 6.2]];
  // [xMin, xMax, zMin, zMax]: mesa de reuniones, Iris, mesas del café, tableros, mamparas y respaldos (como en office.js)
  const walls = [[-3.2, 3.2, -1.4, 1.4], [-4.3, -3.5, -0.4, 0.4], [-6.6, -5.4, 8.8, 10], [-2.6, -1.4, 8.8, 10], ...pods.flatMap(([px, pz]) => {
    const inner = px + (px < 0 ? 4.1 : -4.1);
    return [[px - 3.7, px + 3.7, pz - 0.2, pz + 0.9], [px - 4.1, px + 4.1, pz + 1.12, pz + 1.18], [inner - 0.03, inner + 0.03, pz - 2.4, pz + 1.2],
      ...[-2.6, 0, 2.6].map(dx => [px + dx - 0.325, px + dx + 0.325, pz - 0.95, pz - 0.85])];
  })];
  const hits = ([ax, az], [bx, bz]) => Array.from({ length: 201 }, (_, i) => [ax + (bx - ax) * i / 200, az + (bz - az) * i / 200])
    .some(([x, z]) => walls.some(w => x > w[0] && x < w[1] && z > w[2] && z < w[3]));
  const seats = pods.flatMap(([px, pz]) => [-2.6, 0, 2.6].map(dx => [px + dx, pz - 0.55]));
  const cafe = [[-6.9, 9.4], [-5.1, 9.4], [-10.1, 10.05], [-8.9, 10.05], [-2.9, 9.4], [-1.1, 9.4]]; // CAFE_SPOTS
  for (const [route, end] of [...seats.map(s => [deskRoute(s), s]), ...cafe.map(s => [cafeRoute(s), s])]) {
    assert.deepEqual(route.at(-1), end);
    for (let i = 1; i < route.length; i++) assert.ok(!hits(route[i - 1], route[i]), `${JSON.stringify(route)} tramo ${i}`);
  }
});

test('quien espera al usuario se ve por encima de su estado, y lo que no tiene puesto lo lleva Iris', async () => {
  const { statusOf, floorStatus, waitingFor, IRIS } = await load();
  const r = { ...room('repartiendo', [agent('Leo', 'trabajando'), agent('Mia', 'trabajando')]), waiting: [{ who: 'a0', tool: 'Bash', kind: 'permiso' }] };
  assert.deepEqual([statusOf(r, 'a0'), statusOf(r, 'a1'), statusOf(r, IRIS)], ['permiso', 'trabajando', 'repartiendo']);
  assert.equal(floorStatus([r]).waiting, 1);
  const lost = { ...r, waiting: [{ who: 'desconocido', tool: 'Edit', kind: 'respuesta' }] };
  assert.equal(statusOf(lost, IRIS), 'respuesta');
  assert.equal(waitingFor(room('esperando'), IRIS), undefined, 'salas de una versión anterior');
});

test('la ficha de un equipo solo lleva a los agentes de su isla', async () => {
  const { zoneAgents } = await load();
  const r = room('repartiendo', [{ ...agent('Leo', 'trabajando'), desk: 6 }, { ...agent('Mia', 'trabajando'), desk: 5 }, { ...agent('Max', 'terminado'), desk: 8 }]);
  assert.deepEqual(zoneAgents(r, 2).map(a => a.name), ['Leo', 'Max']);
  assert.deepEqual(zoneAgents(r, 0), []);
});
