// Agentopolis: todo lo que el tablón hace con git. Los agentes trabajan en una copia sin remoto;
// al proyecto real solo llega una rama, y solo se fusiona o se sube cuando lo pide el usuario.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const GIT_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const TASK_ID = /^[0-9a-f]{8}$/;
const MAX_SLUG = 40;
const MAX_NAME_TRIES = 50;
const RESERVED_NAME = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
const TAMPERED = ['commondir', 'config.worktree', 'shallow', 'info/grafts', 'info/attributes', 'config']; // dentro de .git
// ficheros que otros programas ejecutan o obedecen solos después de integrar
const SELF_RUNNING = /(^|\/)(\.husky|\.githooks|\.vscode|\.idea|\.claude|\.codex|\.gemini)\/|(^|\/)(\.mcp\.json|\.envrc|\.gitattributes|\.gitmodules)$|^\.github\/workflows\//i;
// el agente ha podido tocar la copia: nada de lo que haya dejado en su .git se ejecuta
// ni puede hacer que se vea algo distinto de lo que se entrega (--no-replace-objects)
const UNTRUSTED = ['--no-replace-objects', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'commit.gpgSign=false'];

/** Error con un mensaje pensado para el usuario. */
class WorkspaceError extends Error {}

function git(cwd, args, { env = process.env } = {}) {
  // sin las variables de otro git: apuntarían a otro repositorio
  const own = Object.fromEntries(Object.entries(env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|COMMON_DIR|CONFIG)/i.test(k)));
  return new Promise((resolve, reject) => {
    execFile('git', ['-c', 'core.longpaths=true', ...args], {
      cwd, env: { ...own, GIT_TERMINAL_PROMPT: '0' }, windowsHide: true, timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES
    }, (err, stdout, stderr) => {
      if (!err) { resolve(stdout); return; }
      const detail = String(stderr || err.message).trim();
      reject(Object.assign(new Error(`git ${args.find(a => /^[a-z]/.test(a) && !a.includes('=')) || ''}: ${detail}`), { detail }));
    });
  });
}
const line = async (cwd, args) => (await git(cwd, args)).trim();
const succeeds = (cwd, args) => git(cwd, args).then(() => true, () => false);

/** Nombre válido para una rama o una carpeta: minúsculas, números y guiones. */
function slug(text) {
  const s = String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').slice(0, MAX_SLUG).replace(/^-+|-+$/g, '');
  return s && !RESERVED_NAME.test(s) ? s : 'tarea';
}

/** @returns {Promise<string | null>} por qué no se puede trabajar solo en esa carpeta, o null si se puede */
async function problemWith(cwd) {
  let prefix;
  try { prefix = await line(cwd, ['rev-parse', '--show-prefix']); } catch (err) {
    return /dubious ownership/i.test(err.detail || '') ? 'Git no confía en esta carpeta porque es de otro usuario.' : 'Esta carpeta no es un repositorio git.';
  }
  if (prefix) return 'Esta carpeta está dentro de un repositorio git. Añade la carpeta principal del repositorio.';
  if (!(await succeeds(cwd, ['rev-parse', '--verify', '-q', 'HEAD']))) return 'El repositorio todavía no tiene ningún commit.';
  return identityProblem(cwd);
}
async function identityProblem(cwd) {
  const ok = await succeeds(cwd, ['config', 'user.name']) && await succeeds(cwd, ['config', 'user.email']);
  return ok ? null : 'Git no sabe quién eres. Configura user.name y user.email.';
}

/** Los que otros programas ejecutan solos. */
const sensitive = files => files.filter(f => SELF_RUNNING.test(f));

