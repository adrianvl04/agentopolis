// La conversación con Iris en «General». Todo texto se pinta con textContent, nunca como HTML.
import { on, send } from './bridge.js';

const $ = s => document.querySelector(s);
const list = $('#chatList'), box = $('#chatText');
const NEAR_END_PX = 60;

function bubble(m) {
  const el = document.createElement('div');
  el.className = `msg ${m.from === 'iris' ? 'iris' : 'me'}`;
  const text = document.createElement('p');
  text.textContent = m.text;
  el.append(text);
  if (m.status !== 'fallido') return el;
  const row = document.createElement('div'), why = document.createElement('span'), again = document.createElement('button');
  row.className = 'failed';
  why.textContent = m.error || 'Iris no ha podido contestar.';
  Object.assign(again, { type: 'button', className: 'btn', textContent: 'Reintentar', onclick: () => send('chat:retry', { id: m.id }) });
  row.append(why, again);
  el.append(row);
  return el;
}
function note(className, text) {
  const el = document.createElement('p');
  el.className = className;
  el.textContent = text;
  return el;
}

// lo último siempre a la vista, salvo que el usuario haya subido a leer; también al volver a General o cambiar el tamaño
let pinned = true, size = '';
const sizeNow = () => `${list.clientWidth}x${list.clientHeight}`;
const toEnd = () => { list.scrollTop = list.scrollHeight; };
list.onscroll = () => {
  if (sizeNow() !== size) return; // lo ha movido el cambio de tamaño, no el usuario
  pinned = list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_END_PX;
};
new ResizeObserver(() => { size = sizeNow(); if (pinned) toEnd(); }).observe(list);

let sign = null;
function render(chat) {
  const next = JSON.stringify(chat);
  if (next === sign) return; // el tablón avisa a menudo: no se toca lo que se esté leyendo o copiando
  if (chat.length && chat.at(-1).from === 'tu') pinned = true;
  sign = next;
  const waiting = chat.some(m => m.status === 'espera');
  list.replaceChildren(...(chat.length ? chat.map(bubble) : [note('empty', 'Cuéntale a Iris qué necesitas: ella lo apunta y lo reparte entre los agentes. También puedes preguntarle cómo va todo.')]),
    ...(waiting ? [note('thinking', 'Iris está pensando…')] : []));
  if (pinned) toEnd();
}
on('board', m => render(m.board.chat));

$('#chatForm').onsubmit = e => {
  e.preventDefault();
  if (!box.value.trim()) return;
  send('chat:say', { text: box.value });
  box.value = '';
  box.focus();
};
box.onkeydown = e => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  $('#chatForm').requestSubmit();
};
