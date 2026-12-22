// Agentopolis: el tablón. Tareas, proyectos activados y qué CLI hace cada papel.
// Funciones puras: reciben un tablón y devuelven otro.
'use strict';

const { randomBytes } = require('crypto');
const providers = require('../providers');

const MAX_TEXT = 8000;
const MAX_TASKS = 200;
const MAX_CHAT = 100;
const ROLES = ['think', 'build', 'review'];
const WORKING = new Set(['planificando', 'ejecutando', 'revisando', 'consultando']);
const STATUSES = new Set([...WORKING, 'pendiente', 'necesita-respuesta', 'lista', 'fallida', 'interrumpida', 'integrada', 'subida', 'respondida', 'guardada', 'deshecha']);
const DEFAULT_ROLES = { think: ['claude'], build: ['claude'], review: ['claude'] };

const newId = () => randomBytes(4).toString('hex');
const cleanText = v => (typeof v === 'string' ? v.trim().slice(0, MAX_TEXT) : '');

/** Lista de CLI conocidos y sin repetir; solo la revisión puede quedarse vacía. */
function cleanRoles(roles) {
  const list = role => {
    const wanted = roles && Array.isArray(roles[role]) ? roles[role] : DEFAULT_ROLES[role];
    const known = [...new Set(wanted)].filter(id => providers.get(id));
    return known.length || role === 'review' ? known : DEFAULT_ROLES[role];
  };
  return Object.fromEntries(ROLES.map(r => [r, list(r)]));
}

const MESSAGE_STATES = new Set(['espera', 'hecho', 'fallido']);
const makeMessage = (from, text, status = 'hecho', extra = {}) => ({ id: newId(), from, text, status, at: Date.now(), ...extra });
const validMessage = m => !!m && typeof m === 'object' && /^[0-9a-f]{8}$/.test(m.id) && ['tu', 'iris'].includes(m.from) && typeof m.text === 'string' && MESSAGE_STATES.has(m.status);

const validTask = t => !!t && typeof t === 'object' && /^[0-9a-f]{8}$/.test(t.id) && typeof t.text === 'string' && STATUSES.has(t.status);

const CLOSED = 'La oficina se cerró a mitad.';
/** Tablón a partir de lo guardado: lo que estaba a medias al cerrar queda interrumpido. */
function createBoard(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  // antes de que Iris contestara, las tareas se guardaban sin clasificar: pasan a ser mensajes para ella
  const all = (Array.isArray(s.tasks) ? s.tasks : []).map(t => (t && t.status === 'clasificando' ? { ...t, status: 'pendiente' } : t && t.needsFolder ? { ...t, needsFolder: undefined, needs: 'folder' } : t)).filter(validTask);
  const placed = t => !!t.project || !!t.newName;
  const chat = [
    ...(Array.isArray(s.chat) ? s.chat : []).filter(validMessage).map(m => (m.status === 'espera' ? { ...m, status: 'fallido', error: CLOSED } : m)),
    ...all.filter(t => !placed(t)).map(t => makeMessage('tu', t.text, 'fallido', { error: 'Quedó sin repartir.' }))
  ];
  return {
    enabled: Array.isArray(s.enabled) ? s.enabled.filter(k => typeof k === 'string') : [],
    newProjectsDir: typeof s.newProjectsDir === 'string' ? s.newProjectsDir : null,
    roles: cleanRoles(s.roles),
    tasks: all.filter(placed).map(t => (WORKING.has(t.status) ? { ...t, status: 'interrumpida', error: CLOSED } : t)),
    chat: chat.slice(-MAX_CHAT)
  };
}

const makeTask = (text, extra = {}) => ({
  id: newId(), text, title: text.split('\n')[0].slice(0, 80), kind: 'cambio', status: 'pendiente', project: null, createdAt: Date.now(), ...extra
});

/** Lo que le falta a una tarea nueva para poder hacerse, si lo decide el usuario con un botón. */
function pendingDecision(board, { status, project }) {
  if (status || !project || board.enabled.includes(project.key)) return {};
  return { status: 'necesita-respuesta', needs: 'enable', question: `Los agentes todavía no pueden trabajar en ${project.name}. ¿Lo activo?` };
}

/** @param {object} [extra] título, tipo, proyecto o nombre del nuevo, y qué hay que preguntar */
function addTask(board, text, extra = {}) {
  const clean = typeof text === 'string' ? text.trim().slice(0, MAX_TEXT * 2) : '';
  if (!clean || board.tasks.length >= MAX_TASKS) return board;
  return { ...board, tasks: [...board.tasks, makeTask(clean, { ...extra, ...pendingDecision(board, extra) })] };
}

