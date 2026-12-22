// Agentopolis: el tablón. Tareas, proyectos activados y qué CLI hace cada papel.
// Funciones puras: reciben un tablón y devuelven otro.
'use strict';

const { randomBytes } = require('crypto');
const providers = require('../providers');

const MAX_TEXT = 8000;
const MAX_TASKS = 200;
const ROLES = ['think', 'build', 'review'];
const WORKING = new Set(['clasificando', 'planificando', 'ejecutando', 'revisando']);
const STATUSES = new Set([...WORKING, 'pendiente', 'necesita-respuesta', 'lista', 'fallida', 'interrumpida', 'integrada', 'subida']);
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

const validTask = t => !!t && typeof t === 'object' && /^[0-9a-f]{8}$/.test(t.id) && typeof t.text === 'string' && STATUSES.has(t.status);

/** Tablón a partir de lo guardado: lo que estaba a medias al cerrar queda interrumpido. */
function createBoard(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  return {
    enabled: Array.isArray(s.enabled) ? s.enabled.filter(k => typeof k === 'string') : [],
    newProjectsDir: typeof s.newProjectsDir === 'string' ? s.newProjectsDir : null,
    roles: cleanRoles(s.roles),
    tasks: (Array.isArray(s.tasks) ? s.tasks : []).filter(validTask)
      .map(t => (WORKING.has(t.status) ? { ...t, status: 'interrumpida', error: 'La oficina se cerró a mitad de la tarea.' } : t))
  };
}

const makeTask = (text, extra = {}) => ({
  id: newId(), text, title: text.split('\n')[0].slice(0, 80), status: 'pendiente', project: null, createdAt: Date.now(), ...extra
});

function addTask(board, text) {
  const clean = cleanText(text);
  if (!clean || board.tasks.length >= MAX_TASKS) return board;
  return { ...board, tasks: [...board.tasks, makeTask(clean)] };
}

const findTask = (board, id) => board.tasks.find(t => t.id === id) || null;
const updateTask = (board, id, change) => ({ ...board, tasks: board.tasks.map(t => (t.id === id ? { ...t, ...change } : t)) });
const removeTask = (board, id) => ({ ...board, tasks: board.tasks.filter(t => t.id !== id) });

/** Cambia una tarea por las partes en que se ha dividido, en su mismo sitio. */
const splitTask = (board, id, parts) => ({
  ...board, tasks: board.tasks.flatMap(t => (t.id === id ? parts.map(p => makeTask(p.text, { title: p.title, project: p.project })) : [t]))
});

/** La respuesta se añade al texto: así la ve quien clasifica, planifica y ejecuta. */
function answerTask(board, id, answer) {
  const task = findTask(board, id), clean = cleanText(answer);
  if (!task || task.status !== 'necesita-respuesta' || !clean) return board;
  const text = `${task.text}\n\nPregunta: ${task.question}\nRespuesta: ${clean}`.slice(0, MAX_TEXT * 2);
  return updateTask(board, id, { text, status: 'pendiente', question: null, needsFolder: false });
}

/** Una interrumpida sigue donde estaba; una fallida empieza de cero. */
function retryTask(board, id) {
  const task = findTask(board, id);
  if (!task || !['interrumpida', 'fallida'].includes(task.status)) return board;
  const fresh = task.status === 'fallida' ? { plan: null, commit: null, base: null, branch: null } : {};
  return updateTask(board, id, { ...fresh, status: 'pendiente', error: null });
}

const nextTask = board => board.tasks.find(t => t.status === 'pendiente') || null;

const setEnabled = (board, key, on) => ({ ...board, enabled: [...board.enabled.filter(k => k !== key), ...(on ? [key] : [])] });

/** Al elegir la carpeta de proyectos nuevos, siguen las tareas que solo esperaban eso. */
const setFolder = (board, dir) => ({
  ...board,
  newProjectsDir: dir,
  tasks: board.tasks.map(t => (t.needsFolder ? { ...t, status: 'pendiente', needsFolder: false, question: null } : t))
});
const setRoles = (board, roles) => ({ ...board, roles: cleanRoles(roles) });

module.exports = {
  createBoard, addTask, findTask, updateTask, removeTask, splitTask, answerTask, retryTask, nextTask, setEnabled, setFolder, setRoles, WORKING
};
