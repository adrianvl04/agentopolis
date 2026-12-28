'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { createState } = require('../office/state');
const { slim } = require('../office/hook');
const { openAgentNames } = require('../office/config');
const { projectKey, groupProjects } = require('../office/projects');
const { parseEvent, listen } = require('../office/pipe');
const { findClaude, cleanEnv, cleanTask, nextDraft, isIdle, createTerminals, IDLE_MS, SUBMIT_GRACE_MS, TASK_WAIT_MS, TASK_READY_MS, TASK_ENTER_MS } = require('../office/terminals');

const SID = '11111111-1111-1111-1111-111111111111';
const newState = (saved = null) => createState({
  saved, getTeams: () => [{ pod: 1, types: ['*-reviewer'] }], getAgentConfig: () => ({ names: {}, pool: ['Pol', 'Lia'] })
});
const ev = (hook_event_name, extra = {}) => ({ hook_event_name, session_id: 's1', cwd: 'C:\\dev\\App', ...extra });
const agentCall = { tool_name: 'Agent', tool_use_id: 't1', tool_input: { subagent_type: 'code-reviewer', description: 'Revisar' } };

test('una carpeta da una sola clave aunque cambien mayúsculas y barras', () => {
  assert.equal(projectKey('C:\\Dev\\App\\'), projectKey('c:/dev/app'));
  assert.notEqual(projectKey('C:\\dev\\app'), projectKey('C:\\dev\\app2'));
});

test('varias sesiones de la misma carpeta son un solo proyecto', () => {
  const rooms = {
    a: { id: 'a', cwd: 'C:\\dev\\App', lastAt: 10, closed: false },
    b: { id: 'b', cwd: 'c:\\dev\\app', lastAt: 20, closed: true },
    c: { id: 'c', cwd: 'C:\\dev\\Otro', lastAt: 5, closed: false }
  };
  const list = groupProjects(rooms, ['C:\\dev\\app\\', 'D:\\nuevo'], 30);
  assert.deepEqual(list.map(p => p.name), ['app', 'nuevo', 'Otro']);
  assert.deepEqual([list[0].rooms, list[0].live, list[0].pinned], [['b', 'a'], ['a'], true]);
});

test('un subagente se sienta en la isla de su equipo y termina', () => {
  const s = newState();
  s.apply(ev('UserPromptSubmit', { prompt: 'hola' }));
  const room = s.apply(ev('PreToolUse', agentCall));
  assert.equal(room.agents.t1.desk, 3);
  assert.equal(room.iris.status, 'repartiendo');
  s.apply(ev('PostToolUse', agentCall));
  assert.equal(room.agents.t1.status, 'terminado');
  assert.equal(s.apply(ev('Stop')).iris.status, 'esperando');
});

test('el aviso interno de un subagente no cuenta como tarea del usuario', () => {
  const s = newState();
  s.apply(ev('UserPromptSubmit', { prompt: 'hola' }));
  const room = s.apply(ev('UserPromptSubmit', { prompt: '<task-notification> <task-id>x' }));
  assert.deepEqual([room.turn, room.iris.task, room.iris.status], [1, 'hola', 'revisando']);
});

test('al volver a abrir la aplicación no quedan agentes trabajando para siempre', () => {
  const s = newState();
  s.apply(ev('PreToolUse', agentCall));
  const again = newState(JSON.parse(JSON.stringify(s.state)));
  assert.equal(again.state.rooms.s1.agents.t1.status, 'interrumpido');
  assert.equal(again.state.rooms.s1.closed, true);
  assert.equal(again.apply(ev('SessionStart')).iris.status, 'esperando');
});

test('la tubería rechaza todo lo que no sea un evento visual', () => {
  assert.equal(parseEvent('no json'), null);
  assert.equal(parseEvent('{"type":"term:write","key":"x","data":"rm"}'), null);
  assert.equal(parseEvent(JSON.stringify(ev('term:open'))), null);
  assert.equal(parseEvent(JSON.stringify(ev('Stop', { session_id: '__proto__' }))), null);
  assert.equal(parseEvent(JSON.stringify(ev('PreToolUse', { tool_use_id: '__proto__' }))), null);
  if (process.platform === 'win32') assert.equal(parseEvent(JSON.stringify(ev('Stop', { cwd: '\\\\malo\\x' }))).cwd, undefined);
  assert.deepEqual(parseEvent(JSON.stringify(ev('Stop', { malo: 1, type: 'term:open' }))), ev('Stop'));
});

test('un evento enviado por la tubería llega', async () => {
  const name = `agentopolis-test-${process.pid}`;
  const pipe = process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : path.join(os.tmpdir(), `${name}.sock`);
  let server;
  const got = await new Promise((resolve, reject) => {
    server = listen(pipe, resolve, reject);
    server.on('listening', () => { const c = net.connect(pipe, () => c.end(JSON.stringify(ev('Stop')))); });
  });
  server.close();
  assert.deepEqual(got, ev('Stop'));
});

