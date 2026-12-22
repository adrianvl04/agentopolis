// Agentopolis: une el tablón, los CLI y git con la aplicación. Solo recibe órdenes de la ventana.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');
const providers = require('../providers');
const { cleanEnv } = require('../terminals');
const { projectKey } = require('../projects');
const { isLocalDir } = require('../pipe');
const boards = require('./board');
const git = require('./workspace');
const { createCopies, problemWith } = require('./copies');
const { execFile } = require('child_process');
const { runCli, killLeftover } = require('./cli');
const { createRunner } = require('./runner');
const { createStage } = require('./stage');
const { createChat } = require('./chat');

const ABOUT_CHARS = 600;
const READMES = ['README.md', 'readme.md', 'README.txt', 'README'];

/** Principio del README: ayuda a Iris a saber de qué va cada proyecto. */
function aboutProject(cwd) {
  for (const f of READMES) {
    const file = path.join(cwd, f);
    try {
      if (!fs.lstatSync(file).isFile()) continue; // un enlace llevaría a un fichero de otro sitio
      const fd = fs.openSync(file, 'r'), buf = Buffer.alloc(ABOUT_CHARS * 2);
      try { return buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, 0)).trim().slice(0, ABOUT_CHARS); } finally { fs.closeSync(fd); }
    } catch { /* prueba con el siguiente */ }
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
 * @param {(ev: object) => void} deps.show aplica un evento a la oficina 3D
 */
