'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const w = require('../office/queue/workspace');

const ID = 'ab12cd34';
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8').trim();

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tablon-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const repo = path.join(root, 'proyecto'), work = path.join(root, 'work');
  fs.mkdirSync(repo); fs.mkdirSync(work);
  sh(repo, 'init', '-q', '-b', 'main');
  sh(repo, 'config', 'user.name', 'Prueba');
  sh(repo, 'config', 'user.email', 'prueba@example.com');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'uno\n');
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-qm', 'chore: inicio');
  return { root, repo, ws: w.createWorkspace(work) };
}
async function delivered(t, file = 'nuevo.txt', text = 'hola\n') {
  const s = setup(t);
  const { base, branch } = await s.ws.prepare(ID, s.repo, 'Añade: un Saludo');
  fs.writeFileSync(path.join(s.ws.dirOf(ID), file), text);
  const changes = await s.ws.snapshot(ID, base, 'feat: saludo');
  const tip = await s.ws.deliver(ID, s.repo, branch);
  return { ...s, branch, changes, tip };
}

test('la copia no tiene remoto y trabaja en su propia rama', async t => {
  const { repo, ws } = setup(t);
  const { branch } = await ws.prepare(ID, repo, 'Añade: un Saludo');
  assert.equal(branch, `oficina/${ID}-anade-un-saludo`);
  assert.equal(sh(ws.dirOf(ID), 'remote'), '');
  assert.equal(sh(ws.dirOf(ID), 'symbolic-ref', '--short', 'HEAD'), branch);
});

test('entregar deja una rama y no toca la carpeta del usuario', async t => {
  const { repo, ws, branch, changes } = await delivered(t);
  assert.deepEqual(changes.files, ['nuevo.txt']);
  assert.match(changes.diff, /\+hola/);
  assert.equal(sh(repo, 'symbolic-ref', '--short', 'HEAD'), 'main');
  assert.equal(sh(repo, 'status', '--porcelain'), '');
  assert.equal(sh(repo, 'show', `${branch}:nuevo.txt`), 'hola');
  assert.equal(ws.exists(ID), false);
});

test('los cambios sin guardar del usuario se conservan e impiden integrar', async t => {
  const { repo, branch } = await delivered(t);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a medias\n');
  await assert.rejects(w.integrate(repo, branch), /cambios sin guardar/);
  assert.equal(read(repo, 'a.txt'), 'a medias');
});

test('integrar fusiona en la rama actual y borra la de la tarea', async t => {
  const { repo, branch } = await delivered(t);
  assert.equal(await w.integrate(repo, branch), 'main');
  assert.equal(read(repo, 'nuevo.txt'), 'hola');
  assert.equal(sh(repo, 'branch', '--list', branch), '');
});

test('si hay conflicto se deshace y la rama se conserva', async t => {
  const { repo, branch } = await delivered(t, 'a.txt', 'agente\n');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'usuario\n');
  sh(repo, 'commit', '-qam', 'fix: mío');
  await assert.rejects(w.integrate(repo, branch), /chocan/);
  assert.equal(read(repo, 'a.txt'), 'usuario');
  assert.equal(sh(repo, 'status', '--porcelain'), '');
  assert.notEqual(sh(repo, 'branch', '--list', branch), '');
});

test('descartar borra la rama y se puede repetir', async t => {
  const { repo, branch, tip } = await delivered(t);
  assert.equal(await w.discard(repo, branch, tip), true);
  assert.equal(await w.discard(repo, branch, tip), true);
  assert.equal(sh(repo, 'branch', '--list', branch), '');
});

test('descartar conserva la rama si el usuario ha seguido trabajando en ella', async t => {
  const { repo, branch, tip } = await delivered(t);
  sh(repo, 'checkout', '-q', branch);
  sh(repo, 'commit', '-q', '--allow-empty', '-m', 'fix: mío');
  sh(repo, 'checkout', '-q', 'main');
  assert.equal(await w.discard(repo, branch, tip), false);
  assert.equal(sh(repo, 'log', '-1', '--format=%s', branch), 'fix: mío');
});

