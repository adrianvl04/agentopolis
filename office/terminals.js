// Agentopolis: terminales ocultas donde corre Claude Code, una por proyecto.
'use strict';

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { isTaskNotification } = require('./state');

const MAX_ACTIVE = 2;
const IDLE_MS = 15 * 60 * 1000;
const SUBMIT_GRACE_MS = 5000; // lo que puede tardar en llegar el aviso de que Claude ha recibido el mensaje
const FLUSH_MS = 16;
const REPLAY_CHARS = 200 * 1024; // lo que se vuelve a pintar si la ventana se recarga
const DEFAULT_COLS = 100;
const DEFAULT_ROWS = 28;
const BUSY = new Set(['pensando', 'trabajando', 'repartiendo', 'revisando']);
const UUID = /^[0-9a-f-]{36}$/i;
const IDE_DIRS = ['.antigravity-ide', '.antigravity', '.vscode', '.cursor'];
const BIN = process.platform === 'win32' ? 'claude.exe' : 'claude';

const versionOf = file => (file.match(/claude-code-(\d+)\.(\d+)\.(\d+)/) || [0, 0, 0, 0]).slice(1).map(Number);
function newestFirst(a, b) {
  const x = versionOf(a), y = versionOf(b);
  return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
}

function extensionBinaries(home, ide) {
  const root = path.join(home, ide, 'extensions');
  let dirs = [];
  try { dirs = fs.readdirSync(root); } catch { /* ese IDE no está instalado */ }
  return dirs.filter(d => d.startsWith('anthropic.claude-code-')).map(d => path.join(root, d, 'resources', 'native-binary', BIN));
}

// el claude.exe más reciente de las extensiones del IDE; si no hay, el del PATH
function findClaude(home, env = process.env) {
  const found = IDE_DIRS.flatMap(ide => extensionBinaries(home, ide)).filter(f => fs.existsSync(f)).sort(newestFirst);
  if (found[0]) return found[0];
  const dirs = [path.join(home, '.local', 'bin'), ...String(env.PATH || env.Path || '').split(path.delimiter)];
  return dirs.filter(Boolean).map(d => path.join(d, BIN)).find(f => fs.existsSync(f)) || null;
}

// sin las variables de otra sesión de Claude: si la app se abre desde una, se creería hija suya
const INHERITED = /^(CLAUDECODE$|CLAUDE_CODE_(?!GIT_BASH_PATH|USE_)|CLAUDE_AGENT_|CLAUDE_PID$|CLAUDE_EFFORT$|AI_AGENT$)/i;
function cleanEnv(env, id) {
  const own = Object.entries(env).filter(([k]) => !INHERITED.test(k));
  return {
    ...Object.fromEntries(own), TERM: 'xterm-256color', COLORTERM: 'truecolor', AGENTOPOLIS_TERM: id,
    // la versión la pone la extensión del IDE; si no, Claude se instala otra copia de 300 MB por su cuenta
    DISABLE_AUTOUPDATER: '1'
  };
}

// ¿queda texto escrito sin enviar? Se ignoran las secuencias de control que manda la propia terminal.
function nextDraft(draft, data) {
  if (data.startsWith('\x1b[200~')) return true; // texto pegado
  if (data.startsWith('\x1b')) return draft;
  if (data.endsWith('\r')) return false;
  return /[^\x00-\x1f\x7f]/.test(data) ? true : draft;
}

// cerrar ahora perdería algo: trabajo en marcha, un proceso en segundo plano, texto a medio escribir
// o un mensaje recién enviado del que aún no ha llegado el aviso
function isBusy(term, room, now = Date.now()) {
  if (term.draft || term.background || now - term.submittedAt < SUBMIT_GRACE_MS) return true;
  if (!room) return false;
  return BUSY.has(room.iris.status) || Object.values(room.agents).some(a => a.status === 'trabajando');
}

// se puede cerrar sin preguntar; si no se sabe qué sesión es, mejor no tocarla
const isIdle = (term, room) => !!term.sessionId && !!room && !isBusy(term, room);

const size = (n, fallback) => (Number.isInteger(n) && n > 1 && n < 1000 ? n : fallback);

// mode: 'new' | 'pick' (lista de conversaciones) | 'resume' (la que se cerró por ahorro)
function argsFor(mode, saved) {
  if (mode === 'pick') return ['--resume'];
  if (mode === 'resume' && saved && UUID.test(saved)) return ['--resume', saved];
  return [];
}

