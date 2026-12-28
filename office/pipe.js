// Agentopolis: tubería local por la que los hooks de Claude Code, Codex o Gemini mandan sus eventos.
// Solo admite eventos visuales: desde aquí no se puede abrir una terminal ni escribir en ella.
'use strict';

const net = require('net');
const providers = require('./providers');
const { RESULT_CHARS } = require('./providers/common');

const MAX_BYTES = 512 * 1024;
const IDLE_MS = 5000;
const EVENTS = new Set(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest',
  'SubagentStart', 'SubagentStop', 'Stop', 'SessionEnd']);
const TEXT_FIELDS = ['cwd', 'tool_name', 'tool_use_id', 'agent_id', 'agent_type', 'prompt', 'term', 'launched_agent_id', 'source', 'result'];
const TEXT_CHARS = 4000; // los hooks ya recortan; esto es por si llega otra cosa
const SAFE_ID = /^[\w-]{1,128}$/;
// solo carpetas locales: abrir una ruta de red mandaría las credenciales de Windows a otro equipo
const LOCAL_DIR = process.platform === 'win32' ? /^[a-z]:[\\/]/i : /^\//;
const isLocalDir = dir => typeof dir === 'string' && LOCAL_DIR.test(dir);
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
const okId = v => typeof v === 'string' && SAFE_ID.test(v) && !RESERVED.has(v);

// devuelve una copia con solo los campos conocidos, o null si no es un evento válido
function parseEvent(line) {
  let raw; try { raw = JSON.parse(line); } catch { return null; }
  if (!raw || typeof raw !== 'object' || !EVENTS.has(raw.hook_event_name) || !okId(raw.session_id)) return null;
  for (const k of ['tool_use_id', 'agent_id', 'launched_agent_id']) if (raw[k] !== undefined && raw[k] !== null && !okId(raw[k])) return null;
  const ev = { hook_event_name: raw.hook_event_name, session_id: raw.session_id };
  for (const k of TEXT_FIELDS) if (typeof raw[k] === 'string') ev[k] = raw[k].slice(0, TEXT_CHARS);
  if (ev.result) ev.result = ev.result.slice(0, RESULT_CHARS);
  if (ev.cwd && !isLocalDir(ev.cwd)) delete ev.cwd;
  if (providers.get(raw.provider)) ev.provider = raw.provider;
  if (raw.async_launched === true) ev.async_launched = true;
  if (typeof raw.background === 'boolean') ev.background = raw.background;
  if (raw.tool_input && typeof raw.tool_input === 'object') {
    const i = raw.tool_input;
    ev.tool_input = { run_in_background: i.run_in_background === true };
    for (const k of ['subagent_type', 'description', 'prompt']) if (typeof i[k] === 'string') ev.tool_input[k] = i[k].slice(0, TEXT_CHARS);
  }
  return ev;
}

function listen(pipe, onEvent, onError) {
  const server = net.createServer({ allowHalfOpen: true }, socket => {
    let body = '';
    socket.setEncoding('utf8');
    socket.setTimeout(IDLE_MS, () => socket.destroy());
    socket.on('error', () => socket.destroy());
    socket.on('data', c => {
      body += c;
      if (body.length > MAX_BYTES) socket.destroy();
    });
    socket.on('end', () => {
      socket.end();
      const ev = parseEvent(body);
      if (ev) onEvent(ev);
    });
  });
  server.on('error', onError);
  server.listen(pipe);
  return server;
}

module.exports = { parseEvent, listen, isLocalDir };
