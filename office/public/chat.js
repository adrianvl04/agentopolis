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

let sign = null;
function render(chat) {
  const next = JSON.stringify(chat);
  if (next === sign) return; // el tablón avisa a menudo: no se toca lo que se esté leyendo o copiando
  const first = sign === null, atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_END_PX;
  const mine = chat.length && chat.at(-1).from === 'tu';
  sign = next;
  const waiting = chat.some(m => m.status === 'espera');
  list.replaceChildren(...(chat.length ? chat.map(bubble) : [note('empty', 'Cuéntale a Iris qué necesitas: ella lo apunta y lo reparte entre los agentes. También puedes preguntarle cómo va todo.')]),
    ...(waiting ? [note('thinking', 'Iris está pensando…')] : []));
  if (first || atEnd || mine) list.scrollTop = list.scrollHeight;
}
on('board', m => render(m.board.chat));
// con la ventana General oculta la lista no tiene altura: al mostrarla se va al final
new ResizeObserver(() => { if (sign && !list.dataset.seen && list.clientHeight) { list.dataset.seen = '1'; list.scrollTop = list.scrollHeight; } }).observe(list);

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