test('elige el claude.exe de versión más alta, comparando números', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-'));
  t.after(() => fs.rmSync(home, { recursive: true }));
  const bin = process.platform === 'win32' ? 'claude.exe' : 'claude';
  for (const [ide, v] of [['.antigravity', '2.1.99'], ['.vscode', '2.1.346']]) {
    const dir = path.join(home, ide, 'extensions', `anthropic.claude-code-${v}-win32-x64`, 'resources', 'native-binary');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, bin), '');
  }
  assert.match(findClaude(home, {}), /2\.1\.346/);
  assert.equal(findClaude(path.join(home, 'nada'), {}), null);
});

test('el entorno no arrastra la sesión de Claude desde la que se abrió', () => {
  const e = cleanEnv({ CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'x', CLAUDE_CODE_GIT_BASH_PATH: 'b', PATH: 'p' }, 'id1', require('../office/providers').get('claude').env);
  assert.deepEqual([e.CLAUDECODE, e.CLAUDE_CODE_SESSION_ID, e.CLAUDE_CODE_GIT_BASH_PATH, e.PATH, e.AGENTOPOLIS_TERM],
    [undefined, undefined, 'b', 'p', 'id1']);
  assert.equal(e.DISABLE_AUTOUPDATER, '1'); // que no se descargue otra copia
});

test('detecta texto escrito sin enviar', () => {
  assert.equal(nextDraft(false, 'h'), true);
  assert.equal(nextDraft(true, '\r'), false);
  assert.equal(nextDraft(true, 'fin\r'), false);
  assert.equal(nextDraft(true, '\x1b\r'), true); // Mayús+Intro
  assert.equal(nextDraft(false, '\x1b[Z'), false);
  assert.equal(nextDraft(false, '\x1b[A'), true); // recupera un mensaje anterior
  assert.equal(nextDraft(true, '\r', '\\'), true); // «\» e Intro: salto de línea
  assert.equal(nextDraft(false, '\x1b[200~pegado\x1b[201~'), true);
});

test('solo está en reposo si no hay nada en marcha', () => {
  const term = { draft: false, background: false, sessionId: 's1' };
  const room = (status, agents = {}) => ({ iris: { status }, agents });
  assert.equal(isIdle(term, room('esperando')), true);
  assert.equal(isIdle(term, room('trabajando')), false);
  assert.equal(isIdle(term, room('esperando', { a: { status: 'trabajando' } })), false);
  assert.equal(isIdle({ ...term, draft: true }, room('esperando')), false);
  assert.equal(isIdle({ ...term, background: true }, room('esperando')), false);
  assert.equal(isIdle(term, undefined), false);
});

function fakeTerminals() {
  const sent = [], spawned = [], rooms = {}, answers = [];
  const spawn = (exe, args, opts) => {
    const p = { args, opts, killed: false, typed: [], onData(cb) { p.data = cb; }, onExit() {}, write(d) { p.typed.push(d); }, resize() {}, kill() { p.killed = true; } };
    spawned.push(p);
    return p;
  };
  const t = createTerminals({ spawn, binaryFor: () => 'claude', env: {}, emit: m => sent.push(m), getRoom: id => rooms[id], roomsOf: id => Object.values(rooms).filter(r => r.term === id), onChange() {}, onAnswer: id => answers.push(id) });
  const open = (key, mode) => t.open({ key, cwd: os.tmpdir(), mode });
  const link = (i, session_id, status, hooks = ['SessionStart', 'UserPromptSubmit']) => {
    spawned[i].data('\x1b[?2004h'); // el cuadro de texto distingue lo pegado
    rooms[session_id] = { iris: { status }, agents: {} };
    for (const hook_event_name of hooks) t.onEvent({ hook_event_name, session_id, term: spawned[i].opts.env.AGENTOPOLIS_TERM });
  };
  const event = (i, hook_event_name, extra) => t.onEvent({ hook_event_name, session_id: SID, term: spawned[i].opts.env.AGENTOPOLIS_TERM, ...extra });
  const task = (key, text, extra) => t.task({ key, cwd: os.tmpdir(), text, ...extra });
  return { t, sent, spawned, rooms, answers, open, link, event, task };
}

test('con dos terminales ocupadas, la tercera pregunta en vez de cerrar nada', () => {
  const f = fakeTerminals();
  f.open('a'); f.open('b');
  f.link(0, SID, 'trabajando'); f.link(1, 's2', 'trabajando');
  f.open('c');
  assert.equal(f.spawned.length, 2);
  assert.deepEqual(f.sent[f.sent.length - 1], { type: 'term:limit', key: 'c', mode: 'new', running: [{ key: 'a', busy: true }, { key: 'b', busy: true }] });
  assert.deepEqual(f.t.busyKeys(), ['a', 'b']);
});

