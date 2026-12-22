// Ventana «General»: la oficina de las tareas del tablón, con Iris como organizadora.
// Usa los mismos huecos que un proyecto: agentes a la izquierda, tareas a la derecha y la conversación abajo.
export const GENERAL = 'general';

const $ = s => document.querySelector(s);
// hasta la primera tarea no hay sala guardada: Iris está en su mesa, esperando
const EMPTY = { id: GENERAL, provider: 'claude', project: 'General', cwd: '', closed: false, board: true, turn: 0, iris: { status: 'esperando', task: '', lastTool: '', tools: 0 }, agents: {}, tasks: [], log: [] };

export const generalRoom = rooms => rooms[GENERAL] || EMPTY;

let shown = false;
/** Cambia los paneles entre un proyecto y General. */
export function showGeneral(on) {
  if (on === shown) return;
  shown = on;
  document.body.classList.toggle('general', on);
  $('#talk').hidden = !on;
  $('#boardPane').hidden = !on;
  for (const s of ['#tasks', '#log', '#sessions']) $(s).hidden = on;
  $('#tasksTitle').textContent = on ? 'Tareas' : 'Tareas en curso';
  $('#openBoard').classList.toggle('on', on);
  $('#openBoard').setAttribute('aria-pressed', String(on));
  if (on) $('#boardText').focus();
  dispatchEvent(new Event('resize')); // la escena 3D se recoloca en el hueco nuevo
}
