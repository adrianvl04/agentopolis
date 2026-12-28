// Qué hay que enseñar en la oficina y en la ciudad, a partir de las salas. Sin Three.js ni DOM.
import { GENERAL } from './general.js';

// ---------------------------------------------------------------- actividad de un agente
export const ACTIVITIES = {
  leer: { icon: '📖', verb: 'leyendo' },
  buscar: { icon: '🔎', verb: 'buscando' },
  editar: { icon: '✏️', verb: 'editando' },
  ejecutar: { icon: '⚙️', verb: 'ejecutando' },
  web: { icon: '🌐', verb: 'en la web' },
  otra: { icon: '', verb: 'trabajando' }
};
// nombres de las herramientas de Claude Code, Codex y Gemini, en minúsculas
const TOOLS = {
  leer: ['read', 'notebookread', 'read_file', 'read_many_files', 'view_image'],
  buscar: ['grep', 'glob', 'ls', 'toolsearch', 'list_directory', 'list_dir', 'search_file_content', 'grep_search', 'grep_files'],
  editar: ['edit', 'multiedit', 'write', 'notebookedit', 'apply_patch', 'write_file', 'replace'],
  ejecutar: ['bash', 'powershell', 'shell', 'local_shell', 'exec_command', 'write_stdin', 'unified_exec', 'run_shell_command'],
  web: ['webfetch', 'websearch', 'web_fetch', 'web_search', 'google_web_search']
};
const KIND_OF = new Map(Object.entries(TOOLS).flatMap(([kind, names]) => names.map(n => [n, kind])));

/** Tipo de actividad (clave de ACTIVITIES) de una herramienta; «otra» si no se conoce. */
export const activityOf = tool => KIND_OF.get(String(tool || '').toLowerCase()) || 'otra';

// ---------------------------------------------------------------- progreso y plantas
/** Encargos del turno actual y cuántos han acabado (bien o mal). */
export function turnProgress(room) {
  const agents = Object.values(room.agents).filter(a => a.turn === room.turn);
  const done = agents.filter(a => a.status !== 'trabajando').length;
  const pct = agents.length ? Math.round(done / agents.length * 100) : (room.iris.status === 'esperando' ? 100 : 0);
  return { agents, done, total: agents.length, pct };
}

// ---------------------------------------------------------------- quién espera al usuario
export const IRIS = 'iris';
/** La petición pendiente de alguien, o undefined. Las de un agente sin puesto las lleva Iris, que es quien se ve. */
export const waitingFor = (room, id) => (room.waiting || []).find(w => (id === IRIS ? w.who === IRIS || !Object.hasOwn(room.agents, w.who) : w.who === id));
/** Estado que se enseña: 'permiso' o 'respuesta' si espera al usuario; si no, el suyo. */
export function statusOf(room, id) {
  const w = waitingFor(room, id);
  return w ? w.kind : id === IRIS ? room.iris.status : room.agents[id].status;
}
/** Agentes del equipo que tiene esa isla. */
export const zoneAgents = (room, pod) => Object.values(room.agents).filter(a => Math.floor(a.desk / DESKS_PER_POD) === pod);
const DESKS_PER_POD = 3;

const IRIS_IDLE = new Set(['esperando', 'fuera']);
/** Quién trabaja en estas salas, si algo ha fallado en su turno actual y cuántos esperan al usuario. */
export function floorStatus(rooms) {
  const people = rooms.flatMap(r => [
    ...(IRIS_IDLE.has(r.iris.status) ? [] : ['Iris']),
    ...Object.values(r.agents).filter(a => a.status === 'trabajando').map(a => a.name)
  ]);
  const failed = rooms.some(r => Object.values(r.agents).some(a => a.status === 'fallido' && a.turn === r.turn));
  return { people, failed, waiting: rooms.reduce((n, r) => n + (r.waiting || []).length, 0) };
}

export const MAX_FLOORS = 10;
/** Salas que cuentan para una planta: las activas y la que se ve al entrar, aunque lleve rato en un comando largo. */
const roomsOnFloor = (p, rooms) => [...new Set([...p.live, ...p.rooms.slice(0, 1)])].map(id => rooms[id]).filter(r => r && !r.closed);
/**
 * Plantas del edificio, de abajo arriba: los proyectos en el orden en que llegan (alfabético) y General en el ático.
 * Si no caben todos, tienen preferencia los que están en marcha y luego los más recientes.
 * @returns {{ floors: Array<{ key: string, name: string, people: string[], failed: boolean, waiting: number }>, hidden: number }}
 */
export function floorsOf(projects, rooms, max = MAX_FLOORS) {
  const chosen = new Set([...projects]
    .sort((a, b) => (b.live.length > 0) - (a.live.length > 0) || b.lastAt - a.lastAt)
    .slice(0, max).map(p => p.key));
  const floors = projects.filter(p => chosen.has(p.key))
    .map(p => ({ key: p.key, name: p.name, ...floorStatus(roomsOnFloor(p, rooms)) }));
  const general = { key: GENERAL, name: 'General', ...floorStatus(rooms[GENERAL] ? [rooms[GENERAL]] : []) };
  return { floors: [...floors, general], hidden: projects.length - floors.length };
}

// ---------------------------------------------------------------- luz según la hora
const ramp = (x, a, b) => Math.min(1, Math.max(0, (x - a) / (b - a)));
/**
 * Factores para las luces del tema. De noche bajan, pero nunca tanto que no se lea la escena.
 * @param {number} hour hora con decimales, 0-24
 * @returns {{ night: number, dusk: number, sun: number, hemi: number }} night y dusk van de 0 a 1
 */
export function lightAt(hour) {
  const night = hour < 12 ? 1 - ramp(hour, 6, 8) : ramp(hour, 19, 21.5);
  const dusk = 1 - Math.abs(night * 2 - 1); // máximo a mitad del amanecer y del anochecer
  return { night, dusk, sun: 1 - 0.6 * night, hemi: 1 - 0.25 * night };
}

// ---------------------------------------------------------------- recorridos por la planta, en [x, z]
const HANDOFF = [-4.5, 1.1]; // junto a Iris
const AISLE = 3.3, GATE_X = 3.7, BACK_AISLE = -9.2, CAFE_AISLE = 8.3;
const BESIDE = 0.8; // hueco entre una silla y la mesa de al lado
/** De Iris a un puesto por los pasillos, sin atravesar mesas ni mamparas. Al revés sirve para volver. */
export function deskRoute([x, z]) {
  const side = Math.sign(x) || 1;
  const aisle = z < 0
    ? [[-5.3, 0], [-5.1, -1.6], [-GATE_X, -AISLE], ...(side > 0 ? [[GATE_X, -AISLE]] : []), [side * GATE_X, BACK_AISLE], [x + BESIDE, BACK_AISLE]]
    : [[-GATE_X, AISLE], [x + BESIDE, AISLE]];
  return [HANDOFF, ...aisle, [x + BESIDE, z], [x, z]]; // a la silla se llega de lado: por detrás está el respaldo
}
/** De Iris a un sitio de la zona de café, por delante de las mesas. */
export const cafeRoute = spot => [HANDOFF, [-GATE_X, AISLE], [-GATE_X, CAFE_AISLE], [spot[0], CAFE_AISLE], spot];
