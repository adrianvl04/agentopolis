'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { createQueue } = require('../office/queue');
const { projectKey } = require('../office/projects');
const providers = require('../office/providers');

const REPLIES = {
  Decide: { question: '', tasks: [{ title: 'Saludo', detail: '', project: 1, newName: '' }] },
  Prepara: { plan: 'P', commit: 'feat: saludo' },
  Revisa: { approved: true, comments: 'Bien' }
};
// un CLI de mentira: contesta según el principio del prompt y, al ejecutar, crea un fichero
const FAKE = `let p='';process.stdin.on('data',d=>p+=d).on('end',()=>{const r=${JSON.stringify(REPLIES)};
const k=Object.keys(r).find(x=>p.includes(x));if(p.startsWith('Haz'))require('fs').writeFileSync('hola.txt','hola');
console.log(JSON.stringify({term:process.env.AGENTOPOLIS_TERM,data:p.startsWith('Haz')?null:r[k]}))})`;

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cola-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const cwd = path.join(root, 'app'), data = path.join(root, 'data');
  fs.mkdirSync(cwd); fs.mkdirSync(data);
  const sh = (...a) => execFileSync('git', a, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  sh('init', '-q', '-b', 'main'); sh('config', 'user.name', 'P'); sh('config', 'user.email', 'p@example.com');
  sh('commit', '-q', '--allow-empty', '-m', 'chore: inicio');
  const claude = providers.get('claude'), terms = [];
  t.mock.method(claude, 'findBinary', () => process.execPath);
  t.mock.method(claude, 'headless', () => ['-e', FAKE]);
  t.mock.method(claude, 'parseResult', out => { const r = JSON.parse(out); terms.push(r.term); return { ok: true, text: 'Hecho', data: r.data, limited: false }; });
  const sent = [], project = { key: projectKey(cwd), cwd, name: 'app' };
  const queue = createQueue({ data, env: process.env, emit: m => sent.push(m), projects: () => [project], addProject() {} });
  t.after(() => queue.close());
  const until = async ok => { while (!ok(sent.at(-1) || {})) await new Promise(r => setTimeout(r, 20)); return sent.at(-1); };
  return { create: () => createQueue({ data, env: process.env, emit() {}, projects: () => [project], addProject() {} }), queue, sent, until, project, terms, data, sh };
}
const status = m => m.board && m.board.tasks[0] && m.board.tasks[0].status;

test('de la ventana a la rama: activar, añadir, iniciar e integrar', { timeout: 90000 }, async t => {
  const s = setup(t), h = s.queue.handlers;
  h['task:add']({ text: 'Añade un saludo' });
  assert.equal(s.queue.isWorking(), false); // sin Iniciar no se mueve
  h['queue:enable']({ key: s.project.key, on: true });
  await s.until(m => m.board && m.board.enabled.length === 1);
  h['queue:start']();
  const done = await s.until(m => status(m) === 'lista');
  const task = done.board.tasks[0];
  assert.deepEqual(task.files, ['hola.txt']);
  assert.equal(s.sh('show', `${task.branch}:hola.txt`), 'hola');

  // sus eventos se ven en el proyecto real, en una sala por tarea; los de otras sesiones no cambian
  const ev = { hook_event_name: 'UserPromptSubmit', session_id: 'x', cwd: 'C:\\copia', term: s.terms.at(-1), prompt: 'largo' };
  const seen = s.queue.adapt(ev);
  assert.deepEqual([seen.session_id, seen.cwd, seen.board, seen.prompt], [`tablon-${task.id}`, s.project.cwd, true, 'Revisar: Saludo']);
  assert.equal(s.queue.adapt(ev), null);
  const other = { ...ev, term: 'otra' };
  assert.equal(s.queue.adapt(other), other);

  h['task:integrate']({ id: task.id });
  await s.until(m => status(m) === 'integrada');
  assert.equal(s.sh('log', '-1', '--format=%s'), 'feat: saludo');
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.data, 'tasks.json'), 'utf8')).tasks[0].status, 'integrada');
});

test('un proyecto que no sirve no se activa y se explica', { timeout: 30000 }, async t => {
  const s = setup(t);
  fs.rmSync(path.join(s.project.cwd, '.git'), { recursive: true, force: true });
  s.queue.handlers['queue:enable']({ key: s.project.key, on: true });
  await s.until(m => m.type === 'board' && s.sent.some(x => x.type === 'board:error'));
  assert.match(s.sent.find(x => x.type === 'board:error').text, /no es un repositorio/);
  assert.deepEqual(s.sent.at(-1).board.enabled, []);
});

test('un tasks.json dañado se aparta y no borra las copias de trabajo', t => {
  t.mock.method(console, 'error', () => {});
  const s = setup(t), file = path.join(s.data, 'tasks.json'), copy = path.join(s.data, 'work', 'ab12cd34');
  fs.mkdirSync(copy, { recursive: true });
  fs.writeFileSync(file, '{"tasks":[');
  s.create();
  assert.equal(fs.existsSync(copy), true);
  assert.equal(fs.readFileSync(`${file}.bad`, 'utf8'), '{"tasks":[');
});

test('un CLI que sobrevivió a la oficina se cierra; otro proceso con ese número, no', { skip: process.platform !== 'win32', timeout: 60000 }, async t => {
  const { spawn } = require('child_process');
  const { killLeftover } = require('../office/queue/cli');
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' }), at = Date.now();
  t.after(() => child.kill());
  await killLeftover({ pid: child.pid, at: at - 3600000 });
  assert.equal(child.exitCode, null);
  const closed = new Promise(r => child.on('exit', r));
  await killLeftover({ pid: child.pid, at });
  await closed;
});