/** @param {string} root carpeta donde viven las copias, una por tarea */
function createWorkspace(root) {
  const home = id => {
    if (!TASK_ID.test(id)) throw new WorkspaceError('Tarea no válida.');
    return path.join(root, id);
  };
  const dirOf = id => path.join(home(id), 'repo');
  const configCopy = id => path.join(home(id), 'gitconfig');
  const remove = id => fs.promises.rm(home(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });

  /** git sobre la copia: antes repone la configuración original, por si el agente la ha cambiado */
  async function inCopy(id, args) {
    const dir = dirOf(id), dotGit = path.join(dir, '.git');
    if (!fs.lstatSync(dotGit).isDirectory()) throw new WorkspaceError('La copia de trabajo se ha estropeado.');
    for (const f of TAMPERED) fs.rmSync(path.join(dotGit, f), { force: true });
    fs.copyFileSync(configCopy(id), path.join(dotGit, 'config'));
    return git(dir, [...UNTRUSTED, ...args]);
  }

  /** Carpeta vacía para una copia nueva. @returns {Promise<string>} */
  async function empty(id) {
    await remove(id);
    fs.mkdirSync(dirOf(id), { recursive: true });
    return dirOf(id);
  }

  /** Convierte en repositorio una copia de una carpeta sin git, para poder ver qué cambia. @returns {Promise<string>} su primer commit */
  async function adopt(id) {
    const dir = dirOf(id);
    await git(dir, [...UNTRUSTED, 'init', '-q', '-b', 'trabajo']);
    for (const [k, v] of [['user.name', 'Oficina'], ['user.email', 'oficina@localhost'], ['core.autocrlf', 'false'], ['core.safecrlf', 'false']]) await git(dir, ['config', k, v]);
    fs.copyFileSync(path.join(dir, '.git', 'config'), configCopy(id));
    await inCopy(id, ['add', '-A']);
    await inCopy(id, ['commit', '-q', '--allow-empty', '-m', 'copia']);
    return (await inCopy(id, ['rev-parse', 'HEAD'])).trim();
  }

  async function prepare(id, projectDir, title) {
    await remove(id);
    fs.mkdirSync(home(id), { recursive: true });
    const base = await line(projectDir, ['rev-parse', 'HEAD']);
    const branch = `oficina/${id}-${slug(title)}`;
    const dir = dirOf(id);
    await git(root, [...UNTRUSTED, 'clone', '-q', '--no-hardlinks', '--', projectDir, dir]);
    await git(dir, ['checkout', '-q', '-B', branch, base]);
    await git(dir, ['remote', 'remove', 'origin']); // sin remoto no hay adónde subir nada
    for (const key of ['user.name', 'user.email']) await git(dir, ['config', key, await line(projectDir, ['config', key])]);
    fs.copyFileSync(path.join(dir, '.git', 'config'), configCopy(id));
    return { base, branch, mode: 'git' };
  }

  /** Guarda en un commit lo que haya hecho el agente y devuelve el conjunto de cambios. */
  async function snapshot(id, base, message) {
    await inCopy(id, ['add', '-A']);
    if ((await inCopy(id, ['status', '--porcelain'])).trim()) await inCopy(id, ['commit', '-q', '-m', message]);
    const onTop = await inCopy(id, ['merge-base', '--is-ancestor', base, 'HEAD']).then(() => true, () => false);
    if (!onTop) throw new WorkspaceError('El agente ha rehecho el historial de git. No se entrega.');
    const range = [base, 'HEAD'];
    const files = (await inCopy(id, ['diff', '--no-ext-diff', '--no-textconv', '--name-only', '-z', ...range])).split('\0').filter(Boolean);
    const diff = await inCopy(id, ['diff', '--no-ext-diff', '--no-textconv', ...range]);
    return { files, diff, sensitive: sensitive(files) };
  }

  /** Lleva la rama al proyecto. No cambia de rama ni toca ningún fichero. @returns {Promise<string>} el commit entregado */
  async function deliver(id, projectDir, branch) {
    const tip = (await inCopy(id, ['rev-parse', 'HEAD'])).trim(); // y deja la copia con su configuración original
    await git(projectDir, [...UNTRUSTED, '-c', 'fetch.fsckObjects=true', 'fetch', '-q', '--no-tags', '--no-write-fetch-head', dirOf(id), `+HEAD:refs/heads/${branch}`]);
    // la rama ya está entregada: si Windows tiene la copia bloqueada, se borra al abrir la oficina otro día
    await remove(id).catch(err => console.error(`No se puede borrar la copia ${id}: ${err.message}`));
    return tip;
  }

  return { homeOf: home, dirOf, empty, adopt, sensitive, exists: id => fs.existsSync(path.join(dirOf(id), '.git')) && fs.existsSync(configCopy(id)), prepare, snapshot, deliver, remove };
}

