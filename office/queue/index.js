// Agentopolis: une el tablón, los CLI y git con la aplicación. Solo recibe órdenes de la ventana.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');
const providers = require('../providers');
const { cleanEnv } = require('../terminals');
const { projectKey } = require('../projects');
const { isTaskNotification } = require('../state');
const { isLocalDir } = require('../pipe');
const boards = require('./board');
const git = require('./workspace');
const { runCli, killLeftover } = require('./cli');
const { createRunner } = require('./runner');

const ABOUT_CHARS = 600;
const READMES = ['README.md', 'readme.md', 'README.txt', 'README'];

/** Principio del README: ayuda a Iris a saber de qué va cada proyecto. */
function aboutProject(cwd) {
  for (const f of READMES) {
    try { return fs.readFileSync(path.join(cwd, f), 'utf8').trim().slice(0, ABOUT_CHARS); } catch { /* prueba con el siguiente */ }
  }
  return '';
}

function writeAtomic(file, value) {
  const tmp = `${file}.tmp`;
  try { fs.writeFileSync(tmp, JSON.stringify(value)); fs.renameSync(tmp, file); } catch (err) { console.error(`No se puede guardar ${file}: ${err.message}`); }
}

/** Lo guardado. Un fichero dañado se aparta en vez de sobrescribirlo, y entonces no se borra ninguna copia. */
function load(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (err) {
    if (err.code !== 'ENOENT') console.error(`No se puede leer ${file}: ${err.message}`);
    return { saved: null, damaged: err.code !== 'ENOENT' };
  }
  try { return { saved: JSON.parse(raw), damaged: false }; } catch (err) {
    console.error(`${file} está dañado y se aparta: ${err.message}`);
    try { fs.renameSync(file, `${file}.bad`); } catch (e) { console.error(`No se puede apartar: ${e.message}`); }
    return { saved: null, damaged: true };
  }
}

/**
 * @param {object} deps
 * @param {string} deps.data carpeta de datos de la aplicación
 * @param {object} deps.env
 * @param {(msg: object) => void} deps.emit
 * @param {() => { key: string, cwd: string, name: string }[]} deps.projects los que están en la oficina
 * @param {(dir: string) => void} deps.addProject
 */
