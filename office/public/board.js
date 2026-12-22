// Ventana «Tablón»: tareas que los agentes hacen solos. Todo texto se pinta con textContent, nunca como HTML.
import { on, openLink, pickQueueFolder, send } from './bridge.js';

const $ = s => document.querySelector(s);
const dialog = $('#board'), list = $('#boardList'), errorBox = $('#boardError');

const STATUS = {
  pendiente: ['En cola', 'wait'], clasificando: ['Iris la está leyendo', 'run'], planificando: ['Planificando', 'run'],
  ejecutando: ['En marcha', 'run'], revisando: ['Revisando', 'run'], 'necesita-respuesta': ['Necesita tu respuesta', 'ask'],
  lista: ['Lista para revisar', 'done'], fallida: ['Ha fallado', 'fail'], interrumpida: ['Interrumpida', 'fail'],
  integrada: ['Integrada', 'closed'], subida: ['Subida a GitHub', 'closed']
};
// arriba lo que espera al usuario; al final lo ya cerrado
const ORDER = ['ask', 'done', 'run', 'wait', 'fail', 'closed'];
const ROLES = [['think', 'Piensa', 'Clasifica y hace el plan'], ['build', 'Ejecuta', 'Hace los cambios'], ['review', 'Revisa', 'Comprueba el resultado']];

const MAX_TASKS = 200; // el mismo de office/queue/board.js

let state = null; // { board, status, clis }
let projects = [];
const cards = new Map(); // tarea -> { el, sign }
const drafts = new Map(); // tarea -> respuesta a medio escribir

/** Crea un elemento. children admite textos, elementos y huecos (null). */
function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.filter(c => c !== null && c !== undefined && c !== ''));
  return el;
}
const button = (text, onclick, main = false) => h('button', { type: 'button', className: main ? 'btn main' : 'btn', textContent: text, onclick });
/** Pide un segundo clic antes de borrar algo. */
function confirmButton(text, sure, action) {
  const b = button(text, () => {
    if (b.dataset.sure) { action(); return; }
    b.dataset.sure = '1';
    b.textContent = sure;
    b.classList.add('danger');
  });
  b.onblur = () => { delete b.dataset.sure; b.textContent = text; b.classList.remove('danger'); };
  return b;
}
const say = text => { errorBox.textContent = text; errorBox.hidden = !text; };
const cliLabel = id => (state.clis.find(c => c.id === id) || { label: id }).label;

// ---------------------------------------------------------------- tareas
function answerForm(t) {
  if (t.needsFolder) return h('div', { className: 'acts' }, button('Elegir carpeta', pickQueueFolder, true));
  const box = h('textarea', { rows: 2, maxLength: 4000, value: drafts.get(t.id) || '', oninput: () => drafts.set(t.id, box.value) });
  box.setAttribute('aria-label', 'Tu respuesta');
  const reply = () => { if (box.value.trim()) { send('task:answer', { id: t.id, text: box.value }); drafts.delete(t.id); } };
  return h('div', { className: 'answer' }, box, button('Responder', reply, true));
}

function actionsFor(t) {
  const act = type => () => { say(''); send(type, { id: t.id }); };
  const remove = act('task:remove');
  if (t.status === 'lista' && t.branch) {
    const risky = (t.sensitive || []).length > 0;
    return [risky ? confirmButton('Integrar', 'Lo he mirado, integrar', act('task:integrate')) : button('Integrar', act('task:integrate'), true), button('Subir a GitHub', act('task:push')), confirmButton('Descartar', 'Borrar la rama', remove)];
  }
  if (t.status === 'interrumpida') return [button('Continuar', act('task:retry'), true), confirmButton('Descartar', 'Perder lo hecho', remove)];
  if (t.status === 'fallida') return [button('Reintentar', act('task:retry'), true), button('Quitar', remove)];
  if (t.status === 'subida' && t.url) return [button('Abrir pull request', () => openLink(t.url), true), button('Quitar', remove)];
  return STATUS[t.status][1] === 'run' ? [] : [button('Quitar', remove)];
}

