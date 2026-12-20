'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { pluginsFor, mergeHooks, codexHooks, isOurs, hookCommand, writeJsonSafe, PINNED } = require('../scripts/install');
const { isLocalDir } = require('../office/pipe');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'install.js');
const foreign = { type: 'command', command: 'echo ajeno' };

test('ECC solo se instala si se pide, y en una versión fijada', () => {
  assert.deepEqual(pluginsFor(new Set()), ['agentopolis']);
  assert.deepEqual(pluginsFor(new Set(['--no-ecc'])), ['agentopolis']);
  assert.deepEqual(pluginsFor(new Set(['--with-ecc'])), ['agentopolis', 'ecc']);
  assert.match(PINNED.ecc, /^[0-9a-f]{40}$/);
});

test('los hooks propios se añaden una sola vez y no tocan los ajenos', () => {
  const ours = codexHooks(hookCommand('codex'));
  const existing = { Stop: [{ hooks: [foreign] }], enabled: true };
  const once = mergeHooks(existing, ours);
  const twice = mergeHooks(once, ours);
  assert.deepEqual(twice, once);
  assert.equal(twice.Stop.length, 2);
  assert.deepEqual(twice.Stop[0].hooks, [foreign]);
  assert.equal(twice.enabled, true);
  assert.ok(isOurs(twice.Stop[1].hooks[0]));
  assert.deepEqual(existing.Stop, [{ hooks: [foreign] }]); // no se modifica el original
  assert.deepEqual(mergeHooks(twice, null), { Stop: [{ hooks: [foreign] }], enabled: true });
});

test('la escritura deja copia del archivo anterior y no deja temporales', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agp-inst-'));
  const file = path.join(dir, 'a.json');
  fs.writeFileSync(file, '{"x":1}');
  writeJsonSafe(file, { x: 2 });
  const names = fs.readdirSync(dir);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { x: 2 });
  assert.equal(names.filter(n => n.startsWith('a.json.bak-')).length, 1);
  assert.equal(names.filter(n => n.includes('.tmp-')).length, 0);
});

test('--codex y --gemini escriben sus hooks y se pueden quitar', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agp-home-'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, 'codex') };
  fs.mkdirSync(path.join(home, '.gemini'));
  fs.writeFileSync(path.join(home, '.gemini', 'settings.json'), JSON.stringify({ theme: 'x', hooks: { BeforeTool: [{ hooks: [foreign] }] } }));
  const run = (...args) => execFileSync(process.execPath, [SCRIPT, ...args], { env, stdio: 'pipe' });

  run('--codex', '--gemini');
  const codex = JSON.parse(fs.readFileSync(path.join(home, 'codex', 'hooks.json'), 'utf8'));
  assert.ok(codex.hooks.SubagentStart[0].hooks[0].command.endsWith('--provider=codex'));
  const gemini = JSON.parse(fs.readFileSync(path.join(home, '.gemini', 'settings.json'), 'utf8'));
  assert.equal(gemini.theme, 'x');
  assert.deepEqual(gemini.hooks.BeforeTool.map(g => g.hooks[0].command.endsWith('--provider=gemini')), [false, true]);
  assert.equal(fs.existsSync(path.join(home, '.claude')), false); // no toca Claude Code

  run('--uninstall-gemini');
  const after = JSON.parse(fs.readFileSync(path.join(home, '.gemini', 'settings.json'), 'utf8'));
  assert.deepEqual(after.hooks, { BeforeTool: [{ hooks: [foreign] }] });
});

test('un JSON roto no se sobrescribe', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agp-home-'));
  const file = path.join(home, '.gemini', 'settings.json');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, '{ roto');
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  assert.throws(() => execFileSync(process.execPath, [SCRIPT, '--gemini'], { env, stdio: 'pipe' }));
  assert.equal(fs.readFileSync(file, 'utf8'), '{ roto');
});

test('solo se aceptan carpetas locales, nunca rutas de red', () => {
  const local = process.platform === 'win32' ? 'C:\\dev\\app' : '/home/x/app';
  assert.equal(isLocalDir(local), true);
  assert.equal(isLocalDir('\\\\servidor\\compartida'), false);
  assert.equal(isLocalDir('//servidor/compartida'), false);
  assert.equal(isLocalDir(42), false);
});

test('solo se reconocen como nuestros los hooks con la orden exacta', () => {
  assert.equal(isOurs({ command: hookCommand('gemini') }), true);
  assert.equal(isOurs({ command: 'node "C:/x/office/hook.js" --provider=codex && otra' }), false);
  assert.equal(isOurs({ command: 'mi-script office/hook.js --provider=codex' }), false);
});

test('se guardan como mucho 3 copias de seguridad', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agp-bak-'));
  const file = path.join(dir, 's.json');
  fs.writeFileSync(file, '{}');
  for (let i = 0; i < 5; i++) { fs.writeFileSync(`${file}.bak-2020-0${i}`, '{}'); }
  writeJsonSafe(file, { ok: true });
  assert.equal(fs.readdirSync(dir).filter(n => n.includes('.bak-')).length, 3);
});
