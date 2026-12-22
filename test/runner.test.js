'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const b = require('../office/queue/board');
const { createRunner, MAX_FAILURES, MAX_ROUNDS } = require('../office/queue/runner');
const { runCli } = require('../office/queue/cli');

const PROJECT = { key: 'c:\\app', cwd: 'C:\\app', name: 'App', about: '' };
const ok = data => ({ ok: true, text: 'Hecho', data, limited: false });
const LIMIT = { ok: false, text: '', data: null, limited: true };
const TRIAGE = ok({ question: '', tasks: [{ title: 'Saludo', detail: 'd', project: 1, newName: '' }] });
const REPLIES = {
  Clasificar: TRIAGE, Planificar: ok({ plan: 'P', commit: 'feat: x' }), Ejecutar: ok(null), Corregir: ok(null), Revisar: ok({ approved: true, comments: 'Bien' })
};

// replies: por fase, una respuesta, una lista (una por llamada) o una función
function setup({ replies = {}, tasks = ['Añade un saludo'], roles, files = ['a.js'], newProject = async () => null, installed = ['claude', 'codex'] } = {}) {
  let board = tasks.reduce((acc, t) => b.addTask(acc, t), b.createBoard({ roles, enabled: [PROJECT.key, 'web'] }));
  const calls = [], copies = new Set(), delivered = [];
  const all = { ...REPLIES, ...replies };
  const runner = createRunner({
    getBoard: () => board,
    setBoard: change => { board = change(board); },
    projects: () => [PROJECT],
    newProject,
    workspace: {
      dirOf: id => `W:\\${id}`, exists: id => copies.has(id),
      prepare: async id => { copies.add(id); return { base: 'b', branch: `oficina/${id}` }; },
      snapshot: async () => ({ files, diff: 'diff', sensitive: [] }),
      deliver: async id => { delivered.push(id); copies.delete(id); return 'tip'; },
      remove: async id => { copies.delete(id); }
    },
    launch: job => {
      if (!installed.includes(job.cli)) return null;
      calls.push(job);
      const n = calls.filter(c => c.phase === job.phase).length - 1;
      const reply = Array.isArray(all[job.phase]) ? all[job.phase][n] : all[job.phase];
      return typeof reply === 'function' ? reply(job) : { done: Promise.resolve(reply), kill() {} };
    }
  });
  return { runner, calls, delivered, copies, board: () => board, set: next => { board = next; }, task: () => board.tasks[0], phases: () => calls.map(c => c.phase) };
}

test('una tarea se clasifica, se planifica, se hace, se revisa y se entrega', async () => {
  const s = setup();
  await s.runner.start();
  assert.deepEqual(s.phases(), ['Clasificar', 'Planificar', 'Ejecutar', 'Revisar']);
  assert.equal(s.task().status, 'lista');
  assert.equal(s.task().project.key, PROJECT.key);
  assert.equal(s.delivered.length, 1);
});

test('sin pulsar Iniciar no se lanza nada', async () => {
  const s = setup();
  await s.runner.wake();
  assert.equal(s.calls.length, 0);
});

test('si hay dudas pregunta en vez de adivinar', async () => {
  const s = setup({ replies: { Clasificar: ok({ question: '¿Qué web?', tasks: [] }) } });
  await s.runner.start();
  assert.equal(s.task().status, 'necesita-respuesta');
  assert.equal(s.task().question, '¿Qué web?');
});

test('un número de proyecto inventado no se acepta', async () => {
  const s = setup({ replies: { Clasificar: ok({ question: '', tasks: [{ title: 'x', detail: '', project: 7, newName: '' }] }) } });
  await s.runner.start();
  assert.equal(s.task().status, 'necesita-respuesta');
});

test('un proyecto nuevo se crea una sola vez, y sin carpeta elegida se pide', async () => {
  const part = title => ({ title, detail: '', project: 0, newName: 'web' });
  const replies = { Clasificar: ok({ question: '', tasks: [part('A'), part('B')] }) };
  const missing = setup({ replies });
  await missing.runner.start();
  assert.equal(missing.task().needsFolder, true);
  let made = 0;
  const s = setup({ replies, newProject: async name => { made += 1; return { key: name, cwd: `C:\\${name}`, name }; } });
  await s.runner.start();
  assert.equal(made, 1);
  assert.deepEqual(s.board().tasks.map(t => [t.title, t.status]), [['A', 'lista'], ['B', 'lista']]);
});

test('la revisión devuelve el trabajo con comentarios, pero no sin fin', async () => {
  const s = setup({ replies: { Revisar: ok({ approved: false, comments: 'Falta el test' }) } });
  await s.runner.start();
  assert.equal(s.phases().filter(p => p === 'Corregir').length, MAX_ROUNDS);
  assert.match(s.calls.find(c => c.phase === 'Corregir').prompt, /Falta el test/);
  assert.equal(s.task().status, 'lista');
  assert.equal(s.task().verdict.approved, false);
});

