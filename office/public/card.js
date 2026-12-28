// La ficha: qué hace una persona, un equipo o la sala entera. Solo hay una abierta. Todo texto se pinta con textContent.
import { button, h } from './dom.js';

const box = document.querySelector('#card');
let shown = '', opener = null, openerAgent = '', onClose = () => {};

const section = (title, ...body) => h('section', {}, h('h3', { textContent: title }), ...body);
const text = (content, className = '') => h('p', { className, textContent: content });

/** Fila que abre la ficha de un agente. */
function person({ id, name, status, task }, open) {
  const b = h('button', { type: 'button', className: 'row-agent', onclick: () => open(id) },
    h('i', { className: 'sd' }), h('b', { textContent: name }), h('span', { textContent: status.t }), task ? h('small', { textContent: task }) : null);
  b.querySelector('.sd').style.background = status.c;
  b.dataset.id = id;
  return b;
}

/**
 * Enseña la ficha; si nada ha cambiado no la toca, para no perder el foco ni la selección de texto.
 * @param {{ key: string, title: string, subtitle?: string, color?: string, status?: { c: string, t: string }, meta?: string,
 *   task?: string, ask?: { text: string, terminal: boolean }, progress?: { done: number, total: number }, result?: string, resultTitle?: string,
 *   lists?: Array<{ title: string, people: object[] }>, empty?: string, newTask?: boolean }} data
 * @param {{ open: (id: string) => void, terminal: () => void, newTask: () => void }} act
 */
export function showCard(data, act) {
  const { meta, ...fixed } = data, sign = JSON.stringify(fixed);
  if (sign !== shown) {
    const same = shown && JSON.parse(shown).key === data.key, scroll = box.scrollTop, inside = same && box.contains(document.activeElement);
    const at = inside ? document.activeElement.textContent : '', atId = inside ? document.activeElement.dataset.id : '', read = (box.querySelector('.result') || {}).scrollTop || 0;
    shown = sign;
    const face = h('span', { className: 'face', textContent: data.title[0] || '?' });
    if (data.color) face.style.background = data.color;
    const state = data.status ? h('p', { className: 'state' }, h('i', { className: 'sd' }), data.status.t, h('span', { className: 'meta' })) : null;
    if (state) state.querySelector('.sd').style.background = data.status.c;
    box.replaceChildren(
      h('header', {}, face, h('div', {}, h('h2', { id: 'cardTitle', textContent: data.title }), data.subtitle ? h('small', { textContent: data.subtitle }) : null),
        h('button', { type: 'button', className: 'fold', id: 'cardClose', title: 'Cerrar (Esc)', ariaLabel: 'Cerrar la ficha', textContent: '×', onclick: () => closeCard() })),
      ...[state,
        data.ask ? h('div', { className: 'ask' }, text(data.ask.text), data.ask.terminal ? button('Ir a la terminal', act.terminal, true) : null) : null,
        data.task ? section('Tarea', text(data.task)) : null,
        data.progress ? section(`Progreso: ${data.progress.done} de ${data.progress.total}`, h('progress', { max: data.progress.total, value: data.progress.done })) : null,
        ...(data.lists || []).map(l => section(l.title, ...l.people.map(p => person(p, act.open)))),
        data.result ? section(data.resultTitle, text(data.result, 'result')) : null,
        data.empty ? text(data.empty, 'empty') : null,
        data.newTask ? button('＋ Nueva tarea', act.newTask, true) : null].filter(Boolean));
    if (inside) ([...box.querySelectorAll('button')].find(b => (atId ? b.dataset.id === atId : b.textContent === at)) || box.querySelector('#cardClose')).focus();
    box.scrollTop = same ? scroll : 0;
    if (same && data.result) box.querySelector('.result').scrollTop = read;
  }
  const slot = box.querySelector('.meta');
  if (slot) slot.textContent = meta ? ` · ${meta}` : '';
  box.hidden = false;
}

/** Al abrirla por primera vez: recuerda desde dónde para devolver el foco, y qué hacer al cerrar. */
export function openCard(from, closed) {
  if (box.hidden) { opener = from; openerAgent = (from && from.dataset.agent) || ''; }
  onClose = closed;
}
export const focusCard = () => box.querySelector('#cardClose').focus();
export function closeCard({ focus = true } = {}) {
  if (box.hidden) return;
  const inside = box.contains(document.activeElement);
  box.hidden = true; shown = '';
  // las tarjetas de los paneles se vuelven a crear: se busca la que hay ahora de ese agente
  const back = opener && !opener.isConnected && openerAgent ? document.querySelector(`[data-agent="${CSS.escape(openerAgent)}"]`) : opener;
  if (focus && inside && back && back.isConnected) back.focus();
  opener = null;
  onClose();
}
document.addEventListener('keydown', e => {
  // dentro de la terminal, Esc es para el CLI; con una ventana abierta, para la ventana
  if (e.key !== 'Escape' || box.hidden || e.target.closest('#term') || document.querySelector('dialog[open]')) return;
  closeCard();
});