// ---------- decisiones del usuario sobre una rama ya entregada ----------
const branchExists = (cwd, branch) => succeeds(cwd, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`]);

async function integrate(cwd, branch) {
  if (!(await branchExists(cwd, branch))) throw new WorkspaceError('La rama ya no existe.');
  if (!(await succeeds(cwd, ['symbolic-ref', '-q', 'HEAD']))) throw new WorkspaceError('El proyecto no está en ninguna rama. Cámbiate a una y vuelve a intentarlo.');
  if ((await git(cwd, ['status', '--porcelain', '--untracked-files=no'])).trim()) {
    throw new WorkspaceError('Tienes cambios sin guardar en git en este proyecto. Haz commit y vuelve a intentarlo.');
  }
  try { await git(cwd, ['merge', '-q', '--no-edit', branch]); } catch (err) {
    const merging = await succeeds(cwd, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']);
    if (merging) await git(cwd, ['merge', '--abort']);
    throw new WorkspaceError(merging
      ? 'Los cambios chocan con los tuyos. No se ha tocado nada: la rama sigue ahí para que la fusiones a mano.'
      : `Git no ha podido integrar la rama: ${err.detail || err.message}`);
  }
  const into = await line(cwd, ['symbolic-ref', '--short', 'HEAD']);
  await succeeds(cwd, ['branch', '-d', branch]); // ya está fusionada; si no se puede borrar, no pasa nada
  return into;
}

/** Página de GitHub para abrir el pull request, o null si el remoto no es de GitHub. */
function pullRequestUrl(remote, branch) {
  const m = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(String(remote).trim());
  return m ? `https://github.com/${m[1]}/${m[2]}/compare/${branch.split('/').map(encodeURIComponent).join('/')}?expand=1` : null;
}

async function push(cwd, branch) {
  let remote;
  try { remote = await line(cwd, ['remote', 'get-url', 'origin']); } catch { throw new WorkspaceError('Este proyecto no tiene un remoto «origin» al que subir la rama.'); }
  try { await git(cwd, ['push', '-q', 'origin', `refs/heads/${branch}:refs/heads/${branch}`]); } catch (err) {
    throw new WorkspaceError(`No se ha podido subir la rama: ${err.detail || err.message}`);
  }
  return pullRequestUrl(remote, branch);
}

/** Borra la rama solo si sigue como se entregó. @returns {Promise<boolean>} false si tiene commits posteriores y se conserva */
async function discard(cwd, branch, tip) {
  if (!(await branchExists(cwd, branch))) return true;
  if ((await line(cwd, ['rev-parse', `refs/heads/${branch}`])) !== tip) return false;
  try { await git(cwd, ['branch', '-D', branch]); } catch (err) { throw new WorkspaceError(`No se puede borrar la rama: ${err.detail || err.message}`); }
  return true;
}

/** Crea un proyecto vacío. Si el nombre ya existe prueba con otro: nunca usa una carpeta que ya estaba. */
async function createProject(parent, name) {
  const problem = await identityProblem(parent);
  if (problem) throw new WorkspaceError(problem);
  const base = slug(name);
  for (let n = 1; n <= MAX_NAME_TRIES; n++) {
    const dir = path.join(parent, n === 1 ? base : `${base}-${n}`);
    try { fs.mkdirSync(dir); } catch (err) {
      if (err.code === 'EEXIST') continue;
      throw new WorkspaceError(`No se puede crear el proyecto en ${parent}: ${err.message}`);
    }
    await git(dir, ['init', '-q', '-b', 'main']);
    await git(dir, ['commit', '-q', '--allow-empty', '-m', 'chore: proyecto nuevo']);
    return dir;
  }
  throw new WorkspaceError(`Ya hay demasiados proyectos que se llaman ${base}.`);
}

module.exports = { createWorkspace, problemWith, integrate, push, discard, createProject, pullRequestUrl, slug, WorkspaceError };
