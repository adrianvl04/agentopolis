// Panel inferior con Claude Code, Codex o Gemini: una terminal por proyecto; solo se ve la del proyecto elegido.
import { Terminal } from './vendor/xterm.js';
import { FitAddon } from './vendor/xterm-addon-fit.js';
import { on, send, openLink, quitApp } from './bridge.js';
import { button, h } from './dom.js';
import { PROVIDERS, DEFAULT_PROVIDER, providerOf } from './providers.js';

const $ = s => document.querySelector(s);
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const PASTE_HINT = 'Ctrl+V pega texto · Alt+V pega una imagen · Mayús+Intro salta de línea';
const KEYS = { mode: '\x1b[Z', stop: '\x1b' };
const COMMAND_DELAY_MS = 150; // el CLI necesita un instante entre el texto y el Intro
const PROVIDER_KEY = 'agentopolis.provider';

const views = new Map(); // clave de proyecto -> { term, fit, el, id, provider }
let project = null; // proyecto elegido, tal como lo manda la aplicación
let opening = null; // clave que se está abriendo
let nameOf = key => key;

const panel = $('#term'), screen = $('#termScreen'), start = $('#termStart'), notice = $('#termNotice');
const picker = $('#startProvider');
picker.replaceChildren(...Object.entries(PROVIDERS).map(([id, p]) => new Option(p.label, id)));
const savedProvider = localStorage.getItem(PROVIDER_KEY);
picker.value = Object.hasOwn(PROVIDERS, savedProvider) ? savedProvider : DEFAULT_PROVIDER;
picker.onchange = () => localStorage.setItem(PROVIDER_KEY, picker.value);

