// Agentopolis: saca adelante las tareas del tablón, de una en una:
// clasificar → copia aislada → plan → ejecución → revisión → rama local.
'use strict';

const prompts = require('./prompts');
const { nextTask, findTask, updateTask, splitTask } = require('./board');
const { WorkspaceError } = require('./workspace');

const MAX_ROUNDS = 2; // correcciones que puede pedir la revisión
const MAX_FAILURES = 3; // fallos seguidos que paran la cola
const MAX_ERROR = 600;
const MAX_REPORT = 4000;

class Stopped extends Error {}
/** Ningún CLI de ese papel puede seguir: la tarea espera tal como está. */
class NoCli extends Error {}

const validPart = t => !!t && Number.isInteger(t.project) && typeof t.title === 'string' && !!t.title.trim() && typeof t.detail === 'string';

/**
 * @param {object} deps
 * @param {() => object} deps.getBoard
 * @param {(change: (board: object) => object) => void} deps.setBoard guarda el tablón y avisa a la ventana
 * @param {(job: { cli: string, kind: string, prompt: string, schema?: object, cwd: string | null, task: object, phase: string })
 *   => { done: Promise<object>, kill: () => void } | null} deps.launch null si ese CLI no está instalado
 * @param {object} deps.workspace copias aisladas (workspace.js)
 * @param {() => { name: string, cwd: string, key: string, about: string }[]} deps.projects los activados
 * @param {(task: object) => void} [deps.onStart] empieza una tarea
 * @param {(name: string) => Promise<{ key: string, cwd: string, name: string } | null>} deps.newProject null si falta elegir carpeta
 */
