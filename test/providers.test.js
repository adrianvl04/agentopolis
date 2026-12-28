'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const providers = require('../office/providers');
const { createState } = require('../office/state');
const { parseEvent } = require('../office/pipe');

const UUID = '22222222-2222-2222-2222-222222222222';
const base = (hook_event_name, extra = {}) => ({ hook_event_name, session_id: 's1', cwd: 'C:\\dev\\App', ...extra });
const newState = () => createState({ saved: null, getTeams: () => [], getAgentConfig: () => ({ names: { 'codex:explorer': 'Vera' }, pool: ['Pol', 'Lia'] }) });
const run = (s, provider, raw) => {
  const slim = providers.get(provider).normalize(raw);
  return slim && s.apply(parseEvent(JSON.stringify({ ...slim, provider })));
};

test('solo se admiten los proveedores conocidos', () => {
  assert.deepEqual(providers.ids, ['claude', 'codex', 'gemini']);
  assert.equal(providers.get('chatgpt'), null);
  assert.equal(providers.get('__proto__'), null);
});

test('Claude conserva el formato de siempre', () => {
  const out = providers.get('claude').normalize(base('PreToolUse', { tool_name: 'Agent', tool_use_id: 't1', tool_input: { subagent_type: 'Explore', description: 'Buscar' } }));
  assert.deepEqual([out.tool_name, out.tool_input.subagent_type, out.tool_input.description], ['Agent', 'Explore', 'Buscar']);
});

test('Codex: spawn_agent se ve como un subagente que trabaja en segundo plano', () => {
  const codex = providers.get('codex');
  const pre = codex.normalize(base('PreToolUse', { tool_name: 'spawn_agent', tool_use_id: 'c1', tool_input: { agent_type: 'explorer', message: 'Busca los tests' } }));
  assert.deepEqual([pre.tool_name, pre.tool_input.subagent_type, pre.tool_input.description], ['Agent', 'explorer', 'Busca los tests']);
  const post = codex.normalize(base('PostToolUse', { tool_name: 'spawn_agent', tool_use_id: 'c1', tool_input: {}, tool_response: { agent_id: 'abc12345xyz' } }));
  assert.equal(post.async_launched, true);
  assert.equal(post.launched_agent_id, 'abc12345xyz');
});

test('Codex: un subagente aparece, se enlaza y termina con SubagentStop', () => {
  const s = newState();
  run(s, 'codex', base('UserPromptSubmit', { prompt: 'revisa' }));
  run(s, 'codex', base('PreToolUse', { tool_name: 'spawn_agent', tool_use_id: 'c1', tool_input: { agent_type: 'explorer', message: 'Busca' } }));
  run(s, 'codex', base('PostToolUse', { tool_name: 'spawn_agent', tool_use_id: 'c1', tool_input: {}, tool_response: 'ok' }));
  const room = run(s, 'codex', base('SubagentStart', { agent_id: 'ag1', agent_type: 'explorer' }));
  assert.equal(room.provider, 'codex');
  assert.deepEqual([room.agents.c1.name, room.agents.c1.status, room.agents.c1.agentId], ['Vera', 'trabajando', 'ag1']);
  run(s, 'codex', base('SubagentStop', { agent_id: 'ag1', agent_type: 'explorer' }));
  assert.equal(room.agents.c1.status, 'terminado');
});

test('Gemini: sus eventos se traducen a los de la oficina', () => {
  const g = providers.get('gemini');
  assert.equal(g.normalize(base('BeforeAgent', { prompt: 'hola' })).hook_event_name, 'UserPromptSubmit');
  assert.equal(g.normalize(base('BeforeTool', { tool_name: 'read_file', tool_input: {} })).hook_event_name, 'PreToolUse');
  assert.equal(g.normalize(base('AfterAgent', { prompt: 'x', prompt_response: 'y' })).hook_event_name, 'Stop');
  assert.equal(g.normalize(base('BeforeModel')), null); // no interesa a la oficina
  assert.equal(g.stdout, '{}'); // Gemini espera JSON por la salida estándar
});

test('Gemini: un subagente sin tool_use_id se cierra al acabar su herramienta', () => {
  const s = newState();
  run(s, 'gemini', base('BeforeAgent', { prompt: 'investiga' }));
  let room = run(s, 'gemini', base('BeforeTool', { tool_name: 'codebase_investigator', tool_input: { objective: 'Mapear el código' } }));
  const [a] = Object.values(room.agents);
  assert.deepEqual([a.type, a.description, a.status], ['codebase_investigator', 'Mapear el código', 'trabajando']);
  room = run(s, 'gemini', base('AfterTool', { tool_name: 'codebase_investigator', tool_input: {}, tool_response: { llmContent: 'hecho' } }));
  assert.equal(Object.values(room.agents)[0].status, 'terminado');
});

