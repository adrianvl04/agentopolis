// Agentopolis: saca adelante las tareas del tablón, de una en una:
// copia aislada → plan → ejecución → revisión → entrega. Las consultas son un solo paso.
'use strict';

const prompts = require('./prompts');
const { nextTask, findTask, updateTask, askUser, setCreated } = require('./board');
const { askFirst, NoCli } = require('./ask');
const { WorkspaceError } = require('./workspace');

const MAX_ROUNDS = 2; // correcciones que puede pedir la revisión
const MAX_FAILURES = 3; // fallos seguidos que paran la cola
const MAX_ERROR = 600;
const MAX_REPORT = 4000;
const MAX_QUESTIONS = 2; // las que puede hacer quien planifica antes de tener que decidir

class Stopped extends Error {}

/**
 * @param {object} deps
 * @param {() => object} deps.getBoard
 * @param {(change: (board: object) => object) => void} deps.setBoard guarda el tablón y avisa a la ventana
 * @param {(job: { cli: string, kind: string, prompt: string, schema?: object, cwd: string | null, task: object, phase: string })
 *   => { done: Promise<object>, kill: () => void } | null} deps.launch null si ese CLI no está instalado
 * @param {object} deps.workspace copias aisladas (copies.js)
 * @param {(task: object) => void} [deps.onStart] empieza una tarea
 * @param {(name: string) => Promise<{ key: string, cwd: string, name: string } | null>} deps.newProject null si falta elegir carpeta
 */
