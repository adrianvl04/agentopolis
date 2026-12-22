'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const b = require('../office/queue/board');

const withTask = (change = {}) => {
  const board = b.addTask(b.createBoard(null), 'Añade un saludo\ncon detalle', { newName: 'saludos' });
  return b.updateTask(board, board.tasks[0].id, change);
};

test('el tablón empieza vacío, sin proyectos activados y con Claude en todo', () => {
  assert.deepEqual(b.createBoard(null), { enabled: [], newProjectsDir: null, roles: { think: ['claude'], build: ['claude'], review: ['claude'] }, tasks: [], chat: [] });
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

test('al reintentar se conserva el plan', () => {
  for (const status of ['interrumpida', 'fallida']) {
    const board = withTask({ status, plan: 'P' });
    const task = b.retryTask(board, board.tasks[0].id).tasks[0];
    assert.equal(task.status, 'pendiente');
    assert.equal(task.plan, 'P');
  }
});

test('la respuesta se suma al texto y la tarea vuelve a la cola', () => {
  const board = withTask({ status: 'necesita-respuesta', question: '¿Cuál?' });
  const task = b.answerTask(board, board.tasks[0].id, 'La web').tasks[0];
  assert.equal(task.status, 'pendiente');
  assert.match(task.text, /¿Cuál\?[\s\S]*La web/);
});

const PROJECT = { key: 'k', cwd: 'C:\\k', name: 'k' };

test('una tarea de un proyecto sin activar espera, y al activarlo sigue', () => {
  const board = b.addTask(b.createBoard(null), 'Hola', { project: PROJECT });
  assert.deepEqual([board.tasks[0].status, board.tasks[0].needs], ['necesita-respuesta', 'enable']);
  assert.equal(b.answerTask(board, board.tasks[0].id, 'sí'), board); // se decide con el botón
  assert.equal(b.setEnabled(board, 'k', true).tasks[0].status, 'pendiente');
});

test('con una carpeta de nombre parecido, el usuario elige', () => {
  const board = withTask({ status: 'necesita-respuesta', needs: 'similar', similar: PROJECT }), { id } = board.tasks[0];
  const used = b.chooseSimilar(board, id, true).tasks[0], other = b.chooseSimilar(board, id, false).tasks[0];
  assert.deepEqual([used.project, used.needs], [PROJECT, 'enable']);
  assert.deepEqual([other.project, other.status, other.newName], [null, 'pendiente', 'saludos']);
});

test('las tareas sin clasificar de la versión anterior pasan a la conversación', () => {
  const old = { id: 'aaaaaaaa', text: 'Haz algo', title: 'Haz algo', status: 'clasificando', project: null };
  const board = b.createBoard({ tasks: [old, { ...old, id: 'bbbbbbbb', project: PROJECT, status: 'lista' }] });
  assert.deepEqual(board.tasks.map(t => t.id), ['bbbbbbbb']);
  assert.deepEqual(board.chat.map(m => [m.text, m.status]), [['Haz algo', 'fallido']]);
});

test('elegir la carpeta reanuda solo las tareas que la esperaban', () => {
  const waiting = b.addTask(withTask({ status: 'necesita-respuesta', needs: 'folder' }), 'Otra');
  const board = b.setFolder(b.updateTask(waiting, waiting.tasks[1].id, { status: 'necesita-respuesta' }), 'C:\\dev');
  assert.deepEqual(board.tasks.map(t => t.status), ['pendiente', 'necesita-respuesta']);
});

test('los papeles solo admiten CLI conocidos y la revisión se puede quitar', () => {
  const { roles } = b.setRoles(b.createBoard(null), { think: ['otro'], build: ['codex', 'codex', 'claude'], review: [] });
  assert.deepEqual(roles, { think: ['claude'], build: ['codex', 'claude'], review: [] });
});

test('una tarea antigua que esperaba carpeta conserva su botón', () => {
  const old = { id: 'aaaaaaaa', text: 'x', title: 'x', status: 'necesita-respuesta', project: null, newName: 'web', needsFolder: true };
  assert.equal(b.createBoard({ tasks: [old] }).tasks[0].needs, 'folder');
});
