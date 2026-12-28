#!/usr/bin/env node
// Agentopolis: proceso de fondo de la aplicación. No abre ningún puerto.
//  - Con la ventana habla por stdin/stdout (una línea JSON por mensaje).
//  - De los hooks recibe eventos visuales por una tubería local (pipe.js).
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { execFile } = require('child_process');
const { DATA, pipePath } = require('./paths');
const { openAppearance, openAgentNames } = require('./config');
const { createLogoArtist } = require('./logo');
const { writeIcon, dropOldIcons, shortcutCommand } = require('./icon');
const { createState } = require('./state');
const { projectKey, groupProjects } = require('./projects');
const { createTerminals, findClaude } = require('./terminals');
const { listen, isLocalDir } = require('./pipe');
const providers = require('./providers');
const { createQueue } = require('./queue');

const STATE_FILE = path.join(DATA, 'state.json');
const PROJECTS_FILE = path.join(DATA, 'projects.json');
const SAVE_DELAY_MS = 1000;
const HOUSEKEEPING_MS = 60 * 1000;
const EXIT_GRACE_MS = 500; // para que las terminales terminen de cerrarse

fs.mkdirSync(DATA, { recursive: true });

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) {
    if (err.code !== 'ENOENT') console.error(`No se puede leer ${file}: ${err.message}`);
    return fallback;
  }
}
function writeJson(file, value) {
  try { fs.writeFileSync(file, JSON.stringify(value)); } catch (err) { console.error(`No se puede guardar ${file}: ${err.message}`); }
}
const emit = msg => { process.stdout.write(`${JSON.stringify(msg)}\n`); };
process.stdout.on('error', () => {}); // la ventana ya no está: lo gestiona el cierre de stdin

// ---------- datos ----------
const agentNames = openAgentNames();
const appearance = openAppearance(() => { emit({ type: 'reload' }); refreshIcon(); });

const office = createState({
  saved: readJson(STATE_FILE, null),
  getTeams: () => appearance.current().teams,
  getAgentConfig: agentNames.current
});
const rooms = office.state.rooms;

// ---------- icono de la ventana y de los accesos directos ----------
let shortcuts = Promise.resolve(); // de uno en uno: el último logo es el que queda
function refreshIcon() {
  try {
    const { name, changed } = writeIcon(DATA, appearance.current().brand.logo);
    process.stdout.write(`host:icon:${name || ''}\n`);
    if (changed && process.platform === 'win32') shortcuts = shortcuts.then(() => updateShortcuts(name));
  } catch (err) { console.error(`No se puede cambiar el icono: ${err.message}`); }
}
function updateShortcuts(name) {
  const { file, args, options } = shortcutCommand(DATA, name, process.env);
  return new Promise(resolve => {
    execFile(file, args, options, err => {
      try { if (err) throw err; dropOldIcons(DATA, name); }
      catch (e) { console.error(`No se puede cambiar el icono de los accesos directos: ${e.message}`); }
      resolve();
    });
  });
}
refreshIcon();

const savedProjects = readJson(PROJECTS_FILE, []);
let pinned = Array.isArray(savedProjects) ? savedProjects.filter(p => isLocalDir(p) && path.isAbsolute(p)) : [];

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => writeJson(STATE_FILE, office.state), SAVE_DELAY_MS);
}

// ---------- terminales ----------
const terminals = createTerminals({
  spawn: (...args) => require('node-pty').spawn(...args), // se carga al abrir la primera
  binaryFor: id => providers.get(id).findBinary(os.homedir(), process.env),
  env: process.env,
  emit,
  getRoom: id => rooms[id],
  roomsOf: term => Object.values(rooms).filter(r => r.term === term && !r.closed),
  onChange: () => emitProjects(),
  onAnswer: id => {
    const room = office.answered(id);
    if (room) { emit({ type: 'room', room }); emitProjects(); save(); }
  }
});

const artist = createLogoArtist({ execFile, claudePath: () => findClaude(os.homedir()), env: process.env, cwd: DATA, emit });

const projects = () => groupProjects(rooms, pinned).map(p => ({ ...p, term: terminals.status(p.key) }));
function emitProjects() { emit({ type: 'projects', projects: projects() }); }

/** Deja un proyecto fijo en la oficina. @returns {string} su clave */
function pinProject(dir) {
  const key = projectKey(dir);
  if (!pinned.some(p => projectKey(p) === key)) {
    pinned = [...pinned, dir];
    writeJson(PROJECTS_FILE, pinned);
  }
  emitProjects();
  return key;
}

// ---------- tablón (parado hasta que el usuario pulsa Iniciar) ----------
const queue = createQueue({ data: DATA, env: process.env, emit, projects, addProject: pinProject, show: ev => showEvent(ev) });

// ---------- mensajes de la ventana ----------
function addProject(dir) {
  // isLocalDir antes de existsSync: mirar una ruta de red mandaría las credenciales de Windows a otro equipo
  if (!isLocalDir(dir) || !path.isAbsolute(dir) || !fs.existsSync(dir)) return;
  emit({ type: 'select', key: pinProject(dir) });
}