function createRunner({ getBoard, setBoard, launch, workspace, newProject, onStart = () => {} }) {
  let running = false, looping = false, failures = 0, notice = null;
  let current = null; // { id, stopped, kill }
  let exhausted = {}; // CLI que ha llegado a su límite -> cuándo se renueva, si se sabe

  const patch = (id, change) => setBoard(b => updateTask(b, id, change));
  const refresh = () => setBoard(b => b);
  const task = id => findTask(getBoard(), id);
  const checkStopped = own => { if (own.stopped) throw new Stopped(); };

  /** Pide algo al primer CLI disponible de ese papel; si llega a su límite, sigue el siguiente. */
  async function ask(own, role, { kind, prompt, schema, cwd = null, phase }) {
    return askFirst(getBoard().roles[role], cli => launch({ cli, kind, prompt, schema, cwd, phase, task: task(own.id) }), {
      needsData: !!schema,
      skip: cli => cli in exhausted,
      limited: (cli, resetsAt) => { exhausted = { ...exhausted, [cli]: resetsAt }; refresh(); },
      job: job => { own.kill = job && job.kill; },
      check: () => checkStopped(own)
    });
  }

  /** Quien solo mira: con git le basta leer; en otras carpetas necesita ejecutar algo para abrir un Word, y va en otra copia. */
  const toRead = async (id, mode) => (mode === 'folder' ? { kind: 'write', cwd: await workspace.reader(id) } : { kind: 'read', cwd: workspace.dirOf(id) });

  async function consult(own) {
    patch(own.id, { status: 'consultando' });
    const t = task(own.id);
    const { mode } = await workspace.prepare(own.id, t.project.cwd, t.title);
    checkStopped(own);
    const r = await ask(own, 'build', { kind: 'write', prompt: prompts.consult(t.text, mode), cwd: workspace.dirOf(own.id), phase: 'Consultar' });
    if (!r.text.trim()) throw new Error('El agente ha terminado sin contestar.');
    patch(own.id, { status: 'respondida', summary: r.text.slice(0, MAX_REPORT), by: { build: r.by } });
    await workspace.remove(own.id).catch(err => console.error(`No se puede borrar la copia ${own.id}: ${err.message}`));
  }

  /** @returns {Promise<boolean>} false si antes hay que preguntar algo al usuario */
  async function makePlan(own) {
    patch(own.id, { status: 'planificando' });
    const t = task(own.id);
    const place = await workspace.prepare(own.id, t.project.cwd, t.title);
    checkStopped(own);
    const asked = t.asked || 0, canAsk = asked < MAX_QUESTIONS;
    const { data, by } = await ask(own, 'think', { ...(await toRead(own.id, place.mode)), schema: prompts.SCHEMAS.plan, prompt: prompts.plan(t.text, { mode: place.mode, canAsk }), phase: 'Planificar' });
    const question = String(data.question || '').trim();
    if (question && canAsk) {
      patch(own.id, { asked: asked + 1 });
      await workspace.remove(own.id).catch(err => console.error(`No se puede borrar la copia ${own.id}: ${err.message}`));
      setBoard(b => askUser(b, own.id, question));
      return false;
    }
    if (!String(data.plan || '').trim()) throw new Error('El CLI no ha dado ningún plan.');
    const commit = String(data.commit || '').split('\n')[0].trim().slice(0, 100) || `chore: ${t.title}`;
    patch(own.id, { ...place, plan: String(data.plan), commit, step: 'build', round: 0, comments: null, by: { think: by } });
    return true;
  }

  async function doBuild(own) {
    patch(own.id, { status: 'ejecutando' });
    const t = task(own.id);
    const r = await ask(own, 'build', { kind: 'write', prompt: prompts.build(t.text, t.plan, t.comments, t.mode), cwd: workspace.dirOf(own.id), phase: t.round ? 'Corregir' : 'Ejecutar' });
    patch(own.id, { step: 'review', summary: r.text.slice(0, MAX_REPORT), by: { ...t.by, build: r.by } });
  }

  /** @returns {Promise<boolean>} true si la tarea ya se puede entregar */
  async function doReview(own, changes) {
    const t = task(own.id);
    if (!changes.files.length || !getBoard().roles.review.length) { patch(own.id, { verdict: null }); return true; }
    patch(own.id, { status: 'revisando' });
    const { data, by } = await ask(own, 'review', { ...(await toRead(own.id, t.mode)), schema: prompts.SCHEMAS.review, prompt: prompts.review(t.text, t.plan, changes, t.mode), phase: 'Revisar' });
    const verdict = { approved: data.approved === true, comments: String(data.comments || '').slice(0, MAX_REPORT) };
    const finished = verdict.approved || t.round >= MAX_ROUNDS;
    patch(own.id, { verdict, by: { ...t.by, review: by }, ...(finished ? {} : { step: 'build', round: t.round + 1, comments: verdict.comments }) });
    return finished;
  }

  /** @returns {Promise<boolean>} false si hace falta que el usuario decida algo antes */
  async function hasPlace(own) {
    const { newName, project } = task(own.id);
    if (!project) {
      const made = await newProject(newName);
      if (!made) { setBoard(b => askUser(b, own.id, 'Hace falta un proyecto nuevo. Elige en qué carpeta se crean.', 'folder')); return false; }
      setBoard(b => setCreated(b, newName, made));
      checkStopped(own);
    }
    const { key, name } = task(own.id).project;
    if (getBoard().enabled.includes(key)) return true;
    setBoard(b => askUser(b, own.id, `Los agentes ya no pueden trabajar en ${name}. ¿Lo activo?`, 'enable'));
    return false;
  }

  async function work(own) {
    if (!(await hasPlace(own))) return;
    if (task(own.id).kind === 'consulta') { await consult(own); return; }
    if ((!task(own.id).plan || !workspace.exists(own.id)) && !(await makePlan(own))) return;
    let changes, finished = false;
    while (!finished) {
      if (task(own.id).step === 'build') await doBuild(own);
      changes = await workspace.snapshot(own.id, task(own.id).base, task(own.id).commit);
      checkStopped(own);
      finished = await doReview(own, changes);
    }
    const { project, branch } = task(own.id);
    const { files, sensitive, changes: detail = null, print = null } = changes;
    const tip = files.length ? await workspace.deliver(own.id, project.cwd, branch) : await workspace.remove(own.id).then(() => null);
    patch(own.id, { status: 'lista', files, sensitive, detail, print, tip, branch: files.length ? branch : null });
  }

  function pause(text = null) {
    running = false;
    notice = text;
    refresh();
  }

  function onError(own, err) {
    if (own.stopped) { patch(own.id, { status: 'interrumpida', error: 'La has parado tú.' }); return; }
    if (err instanceof NoCli) {
      patch(own.id, { status: 'pendiente' });
      pause(`${err.message} La cola se ha parado; lo hecho se conserva.`);
      return;
    }
    console.error(`Tarea ${own.id}: ${err.stack}`);
    // si lo que falla es la propia copia, al reintentar se hace otra
    patch(own.id, { status: 'fallida', error: String(err.message).slice(0, MAX_ERROR), ...(err instanceof WorkspaceError ? { plan: null } : {}) });
    failures += 1;
    if (failures >= MAX_FAILURES) pause(`Han fallado ${MAX_FAILURES} tareas seguidas. La cola se ha parado para no gastar de más.`);
  }

  async function runOne(id) {
    if (!task(id)) return;
    const own = { id, stopped: false, kill: null };
    current = own;
    onStart(task(id));
    try {
      await work(own);
      failures = 0;
    } catch (err) { onError(own, err); } finally { current = null; }
  }

  async function loop() {
    if (looping) return;
    looping = true;
    try {
      for (let t = nextTask(getBoard()); running && t; t = nextTask(getBoard())) await runOne(t.id);
      // terminado todo, lo siguiente vuelve a esperar a Iniciar; si hay preguntas, al contestarlas se sigue
      if (!getBoard().tasks.some(t => t.status === 'necesita-respuesta')) running = false;
    } finally { looping = false; refresh(); }
  }

  return {
    /** @returns {Promise<void>} */
    start() { running = true; notice = null; failures = 0; exhausted = {}; refresh(); return loop(); },
    pause: () => pause(),
    /** Interrumpe la tarea en marcha; lo que lleve hecho se conserva en su copia. */
    stop() {
      pause();
      if (!current) return;
      current.stopped = true;
      if (current.kill) current.kill();
    },
    wake: () => (running ? loop() : Promise.resolve()),
    isWorking: id => !!current && (id === undefined || current.id === id),
    status: () => ({ running, notice, current: current && current.id, exhausted })
  };
}

module.exports = { createRunner, MAX_ROUNDS, MAX_FAILURES };