test('la terminal en reposo se guarda y se reanuda después', () => {
  const f = fakeTerminals();
  f.open('a'); f.open('b');
  f.link(0, SID, 'esperando'); f.link(1, 's2', 'trabajando');
  f.open('c');
  assert.equal(f.spawned[0].killed, true);
  assert.deepEqual(f.t.status('a'), { open: false, resumable: true, provider: 'claude' });
  f.t.close('b');
  f.open('a', 'resume');
  assert.deepEqual(f.spawned[f.spawned.length - 1].args, ['--resume', SID]);
});

test('una conversación de Codex se reanuda con Codex aunque se pida otro CLI', () => {
  const f = fakeTerminals();
  f.t.open({ key: 'a', cwd: os.tmpdir(), mode: 'new', provider: 'codex' });
  assert.equal(f.sent[f.sent.length - 1].provider, 'codex');
  f.link(0, SID, 'esperando');
  f.t.close('a', { keep: true });
  assert.deepEqual(f.t.status('a'), { open: false, resumable: true, provider: 'codex' });
  f.t.open({ key: 'a', cwd: os.tmpdir(), mode: 'resume', provider: 'claude' });
  assert.deepEqual(f.spawned[1].args, ['resume', SID]);
  f.t.open({ key: 'b', cwd: os.tmpdir(), mode: 'new', provider: 'nada' }); // desconocido: Claude Code
  assert.equal(f.t.status('b').provider, 'claude');
});

test('una conversación vacía no se ofrece para reanudar', () => {
  const f = fakeTerminals();
  f.open('a');
  f.link(0, SID, 'esperando', ['SessionStart']);
  f.t.close('a', { keep: true });
  assert.deepEqual(f.t.status('a'), { open: false, resumable: false, provider: null });
});

test('escribir sin enviar cuenta como trabajo que se perdería', () => {
  const f = fakeTerminals();
  f.open('a');
  f.link(0, SID, 'esperando');
  assert.deepEqual(f.t.busyKeys(), []);
  f.t.write('a', 'hola');
  assert.deepEqual(f.t.busyKeys(), ['a']);
});

test('el cierre por ahorro respeta el proyecto visible y el plazo', () => {
  const f = fakeTerminals();
  const later = Date.now() + IDLE_MS * 2;
  f.open('a');
  f.link(0, SID, 'esperando');
  f.t.closeIdle(Date.now() + 1000);
  assert.equal(f.t.status('a').open, true);
  f.t.show('a');
  f.t.closeIdle(later);
  assert.equal(f.t.status('a').open, true);
  f.t.show('b');
  f.t.closeIdle(later);
  assert.deepEqual(f.t.status('a'), { open: false, resumable: true, provider: 'claude' });
});

test('recién pulsado Intro cuenta como ocupada hasta que llega el aviso de Claude', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
  const f = fakeTerminals();
  f.open('a'); f.open('b');
  f.link(0, SID, 'esperando', ['SessionStart']); f.link(1, 's2', 'trabajando');
  f.t.write('a', 'hola'); f.t.write('a', '\r');
  f.open('c');
  assert.equal(f.spawned[0].killed, false);
  f.event(0, 'UserPromptSubmit', { prompt: 'hola' });
  assert.deepEqual(f.t.busyKeys(), ['b']); // a partir de aquí manda el estado de la sala
  f.t.write('a', '\r'); // un comando como /model no avisa: caduca solo
  t.mock.timers.tick(SUBMIT_GRACE_MS + 1);
  assert.deepEqual(f.t.busyKeys(), ['b']);
});

test('un aviso que llega tarde no borra lo que se está escribiendo', () => {
  for (const prompt of ['hola', '<task-notification> <task-id>x']) {
    const f = fakeTerminals();
    f.open('a');
    f.link(0, SID, 'esperando');
    f.t.write('a', 'otra cosa');
    f.event(0, 'UserPromptSubmit', { prompt });
    assert.deepEqual(f.t.busyKeys(), ['a']);
  }
});

test('el proceso en segundo plano protege la terminal hasta que termina, también tras /clear', () => {
  const f = fakeTerminals();
  f.open('a');
  f.link(0, SID, 'esperando');
  f.event(0, 'PreToolUse', { tool_name: 'Bash', tool_input: { run_in_background: true } });
  f.event(0, 'Stop', { background: true });
  f.link(0, 's2', 'esperando', ['SessionStart']);
  assert.deepEqual(f.t.busyKeys(), ['a']);
  f.event(0, 'Stop', { session_id: 's2', background: false });
  assert.deepEqual(f.t.busyKeys(), []);
});

test('una conversación elegida con /resume se puede reanudar; la vacía tras /clear, no', () => {
  for (const [source, resumable] of [['resume', true], ['clear', false]]) {
    const f = fakeTerminals();
    f.open('a');
    f.link(0, 's0', 'esperando', ['SessionStart', 'UserPromptSubmit']);
    f.link(0, SID, 'esperando', []);
    f.event(0, 'SessionStart', { source });
    f.t.close('a', { keep: true });
    assert.equal(f.t.status('a').resumable, resumable);
  }
});