function removeProject(key) {
  terminals.forgetProject(key);
  pinned = pinned.filter(p => projectKey(p) !== key);
  writeJson(PROJECTS_FILE, pinned);
  for (const r of Object.values(rooms)) {
    if (projectKey(r.cwd) !== key) continue;
    delete rooms[r.id];
    emit({ type: 'remove', id: r.id });
  }
  save();
  emitProjects();
}

function openTerminal({ key, mode, provider, cols, rows: lines }) {
  const p = projects().find(x => x.key === key); // solo carpetas que ya están en la oficina
  if (p) terminals.open({ key: p.key, cwd: p.cwd, mode, provider: providers.get(provider) ? provider : providers.DEFAULT, cols, rows: lines });
  else emit({ type: 'term:error', key, text: 'Ese proyecto ya no está en la oficina. Vuelve a añadirlo.' });
}

function sendTask({ key, text, provider, cols, rows: lines, force }) {
  const p = projects().find(x => x.key === key);
  if (p) terminals.task({ key: p.key, cwd: p.cwd, text, provider: providers.get(provider) ? provider : providers.DEFAULT, cols, rows: lines, force: force === true });
  else emit({ type: 'term:error', key, text: 'Ese proyecto ya no está en la oficina. Vuelve a añadirlo.' });
}

// si se perdería trabajo, antes pregunta la página (que repite la orden con force)
function closeTerminal({ key, force }) {
  if (!force && terminals.busyKeys().includes(key)) emit({ type: 'term:confirm', key });
  else terminals.close(key, { keep: true });
}

// la ventana quiere cerrarse; las líneas "host:" son para ella, no para la página
function quit() {
  const busy = terminals.busyKeys(), board = queue.isWorking();
  if (!busy.length && !board) { process.stdout.write('host:quit\n'); return; }
  process.stdout.write('host:asked\n');
  emit({ type: 'quit:confirm', keys: busy, board });
}

function saveOffice(change) {
  const result = appearance.save(change); // si va bien, la página se recarga con la marca nueva
  if (!result.ok) emit({ type: 'office:error', text: result.error });
}

let warning = null; // puede ocurrir antes de que la página esté lista
const HANDLERS = {
  ready: () => {
    artist.cancel(); // la página acaba de cargarse: ya nadie espera ese dibujo
    emit({ type: 'snapshot', rooms, projects: projects() });
    for (const t of terminals.replay()) emit({ type: 'term:opened', ...t });
    terminals.dropQueued(); // la pregunta de qué terminal cerrar se ha perdido al recargar
    for (const t of terminals.heldTasks()) emit({ type: 'term:task:held', ...t });
    queue.publish();
    if (warning) emit(warning);
  },
  quit,
  config: () => emit({ type: 'config', config: appearance.page() }),
  'office:save': saveOffice,
  'logo:draw': artist.draw,
  'logo:cancel': artist.cancel,
  addProject: m => addProject(m.path),
  removeProject: m => removeProject(m.key),
  'term:open': openTerminal,
  'term:task': sendTask,
  'term:task:drop': m => terminals.dropTask(m.key),
  'term:task:cancel': m => terminals.cancelTask(m.key),
  'term:write': m => terminals.write(m.key, m.data),
  'term:resize': m => terminals.resize(m.key, m.cols, m.rows),
  'term:close': closeTerminal,
  'term:show': m => terminals.show(m.key),
  ...queue.handlers
};

function onLine(line) {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (!m || !Object.prototype.hasOwnProperty.call(HANDLERS, m.type)) return;
  try { HANDLERS[m.type](m); } catch (err) { console.error(`Fallo en ${m.type}: ${err.stack}`); }
}
readline.createInterface({ input: process.stdin }).on('line', onLine).on('close', shutdown);

// ---------- eventos de los hooks ----------
function onHookEvent(raw) {
  const ev = queue.adapt(raw);
  if (!ev) return;
  terminals.onEvent(ev);
  showEvent(ev);
}
/** Aplica un evento a su sala y avisa a la página. */
function showEvent(ev) {
  const room = office.apply(ev);
  if (!room) return;
  emit({ type: 'room', room });
  emitProjects();
  save();
}
listen(pipePath({ create: true }), onHookEvent, err => {
  console.error(`Tubería: ${err.message}`);
  warning = { type: 'warning', text: 'La oficina no puede recibir la actividad de los CLI. ¿Hay otra copia abierta?' };
  emit(warning);
});

setInterval(() => {
  terminals.closeIdle();
  const old = office.expire();
  if (!old.length) return;
  for (const id of old) emit({ type: 'remove', id });
  emitProjects();
  save();
}, HOUSEKEEPING_MS);

function shutdown() {
  queue.close();
  terminals.closeAll();
  artist.cancel();
  clearTimeout(saveTimer);
  writeJson(STATE_FILE, office.state);
  setTimeout(() => process.exit(0), EXIT_GRACE_MS);
}
