'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { pluginsFor, mergeHooks, codexHooks, isOurs, hookCommand, writeJsonSafe, copyPlugin, PINNED } = require('../scripts/install');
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

function tempClaude(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agp-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const claude = path.join(home, '.claude'), plugins = path.join(claude, 'plugins');
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: claude, CODEX_HOME: path.join(home, 'codex') };
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
  const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  const run = (...args) => execFileSync(process.execPath, [SCRIPT, ...args], { env, stdio: 'pipe' });
  return { claude, plugins, env, write, read, run };
}

test('--uninstall quita el registro y las carpetas, sin tocar lo ajeno ni los datos', t => {
  const c = tempClaude(t), id = 'agentopolis@agentopolis';
  const settings = path.join(c.claude, 'settings.json'), known = path.join(c.plugins, 'known_marketplaces.json'), installed = path.join(c.plugins, 'installed_plugins.json');
  c.write(settings, { theme: 'x', enabledPlugins: { [id]: true, 'otro@otro': true } });
  c.write(known, { agentopolis: {}, otro: {} });
  c.write(installed, { version: 2, plugins: { [id]: [], 'otro@otro': [] } });
  for (const d of ['cache', 'marketplaces']) for (const n of ['agentopolis', 'otro']) c.write(path.join(c.plugins, d, n, 'a.json'), {});
  c.write(path.join(c.claude, 'agentopolis', 'office.json'), {});
  c.run('--uninstall');
  assert.deepEqual(c.read(settings), { theme: 'x', enabledPlugins: { 'otro@otro': true } }); // sin claves vacías nuevas
  assert.deepEqual(c.read(known), { otro: {} });
  assert.deepEqual(c.read(installed), { version: 2, plugins: { 'otro@otro': [] } });
  for (const d of ['cache', 'marketplaces']) assert.deepEqual(fs.readdirSync(path.join(c.plugins, d)), ['otro']);
  assert.ok(fs.existsSync(path.join(c.claude, 'agentopolis', 'office.json')));
});

test('--uninstall conserva la carpeta que usan los hooks de otro CLI', t => {
  const c = tempClaude(t), market = path.join(c.plugins, 'marketplaces', 'agentopolis');
  c.write(path.join(market, 'a.json'), {});
  const command = `node "${market.replace(/\\/g, '/')}/office/hook.js" --provider=codex`;
  c.write(path.join(c.env.CODEX_HOME, 'hooks.json'), { hooks: { Stop: [{ hooks: [{ type: 'command', command }] }] } });
  c.run('--uninstall');
  assert.ok(fs.existsSync(market));
});

test('la instalación actualiza un clon que ya existía', t => {
  const c = tempClaude(t), market = path.join(c.plugins, 'marketplaces', 'agentopolis'), origin = path.join(c.claude, 'origen');
  const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'pipe' });
  const publish = version => { c.write(path.join(origin, '.claude-plugin', 'plugin.json'), { version }); git(origin, 'add', '.'); git(origin, 'commit', '-qm', version); };
  fs.mkdirSync(origin, { recursive: true });
  git(origin, 'init', '-q');
  publish('1.0.0');
  fs.mkdirSync(path.dirname(market), { recursive: true });
  execFileSync('git', ['clone', '-q', origin, market], { stdio: 'pipe' });
  publish('1.1.0');
  c.run();
  const [entry] = c.read(path.join(c.plugins, 'installed_plugins.json')).plugins['agentopolis@agentopolis'];
  assert.equal(entry.version, '1.1.0');
  assert.ok(fs.existsSync(path.join(entry.installPath, '.claude-plugin', 'plugin.json')));
});

test('si tar falla, el plugin se copia archivo a archivo y sin .git', t => {
  const c = tempClaude(t), src = path.join(c.claude, 'src'), dst = path.join(c.claude, 'dst');
  c.write(path.join(src, 'a', 'b.json'), {});
  c.write(path.join(src, '.git', 'config'), {}); // no es un repositorio válido: git archive falla
  copyPlugin(src, dst, 'HEAD');
  assert.deepEqual(fs.readdirSync(dst), ['a']);
});