function createQueue({ data, env, emit, projects, addProject }) {
  const file = path.join(data, 'tasks.json'), work = path.join(data, 'work');
  const workspace = git.createWorkspace(work);
  const runs = new Map(); // identificador de terminal -> { task, phase, greeted }
  const busy = new Set(); // tareas con una decisión del usuario en curso
  const { saved, damaged } = load(file);
  const savedTasks = saved && Array.isArray(saved.tasks) ? saved.tasks.filter(t => t && typeof t === 'object') : [];
  let board = boards.createBoard(saved);
  // antes de tocar una copia, que no quede trabajando en ella un CLI de la vez anterior
  const settled = Promise.all(savedTasks.filter(t => boards.WORKING.has(t.status) && t.proc).map(t => killLeftover(t.proc)));

  function publish() {
    const clis = providers.ids.map(id => providers.get(id)).filter(p => p.headless)
      .map(p => ({ id: p.id, label: p.label, installed: !!p.findBinary(os.homedir(), env), experimental: !!p.experimental }));
    emit({ type: 'board', board, status: runner.status(), clis });
  }
  function setBoard(change) {
    const next = change(board);
    if (next !== board) { board = next; writeAtomic(file, board); }
    publish();
  }
  const fail = (text, id = null) => emit({ type: 'board:error', id, text });

  function launch({ cli, kind, prompt, schema, cwd, phase, task }) {
    const provider = providers.get(cli);
    const exe = provider && provider.headless ? provider.findBinary(os.homedir(), env) : null;
    if (!exe) return null;
    fs.mkdirSync(work, { recursive: true });
    const term = randomUUID();
    runs.set(term, { task, phase, greeted: false });
    const cmd = providers.launch(exe, provider.headless(kind, { schema }), env);
    const input = schema && provider.withSchema ? provider.withSchema(prompt, schema) : prompt;
    const run = runCli({ ...cmd, cwd: cwd || work, env: cleanEnv(env, term, provider.env), prompt: input });
    setBoard(b => boards.updateTask(b, task.id, { proc: { pid: run.pid, at: Date.now() } }));
    const done = run.done.then(({ stdout, stderr, stuck }) => {
      if (stuck) return { ok: false, text: `${provider.label} llevaba demasiado tiempo sin dar señales y se ha cerrado.`, data: null, limited: false };
      const r = provider.parseResult(stdout);
      if (schema && r.data && !schema.required.every(k => k in r.data)) return { ...r, data: null };
      return r.ok || r.text ? r : { ...r, text: stderr.trim() };
    });
    return { done, kill: run.kill };
  }

  async function newProject(name) {
    if (!board.newProjectsDir) return null;
    const cwd = await git.createProject(board.newProjectsDir, name);
    const key = projectKey(cwd);
    addProject(cwd);
    setBoard(b => boards.setEnabled(b, key, true));
    return { key, cwd, name: path.basename(cwd) };
  }

  const runner = createRunner({
    getBoard: () => board, setBoard, launch, workspace, newProject,
    projects: () => projects().filter(p => board.enabled.includes(p.key)).map(({ key, cwd, name }) => ({ key, cwd, name, about: aboutProject(cwd) }))
  });
  const run = promise => { promise.catch(err => { console.error(`Tablón: ${err.stack}`); fail('La cola se ha parado por un error. Mira app.log.'); }); };
  const change = fn => { setBoard(fn); run(runner.wake()); };

  /** Una decisión del usuario sobre una tarea; el error se le enseña a él. */
  async function decide(id, action) {
    const task = boards.findTask(board, id);
    if (!task || busy.has(id) || runner.isWorking(id)) return;
    busy.add(id);
    try { await action(task); } catch (err) {
      if (!(err instanceof git.WorkspaceError)) console.error(`Tarea ${id}: ${err.stack}`);
      fail(err.message, id);
    } finally { busy.delete(id); }
  }
  const ready = task => task.status === 'lista' && !!task.branch;

  const integrate = id => decide(id, async task => {
    if (!ready(task)) return;
    const into = await git.integrate(task.project.cwd, task.branch);
    setBoard(b => boards.updateTask(b, id, { status: 'integrada', into }));
  });
  const push = id => decide(id, async task => {
    if (!ready(task)) return;
    const url = await git.push(task.project.cwd, task.branch);
    setBoard(b => boards.updateTask(b, id, { status: 'subida', url }));
    if (url) emit({ type: 'board:open', url });
  });
  const remove = id => decide(id, async task => {
    await settled;
    const gone = !ready(task) || await git.discard(task.project.cwd, task.branch, task.tip);
    setBoard(b => boards.removeTask(b, id)); // antes de esperar al disco, para que la cola no la coja
    await workspace.remove(id);
    if (!gone) fail(`La rama ${task.branch} tiene commits posteriores a los del agente, así que se conserva en el proyecto.`);
  });

  async function enable({ key, on }) {
    const p = projects().find(x => x.key === key);
    if (!p) return;
    const problem = on ? await git.problemWith(p.cwd) : null;
    if (problem) { fail(`${p.name}: ${problem}`); publish(); return; }
    change(b => boards.setEnabled(b, key, !!on));
  }

  function setFolder({ path: dir }) {
    if (!isLocalDir(dir) || !path.isAbsolute(dir) || !fs.existsSync(dir)) { fail('Elige una carpeta de este equipo.'); return; }
    change(b => boards.setFolder(b, dir));
  }

  /** El trabajo del tablón se ve en la pestaña del proyecto real, en una sola sala por tarea. */
  function adapt(ev) {
    const own = runs.get(ev.term);
    if (!own) return ev;
    if (!own.task.project) return null; // clasificando todavía no hay sala donde verlo
    const { task, phase } = own;
    const out = { ...ev, session_id: `tablon-${task.id}`, cwd: task.project.cwd, board: true };
    if (ev.hook_event_name !== 'UserPromptSubmit' || isTaskNotification(ev.prompt)) return out;
    if (own.greeted) return null; // el informe de un subagente no es una petición nueva
    runs.set(ev.term, { ...own, greeted: true });
    return { ...out, prompt: `${phase}: ${task.title}` };
  }

  /** Copias de tareas que ya no están en el tablón. */
  function cleanUp() {
    if (damaged) return;
    let ids = [];
    try { ids = fs.readdirSync(work); } catch { /* todavía no hay ninguna */ }
    for (const id of ids.filter(x => /^[0-9a-f]{8}$/.test(x) && !savedTasks.some(t => t.id === x))) {
      workspace.remove(id).catch(err => console.error(`No se puede borrar la copia ${id}: ${err.message}`));
    }
  }
  cleanUp();

  return {
    publish, adapt,
    isWorking: () => runner.isWorking(),
    close: () => { runner.stop(); writeAtomic(file, board); },
    handlers: {
      'task:add': m => change(b => boards.addTask(b, m.text)),
      'task:answer': m => change(b => boards.answerTask(b, m.id, m.text)),
      'task:retry': m => change(b => boards.retryTask(b, m.id)),
      'task:integrate': m => integrate(m.id),
      'task:push': m => push(m.id),
      'task:remove': m => remove(m.id),
      'queue:start': () => run(settled.then(() => runner.start())),
      'queue:pause': () => runner.pause(),
      'queue:stop': () => runner.stop(),
      'queue:enable': m => run(enable(m)),
      'queue:folder': setFolder,
      'queue:roles': m => setBoard(b => boards.setRoles(b, m.roles))
    }
  };
}

module.exports = { createQueue };