function createView(key, id, provider) {
  const el = document.createElement('div');
  el.className = 'xterm-host';
  screen.appendChild(el);
  const term = new Terminal({
    fontFamily: '"Cascadia Mono", Consolas, monospace', fontSize: 13, scrollback: 3000, cursorBlink: false,
    theme: { background: '#0b0b0f', foreground: '#e8e8ea', cursor: css('--accent') || '#4ade80', selectionBackground: '#4b5563' },
    linkHandler: { activate: (_e, url) => openLink(url) }
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(el);
  term.onData(data => send('term:write', { key, data }));
  term.onResize(({ cols, rows }) => send('term:resize', { key, cols, rows }));
  term.attachCustomKeyEventHandler(e => handleKey(e, key, term));
  const view = { term, fit, el, id, provider };
  views.set(key, view);
  return view;
}

// false = la terminal no procesa la tecla
function handleKey(e, key, term) {
  if (e.type !== 'keydown') return !(e.key === 'Enter' && e.shiftKey);
  if (e.key === 'Enter' && e.shiftKey) {
    e.preventDefault();
    send('term:write', { key, data: '\x1b\r' }); // salto de línea sin enviar
    return false;
  }
  if (!e.ctrlKey || e.altKey) return true;
  const k = e.key.toLowerCase();
  if (k === 'v') return false; // lo pega el navegador
  if (k === 'c' && term.hasSelection()) {
    e.preventDefault();
    navigator.clipboard.writeText(term.getSelection()).catch(err => say(`No se ha podido copiar: ${err.message}`));
    term.clearSelection();
    return false;
  }
  return true;
}

function dropView(key) {
  const v = views.get(key);
  if (!v) return;
  v.term.dispose();
  v.el.remove();
  views.delete(key);
}

const isOpen = () => !panel.hidden && !panel.classList.contains('min');
const current = () => (project ? views.get(project.key) : null);

function say(text) {
  notice.textContent = text;
  notice.hidden = !text;
}

function fitCurrent() {
  const v = current();
  if (v && isOpen()) v.fit.fit();
}
// la escena 3D recoloca la cámara al recibir 'resize'
const layoutChanged = () => dispatchEvent(new Event('resize'));

function render() {
  if (panel.hidden === !!project) { panel.hidden = !project; layoutChanged(); }
  if (!project) return;
  const view = current();
  for (const [key, v] of views) v.el.hidden = key !== project.key;
  $('#termTitle').textContent = view ? `${project.name} · ${providerOf(view.provider).short}` : project.name;
  start.hidden = !!view;
  $('#startResume').hidden = !project.term.resumable;
  $('#startResume').textContent = project.term.resumable ? `Seguir donde lo dejé (${providerOf(project.term.provider).short})` : '';
  $('#startNew').disabled = $('#startPick').disabled = $('#startResume').disabled = picker.disabled = opening === project.key;
  for (const b of panel.querySelectorAll('[data-act]')) b.disabled = !view;
  renderHeld();
  fitCurrent();
}

const sizeNow = () => ({ cols: Math.max(40, Math.floor((screen.clientWidth - 16) / 7.2)), rows: Math.max(10, Math.floor((screen.clientHeight - 8) / 15)) });
function open(mode) {
  opening = project.key;
  say('');
  send('term:open', { key: project.key, mode, provider: picker.value, ...sizeNow() });
  render();
}

// ---------------------------------------------------------------- tareas escritas en la oficina
const held = new Map(); // clave de proyecto -> { text, reason }: tareas que no se han podido enviar
const queued = new Map(); // clave -> texto que la aplicación enviará cuando Iris termine
const strip = $('#taskHeld');
const HELD = { // motivo -> [explicación, botón, insistir]
  permiso: ['No se ha enviado: el agente espera tu permiso o tu respuesta. Contesta en la terminal y vuelve a intentarlo.', 'Volver a intentarlo', false],
  borrador: ['No se ha enviado: hay texto a medio escribir en la terminal. Envíalo o bórralo antes, o pégala detrás.', 'Pegar', true],
  'sin-aviso': ['No sé si la conversación está lista. Cuando veas el cuadro para escribir en la terminal, pulsa Pegar.', 'Pegar', true],
  'en-cola': ['En cola: se enviará sola cuando Iris termine lo que está haciendo. Si la has parado tú, pulsa Pegar ya.', 'Pegar ya', true],
  'sin-cuadro': ['La terminal no está ahora en su cuadro para escribir. Mira qué está preguntando.', 'Volver a intentarlo', false],
  llena: ['No cabe en la cola: ya hay otra tarea esperando a que Iris termine.', 'Volver a intentarlo', false],
  abriendo: ['Hay otra tarea esperando a que se abra esta conversación.', 'Volver a intentarlo', false],
  cerrada: ['La conversación se ha cerrado antes de enviarla.', 'Volver a intentarlo', false],
  'sin-abrir': ['No se ha podido abrir la conversación.', 'Volver a intentarlo', false],
  pegado: ['Ha empezado otra cosa justo al enviar tu tarea. Atiende lo que haya en la terminal y mira si el texto sigue escrito en la terminal.', null, false]
};
function renderHeld() {
  const waits = project && !held.has(project.key) && queued.get(project.key);
  const task = waits ? { text: waits, reason: 'en-cola' } : project && held.get(project.key);
  strip.hidden = !task;
  if (!task) { strip.replaceChildren(); return; }
  const [why, label, force] = HELD[task.reason] || HELD['sin-aviso'], key = project.key;
  const drop = () => {
    if (waits) { queued.delete(key); send('term:task:cancel', { key }); } else held.delete(key);
    renderHeld();
  };
  strip.replaceChildren(h('div', {}, h('p', { textContent: why }), task.text ? h('q', { textContent: task.text }) : null),
    label ? button(label, () => { drop(); sendTask(task.text, force); }, true) : null, button(label ? 'Descartar' : 'Entendido', drop));
}
/** Manda una tarea a la conversación del proyecto elegido; si no hay ninguna, se abre. */
export function sendTask(text, force = false) {
  if (!project) return;
  if (!current()) { unfold(); opening = project.key; say(''); } // se tiene que ver: puede preguntar algo al abrirse
  send('term:task', { key: project.key, text, provider: picker.value, force, ...sizeNow() });
  render();
}
on('term:task:held', m => {
  if (m.reason === 'en-cola') queued.set(m.key, m.text);
  else {
    const before = held.get(m.key);
    if (m.reason !== 'llena') queued.delete(m.key);
    held.set(m.key, { text: [before && before.text, m.text].filter(Boolean).join('\n\n'), reason: m.reason });
  }
  if (opening === m.key && m.reason === 'sin-abrir') opening = null;
  if (project && project.key === m.key) unfold();
  render();
});
on('term:task:sent', m => {
  queued.delete(m.key);
  if (project && project.key === m.key) { say(''); renderHeld(); }
});
on('term:task:pasted', m => {
  if (!project || project.key !== m.key) return;
  say('Tu tarea está escrita en la terminal. Revísala y pulsa Intro para enviarla.');
  if (current()) current().term.focus();
});

function runCommand(text) {
  const key = project.key;
  send('term:write', { key, data: text });
  setTimeout(() => send('term:write', { key, data: '\r' }), COMMAND_DELAY_MS);
}

function act(name) {
  const view = current();
  if (!view) return;
  if (name === 'close') send('term:close', { key: project.key });
  else if (KEYS[name]) send('term:write', { key: project.key, data: KEYS[name] });
  else if (providerOf(view.provider).commands[name]) runCommand(providerOf(view.provider).commands[name]);
  view.term.focus();
}

function askLimit({ key, mode, running }) {
  opening = null;
  const dialog = $('#limit'), list = $('#limitList');
  list.replaceChildren(...running.map(({ key: other, busy }) => {
    const b = document.createElement('button');
    b.className = 'btn';
    b.textContent = `Cerrar ${nameOf(other)}${busy ? ' (está trabajando)' : ''}`;
    b.onclick = () => {
      dialog.onclose = null; // la tarea que esperaba sitio sigue adelante
      dialog.close();
      send('term:close', { key: other, force: true });
      if (project && project.key === key) open(mode); else send('term:task:drop', { key });
    };
    return b;
  }));
  dialog.onclose = () => send('term:task:drop', { key }); // si había una tarea, vuelve a la franja
  dialog.showModal();
  render();
}

on('term:opened', m => {
  if (opening === m.key) opening = null;
  dropView(m.key);
  const view = createView(m.key, m.id, m.provider);
  if (m.data) view.term.write(m.data);
  render();
  if (project && project.key === m.key) view.term.focus();
});
on('term:data', m => { const v = views.get(m.key); if (v && v.id === m.id) v.term.write(m.data); });
on('term:closed', m => {
  const v = views.get(m.key);
  if (!v || v.id !== m.id) return;
  dropView(m.key);
  if (project && project.key === m.key) say(m.saved ? 'Conversación guardada. Pulsa «Seguir donde lo dejé» para continuar.' : `${providerOf(v.provider).label} se ha cerrado.`);
  render();
});
on('term:error', m => {
  if (opening === m.key) opening = null;
  if (project && project.key === m.key) say(m.text);
  render();
});
on('term:limit', askLimit);

function confirmLoss(text, label, action) {
  const dialog = $('#confirm');
  $('#confirmText').textContent = text;
  $('#confirmOk').textContent = label;
  $('#confirmOk').onclick = () => { dialog.close(); action(); };
  if (!dialog.open) dialog.showModal();
}
$('#confirmCancel').onclick = () => $('#confirm').close();
on('term:confirm', m => confirmLoss(`${nameOf(m.key)} está trabajando o tiene algo sin enviar. Si lo cierras, se interrumpe.`, 'Cerrar igualmente',
  () => send('term:close', { key: m.key, force: true })));
on('quit:confirm', m => confirmLoss(`Todavía hay trabajo en marcha o algo sin enviar en: ${[...m.keys.map(nameOf), ...(m.board ? ['General'] : [])].join(', ')}. Si sales, se interrumpe.`, 'Salir igualmente', quitApp));
// minimizada no se ve ningún proyecto: así el que esté en reposo también puede cerrarse por ahorro
document.addEventListener('visibilitychange', () => send('term:show', { key: document.hidden || !project ? null : project.key }));

$('#startNew').onclick = () => open('new');
$('#startPick').onclick = () => open('pick');
$('#startResume').onclick = () => open('resume');
$('#limitCancel').onclick = () => $('#limit').close();
panel.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) act(b.dataset.act); });

