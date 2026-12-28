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
const { createState } = require('../office/state');
const { createStage } = require('../office/queue/stage');

const REPLIES = {
  'Eres Iris': { reply: 'Apuntado', tasks: [{ title: 'Saludo', detail: 'Añade un saludo', kind: 'cambio', project: 1, newName: '' }], answers: [], resume: [] },
  Prepara: { question: '', plan: 'P', commit: 'feat: saludo' },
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
  const office = createState({ saved: null, getTeams: () => [], getAgentConfig: () => ({ names: {}, pool: ['Pol', 'Lia', 'Nora'] }) });
  const sent = [], project = { key: projectKey(cwd), cwd, name: 'app' };
  const queue = createQueue({ data, env: process.env, emit: m => sent.push(m), projects: () => [project], addProject() {}, show: ev => office.apply(ev) });
  t.after(() => queue.close());
  const until = async ok => { const limit = Date.now() + 60000; while (!ok(sent.at(-1) || {})) { assert.ok(Date.now() < limit, 'no ha llegado lo esperado'); await new Promise(r => setTimeout(r, 20)); } return sent.at(-1); };
  return { create: () => createQueue({ data, env: process.env, emit() {}, projects: () => [project], addProject() {}, show() {} }), office, queue, sent, until, project, terms, data, sh };
}
const status = m => m.board && m.board.tasks[0] && m.board.tasks[0].status;

test('de la ventana a la rama: activar, añadir, iniciar e integrar', { timeout: 90000 }, async t => {
  const s = setup(t), h = s.queue.handlers;
  h['chat:say']({ text: 'Añade un saludo' });
  const asked = await s.until(m => m.board && m.board.chat.length === 2);
  assert.deepEqual([asked.board.chat[1].text, asked.board.tasks[0].needs], ['Apuntado', 'enable']);
  assert.equal(s.queue.isWorking(), false); // sin Iniciar no se mueve
  h['queue:enable']({ key: s.project.key, on: true });
  await s.until(m => m.board && m.board.enabled.length === 1);
  h['queue:start']();
  const done = await s.until(m => status(m) === 'lista');
  const task = done.board.tasks[0];
  assert.deepEqual(task.files, ['hola.txt']);
  assert.equal(s.sh('show', `${task.branch}:hola.txt`), 'hola');

  // cada fase ha sido un agente en General, y ninguno sigue trabajando
  assert.deepEqual(Object.keys(s.office.state.rooms), ['general']);
  const agents = Object.values(s.office.state.rooms.general.agents);
  assert.deepEqual(agents.map(a => a.type), ['Planifica', 'Ejecuta', 'Revisa']);
  assert.ok(agents.every(a => a.status === 'terminado'));
  assert.equal(s.office.state.rooms.general.iris.status, 'esperando');

  h['task:integrate']({ id: task.id });
  await s.until(m => status(m) === 'integrada');
  assert.equal(s.sh('log', '-1', '--format=%s'), 'feat: saludo');
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.data, 'tasks.json'), 'utf8')).tasks[0].status, 'integrada');
});

test('un proyecto que no sirve no se activa y se explica', { timeout: 30000 }, async t => {
  const s = setup(t);
  s.sh('update-ref', '-d', 'HEAD');
  s.queue.handlers['queue:enable']({ key: s.project.key, on: true });
  await s.until(m => m.type === 'board' && s.sent.some(x => x.type === 'board:error'));
  assert.match(s.sent.find(x => x.type === 'board:error').text, /ningún commit/);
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

test('en General las herramientas se le apuntan al agente, no a Iris, y las conversaciones no cambian', () => {
  const office = createState({ saved: null, getTeams: () => [], getAgentConfig: () => ({ names: {}, pool: ['Pol', 'Lia', 'Nora'] }) });
  const stage = createStage(ev => office.apply(ev), 'C:\\datos\\work');
  const hook = (hook_event_name, extra = {}) => { const ev = stage.adapt({ hook_event_name, session_id: 's9', cwd: 'C:\\datos\\work\\a\\repo', term: 't1', ...extra }); if (ev) office.apply(ev); return ev; };
  stage.task('Saludo');
  stage.enter('t1', { phase: 'Ejecutar', title: 'Saludo' });
  const room = office.state.rooms.general;
  assert.equal(hook('UserPromptSubmit', { prompt: 'x' }), null);
  hook('PreToolUse', { tool_name: 'Edit' });
  hook('PreToolUse', { tool_name: 'Agent', tool_use_id: 'sub', tool_input: { subagent_type: 'Explore', description: 'Buscar', run_in_background: true } });
  assert.deepEqual([room.agents.t1.tools, room.iris.tools, room.agents.sub.owner], [1, 0, 't1']);
  stage.think();
  stage.leave('t1', false);
  assert.deepEqual([room.agents.t1.status, room.agents.sub.status, room.iris.status], ['fallido', 'terminado', 'pensando']);
  stage.rest();
  assert.equal(room.iris.status, 'esperando');
  assert.equal(hook('PreToolUse', { tool_name: 'Read' }), null); // aviso que llega tarde
  stage.enter('t2', { phase: 'Ejecutar', title: 'Otra' });
  assert.equal(stage.adapt({ hook_event_name: 'PermissionRequest', session_id: 'x', term: 't2', tool_name: 'Bash' }), null, 'las tareas de General trabajan sin preguntar');
  assert.equal(stage.adapt({ session_id: 'general', term: 'otra' }), null);
  assert.equal(stage.adapt({ session_id: 'z', cwd: 'c:/datos/work/b' }), null);
  const mine = { hook_event_name: 'Stop', session_id: 'z', cwd: 'C:\\dev' };
  assert.equal(stage.adapt(mine), mine);
});