test('abrir una terminal que ya está abierta la vuelve a mostrar', () => {
  const f = fakeTerminals();
  f.open('a'); f.open('a');
  assert.equal(f.spawned.length, 1);
  assert.deepEqual(f.sent.map(m => m.type), ['term:opened', 'term:opened']);
  assert.equal(f.sent[0].id, f.sent[1].id);
});

test('la tubería conserva el origen de la sesión y si queda algo en segundo plano', () => {
  assert.equal(parseEvent(JSON.stringify(ev('SessionStart', { source: 'resume' }))).source, 'resume');
  assert.equal(parseEvent(JSON.stringify(ev('Stop', { background: false }))).background, false);
  assert.equal(parseEvent(JSON.stringify(ev('Stop', { background: 'x' }))).background, undefined);
});

test('el hook resume la lista de procesos en segundo plano', () => {
  assert.equal(slim(ev('Stop', { background_tasks: [{ id: 'b1', type: 'shell' }] })).background, true);
  assert.equal(slim(ev('Stop', { background_tasks: [] })).background, false);
  assert.equal(slim(ev('Stop')).background, undefined); // versiones antiguas no la mandan
  assert.equal(slim(ev('SessionStart', { source: 'clear' })).source, 'clear');
});

test('un proyecto en la raíz de una unidad tiene nombre', { skip: process.platform !== 'win32' }, () => {
  assert.equal(newState().apply(ev('SessionStart', { cwd: 'C:\\' })).project, 'C:\\');
});

const post = { ...agentCall, async_launched: true, launched_agent_id: 'ag1' };
const start = { agent_id: 'ag1', agent_type: 'code-reviewer' };
const statusAfter = events => {
  const s = newState();
  for (const [name, extra] of events) s.apply(ev(name, extra));
  return s.state.rooms.s1.agents.t1.status;
};

test('los eventos que adelantan a su PreToolUse no dejan al agente colgado', () => {
  const pre = ['PreToolUse', agentCall], begin = ['SubagentStart', start], back = ['PostToolUse', post], stop = ['SubagentStop', start];
  for (const early of [[begin], [back], [begin, back], [back, begin]]) {
    const late = [begin, back].filter(x => !early.includes(x));
    assert.equal(statusAfter([...early, pre, ...late]), 'trabajando');
    assert.equal(statusAfter([...early, pre, ...late, stop]), 'terminado');
  }
  assert.equal(statusAfter([stop, back, begin, pre]), 'terminado');
  assert.equal(statusAfter([['PostToolUse', agentCall], pre]), 'terminado');
  assert.equal(statusAfter([['PostToolUseFailure', agentCall], pre]), 'fallido');
});

test('un fallo que llega tarde corrige al «terminado», y no al revés', () => {
  const pre = ['PreToolUse', agentCall], begin = ['SubagentStart', start], stop = ['SubagentStop', start], fail = ['PostToolUseFailure', agentCall];
  assert.equal(statusAfter([pre, begin, stop, fail]), 'fallido');
  assert.equal(statusAfter([pre, begin, fail, stop]), 'fallido');
  assert.equal(statusAfter([pre, begin, stop, ['Stop']]), 'terminado');
});

test('lo que se queda a medias sale interrumpido, salvo que llegue después su final', () => {
  const pre = ['PreToolUse', agentCall], begin = ['SubagentStart', start];
  for (const end of ['Stop', 'SessionEnd']) {
    assert.equal(statusAfter([pre, begin, [end]]), 'interrumpido');
    assert.equal(statusAfter([pre, begin, [end], ['SubagentStop', start]]), 'terminado');
    assert.equal(statusAfter([pre, begin, [end], ['PostToolUse', agentCall]]), 'terminado');
    assert.equal(statusAfter([pre, begin, [end], ['PostToolUseFailure', agentCall]]), 'fallido');
  }
  assert.equal(statusAfter([pre, ['PostToolUse', post], ['Stop']]), 'trabajando', 'en segundo plano sigue');
});

test('dos agentes iguales cuyos inicios llegan invertidos acaban cada uno con lo suyo', () => {
  const call = id => ({ ...agentCall, tool_use_id: id });
  for (const background of [false, true]) {
    const s = newState(), run = (name, extra) => s.apply(ev(name, extra));
    const back = n => run('PostToolUse', { ...call(`t${n}`), launched_agent_id: `ag${n}`, ...(background ? { async_launched: true } : { result: `informe ${n}` }) });
    run('PreToolUse', call('t1')); run('PreToolUse', call('t2'));
    for (const id of ['ag2', 'ag1']) run('SubagentStart', { ...start, agent_id: id });
    run('PreToolUse', { tool_name: 'Read', agent_id: 'ag2' });
    const { agents, waiting } = run('PermissionRequest', { tool_name: 'Bash', agent_id: 'ag1' });
    assert.equal(waiting[0].who, 't2', 'cruzados hasta que contesta la herramienta');
    if (background) back(2);
    run('SubagentStop', { agent_id: 'ag2', result: 'fin 2' });
    if (!background) back(2);
    assert.deepEqual([agents.t1.agentId, agents.t1.status, agents.t1.tools, agents.t1.result], ['ag1', 'trabajando', 0, undefined]);
    assert.deepEqual([agents.t2.agentId, agents.t2.status, agents.t2.tools, agents.t2.result], ['ag2', 'terminado', 1, background ? 'fin 2' : 'informe 2']);
    assert.deepEqual(asks(s.state.rooms.s1), [['t1', 'Bash', 'permiso']]);
    back(1); run('SubagentStop', { agent_id: 'ag1' });
    assert.equal(agents.t1.status, 'terminado');
  }
});

