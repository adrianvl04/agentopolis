// La ventana «Nueva tarea»: se escribe aquí y va a la conversación del proyecto o, en General, a la cola de Iris.
import { GENERAL } from './general.js';

const $ = s => document.querySelector(s);
const dialog = $('#newTask'), box = $('#taskText'), dest = $('#taskDest'), note = $('#taskNote');
let ctx = null; // { projects, isBusy, onSend }

function explain() {
  if (dest.value === GENERAL) { note.textContent = 'Iris la apunta en la cola y los agentes la hacen solos en una copia. Si la cola está parada, pulsa Iniciar en el panel de tareas.'; return; }
  const p = ctx.projects.find(x => x.key === dest.value);
  note.textContent = !p ? '' : !p.term.open ? 'Se abrirá una conversación nueva en este proyecto y se enviará allí.'
    : ctx.isBusy(p) ? 'Iris está trabajando: tu tarea quedará en cola y se enviará cuando termine.' : 'Se enviará a la conversación abierta de este proyecto.';
}

/**
 * @param {{ projects: object[], selected: string, isBusy: (project: object) => boolean, onSend: (key: string, text: string) => void }} next
 */
export function openTask(next) {
  ctx = next;
  dest.replaceChildren(...ctx.projects.map(p => new Option(p.name, p.key)), new Option('General (cola de Iris)', GENERAL));
  dest.value = ctx.selected || GENERAL;
  explain();
  if (!dialog.open) dialog.showModal(); // lo escrito se conserva si se cierra sin enviar
  box.focus();
}
dest.onchange = explain;
$('#taskCancel').onclick = () => dialog.close();
$('#taskForm').onsubmit = e => {
  e.preventDefault();
  const text = box.value.trim();
  if (!text) { box.focus(); return; }
  box.value = '';
  dialog.close();
  ctx.onSend(dest.value, text);
};
box.onkeydown = e => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  $('#taskForm').requestSubmit();
};