function setSize(cls) {
  const on_ = !panel.classList.contains(cls);
  panel.classList.remove('min', 'max');
  panel.classList.toggle(cls, on_);
  document.body.classList.toggle('term-max', panel.classList.contains('max'));
  localStorage.setItem('agentopolis.term', panel.classList.contains('min') ? 'min' : '');
  fitCurrent();
  layoutChanged();
}
function unfold() { if (panel.classList.contains('min')) setSize('min'); }
/** Lleva a la terminal del proyecto, para contestar allí. */
export function goToTerminal() { unfold(); if (current()) current().term.focus(); }
$('#termMin').onclick = () => setSize('min');
$('#termMax').onclick = () => setSize('max');
if (localStorage.getItem('agentopolis.term') === 'min') panel.classList.add('min');

// alto de la terminal: se arrastra desde el borde superior (o flechas con el tirador enfocado) y se recuerda
const HEIGHT_KEY = 'agentopolis.termHeight';
const MIN_TERM_PX = 180, MAX_TERM_SHARE = 0.75, KEY_STEP_PX = 40;
const TOP_PX = 86, MIN_SCENE_PX = 150; // la terminal nunca tapa del todo la oficina
const grip = $('#termGrip');
const clampHeight = px => Math.round(Math.max(MIN_TERM_PX, Math.min(innerHeight * MAX_TERM_SHARE, innerHeight - TOP_PX - MIN_SCENE_PX, px)));
function setHeight(px, save) {
  const h = clampHeight(px);
  document.documentElement.style.setProperty('--term-h', `${h}px`);
  grip.setAttribute('aria-valuenow', String(h));
  grip.setAttribute('aria-valuemin', String(MIN_TERM_PX));
  grip.setAttribute('aria-valuemax', String(clampHeight(Infinity)));
  if (save) localStorage.setItem(HEIGHT_KEY, String(h));
}
const savedHeight = Number(localStorage.getItem(HEIGHT_KEY));
if (Number.isFinite(savedHeight) && savedHeight > 0) setHeight(savedHeight, false);
grip.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  e.preventDefault();
  grip.focus();
  grip.setPointerCapture(e.pointerId);
  document.body.classList.add('dragging');
  const bottom = panel.getBoundingClientRect().bottom;
  let frame = 0;
  const listeners = new AbortController();
  const move = ev => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => setHeight(bottom - ev.clientY, false)); };
  const end = ev => {
    if (listeners.signal.aborted) return; // pointerup y lostpointercapture llegan juntos
    listeners.abort();
    cancelAnimationFrame(frame);
    document.body.classList.remove('dragging');
    setHeight(ev.type === 'pointerup' ? bottom - ev.clientY : panel.getBoundingClientRect().height, true);
  };
  grip.addEventListener('pointermove', move, { signal: listeners.signal });
  grip.addEventListener('pointerup', end, { signal: listeners.signal });
  grip.addEventListener('pointercancel', end, { signal: listeners.signal });
  grip.addEventListener('lostpointercapture', end, { signal: listeners.signal });
});
grip.addEventListener('keydown', e => {
  const now = panel.getBoundingClientRect().height;
  const target = { ArrowUp: now + KEY_STEP_PX, ArrowDown: now - KEY_STEP_PX, Home: MIN_TERM_PX, End: Infinity }[e.key];
  if (target === undefined) return;
  e.preventDefault();
  setHeight(target, true);
});
$('#termHint').textContent = PASTE_HINT;
new ResizeObserver(fitCurrent).observe(screen);

/** Muestra la terminal del proyecto elegido (null = ninguno). */
export function showProject(next, getName) {
  nameOf = getName;
  const changed = (next && next.key) !== (project && project.key);
  const before = project && JSON.stringify(project.term);
  project = next;
  if (changed) { say(''); send('term:show', { key: next ? next.key : null }); }
  if (changed || before !== (next && JSON.stringify(next.term))) render();
  if (changed && current() && isOpen()) current().term.focus();
}