test('un agente reanudado con el mismo identificador no se lleva lo que hizo antes', () => {
  const s = newState(), back = id => ({ ...agentCall, tool_use_id: id, launched_agent_id: 'ag1', result: id });
  s.apply(ev('PreToolUse', agentCall)); s.apply(ev('SubagentStart', start)); s.apply(ev('PostToolUse', back('t1')));
  s.apply(ev('PreToolUse', { ...agentCall, tool_use_id: 't2' }));
  const { agents } = s.apply(ev('PostToolUse', back('t2')));
  assert.deepEqual([agents.t1.status, agents.t1.result, agents.t2.status, agents.t2.result], ['terminado', 't1', 'terminado', 't2']);
});

test('un evento adelantado no se aplica a otro agente ni pasado su plazo', t => {
  const s = newState();
  s.apply(ev('SubagentStart', { agent_id: 'ag9', agent_type: 'Explore' }));
  assert.equal(s.apply(ev('PreToolUse', agentCall)).agents.t1.agentId, null); // es de otro tipo
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 6000 });
  const explore = { ...agentCall, tool_use_id: 't2', tool_input: { subagent_type: 'Explore' } };
  assert.equal(s.apply(ev('PreToolUse', explore)).agents.t2.agentId, null);
});

test('con más agentes que puestos, los que sobran se reparten', () => {
  const s = newState();
  for (let i = 0; i < 27; i++) s.apply(ev('PreToolUse', { tool_name: 'Agent', tool_use_id: `t${i}`, tool_input: { subagent_type: `tipo${i}` } }));
  const load = Array(12).fill(0);
  for (const a of Object.values(s.state.rooms.s1.agents)) load[a.desk] += 1;
  assert.deepEqual([Math.min(...load), Math.max(...load), load.reduce((x, y) => x + y)], [2, 3, 27]);
});

test('agents.json del usuario vale aunque se cree con la aplicación abierta', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-'));
  const files = { user: path.join(dir, 'agents.json'), plugin: path.join(dir, 'plugin.json') };
  fs.writeFileSync(files.plugin, '{"names":{"x":"Pol"}}');
  const names = openAgentNames(files);
  t.after(() => { names.close(); fs.rmSync(dir, { recursive: true }); });
  const now = () => { names.check(); return names.current().names.x; };
  assert.equal(now(), 'Pol');
  fs.writeFileSync(files.user, '{"names":{"x":"Vera"}}');
  assert.equal(now(), 'Vera');
  fs.writeFileSync(files.user, '{ a medias');
  assert.equal(now(), 'Vera');
  fs.rmSync(files.user);
  assert.equal(now(), 'Pol');
});

// ---------------------------------------------------------------- permisos y resultados
const asks = room => room.waiting.map(w => [w.who, w.tool, w.kind]);
const late = 3000; // un aviso que llega después ya no puede ser el atrasado

test('un permiso de Iris se ve hasta que sigue, y el aviso atrasado de la misma herramienta no lo borra', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
  const s = newState();
  const room = s.apply(ev('PermissionRequest', { tool_name: 'Bash' }));
  assert.deepEqual(asks(room), [['iris', 'Bash', 'permiso']]);
  s.apply(ev('PreToolUse', { tool_name: 'Bash' }));
  assert.equal(room.waiting.length, 1);
  t.mock.timers.tick(late);
  s.apply(ev('PreToolUse', { tool_name: 'Bash' }));
  assert.equal(room.waiting.length, 0);
  for (const end of ['UserPromptSubmit', 'Stop', 'SessionEnd']) {
    s.apply(ev('PermissionRequest', { tool_name: 'Bash' }));
    assert.equal(s.apply(ev(end)).waiting.length, 0, end);
  }
});

test('el permiso de un agente es suyo: no lo borra lo que hagan los demás', () => {
  const s = newState();
  s.apply(ev('PreToolUse', { ...agentCall, tool_input: { ...agentCall.tool_input, run_in_background: true } }));
  const room = s.apply(ev('PermissionRequest', { tool_name: 'Edit', agent_id: 'ag1' })); // antes de saber cuál es su puesto
  assert.deepEqual(asks(room), [['ag1', 'Edit', 'permiso']]);
  s.apply(ev('SubagentStart', { agent_id: 'ag1', agent_type: 'code-reviewer' }));
  s.apply(ev('PreToolUse', { tool_name: 'Read' }));
  s.apply(ev('Stop'));
  assert.equal(room.waiting.length, 1);
  s.apply(ev('PreToolUse', { tool_name: 'Read', agent_id: 'ag1' }));
  assert.equal(room.waiting.length, 0);
  s.apply(ev('PermissionRequest', { tool_name: 'Edit', agent_id: 'ag1' }));
  assert.deepEqual(asks(room), [['t1', 'Edit', 'permiso']]);
  s.apply(ev('SubagentStop', { agent_id: 'ag1' }));
  assert.equal(room.waiting.length, 0);
});