test('el agente no puede esconder un cambio ni rehacer el historial', async t => {
  const { repo, ws } = setup(t);
  const { base } = await ws.prepare(ID, repo, 'x');
  const dir = ws.dirOf(ID);
  fs.mkdirSync(path.join(dir, '.husky'));
  fs.writeFileSync(path.join(dir, '.husky', 'pre-commit'), 'malo\n');
  sh(dir, 'add', '.'); sh(dir, 'commit', '-qm', 'x');
  sh(dir, 'replace', 'HEAD', base); // git enseñaría el commit original, sin el fichero
  const { files, sensitive } = await ws.snapshot(ID, base, 'feat: x');
  assert.deepEqual([files, sensitive], [['.husky/pre-commit'], ['.husky/pre-commit']]);
  sh(dir, 'checkout', '-q', '--orphan', 'otra');
  sh(dir, 'commit', '-qm', 'y');
  await assert.rejects(ws.snapshot(ID, base, 'feat: x'), /historial/);
});

test('subir manda solo esa rama', async t => {
  const { root, repo, branch } = await delivered(t);
  await assert.rejects(w.push(repo, branch), /origin/);
  const remote = path.join(root, 'remoto.git');
  sh(root, 'init', '-q', '--bare', remote);
  sh(repo, 'remote', 'add', 'origin', remote);
  assert.equal(await w.push(repo, branch), null);
  assert.equal(sh(remote, 'for-each-ref', '--format=%(refname:short)'), branch);
});

test('lo que el agente deje en la configuración o los hooks de git no se ejecuta', async t => {
  const { root, repo, ws } = setup(t);
  const { base, branch } = await ws.prepare(ID, repo, 'x');
  const dir = ws.dirOf(ID), mark = path.join(root, 'ejecutado').replace(/\\/g, '/');
  fs.writeFileSync(path.join(dir, '.git', 'hooks', 'pre-commit'), `#!/bin/sh\ntouch "${mark}"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, '.gitattributes'), '*.txt filter=malo\n');
  sh(dir, 'config', 'filter.malo.clean', `touch "${mark}"; cat`);
  fs.writeFileSync(path.join(dir, 'b.txt'), 'b\n');
  await ws.snapshot(ID, base, 'feat: x');
  await ws.deliver(ID, repo, branch);
  assert.equal(fs.existsSync(mark), false);
});

test('un proyecto necesita ser la raíz de un repositorio con algún commit', async t => {
  const { root, repo } = setup(t);
  assert.equal(await w.problemWith(repo), null);
  const sub = path.join(repo, 'sub'); fs.mkdirSync(sub);
  assert.match(await w.problemWith(sub), /dentro de un repositorio/);
  const empty = path.join(root, 'vacio'); fs.mkdirSync(empty);
  assert.match(await w.problemWith(empty), /no es un repositorio/);
  sh(empty, 'init', '-q');
  assert.match(await w.problemWith(empty), /ningún commit/);
});

test('un proyecto nuevo nunca reutiliza una carpeta que ya existe', async t => {
  const { repo } = setup(t);
  const first = await w.createProject(repo, 'Mi Web'), second = await w.createProject(repo, 'Mi Web');
  assert.deepEqual([first, second].map(d => path.basename(d)), ['mi-web', 'mi-web-2']);
  assert.equal(await w.problemWith(second), null);
});

test('nombres y direcciones de GitHub', () => {
  assert.equal(w.slug('../../Año Ñu!!'), 'ano-nu');
  assert.equal(w.slug('CON'), 'tarea');
  const url = 'https://github.com/yo/app/compare/oficina/x?expand=1';
  for (const r of ['https://github.com/yo/app.git', 'https://token@github.com/yo/app', 'git@github.com:yo/app.git']) assert.equal(w.pullRequestUrl(r, 'oficina/x'), url);
  assert.equal(w.pullRequestUrl('https://gitlab.com/yo/app.git', 'x'), null);
});

test('una tarea con un identificador raro no llega al disco', t => {
  const { ws } = setup(t);
  assert.throws(() => ws.dirOf('../..'), /no válida/);
});
