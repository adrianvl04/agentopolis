// Agentopolis: terminales ocultas donde corre Claude Code, Codex o Gemini, una por proyecto.
'use strict';

const fs = require('fs');
const { randomUUID } = require('crypto');
const { isTaskNotification } = require('./state');
const providers = require('./providers');
const { findClaude } = require('./providers/claude');

const MAX_ACTIVE = 2;
const IDLE_MS = 15 * 60 * 1000;
const SUBMIT_GRACE_MS = 5000; // lo que puede tardar en llegar el aviso de que Claude ha recibido el mensaje
const FLUSH_MS = 16;
const REPLAY_CHARS = 200 * 1024; // lo que se vuelve a pintar si la ventana se recarga
const DEFAULT_COLS = 100;
const DEFAULT_ROWS = 28;
const BUSY = new Set(['pensando', 'trabajando', 'repartiendo', 'revisando']);
// sin las variables de otra sesión de Claude: si la app se abre desde una, se creería hija suya
const INHERITED = /^(CLAUDECODE$|CLAUDE_CODE_(?!GIT_BASH_PATH|USE_)|CLAUDE_AGENT_|CLAUDE_PID$|CLAUDE_EFFORT$|AI_AGENT$)/i;
// extra: variables propias del CLI (p. ej. DISABLE_AUTOUPDATER para Claude Code)
function cleanEnv(env, id, extra = {}) {
  const own = Object.entries(env).filter(([k]) => !INHERITED.test(k));
  return { ...Object.fromEntries(own), TERM: 'xterm-256color', COLORTERM: 'truecolor', AGENTOPOLIS_TERM: id, ...extra };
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

// binaryFor(id): ruta del ejecutable de ese CLI, o null si no está instalado
function createTerminals({ spawn, binaryFor, env, emit, getRoom, onChange }) {
  const terms = new Map(); // clave de proyecto -> terminal
  const resumable = new Map(); // clave -> { provider, sessionId } de la última cerrada, para seguir con ella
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
    if (saved) resumable.set(key, { provider: t.provider, sessionId: t.sessionId });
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

  // mode: 'new' | 'pick' (lista de conversaciones) | 'resume' (la que se cerró por ahorro, con su CLI)
  function open({ key, cwd, mode = 'new', provider: wanted, cols, rows }) {
    const already = terms.get(key);
    if (already) { emit({ type: 'term:opened', key, id: already.id, provider: already.provider, data: already.replay }); return; }
    const fail = text => emit({ type: 'term:error', key, text });
    const saved = mode === 'resume' ? resumable.get(key) : null;
    const p = providers.get(saved ? saved.provider : wanted) || providers.get(providers.DEFAULT);
    const exe = binaryFor(p.id);
    if (!exe) { fail(p.missing); return; }
    if (!fs.existsSync(cwd)) { fail(`La carpeta ya no existe: ${cwd}`); return; }
    if (!makeRoom(key, mode)) return;

    const id = randomUUID();
    let pty;
    try {
      const cmd = providers.launch(exe, p.argsFor(mode, saved && saved.sessionId), env);
      pty = spawn(cmd.file, cmd.args, {
        name: 'xterm-256color', cwd, env: cleanEnv(env, id, p.env), cols: size(cols, DEFAULT_COLS), rows: size(rows, DEFAULT_ROWS)
      });
    } catch (err) { fail(`No se pudo abrir ${p.label}: ${err.message}`); return; }
    resumable.delete(key);
    const t = { id, key, pty, provider: p.id, sessionId: null, used: mode !== 'new', draft: false, background: false, submittedAt: 0, lastActive: Date.now(), pending: '', replay: '', timer: null };
    terms.set(key, t);
    emit({ type: 'term:opened', key, id, provider: p.id });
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
    status: key => {
      const t = terms.get(key), saved = resumable.get(key);
      return { open: !!t, resumable: !!saved, provider: t ? t.provider : saved ? saved.provider : null };
    },
    replay: () => [...terms.values()].map(t => ({ key: t.key, id: t.id, provider: t.provider, data: t.replay })),
    closeAll: () => { for (const key of [...terms.keys()]) close(key); }
  };
}

module.exports = { findClaude, cleanEnv, nextDraft, isBusy, isIdle, createTerminals, MAX_ACTIVE, IDLE_MS, SUBMIT_GRACE_MS };