test('si se interrumpe a un agente que pedía permiso, no se queda esperando para siempre', () => {
  const s = newState(), room = s.apply(ev('PreToolUse', agentCall));
  s.apply(ev('SubagentStart', { agent_id: 'ag1', agent_type: 'code-reviewer' }));
  s.apply(ev('PermissionRequest', { tool_name: 'Bash', agent_id: 'ag1' }));
  s.apply(ev('UserPromptSubmit', { prompt: '<task-notification>otro ha acabado' }));
  assert.equal(room.waiting.length, 1, 'ese aviso no lo escribe el usuario');
  s.apply(ev('UserPromptSubmit', { prompt: 'sigue' }));
  assert.equal(room.waiting.length, 0);
  s.apply(ev('Stop'));
  assert.deepEqual([room.agents.t1.status, room.iris.status], ['interrumpido', 'esperando']);
});

test('una avalancha de avisos no infla el estado', () => {
  const s = newState();
  for (let i = 0; i < 50; i++) s.apply(ev('PermissionRequest', { tool_name: 'Bash', agent_id: `x${i}` }));
  assert.equal(s.state.rooms.s1.waiting.length, 20);
  const line = extra => JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 's1', ...extra });
  assert.equal(parseEvent(line({ agent_id: 'x'.repeat(500) })), null);
  assert.equal(parseEvent(line({ tool_name: 'x'.repeat(9999) })).tool_name.length, 4000);
});

test('una pregunta espera respuesta hasta que se contesta', () => {
  const s = newState();
  const room = s.apply(ev('PreToolUse', { tool_name: 'AskUserQuestion' }));
  s.apply(ev('PermissionRequest', { tool_name: 'AskUserQuestion' }));
  assert.deepEqual(asks(room), [['iris', 'AskUserQuestion', 'respuesta']]);
  s.apply(ev('PostToolUse', { tool_name: 'AskUserQuestion' }));
  assert.equal(room.waiting.length, 0);
  s.apply(ev('PreToolUse', { tool_name: 'ExitPlanMode' }));
  assert.equal(s.answered('s1'), room);
  assert.equal(room.waiting.length, 0);
  assert.equal(s.answered('s1'), null);
  assert.equal(s.answered('no-existe'), null);
});

test('al volver a abrir nadie sigue esperando, y una sala guardada sin ese dato vale', () => {
  const s = newState();
  s.apply(ev('PermissionRequest', { tool_name: 'Bash' }));
  const saved = JSON.parse(JSON.stringify(s.state));
  assert.deepEqual(newState(saved).state.rooms.s1.waiting, []);
  const again = newState(saved);
  delete again.state.rooms.s1.waiting;
  assert.deepEqual(again.apply(ev('SessionStart')).waiting, []);
});

test('el resultado de un agente se guarda llegue como llegue, y manda la respuesta de la herramienta', () => {
  const stop = ev('SubagentStop', { agent_id: 'ag1', result: 'último mensaje' }), back = ev('PostToolUse', { ...agentCall, result: 'informe' });
  for (const [events, want] of [[[stop], 'último mensaje'], [[stop, back], 'informe'], [[back, stop], 'informe']]) {
    const s = newState();
    s.apply(ev('PreToolUse', agentCall));
    s.apply(ev('SubagentStart', start));
    for (const e of events) s.apply(e);
    assert.equal(s.state.rooms.s1.agents.t1.result, want);
  }
});

test('la última respuesta de Iris se guarda y se borra con la tarea siguiente', () => {
  const s = newState();
  assert.equal(s.apply(ev('Stop', { result: 'Hecho' })).iris.result, 'Hecho');
  assert.equal(s.apply(ev('UserPromptSubmit', { prompt: 'otra' })).iris.result, '');
});