function createTerminals({ spawn, claudePath, env, emit, getRoom, onChange }) {
  const terms = new Map(); // clave de proyecto -> terminal
  const resumable = new Map(); // clave -> última sesión cerrada, para seguir con ella
  let visible = null;

  function flush(t) {
    clearTimeout(t.timer);
    t.timer = null;
    const data = t.pending;
    t.pending = '';
    if (data) emit({ type: 'term:data', key: t.key, id: t.id, data });
  }

  function onData(t, data) {
    t.lastActive = Date.now();
    t.pending += data;
    t.replay = (t.replay + data).slice(-REPLAY_CHARS);
    if (!t.timer) t.timer = setTimeout(() => flush(t), FLUSH_MS);
  }

  function forget(t, saved) {
    flush(t);
    terms.delete(t.key);
    emit({ type: 'term:closed', key: t.key, id: t.id, saved });
    onChange();
  }

  function close(key, { keep = false } = {}) {
    const t = terms.get(key);
    if (!t) return;
    const saved = keep && t.used && !!t.sessionId; // una conversación vacía no se puede reanudar
    if (saved) resumable.set(key, t.sessionId);
    forget(t, saved);
    try { t.pty.kill(); } catch { /* ya había terminado */ }
  }

  const busy = t => isBusy(t, getRoom(t.sessionId));

  const idleOther = key => [...terms.values()]
    .filter(t => t.key !== key && isIdle(t, getRoom(t.sessionId)))
    .sort((a, b) => a.lastActive - b.lastActive)[0];

  // deja sitio cerrando la que esté en reposo; si todas están ocupadas, decide el usuario
  function makeRoom(key, mode) {
    if (terms.size < MAX_ACTIVE) return true;
    const idle = idleOther(key);
    if (idle) close(idle.key, { keep: true });
    else emit({ type: 'term:limit', key, mode, running: [...terms.values()].map(t => ({ key: t.key, busy: busy(t) })) });
    return !!idle;
  }

  function open({ key, cwd, mode = 'new', cols, rows }) {
    const already = terms.get(key);
    if (already) { emit({ type: 'term:opened', key, id: already.id, data: already.replay }); return; }
    const fail = text => emit({ type: 'term:error', key, text });
    const exe = claudePath();
    if (!exe) { fail('No encuentro Claude Code. Instala la extensión en el IDE y vuelve a intentarlo.'); return; }
    if (!fs.existsSync(cwd)) { fail(`La carpeta ya no existe: ${cwd}`); return; }
    if (!makeRoom(key, mode)) return;

    const id = randomUUID();
    let pty;
    try {
      pty = spawn(exe, argsFor(mode, resumable.get(key)), {
        name: 'xterm-256color', cwd, env: cleanEnv(env, id), cols: size(cols, DEFAULT_COLS), rows: size(rows, DEFAULT_ROWS)
      });
    } catch (err) { fail(`No se pudo abrir Claude Code: ${err.message}`); return; }
    resumable.delete(key);
    const t = { id, key, pty, sessionId: null, used: mode !== 'new', draft: false, background: false, submittedAt: 0, lastActive: Date.now(), pending: '', replay: '', timer: null };
    terms.set(key, t);
    emit({ type: 'term:opened', key, id });
    pty.onData(d => onData(t, d));
    pty.onExit(() => { if (terms.get(key) === t) forget(t, false); });
    onChange();
  }

  function write(key, data) {
    const t = terms.get(key);
    if (!t || typeof data !== 'string') return;
    t.draft = nextDraft(t.draft, data);
    t.lastActive = Date.now();
    if (data.endsWith('\r') && !data.startsWith('\x1b')) t.submittedAt = t.lastActive;
    t.pty.write(data);
  }

  function resize(key, cols, rows) {
    const t = terms.get(key);
    if (!t) return;
    try { t.pty.resize(size(cols, DEFAULT_COLS), size(rows, DEFAULT_ROWS)); } catch { /* se estaba cerrando */ }
  }

  // enlaza la terminal con su sesión a partir de los eventos de los hooks
  function onEvent(ev) {
    const t = ev.term && [...terms.values()].find(x => x.id === ev.term);
    if (!t || ev.hook_event_name === 'SessionEnd') return;
    t.sessionId = ev.session_id;
    if (ev.hook_event_name === 'SessionStart' && ev.source === 'clear') t.used = false; // empieza otra vacía
    if (ev.hook_event_name === 'SessionStart' && ev.source === 'resume') t.used = true; // elegida con /resume
    // el borrador no se toca: al llegar este aviso puede haber ya otro texto a medias
    if (ev.hook_event_name === 'UserPromptSubmit' && !isTaskNotification(ev.prompt)) { t.submittedAt = 0; t.used = true; }
    const isShell = ev.tool_name === 'Bash' || ev.tool_name === 'PowerShell';
    if (isShell && ev.tool_input && ev.tool_input.run_in_background) t.background = true;
    // al acabar cada turno Claude dice si queda algo en marcha (sobrevive a /clear y a /resume)
    if (ev.hook_event_name === 'Stop' && typeof ev.background === 'boolean') t.background = ev.background;
  }

  function closeIdle(now = Date.now()) {
    for (const t of [...terms.values()]) {
      const expired = t.key !== visible && now - t.lastActive > IDLE_MS;
      if (expired && isIdle(t, getRoom(t.sessionId))) close(t.key, { keep: true });
    }
  }

  return {
    open, close, write, resize, onEvent, closeIdle,
    busyKeys: () => [...terms.values()].filter(busy).map(t => t.key),
    forgetProject: key => { close(key); resumable.delete(key); },
    show: key => { visible = key; },
    status: key => ({ open: terms.has(key), resumable: resumable.has(key) }),
    replay: () => [...terms.values()].map(t => ({ key: t.key, id: t.id, data: t.replay })),
    closeAll: () => { for (const key of [...terms.keys()]) close(key); }
  };
}

module.exports = { findClaude, cleanEnv, nextDraft, isBusy, isIdle, createTerminals, MAX_ACTIVE, IDLE_MS, SUBMIT_GRACE_MS };