function createQueue({ data, env, emit, projects, addProject, show }) {
  const file = path.join(data, 'tasks.json'), work = path.join(data, 'work');
  const workspace = createCopies(work, path.join(data, 'backups'));
  const stage = createStage(show, work);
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
    const place = cwd || path.join(work, 'iris'); // Iris, en una carpeta vacía
    fs.mkdirSync(place, { recursive: true });
    const term = randomUUID();
    if (!task) stage.hide(term); // es Iris contestando: ya se la ve en su mesa
    const cmd = providers.launch(exe, provider.headless(kind, { schema }), env);
    const input = schema && provider.withSchema ? provider.withSchema(prompt, schema) : prompt;
    const run = runCli({ ...cmd, cwd: place, env: cleanEnv(env, term, provider.env), prompt: input });
    if (task) stage.enter(term, { phase, title: task.title });
    if (task) setBoard(b => boards.updateTask(b, task.id, { proc: { pid: run.pid, at: Date.now() } }));
    const done = run.done.then(({ stdout, stderr, stuck }) => {
      if (stuck) return { ok: false, text: `${provider.label} llevaba demasiado tiempo sin dar señales y se ha cerrado.`, data: null, limited: false };
      const r = provider.parseResult(stdout);
      if (schema && r.data && !schema.required.every(k => k in r.data)) return { ...r, data: null };
      return r.ok || r.text ? r : { ...r, text: stderr.trim() };
    });
    done.then(r => stage.leave(term, r.ok), () => stage.leave(term, false));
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

  /** Carpetas que ya hay donde se crean los proyectos, estén o no en la oficina. */
  function folders() {
    const dir = board.newProjectsDir;
    if (!dir) return [];
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.'))
        .map(d => ({ key: projectKey(path.join(dir, d.name)), cwd: path.join(dir, d.name), name: d.name }));
    } catch (err) { console.error(`No se puede leer ${dir}: ${err.message}`); return []; }
  }

  const runner = createRunner({
    getBoard: () => board, setBoard, launch, workspace, newProject, onStart: task => stage.task(task.title)
  });
  const chat = createChat({
    getBoard: () => board, setBoard, folders,
    launch: (cli, prompt, schema) => launch({ cli, kind: 'ask', prompt, schema, cwd: null }),
    projects: () => projects().map(({ key, cwd, name }) => ({ key, cwd, name, about: aboutProject(cwd) })),
    isRunning: () => runner.status().running,
    onThink: busy => (busy ? stage.think() : stage.rest()),
    onChange: () => run(runner.wake())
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
  const savable = task => task.status === 'lista' && task.mode === 'folder' && (task.files || []).length > 0;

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
  const save = id => decide(id, async task => {
    if (!savable(task)) return;
    const other = await workspace.save(id, task.project.cwd, task.print);
    if (other) {
      setBoard(b => boards.updateTask(b, id, other));
      fail('Algo de la copia ha cambiado desde que se revisó. Míralo con «Abrir la copia» y vuelve a pulsar Guardar.', id);
      return;
    }
    setBoard(b => boards.updateTask(b, id, { status: 'guardada' })); // antes de borrar la copia, por si se cierra aquí
    await workspace.remove(id).catch(err => console.error(`No se puede borrar la copia ${id}: ${err.message}`));
  });
  const undo = id => decide(id, async task => {
    if (task.status !== 'guardada') return;
    await workspace.undo(id);
    setBoard(b => boards.updateTask(b, id, { status: 'deshecha' }));
  });
  const openCopy = id => decide(id, async task => {
    if (!savable(task) || !workspace.exists(id)) throw new git.WorkspaceError('La copia de trabajo ya no existe.');
    execFile('explorer.exe', [workspace.dirOf(id)], () => {}); // devuelve 1 aunque vaya bien
  });
  const remove = id => decide(id, async task => {
    await settled;
    // un guardado que se cortó a mitad: antes de olvidarlo, la carpeta vuelve a como estaba
    const half = task.status === 'lista' && workspace.hasBackup(id);
    const undone = !half || await workspace.undo(id).then(() => true, () => false);
    const gone = !ready(task) || await git.discard(task.project.cwd, task.branch, task.tip);
    setBoard(b => boards.removeTask(b, id)); // antes de esperar al disco, para que la cola no la coja
    await workspace.remove(id);
    if (undone) await workspace.forget(id);
    else fail(`Algún fichero se quedó a medio guardar y no se ha podido deshacer. Lo que había está en ${workspace.backupOf(id)}.`);
    if (!gone) fail(`La rama ${task.branch} tiene commits posteriores a los del agente, así que se conserva en el proyecto.`);
  });

  /** La carpeta de nombre parecido puede no estar todavía en la oficina. */
  function choose({ id, use }) {
    const task = boards.findTask(board, id);
    if (!task || task.needs !== 'similar') return;
    if (use) addProject(task.similar.cwd);
    change(b => boards.chooseSimilar(b, id, use === true));
  }

  async function enable({ key, on }) {
    const p = projects().find(x => x.key === key);
    if (!p) { fail('Ese proyecto ya no está en la oficina. Añádelo con «+ Proyecto».'); return; }
    const problem = on ? await problemWith(p.cwd) : null;
    if (problem) { fail(`${p.name}: ${problem}`); publish(); return; }
    change(b => boards.setEnabled(b, key, !!on));
  }

  function setFolder({ path: dir }) {
    if (!isLocalDir(dir) || !path.isAbsolute(dir) || !fs.existsSync(dir)) { fail('Elige una carpeta de este equipo.'); return; }
    change(b => boards.setFolder(b, dir));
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
    publish, adapt: stage.adapt,
    isWorking: () => runner.isWorking(),
    close: () => { chat.close(); runner.stop(); writeAtomic(file, board); },
    handlers: {
      'chat:say': m => run(chat.say(m.text)),
      'chat:retry': m => run(chat.retry(m.id)),
      'task:choose': choose,
      'task:answer': m => change(b => boards.answerTask(b, m.id, m.text)),
      'task:retry': m => change(b => boards.retryTask(b, m.id)),
      'task:integrate': m => integrate(m.id),
      'task:push': m => push(m.id),
      'task:save': m => save(m.id),
      'task:undo': m => undo(m.id),
      'task:open': m => openCopy(m.id),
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