test('el hook y la tubería recortan el resultado y quitan los caracteres de control', () => {
  const out = slim(ev('Stop', { last_assistant_message: `a\x1b[31mb\nc${'x'.repeat(9000)}` }));
  assert.ok(out.result.startsWith('a[31mb\nc'));
  assert.equal(out.result.length, 1500);
  assert.equal(parseEvent(JSON.stringify(ev('Stop', { result: 'x'.repeat(9000) }))).result.length, 1500);
  assert.equal(slim(ev('Stop', { last_assistant_message: 7 })).result, undefined);
  assert.equal(parseEvent(JSON.stringify(ev('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'secreto' } }))).tool_input.command, undefined);
});

// ---------------------------------------------------------------- tareas escritas en la oficina
const PASTED = '\x1b[200~hola\x1b[201~';
const heldBy = f => f.sent.filter(m => m.type === 'term:task:held').map(m => [m.text, m.reason]);

test('una tarea no puede colar teclas: se quitan los caracteres de control', () => {
  assert.equal(cleanTask('  a\x1b[201~\r\nb\x03\x9b\tc  '), 'a[201~\nb\tc');
  assert.equal(cleanTask('\x1b\r\n'), '');
  assert.equal(cleanTask(null), '');
  assert.equal(cleanTask('x'.repeat(9999)).length, 8000);
});

test('sin conversación abierta se abre una, y la tarea espera a que el CLI esté listo', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  const f = fakeTerminals();
  f.task('a', 'hola');
  t.mock.timers.tick(5000);
  assert.deepEqual(f.spawned[0].typed, [], 'puede estar preguntando si se confía en la carpeta');
  f.link(0, SID, 'esperando', ['SessionStart']);
  t.mock.timers.tick(TASK_READY_MS);
  assert.deepEqual(f.spawned[0].typed, [PASTED]);
  t.mock.timers.tick(TASK_ENTER_MS);
  assert.deepEqual(f.spawned[0].typed, [PASTED, '\r']);
  assert.equal(f.sent.at(-1).type, 'term:task:sent');
  t.mock.timers.tick(TASK_WAIT_MS);
  assert.deepEqual(heldBy(f), []);
});

test('si el CLI no avisa, la tarea vuelve a la página; a mano se pega, pero el Intro es del usuario', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  const f = fakeTerminals();
  f.task('a', 'hola');
  t.mock.timers.tick(TASK_WAIT_MS);
  assert.deepEqual(heldBy(f), [['hola', 'sin-aviso']]);
  f.task('a', 'hola');
  t.mock.timers.tick(TASK_ENTER_MS);
  f.task('a', 'hola', { force: true });
  assert.deepEqual(f.spawned[0].typed, [], 'ni pegar, si no hay cuadro de texto');
  assert.equal(heldBy(f).at(-1)[1], 'sin-cuadro');
  f.spawned[0].data('\x1b[?20'); f.spawned[0].data('04h');
  f.task('a', 'hola', { force: true });
  t.mock.timers.tick(TASK_ENTER_MS);
  assert.deepEqual(f.spawned[0].typed, [PASTED]);
  assert.ok(f.sent.some(m => m.type === 'term:task:pasted'));
  assert.ok(!f.sent.some(m => m.type === 'term:task:sent'));
});

test('con un permiso pendiente no se escribe nada, ni aunque se insista', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  const f = fakeTerminals();
  f.open('a');
  f.link(0, SID, 'trabajando');
  f.rooms[SID].waiting = [{ who: 'iris', tool: 'Bash', kind: 'permiso' }];
  f.task('a', 'hola'); f.task('a', 'hola', { force: true });
  t.mock.timers.tick(TASK_ENTER_MS);
  assert.deepEqual(f.spawned[0].typed, []);
  assert.deepEqual(heldBy(f), [['hola', 'permiso'], ['hola', 'permiso']]);
  // contestado en la terminal: puede haber otra pregunta detrás, así que hasta el siguiente aviso no se envía sola
  f.t.write('a', '1');
  assert.deepEqual(f.answers, [SID]);
  f.rooms[SID].waiting = [];
  f.task('a', 'hola');
  assert.equal(heldBy(f).at(-1)[1], 'sin-aviso');
  f.event(0, 'PreToolUse', { tool_name: 'Read', agent_id: 'otro' });
  f.task('a', 'hola');
  assert.equal(heldBy(f).at(-1)[1], 'sin-aviso', 'lo que haga un subagente no dice nada de la conversación');
  f.event(0, 'PreToolUse', { tool_name: 'Read' });
  f.task('a', 'hola');
  t.mock.timers.tick(TASK_ENTER_MS);
  assert.deepEqual(f.spawned[0].typed, ['1'], 'sigue trabajando: puede pedir otro permiso');
  assert.equal(heldBy(f).at(-1)[1], 'en-cola');
  f.rooms[SID].iris.status = 'esperando';
  f.event(0, 'Stop');
  t.mock.timers.tick(TASK_READY_MS); t.mock.timers.tick(TASK_ENTER_MS);
  assert.deepEqual(f.spawned[0].typed, ['1', PASTED, '\r']);
});

test('si el permiso llega justo al enviar, no se pulsa Intro', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  const f = fakeTerminals();
  f.open('a');
  f.link(0, SID, 'esperando');
  f.task('a', 'hola');
  f.rooms[SID].waiting = [{ who: 'iris', tool: 'Bash', kind: 'permiso' }];
  t.mock.timers.tick(TASK_ENTER_MS);
  assert.deepEqual(f.spawned[0].typed, [PASTED]);
  assert.deepEqual(heldBy(f), [['', 'pegado']]);
});