function whoDid(t) {
  const by = t.by || {};
  const same = new Set(Object.values(by)).size === 1;
  if (!by.build) return null;
  return same ? cliLabel(by.build) : ROLES.filter(([r]) => by[r]).map(([r, label]) => `${label}: ${cliLabel(by[r])}`).join(' · ');
}

function result(t) {
  if (!t.summary || !['lista', 'integrada', 'subida'].includes(t.status)) return [];
  const files = t.files || [];
  return [
    h('p', { className: 'summary', textContent: t.summary }),
    t.verdict ? h('p', { className: t.verdict.approved ? 'verdict ok' : 'verdict bad', textContent: `${t.verdict.approved ? '✓ Revisión:' : '⚠ La revisión sigue poniendo pegas:'} ${t.verdict.comments}` }) : null,
    (t.sensitive || []).length ? h('p', { className: 'verdict bad', textContent: `⚠ Míralos antes de integrar, otros programas pueden ejecutarlos solos: ${t.sensitive.join(', ')}` }) : null,
    files.length
      ? h('details', {}, h('summary', { textContent: `${files.length} ${files.length === 1 ? 'fichero cambiado' : 'ficheros cambiados'}` }),
        h('code', { textContent: t.branch }), h('ul', {}, ...files.map(f => h('li', { textContent: f }))))
      : h('p', { className: 'meta', textContent: 'No ha cambiado ningún fichero.' })
  ];
}

function card(t) {
  const [label, kind] = STATUS[t.status];
  const meta = [t.project && t.project.name, whoDid(t), t.into && `en ${t.into}`].filter(Boolean).join(' · ');
  const acts = actionsFor(t);
  return h('article', { className: `ticket ${kind}` },
    h('div', { className: 'top' }, h('b', { textContent: t.title }), h('span', { className: 'pill', textContent: label })),
    meta ? h('div', { className: 'meta', textContent: meta }) : null,
    t.text !== t.title && kind !== 'closed' ? h('details', {}, h('summary', { textContent: 'Encargo completo' }), h('p', { className: 'summary', textContent: t.text })) : null,
    t.error ? h('p', { className: 'verdict bad', textContent: t.error }) : null,
    t.question ? h('p', { className: 'question', textContent: t.question }) : null,
    t.status === 'necesita-respuesta' ? answerForm(t) : null,
    ...result(t),
    acts.length ? h('div', { className: 'acts' }, ...acts) : null);
}

function renderList() {
  const kind = t => ORDER.indexOf(STATUS[t.status][1]);
  const tasks = [...state.board.tasks].sort((a, b) => kind(a) - kind(b));
  for (const id of [...cards.keys()]) if (!tasks.some(t => t.id === id)) { cards.delete(id); drafts.delete(id); }
  // solo se rehace la tarjeta que ha cambiado: no se pierde el foco ni lo que se está escribiendo
  for (const t of tasks) {
    const sign = JSON.stringify({ ...t, proc: null }), old = cards.get(t.id);
    if (!old || old.sign !== sign) cards.set(t.id, { el: card(t), sign });
  }
  const wanted = tasks.length ? tasks.map(t => cards.get(t.id).el) : [h('p', { className: 'empty', textContent: 'Todavía no hay tareas. Escribe la primera arriba.' })];
  if (wanted.length !== list.children.length || wanted.some((el, i) => list.children[i] !== el)) list.replaceChildren(...wanted);
}

// ---------------------------------------------------------------- cabecera y ajustes
function renderQueue() {
  const { running, notice, current } = state.status;
  const queued = state.board.tasks.filter(t => t.status === 'pendiente').length;
  $('#boardState').textContent = current ? (running ? 'Trabajando' : 'Acabando la tarea en marcha…') : running ? 'En marcha, sin tareas pendientes' : queued ? `Parada, con ${queued} en cola` : 'Parada';
  $('#boardStart').hidden = running;
  $('#boardStart').textContent = notice ? 'Reanudar' : 'Iniciar';
  $('#boardPause').hidden = !running;
  $('#boardStop').hidden = !current;
  $('#boardNotice').textContent = notice ? `${notice}${resets()}` : '';
  $('#boardNotice').hidden = !notice;
  const waiting = state.board.tasks.filter(t => ['ask', 'done'].includes(STATUS[t.status][1])).length;
  const badge = $('#boardBadge');
  badge.textContent = waiting || '';
  badge.hidden = !waiting;
  $('#openBoard').classList.toggle('on', !!current);
  $('#openBoard').title = notice || (waiting ? `${waiting} ${waiting === 1 ? 'tarea te espera' : 'tareas te esperan'}` : 'Tareas que los agentes hacen solos');
}
function resets() {
  const times = Object.values(state.status.exhausted).filter(Boolean);
  return times.length ? ` Se renueva: ${new Date(Math.min(...times)).toLocaleString('es', { weekday: 'long', hour: '2-digit', minute: '2-digit' })}.` : '';
}