function createRunner({ getBoard, setBoard, launch, workspace, projects, newProject, onStart = () => {} }) {
  let running = false, looping = false, failures = 0, notice = null;
  let current = null; // { id, stopped, kill }
  let exhausted = {}; // CLI que ha llegado a su límite -> cuándo se renueva, si se sabe

  const patch = (id, change) => setBoard(b => updateTask(b, id, change));
  const refresh = () => setBoard(b => b);
  const task = id => findTask(getBoard(), id);
  const checkStopped = own => { if (own.stopped) throw new Stopped(); };

  /** Pide algo al primer CLI disponible de ese papel; si llega a su límite, sigue el siguiente. */
  async function ask(own, role, { kind, prompt, schema, cwd = null, phase }) {
    let installed = false;
    for (const cli of getBoard().roles[role]) {
      if (cli in exhausted) { installed = true; continue; }
      checkStopped(own);
      const job = launch({ cli, kind, prompt, schema, cwd, phase, task: task(own.id) });
      if (!job) continue;
      installed = true;
      own.kill = job.kill;
      const r = await job.done.finally(() => { own.kill = null; });
      checkStopped(own);
      if (r.limited) { exhausted = { ...exhausted, [cli]: r.resetsAt || null }; refresh(); continue; }
      if (!r.ok) throw new Error(r.text || 'El CLI ha terminado sin dar un resultado.');
      if (schema && !r.data) throw new Error('El CLI no ha respondido con el formato esperado.');
      return { ...r, by: cli };
    }
    throw new NoCli(installed ? 'Todos los CLI configurados han llegado a su límite de uso.' : 'Ninguno de los CLI configurados está instalado.');
  }

  /** Proyecto de cada parte; null si hace falta uno nuevo y aún no hay carpeta donde crearlo. */
  async function resolveProjects(own, found, list) {
    const created = new Map(); // dos partes del mismo proyecto nuevo comparten carpeta
    const out = [];
    for (const t of found) {
      checkStopped(own);
      if (t.project !== 0) { out.push(list[t.project - 1]); continue; }
      const name = String(t.newName || t.title);
      if (!created.has(name)) created.set(name, await newProject(name));
      if (!created.get(name)) return null;
      out.push(created.get(name));
    }
    return out;
  }

  async function classify(own) {
    patch(own.id, { status: 'clasificando' });
    const list = projects();
    const text = task(own.id).text;
    const { data } = await ask(own, 'think', { kind: 'ask', schema: prompts.SCHEMAS.triage, prompt: prompts.triage(text, list), phase: 'Clasificar' });
    const waitFor = (question, extra = {}) => patch(own.id, { status: 'necesita-respuesta', question, ...extra });
    const found = (Array.isArray(data.tasks) ? data.tasks : []).filter(validPart).slice(0, prompts.MAX_PARTS);
    if (!found.length) { waitFor(String(data.question || '').trim() || '¿En qué proyecto hay que hacerla?'); return; }
    if (found.some(t => t.project !== 0 && !list[t.project - 1])) { waitFor('No sé a qué proyecto pertenece. ¿Cuál es?'); return; }
    const places = await resolveProjects(own, found, list);
    checkStopped(own);
    if (!places) { waitFor('Hace falta un proyecto nuevo. Elige en qué carpeta se crean.', { needsFolder: true }); return; }
    const parts = found.map((t, i) => ({
      title: String(t.title).slice(0, 80),
      text: found.length === 1 ? text : `${t.detail}\n\nForma parte de este encargo; haz solo tu parte:\n${text}`,
      project: { key: places[i].key, cwd: places[i].cwd, name: places[i].name }
    }));
    setBoard(b => splitTask(b, own.id, parts));
  }

  async function makePlan(own) {
    patch(own.id, { status: 'planificando' });
    const t = task(own.id);
    const place = await workspace.prepare(own.id, t.project.cwd, t.title);
    checkStopped(own);
    const { data, by } = await ask(own, 'think', { kind: 'read', schema: prompts.SCHEMAS.plan, prompt: prompts.plan(t.text), cwd: workspace.dirOf(own.id), phase: 'Planificar' });
    const commit = String(data.commit || '').split('\n')[0].trim().slice(0, 100) || `chore: ${t.title}`;
    patch(own.id, { ...place, plan: String(data.plan), commit, step: 'build', round: 0, comments: null, by: { think: by } });
  }

  async function doBuild(own) {
    patch(own.id, { status: 'ejecutando' });
    const t = task(own.id);
    const r = await ask(own, 'build', { kind: 'write', prompt: prompts.build(t.text, t.plan, t.comments), cwd: workspace.dirOf(own.id), phase: t.round ? 'Corregir' : 'Ejecutar' });
    patch(own.id, { step: 'review', summary: r.text.slice(0, MAX_REPORT), by: { ...t.by, build: r.by } });
  }

  /** @returns {Promise<boolean>} true si la tarea ya se puede entregar */
  async function doReview(own, changes) {
    const t = task(own.id);
    if (!changes.files.length || !getBoard().roles.review.length) { patch(own.id, { verdict: null }); return true; }
    patch(own.id, { status: 'revisando' });
    const { data, by } = await ask(own, 'review', { kind: 'read', schema: prompts.SCHEMAS.review, prompt: prompts.review(t.text, t.plan, changes), cwd: workspace.dirOf(own.id), phase: 'Revisar' });
    const verdict = { approved: data.approved === true, comments: String(data.comments || '').slice(0, MAX_REPORT) };
    const finished = verdict.approved || t.round >= MAX_ROUNDS;
    patch(own.id, { verdict, by: { ...t.by, review: by }, ...(finished ? {} : { step: 'build', round: t.round + 1, comments: verdict.comments }) });
    return finished;
  }

  async function work(own) {
    const { key, name } = task(own.id).project;
    if (!getBoard().enabled.includes(key)) throw new Error(`Los agentes no pueden trabajar en ${name}: no está marcado en Ajustes.`);
    if (!task(own.id).plan || !workspace.exists(own.id)) await makePlan(own);
    let changes, finished = false;
    while (!finished) {
      if (task(own.id).step === 'build') await doBuild(own);
      changes = await workspace.snapshot(own.id, task(own.id).base, task(own.id).commit);
      checkStopped(own);
      finished = await doReview(own, changes);
    }
    const { project, branch } = task(own.id);
    const { files, sensitive } = changes;
    const tip = files.length ? await workspace.deliver(own.id, project.cwd, branch) : await workspace.remove(own.id).then(() => null);
    patch(own.id, { status: 'lista', files, sensitive, tip, branch: files.length ? branch : null });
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
      await (task(id).project ? work(own) : classify(own));
      failures = 0;
    } catch (err) { onError(own, err); } finally { current = null; }
  }

  async function loop() {
    if (looping) return;
    looping = true;
    try {
      for (let t = nextTask(getBoard()); running && t; t = nextTask(getBoard())) await runOne(t.id);
    } finally { looping = false; refresh(); }
  }

  return {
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
