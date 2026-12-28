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
const TASK_WAIT_MS = 20 * 1000; // lo que se espera a que un CLI recién abierto diga que está listo
const TASK_READY_MS = 1200; // y lo que tarda después en pintar su cuadro de texto
const TASK_ENTER_MS = 300; // entre pegar el texto y pulsar Intro
const TASK_CHARS = 8000;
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
// Las flechas y el tabulador pueden traer un mensaje anterior o una sugerencia; con «\» delante, Intro solo salta de línea.
function nextDraft(draft, data, before = '') {
  if (/^\x1b[[O][AB]$/.test(data) || data === '\t') return true;
  if (data === '\r' && before === '\\') return true;
  if (data.startsWith('\x1b[200~')) return true; // texto pegado
  if (data.startsWith('\x1b')) return draft;
  if (data.endsWith('\r')) return false;
  return /[^\x00-\x1f\x7f]/.test(data) ? true : draft;
}

// texto de una tarea, sin caracteres de control: nada de lo que escriba el usuario puede acabar siendo una tecla
const cleanTask = text => (typeof text === 'string' ? text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').trim().slice(0, TASK_CHARS) : '');
// teclas sueltas con las que se contesta a un permiso o a una pregunta
const ANSWER_KEY = /^(\r|\x1b|[1-9yn])$/i;

const isWorking = room => !!room && (BUSY.has(room.iris.status) || Object.values(room.agents).some(a => a.status === 'trabajando'));

// cerrar ahora perdería algo: trabajo en marcha, un proceso en segundo plano, texto a medio escribir
// o un mensaje recién enviado del que aún no ha llegado el aviso
function isBusy(term, room, now = Date.now()) {
  if (term.draft || term.background || now - term.submittedAt < SUBMIT_GRACE_MS) return true;
  return isWorking(room);
}

// se puede cerrar sin preguntar; si no se sabe qué sesión es, mejor no tocarla
const isIdle = (term, room) => !!term.sessionId && !!room && !isBusy(term, room);

const size = (n, fallback) => (Number.isInteger(n) && n > 1 && n < 1000 ? n : fallback);

// binaryFor(id): ruta del ejecutable de ese CLI, o null si no está instalado
// roomsOf(term): salas de todas las sesiones lanzadas desde esa terminal; un CLI puede abrir otro dentro
// onAnswer(id): el usuario ha pulsado una tecla que contesta a lo que esa sesión le preguntaba
function createTerminals({ spawn, binaryFor, env, emit, getRoom, roomsOf = () => [], onChange, onAnswer = () => {} }) {
  const terms = new Map(); // clave de proyecto -> terminal
  const resumable = new Map(); // clave -> { provider, sessionId } de la última cerrada, para seguir con ella
  const queued = new Map(); // clave -> tarea que espera a que haya sitio para abrir su terminal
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
    // ¿distingue ahora mismo lo pegado de lo tecleado? El aviso puede llegar partido en dos trozos
    for (const [, modes, set] of (t.tail + data).matchAll(/\x1b\[\?([\d;]+)([hl])/g)) if (modes.split(';').includes('2004')) t.pastes = set === 'h';
    t.tail = data.slice(-12);
    t.pending += data;
    t.replay = (t.replay + data).slice(-REPLAY_CHARS);
    if (!t.timer) t.timer = setTimeout(() => flush(t), FLUSH_MS);
  }

  function forget(t, saved) {
    flush(t);
    terms.delete(t.key);
    if (t.task) hold(t.key, takeTask(t), 'cerrada');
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

  const allRooms = t => [getRoom(t.sessionId), ...roomsOf(t.id)].filter(Boolean);
  const working = t => allRooms(t).some(isWorking);
  const busy = t => isBusy(t, getRoom(t.sessionId)) || working(t);
  const idle = t => isIdle(t, getRoom(t.sessionId)) && !working(t);

  const idleOther = key => [...terms.values()]
    .filter(t => t.key !== key && idle(t))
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
    const fail = text => { emit({ type: 'term:error', key, text }); return 'fallo'; };
    const saved = mode === 'resume' ? resumable.get(key) : null;
    const p = providers.get(saved ? saved.provider : wanted) || providers.get(providers.DEFAULT);
    const exe = binaryFor(p.id);
    if (!exe) return fail(p.missing);
    if (!fs.existsSync(cwd)) return fail(`La carpeta ya no existe: ${cwd}`);
    if (!makeRoom(key, mode)) return;

    const id = randomUUID();
    let pty;
    try {
      const cmd = providers.launch(exe, p.argsFor(mode, saved && saved.sessionId), env);
      pty = spawn(cmd.file, cmd.args, {
        name: 'xterm-256color', cwd, env: cleanEnv(env, id, p.env), cols: size(cols, DEFAULT_COLS), rows: size(rows, DEFAULT_ROWS)
      });
    } catch (err) { return fail(`No se pudo abrir ${p.label}: ${err.message}`); }
    resumable.delete(key);
    const t = { id, key, pty, provider: p.id, sessionId: null, used: mode !== 'new', draft: false, background: false, submittedAt: 0, lastActive: Date.now(), unsure: false, ended: false, pastes: false, tail: '', lastKey: '', task: null, taskTimer: null, pending: '', replay: '', timer: null };
    terms.set(key, t);
    emit({ type: 'term:opened', key, id, provider: p.id });
    if (queued.has(key)) startTask(t, mode);
    pty.onData(d => onData(t, d));
    pty.onExit(() => { if (terms.get(key) === t) forget(t, false); });
    onChange();
  }

  function write(key, data) {
    const t = terms.get(key);
    if (!t || typeof data !== 'string') return;
    const answer = ANSWER_KEY.test(data) && isWaiting(t);
    const moving = isWaiting(t) && /^(\x1b[[O][AB]|\t)$/.test(data); // se mueve por las opciones de la pregunta: no escribe nada
    if (!answer && !moving) t.draft = nextDraft(t.draft, data, t.lastKey);
    const newLine = data === '\r' && t.lastKey === '\\';
    t.lastKey = data.slice(-1);
    t.lastActive = Date.now();
    if (data.endsWith('\r') && !data.startsWith('\x1b') && !newLine) { t.submittedAt = t.lastActive; t.unsure = true; }
    t.pty.write(data);
    if (answer) { t.unsure = true; onAnswer(t.sessionId); }
  }

  // ---------- tareas escritas en la oficina ----------
  // El Intro contesta a lo que haya en pantalla, y el aviso de un permiso llega cuando ya se ve. Por eso la oficina
  // solo lo pulsa con la conversación en reposo, cuando nadie puede pedir nada. En los demás casos lo pulsa el usuario.
  const isWaiting = t => allRooms(t).some(room => (room.waiting || []).length > 0);
  /** Por qué no se puede enviar ahora mismo, o null. */
  const obstacle = t => (isWaiting(t) ? 'permiso' : t.draft ? 'borrador' : !t.sessionId || t.unsure ? 'sin-aviso' : working(t) ? 'en-cola' : !t.pastes ? 'sin-cuadro' : null);
  const hold = (key, text, reason) => emit({ type: 'term:task:held', key, text, reason });
  function takeTask(t) {
    const text = t.task;
    clearTimeout(t.taskTimer);
    t.task = t.taskTimer = null;
    return text;
  }

  function paste(t, text) {
    t.draft = true;
    t.lastActive = Date.now();
    t.pty.write(`\x1b[200~${text.replace(/\n/g, '\r')}\x1b[201~`);
  }
  function submit(t, text) {
    paste(t, text);
    setTimeout(() => {
      if (terms.get(t.key) !== t) return;
      if (isWaiting(t) || working(t)) { emit({ type: 'term:task:held', key: t.key, text: '', reason: 'pegado' }); return; } // algo ha empezado justo ahora
      write(t.key, '\r');
      emit({ type: 'term:task:sent', key: t.key });
    }, TASK_ENTER_MS);
  }

  // una terminal recién abierta: la tarea espera a que el CLI avise de que ha empezado la sesión
  function startTask(t, mode) {
    t.task = queued.get(t.key);
    queued.delete(t.key);
    if (mode !== 'new') { hold(t.key, takeTask(t), 'sin-aviso'); return; } // está eligiendo una conversación
    t.taskTimer = setTimeout(() => hold(t.key, takeTask(t), 'sin-aviso'), TASK_WAIT_MS);
  }
  // la sesión acaba de empezar o Iris ha terminado: si de verdad está en reposo, sale; si no, sigue en cola
  function onReady(t) {
    clearTimeout(t.taskTimer);
    t.taskTimer = setTimeout(() => {
      const reason = obstacle(t);
      if (reason === 'en-cola') { hold(t.key, t.task, reason); return; }
      const text = takeTask(t);
      if (reason) hold(t.key, text, reason); else submit(t, text);
    }, TASK_READY_MS);
  }

  /**
   * Manda una tarea a la conversación del proyecto y, si no hay ninguna, la abre. Si Iris trabaja, espera a que acabe.
   * force: el usuario ha mirado la terminal y quiere el texto allí. Se pega sin pulsar Intro.
   */
  function task({ key, cwd, text: raw, provider, cols, rows, force = false }) {
    const text = cleanTask(raw), t = terms.get(key);
    if (!text) return;
    if (t) {
      if (t.task && !t.sessionId) { hold(key, text, 'abriendo'); return; }
      const reason = t.task ? 'en-cola' : obstacle(t);
      if (force && reason !== 'permiso' && !isWaiting(t)) {
        if (!t.pastes) { hold(key, text, 'sin-cuadro'); return; }
        paste(t, text);
        emit({ type: 'term:task:pasted', key });
      } else if (reason === 'en-cola') {
        const all = [t.task, text].filter(Boolean).join('\n\n');
        if (all.length > TASK_CHARS) { hold(key, text, 'llena'); return; } // mejor esperar que cortarla
        t.task = all;
        hold(key, all, reason);
      } else if (reason) hold(key, text, reason);
      else submit(t, text);
      return;
    }
    queued.set(key, text);
    // sin sitio, la tarea espera a que el usuario decida qué terminal cierra
    if (open({ key, cwd, mode: 'new', provider, cols, rows }) === 'fallo') dropTask(key);
  }
  /** Al final no se abre la terminal: el texto vuelve a la página. */
  function dropTask(key) {
    if (!queued.has(key)) return;
    const text = queued.get(key);
    queued.delete(key);
    hold(key, text, 'sin-abrir');
  }

  /** El usuario descarta la tarea que esperaba a que Iris terminase. */
  function cancelTask(key) {
    const t = terms.get(key);
    if (t && t.sessionId) takeTask(t);
  }

  function resize(key, cols, rows) {
    const t = terms.get(key);
    if (!t) return;
    try { t.pty.resize(size(cols, DEFAULT_COLS), size(rows, DEFAULT_ROWS)); } catch { /* se estaba cerrando */ }
  }

  /** ¿Es de la conversación de la terminal, y no de otro CLI que ha abierto el agente dentro? */
  function isOwn(t, ev) {
    if (!t.sessionId || t.ended || ev.session_id === t.sessionId) return true;
    const opens = ev.hook_event_name === 'SessionStart';
    if (opens && (ev.source === 'clear' || ev.source === 'resume')) return true;
    return (opens || ev.hook_event_name === 'UserPromptSubmit') && !isWorking(getRoom(t.sessionId));
  }

  // enlaza la terminal con su sesión a partir de los eventos de los hooks
  function onEvent(ev) {
    const t = ev.term && [...terms.values()].find(x => x.id === ev.term);
    if (!t) return;
    if (ev.hook_event_name === 'SessionEnd') { if (ev.session_id === t.sessionId) t.ended = true; return; }
    if (!isOwn(t, ev)) return;
    t.sessionId = ev.session_id;
    t.ended = false;
    if (!ev.agent_id && ev.hook_event_name !== 'PermissionRequest') t.unsure = false; // la conversación ha seguido
    if (t.task && (ev.hook_event_name === 'SessionStart' || ev.hook_event_name === 'Stop')) onReady(t);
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
      if (expired && idle(t)) close(t.key, { keep: true });
    }
  }

  return {
    open, close, write, resize, task, dropTask, cancelTask, dropQueued: () => { for (const key of [...queued.keys()]) dropTask(key); }, onEvent, closeIdle,
    busyKeys: () => [...terms.values()].filter(busy).map(t => t.key),
    forgetProject: key => { queued.delete(key); close(key); resumable.delete(key); },
    show: key => { visible = key; },
    status: key => {
      const t = terms.get(key), saved = resumable.get(key);
      return { open: !!t, resumable: !!saved, provider: t ? t.provider : saved ? saved.provider : null };
    },
    heldTasks: () => [...terms.values()].filter(t => t.task && t.sessionId).map(t => ({ key: t.key, text: t.task, reason: 'en-cola' })),
    replay: () => [...terms.values()].map(t => ({ key: t.key, id: t.id, provider: t.provider, data: t.replay })),
    closeAll: () => { for (const key of [...terms.keys()]) close(key); }
  };
}

module.exports = { TASK_WAIT_MS, TASK_READY_MS, TASK_ENTER_MS, cleanTask, findClaude, cleanEnv, nextDraft, isBusy, isIdle, createTerminals, MAX_ACTIVE, IDLE_MS, SUBMIT_GRACE_MS };