test('en cola se juntan las tareas, se pueden descartar y no salen mientras quede un agente trabajando', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  const f = fakeTerminals(), rest = () => { t.mock.timers.tick(TASK_READY_MS); t.mock.timers.tick(TASK_ENTER_MS); };
  f.open('a');
  f.link(0, SID, 'trabajando');
  f.task('a', 'una'); f.task('a', 'dos');
  assert.deepEqual(heldBy(f).at(-1), ['una\n\ndos', 'en-cola']);
  assert.deepEqual(f.t.heldTasks(), [{ key: 'a', text: 'una\n\ndos', reason: 'en-cola' }]);
  f.rooms[SID] = { iris: { status: 'repartiendo' }, agents: { x: { status: 'trabajando' } } };
  f.event(0, 'Stop'); rest();
  assert.deepEqual(f.spawned[0].typed, []);
  f.t.cancelTask('a');
  f.rooms[SID] = { iris: { status: 'esperando' }, agents: {} };
  f.event(0, 'Stop'); rest();
  assert.deepEqual(f.spawned[0].typed, []);
});

test('contestar con las flechas no deja un borrador fantasma, y la cola no corta una tarea', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  const f = fakeTerminals();
  f.open('a');
  f.link(0, SID, 'trabajando');
  f.rooms[SID].waiting = [{ who: 'iris', tool: 'Bash', kind: 'permiso' }];
  f.t.write('a', '\x1b[B'); f.t.write('a', '\r');
  f.rooms[SID].waiting = [];
  f.event(0, 'PreToolUse', { tool_name: 'Read' });
  f.task('a', 'x'.repeat(7990)); f.task('a', 'segunda tarea');
  assert.deepEqual(heldBy(f).map(h => h[1]), ['en-cola', 'llena']);
  assert.equal(heldBy(f)[1][0], 'segunda tarea');
  assert.equal(f.t.heldTasks()[0].text.length, 7990);
});

test('otro CLI abierto por el agente no se queda con la terminal ni tapa un permiso', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  const f = fakeTerminals(), id = () => f.spawned[0].opts.env.AGENTOPOLIS_TERM;
  f.open('a');
  f.link(0, SID, 'trabajando');
  f.rooms[SID].waiting = [{ who: 'iris', tool: 'Bash', kind: 'permiso' }];
  f.link(0, 'dentro', 'esperando');
  f.task('a', 'hola', { force: true });
  assert.equal(heldBy(f).at(-1)[1], 'permiso');
  // y al revés: el permiso es del de dentro
  f.rooms[SID] = { iris: { status: 'esperando' }, agents: {} };
  f.rooms.dentro = { term: id(), iris: { status: 'esperando' }, agents: {}, waiting: [{ who: 'iris', tool: 'Bash', kind: 'permiso' }] };
  f.task('a', 'hola');
  assert.equal(heldBy(f).at(-1)[1], 'permiso');
  t.mock.timers.tick(TASK_ENTER_MS);
  assert.deepEqual(f.spawned[0].typed, []);
  // con /clear sí cambia de sesión
  delete f.rooms.dentro;
  f.rooms.nueva = { iris: { status: 'trabajando' }, agents: {} };
  f.t.onEvent({ hook_event_name: 'SessionStart', source: 'clear', session_id: 'nueva', term: id() });
  f.task('a', 'hola');
  assert.equal(heldBy(f).at(-1)[1], 'en-cola');
});

test('no se mezcla con lo que se está escribiendo ni con un menú abierto con una orden', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  const f = fakeTerminals();
  f.open('a');
  f.link(0, SID, 'esperando');
  f.t.write('a', 'a medias');
  f.task('a', 'hola');
  f.t.write('a', '\r'); // p. ej. /model: abre un menú y no avisa
  f.task('a', 'hola');
  assert.deepEqual(heldBy(f).map(h => h[1]), ['borrador', 'sin-aviso']);
});

test('sin sitio, la tarea espera a que se cierre otra terminal o vuelve si se cancela', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  for (const cancel of [false, true]) {
    const f = fakeTerminals();
    f.open('a'); f.open('b');
    f.link(0, SID, 'trabajando'); f.link(1, 's2', 'trabajando');
    f.task('c', 'hola');
    assert.equal(f.sent.at(-1).type, 'term:limit');
    if (cancel) { f.t.dropTask('c'); assert.deepEqual(heldBy(f), [['hola', 'sin-abrir']]); continue; }
    f.t.close('a'); f.open('c', 'new');
    f.link(2, 's3', 'esperando', ['SessionStart']);
    t.mock.timers.tick(TASK_READY_MS + TASK_ENTER_MS);
    t.mock.timers.tick(TASK_ENTER_MS);
    assert.deepEqual(f.spawned[2].typed, [PASTED, '\r']);
  }
});

test('si la terminal se cierra o no se puede abrir, el texto no se pierde', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  const f = fakeTerminals();
  f.task('a', 'hola');
  f.t.close('a');
  f.t.task({ key: 'b', cwd: path.join(os.tmpdir(), 'no-existe-agentopolis'), text: 'hola' });
  assert.deepEqual(heldBy(f), [['hola', 'cerrada'], ['hola', 'sin-abrir']]);
});