test('sin cambios o sin revisor no se revisa', async () => {
  const empty = setup({ files: [] });
  await empty.runner.start();
  assert.equal(empty.phases().includes('Revisar'), false);
  assert.equal(empty.delivered.length, 0);
  assert.equal(empty.task().branch, null);
  const alone = setup({ roles: { review: [] } });
  await alone.runner.start();
  assert.equal(alone.phases().includes('Revisar'), false);
  assert.equal(alone.delivered.length, 1);
});

test('al llegar al límite sigue el siguiente CLI en la misma copia', async () => {
  const s = setup({ roles: { build: ['claude', 'codex'] }, replies: { Ejecutar: [LIMIT, ok(null)] } });
  await s.runner.start();
  const builds = s.calls.filter(c => c.phase === 'Ejecutar');
  assert.deepEqual(builds.map(c => c.cli), ['claude', 'codex']);
  assert.equal(builds[0].cwd, builds[1].cwd);
});

test('sin CLI disponibles la cola para, conserva lo hecho y al reanudar no repite el plan', async () => {
  const s = setup({ replies: { Ejecutar: [LIMIT, ok(null)] } });
  await s.runner.start();
  assert.equal(s.runner.status().running, false);
  assert.match(s.runner.status().notice, /límite/);
  assert.equal(s.task().status, 'pendiente');
  await s.runner.start();
  assert.deepEqual(s.phases(), ['Clasificar', 'Planificar', 'Ejecutar', 'Ejecutar', 'Revisar']);
  assert.equal(s.task().status, 'lista');
});

test('si no hay ningún CLI instalado se avisa', async () => {
  const s = setup({ installed: [] });
  await s.runner.start();
  assert.match(s.runner.status().notice, /instalado/);
});

test('tras varios fallos seguidos la cola para', async t => {
  t.mock.method(console, 'error', () => {});
  const s = setup({ tasks: ['1', '2', '3', '4'], replies: { Clasificar: { ok: false, text: 'roto', data: null, limited: false } } });
  await s.runner.start();
  assert.equal(s.board().tasks.filter(x => x.status === 'fallida').length, MAX_FAILURES);
  assert.equal(s.board().tasks[3].status, 'pendiente');
  assert.equal(s.runner.status().running, false);
});

test('parar mata el proceso y deja la tarea interrumpida con su copia', async () => {
  const hanging = () => {
    let end;
    const done = new Promise(r => { end = r; });
    setImmediate(() => s.runner.stop());
    return { done, kill: () => end({ ok: false, text: '' }) };
  };
  const s = setup({ tasks: ['uno', 'dos'], replies: { Ejecutar: hanging } });
  await s.runner.start();
  assert.equal(s.task().status, 'interrumpida');
  assert.equal(s.copies.size, 1);
  assert.equal(s.board().tasks[1].status, 'pendiente');
});

test('pausar deja acabar la tarea en marcha', async () => {
  const pausing = () => { s.runner.pause(); return { done: Promise.resolve(REPLIES.Revisar), kill() {} }; };
  const s = setup({ tasks: ['uno', 'dos'], replies: { Revisar: pausing } });
  await s.runner.start();
  assert.deepEqual(s.board().tasks.map(t => t.status), ['lista', 'pendiente']);
});

test('un CLI recibe el prompt por stdin, y si se queda callado se cierra', async () => {
  const base = { file: process.execPath, cwd: __dirname, env: process.env };
  const echo = await runCli({ ...base, args: ['-e', 'process.stdin.pipe(process.stdout)'], prompt: 'año "ñ" & %PATH%' }).done;
  assert.equal(echo.stdout, 'año "ñ" & %PATH%');
  const stuck = await runCli({ ...base, args: ['-e', 'setInterval(()=>{},1000)'], prompt: '', silenceMs: 300 }).done;
  assert.equal(stuck.stuck, true);
});

test('si falla la revisión, al reintentar no se repite lo ya hecho', async t => {
  t.mock.method(console, 'error', () => {});
  const s = setup({ replies: { Revisar: [{ ok: false, text: 'roto', limited: false }, REPLIES.Revisar] } });
  await s.runner.start();
  assert.equal(s.task().status, 'fallida');
  s.set(b.retryTask(s.board(), s.task().id));
  await s.runner.start();
  assert.deepEqual(s.phases(), ['Clasificar', 'Planificar', 'Ejecutar', 'Revisar', 'Revisar']);
  assert.equal(s.task().status, 'lista');
});

test('en un proyecto desactivado no se trabaja aunque la tarea ya estuviera asignada', async t => {
  t.mock.method(console, 'error', () => {});
  const s = setup();
  s.set(b.setEnabled(b.updateTask(s.board(), s.task().id, { project: PROJECT }), PROJECT.key, false));
  await s.runner.start();
  assert.equal(s.calls.length, 0);
  assert.match(s.task().error, /Ajustes/);
});

test('una clasificación mal formada pregunta en vez de fallar', async () => {
  const s = setup({ replies: { Clasificar: ok({ question: '', tasks: [null, { project: 1 }] }) } });
  await s.runner.start();
  assert.equal(s.task().status, 'necesita-respuesta');
});