function renderProjects() {
  const rows = projects.map(p => {
    const box = h('input', { type: 'checkbox', checked: state.board.enabled.includes(p.key), onchange: () => { say(''); send('queue:enable', { key: p.key, on: box.checked }); } });
    return h('label', { className: 'check', title: p.cwd }, box, p.name);
  });
  $('#boardProjects').replaceChildren(...(rows.length ? rows : ['Añade antes un proyecto con «+ Proyecto».']));
  $('#boardFolder').textContent = state.board.newProjectsDir || 'Sin elegir';
}

function renderRoles() {
  const usable = state.clis.filter(c => c.installed);
  const rows = ROLES.map(([role, label, hint]) => {
    const chosen = state.board.roles[role];
    const picks = usable.map((_, i) => {
      const none = i === 0 ? (role === 'review' ? 'Nadie' : null) : 'Nadie más';
      const select = h('select', { className: 'btn' }, ...(none ? [new Option(none, '')] : []),
        ...usable.map(c => new Option(c.label + (c.experimental ? ' (experimental)' : ''), c.id)));
      select.value = usable.some(c => c.id === chosen[i]) ? chosen[i] : '';
      select.setAttribute('aria-label', `${label}, opción ${i + 1}`);
      return select;
    });
    const save = () => send('queue:roles', { roles: { ...state.board.roles, [role]: picks.map(s => s.value).filter(Boolean) } });
    for (const s of picks) s.onchange = save;
    return h('div', { className: 'role' }, h('span', { title: hint, textContent: label }), ...picks);
  });
  $('#boardRoles').replaceChildren(...rows);
  $('#boardRolesHint').hidden = usable.length < 2;
}

let settingsSign = '';
function renderSettings() {
  const { enabled, newProjectsDir, roles } = state.board;
  const sign = JSON.stringify([enabled, newProjectsDir, roles, state.clis, projects.map(p => [p.key, p.name])]);
  if (sign === settingsSign) return; // rehacerlos cerraría un desplegable abierto
  settingsSign = sign;
  renderProjects();
  renderRoles();
}

function render() {
  if (!state) return;
  renderQueue();
  if (!dialog.open) return;
  renderList();
  renderSettings();
}

on('board', m => { state = m; render(); });
on('board:error', m => {
  settingsSign = ''; // una casilla que no se ha podido activar vuelve a su sitio
  render();
  say(m.text);
});
on('board:open', m => openLink(m.url));

$('#openBoard').onclick = () => {
  dialog.showModal();
  render();
  // sin proyectos activados no hay nada que hacer: se enseña dónde se activan
  if (state && !state.board.enabled.length) $('#boardSettings').open = true;
  $('#boardText').focus();
};
$('#boardClose').onclick = () => dialog.close();
$('#boardStart').onclick = () => { say(''); send('queue:start'); };
$('#boardPause').onclick = () => send('queue:pause');
$('#boardStop').onclick = () => send('queue:stop');
$('#boardPick').onclick = pickQueueFolder;
$('#boardForm').onsubmit = e => {
  e.preventDefault();
  const box = $('#boardText');
  if (!box.value.trim()) return;
  if (state && state.board.tasks.length >= MAX_TASKS) { say(`No caben más de ${MAX_TASKS} tareas. Quita alguna de las terminadas.`); return; }
  say('');
  send('task:add', { text: box.value });
  box.value = '';
  box.focus();
};
$('#boardText').onkeydown = e => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  $('#boardForm').requestSubmit();
};

/** La oficina avisa cuando cambia la lista de proyectos. */
export function setBoardProjects(next) { projects = next; render(); }