const findTask = (board, id) => board.tasks.find(t => t.id === id) || null;
const updateTask = (board, id, change) => ({ ...board, tasks: board.tasks.map(t => (t.id === id ? { ...t, ...change } : t)) });
const removeTask = (board, id) => ({ ...board, tasks: board.tasks.filter(t => t.id !== id) });

/** Pregunta al usuario; needs dice qué botón lo resuelve, si no basta con escribir. */
const askUser = (board, id, question, needs = null) => updateTask(board, id, { status: 'necesita-respuesta', question, needs });
const ANSWERED = { status: 'pendiente', question: null, needs: null };

/** El proyecto nuevo ya existe: es el de todas las tareas que lo esperaban. */
const setCreated = (board, newName, project) => ({
  ...board, tasks: board.tasks.map(t => (!t.project && t.newName === newName && t.needs !== 'similar' ? { ...t, project } : t))
});

/** Hay una carpeta con un nombre parecido: se usa esa, o se crea otra. */
function chooseSimilar(board, id, use) {
  const task = findTask(board, id);
  if (!task || task.needs !== 'similar') return board;
  if (!use) return updateTask(board, id, { ...ANSWERED, similar: null });
  const project = task.similar;
  return updateTask(board, id, { ...ANSWERED, similar: null, project, ...pendingDecision(board, { project }) });
}

/** La respuesta se añade al texto: así la ve quien clasifica, planifica y ejecuta. */
function answerTask(board, id, answer) {
  const task = findTask(board, id), clean = cleanText(answer);
  if (!task || task.status !== 'necesita-respuesta' || task.needs || !clean) return board;
  const text = `${task.text}\n\nPregunta: ${task.question}\nRespuesta: ${clean}`.slice(-MAX_TEXT * 4);
  return updateTask(board, id, { ...ANSWERED, text });
}

/** Vuelve a la cola y sigue donde estaba: el plan y lo hecho se conservan. */
function retryTask(board, id) {
  const task = findTask(board, id);
  if (!task || !['interrumpida', 'fallida'].includes(task.status)) return board;
  return updateTask(board, id, { status: 'pendiente', error: null });
}

const nextTask = board => board.tasks.find(t => t.status === 'pendiente') || null;

/** Al activar un proyecto siguen las tareas que solo esperaban eso. */
const setEnabled = (board, key, on) => ({
  ...board,
  enabled: [...board.enabled.filter(k => k !== key), ...(on ? [key] : [])],
  tasks: board.tasks.map(t => (on && t.needs === 'enable' && t.project.key === key ? { ...t, ...ANSWERED } : t))
});

/** Al elegir la carpeta de proyectos nuevos, siguen las tareas que solo esperaban eso. */
const setFolder = (board, dir) => ({
  ...board,
  newProjectsDir: dir,
  tasks: board.tasks.map(t => (t.needs === 'folder' ? { ...t, ...ANSWERED } : t))
});
const setRoles = (board, roles) => ({ ...board, roles: cleanRoles(roles) });

// ---------- conversación con Iris ----------
function addMessage(board, text) {
  const clean = cleanText(text);
  return clean ? { ...board, chat: [...board.chat, makeMessage('tu', clean, 'espera')].slice(-MAX_CHAT) } : board;
}
const nextMessage = board => board.chat.find(m => m.status === 'espera') || null;
const updateMessage = (board, id, change) => ({ ...board, chat: board.chat.map(m => (m.id === id ? { ...m, ...change } : m)) });
const failMessage = (board, id, error) => updateMessage(board, id, { status: 'fallido', error: String(error).slice(0, 600) });
/** La respuesta va justo detrás de su mensaje, aunque ya haya otros esperando. */
const replyTo = (board, id, text) => ({
  ...board, chat: board.chat.flatMap(m => (m.id === id ? [{ ...m, status: 'hecho' }, makeMessage('iris', text)] : [m])).slice(-MAX_CHAT)
});
/** Se repite como el último: así la respuesta no aparece en medio de la conversación. */
function retryMessage(board, id) {
  const m = board.chat.find(x => x.id === id);
  if (!m || m.status !== 'fallido') return board;
  return { ...board, chat: [...board.chat.filter(x => x !== m), { ...m, status: 'espera', error: null, at: Date.now() }] };
}

module.exports = {
  addMessage, nextMessage, failMessage, replyTo, retryMessage, askUser, setCreated, chooseSimilar,
  createBoard, addTask, findTask, updateTask, removeTask, answerTask, retryTask, nextTask, setEnabled, setFolder, setRoles, WORKING
};