test('la tubería descarta un proveedor desconocido', () => {
  assert.equal(parseEvent(JSON.stringify({ ...base('Stop'), provider: 'codex' })).provider, 'codex');
  assert.equal(parseEvent(JSON.stringify({ ...base('Stop'), provider: 'otro' })).provider, undefined);
});

test('argumentos para empezar y retomar en cada CLI', () => {
  const args = id => ['new', 'pick', 'resume'].map(m => providers.get(id).argsFor(m, UUID));
  assert.deepEqual(args('claude'), [[], ['--resume'], ['--resume', UUID]]);
  assert.deepEqual(args('codex'), [[], ['resume'], ['resume', UUID]]);
  assert.deepEqual(args('gemini'), [[], ['--resume'], ['--resume', UUID]]);
  assert.deepEqual(providers.get('codex').argsFor('resume', 'x; rm -rf'), []); // nada raro llega a la línea de órdenes
});

test('Codex y Gemini se buscan en el PATH; los .cmd se abren con cmd.exe', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agp-bin-'));
  const win = process.platform === 'win32';
  const file = path.join(dir, win ? 'codex.cmd' : 'codex');
  fs.writeFileSync(file, '');
  const found = providers.get('codex').findBinary(os.homedir(), { PATH: dir });
  assert.equal(found, file);
  assert.equal(providers.get('gemini').findBinary(path.join(dir, 'x'), { PATH: path.join(dir, 'nada') }), null);
  const cmd = providers.launch(file, ['resume'], { ComSpec: 'C:\\Windows\\cmd.exe' });
  if (win) assert.deepEqual(cmd, { file: 'C:\\Windows\\cmd.exe', args: ['/d', '/c', file, 'resume'] });
  else assert.deepEqual(cmd, { file, args: ['resume'] });
});

test('una ruta con caracteres especiales de cmd no se lanza', { skip: process.platform !== 'win32' }, () => {
  assert.throws(() => providers.launch('C:\\Users\\A&B\\npm\\codex.cmd', []), /cmd\.exe/);
  assert.doesNotThrow(() => providers.launch('C:\\Users\\A&B\\codex.exe', []));
});

test('no se buscan binarios en carpetas relativas ni de red', () => {
  const { findIn } = require('../office/providers/common');
  assert.equal(findIn(['.', 'node_modules', '\\\\equipo\\share'], ['package.json']), null);
});

test('Claude: el límite se reconoce por su aviso, no por cualquier error', () => {
  const claude = require('../office/providers/claude');
  const out = (...events) => events.map(e => JSON.stringify(e)).join('\n');
  const failed = { type: 'result', subtype: 'success', is_error: true, result: 'Algo ha fallado' };
  const info = status => ({ type: 'rate_limit_event', rate_limit_info: { status, resetsAt: 1000 } });
  const rejected = claude.parseResult(out(info('rejected'), failed));
  assert.deepEqual([rejected.limited, rejected.resetsAt], [true, 1000000]);
  assert.equal(claude.parseResult(out(info('allowed'), failed)).limited, false);
  assert.equal(claude.parseResult(out({ ...failed, result: "You've hit your session limit" })).limited, true);
  assert.equal(claude.parseResult('basura').ok, false);
  assert.deepEqual(claude.parseResult(out({ type: 'result', subtype: 'success', is_error: false, result: 'hit your limit', structured_output: { a: 1 } })),
    { ok: true, text: 'hit your limit', data: { a: 1 }, limited: false, resetsAt: null });
});

test('Claude: sin ventana no lleva conectores y solo puede escribir al ejecutar', () => {
  const claude = require('../office/providers/claude');
  for (const kind of ['ask', 'read', 'write']) assert.ok(claude.headless(kind).includes('--strict-mcp-config'));
  assert.match(claude.headless('write').join(' '), /auto.*Bash\(git push \*\).*PowerShell\(git push \*\)/);
  assert.ok(claude.headless('read').includes('Read,Grep,Glob'));
});

