'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const b = require('../office/queue/board');

const withTask = (change = {}) => {
  const board = b.addTask(b.createBoard(null), 'Añade un saludo\ncon detalle');
  return b.updateTask(board, board.tasks[0].id, change);
};

test('el tablón empieza vacío, sin proyectos activados y con Claude en todo', () => {
  assert.deepEqual(b.createBoard(null), { enabled: [], newProjectsDir: null, roles: { think: ['claude'], build: ['claude'], review: ['claude'] }, tasks: [] });
});

test('añadir una tarea no cambia el tablón original', () => {
  const before = b.createBoard(null), after = b.addTask(before, '  Hola  ');
  assert.equal(before.tasks.length, 0);
  assert.equal(after.tasks[0].text, 'Hola');
  assert.equal(b.addTask(before, '   '), before);
});

test('al reabrir, lo que estaba a medias queda interrumpido y lo roto se descarta', () => {
  const saved = withTask({ status: 'ejecutando', plan: 'P' });
  const again = b.createBoard({ ...saved, tasks: [...saved.tasks, null, { id: '../x', text: 'a', status: 'lista' }, { id: 'aaaaaaaa', text: 'a', status: 'rara' }] });
  assert.equal(again.tasks.length, 1);
  assert.equal(again.tasks[0].status, 'interrumpida');
});

test('una interrumpida conserva el plan y una fallida empieza de cero', () => {
  for (const [status, plan] of [['interrumpida', 'P'], ['fallida', null]]) {
    const board = withTask({ status, plan: 'P' });
    const task = b.retryTask(board, board.tasks[0].id).tasks[0];
    assert.equal(task.status, 'pendiente');
    assert.equal(task.plan, plan);
  }
});

test('la respuesta se suma al texto y la tarea vuelve a la cola', () => {
  const board = withTask({ status: 'necesita-respuesta', question: '¿Cuál?' });
  const task = b.answerTask(board, board.tasks[0].id, 'La web').tasks[0];
  assert.equal(task.status, 'pendiente');
  assert.match(task.text, /¿Cuál\?[\s\S]*La web/);
});

test('una tarea dividida deja sus partes en el mismo sitio', () => {
  const board = b.addTask(withTask(), 'Última');
  const project = { key: 'k', cwd: 'C:\\k', name: 'k' };
  const out = b.splitTask(board, board.tasks[0].id, [{ title: 'A', text: 'a', project }, { title: 'B', text: 'b', project }]);
  assert.deepEqual(out.tasks.map(t => t.title), ['A', 'B', 'Última']);
});

test('elegir la carpeta reanuda solo las tareas que la esperaban', () => {
  const waiting = b.addTask(withTask({ status: 'necesita-respuesta', needsFolder: true }), 'Otra');
  const board = b.setFolder(b.updateTask(waiting, waiting.tasks[1].id, { status: 'necesita-respuesta' }), 'C:\\dev');
  assert.deepEqual(board.tasks.map(t => t.status), ['pendiente', 'necesita-respuesta']);
});

test('los papeles solo admiten CLI conocidos y la revisión se puede quitar', () => {
  const { roles } = b.setRoles(b.createBoard(null), { think: ['otro'], build: ['codex', 'codex', 'claude'], review: [] });
  assert.deepEqual(roles, { think: ['claude'], build: ['codex', 'claude'], review: [] });
});