test('Codex: sin ventana lee el prompt por stdin y solo escribe al ejecutar', () => {
  const codex = require('../office/providers/codex');
  assert.equal(codex.headless('write').at(-1), '-');
  assert.deepEqual(['ask', 'read', 'write'].map(k => codex.headless(k).at(-2)), ['read-only', 'read-only', 'workspace-write']);
  const out = (...events) => events.map(e => JSON.stringify(e)).join('\n');
  const said = { type: 'item.completed', item: { type: 'agent_message', text: '```json\n{"plan":"P"}\n```' } };
  assert.deepEqual(codex.parseResult(out(said, { type: 'turn.completed' })).data, { plan: 'P' });
  const failed = message => codex.parseResult(out({ type: 'turn.failed', error: { message } }));
  assert.deepEqual([failed('Usage limit reached').limited, failed('otra cosa').limited, failed('otra cosa').ok], [true, false, false]);
  assert.equal(codex.parseResult('').ok, false);
});

test('Gemini: sin ventana no aprueba comandos y entiende respuestas y errores', () => {
  const gemini = require('../office/providers/gemini');
  assert.ok(gemini.headless('write').includes('auto_edit'));
  assert.ok(!gemini.headless('write').includes('yolo'));
  assert.deepEqual(gemini.parseResult(JSON.stringify({ response: '{"approved":true}', stats: {} })).data, { approved: true });
  const bad = gemini.parseResult(JSON.stringify({ error: { message: 'Quota exceeded' } }));
  assert.deepEqual([bad.ok, bad.limited], [false, true]);
  assert.equal(gemini.parseResult('nada').ok, false);
});

// forma real de la respuesta de Claude Code al lanzar un agente en segundo plano
const launched = agentId => ({ isAsync: true, status: 'async_launched', agentId, description: 'Probar', prompt: 'x'.repeat(5000) });
const claudePost = tool_response => providers.get('claude').normalize(base('PostToolUse', { tool_name: 'Agent', tool_use_id: 't1', tool_input: {}, tool_response }));

test('Claude: un agente lanzado en segundo plano sigue trabajando hasta su SubagentStop', () => {
  const s = newState();
  run(s, 'claude', base('PreToolUse', { tool_name: 'Agent', tool_use_id: 't1', tool_input: { subagent_type: 'Explore' } }));
  const room = run(s, 'claude', base('PostToolUse', { tool_name: 'Agent', tool_use_id: 't1', tool_input: {}, tool_response: launched('a43121132b2c5597a') }));
  assert.deepEqual([room.agents.t1.status, room.agents.t1.agentId], ['trabajando', 'a43121132b2c5597a']);
  run(s, 'claude', base('SubagentStop', { agent_id: 'a43121132b2c5597a' }));
  assert.equal(room.agents.t1.status, 'terminado');
});

test('Claude: una respuesta que habla de segundo plano no cuenta como lanzamiento', () => {
  const text = 'usa run_in_background: async agent launched, working in the background';
  assert.equal(claudePost({ status: 'completed', agentId: 'a1b2c3d4e5', content: [{ type: 'text', text }] }).async_launched, false);
  assert.equal(claudePost('Async agent launched successfully. agentId: a1b2c3d4e5').async_launched, true); // respuesta en texto
});

test('Claude: el id de un agente se conserva entero aunque lleve guiones', () => {
  assert.equal(claudePost(launched(UUID)).launched_agent_id, UUID);
  assert.equal(claudePost(`Async agent launched. agentId: ${UUID} (interno)`).launched_agent_id, UUID);
});

test('Claude: el resultado de un agente es su texto, sin los datos internos', () => {
  const content = [{ type: 'text', text: 'Todo bien.' }, { type: 'text', text: 'agentId: a1b2c3d4e5 (use SendMessage…)' }];
  assert.equal(claudePost({ status: 'completed', agentId: 'a1b2c3d4e5', content }).result, 'Todo bien.');
  assert.equal(claudePost(launched('a1b2c3d4e5')).result, undefined);
});

test('los tres CLI avisan de que esperan un permiso, sin mandar qué van a ejecutar', () => {
  const ask = { tool_name: 'Bash', tool_input: { command: 'rm secreto' } };
  for (const id of ['claude', 'codex']) {
    const out = providers.get(id).normalize(base('PermissionRequest', ask));
    assert.deepEqual([out.hook_event_name, out.tool_name, out.tool_input], ['PermissionRequest', 'Bash', undefined]);
  }
  const gemini = providers.get('gemini');
  const out = gemini.normalize(base('Notification', { notification_type: 'ToolPermission', message: 'x', details: { toolName: 'run_shell_command', command: 'rm secreto' } }));
  assert.deepEqual([out.hook_event_name, out.tool_name], ['PermissionRequest', 'run_shell_command']);
  assert.ok(!JSON.stringify(out).includes('secreto'));
  assert.equal(gemini.normalize(base('Notification', { notification_type: 'otra' })), null);
});
