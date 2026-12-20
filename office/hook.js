#!/usr/bin/env node
// Agentopolis: puente entre los hooks de Claude Code y la aplicación.
// Lee el JSON del hook por stdin, lo reduce y lo envía por una tubería local.
// Nunca bloquea ni falla: si la aplicación está cerrada, sale en silencio con código 0.
'use strict';

const net = require('net');
const { pipePath } = require('./paths');

const SEND_TIMEOUT_MS = 500;

function done() { process.exit(0); }

function readStdin() {
  return new Promise(resolve => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', c => { data += c; });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(data));
  });
}

// Si la aplicación está cerrada no hay tubería: se sale sin hacer nada.
function send(line) {
  const pipe = pipePath();
  if (!pipe) return Promise.resolve();
  return new Promise(resolve => {
    const socket = net.connect(pipe);
    socket.setTimeout(SEND_TIMEOUT_MS, () => { socket.destroy(); resolve(); });
    socket.on('error', resolve);
    socket.on('close', resolve);
    socket.on('connect', () => socket.end(line));
    socket.resume();
  });
}

function slim(ev) {
  const input = ev.tool_input || {};
  const out = {
    hook_event_name: ev.hook_event_name,
    session_id: ev.session_id,
    cwd: ev.cwd,
    tool_name: ev.tool_name,
    tool_use_id: ev.tool_use_id,
    agent_id: ev.agent_id,
    agent_type: ev.agent_type,
    source: ev.source,
    term: process.env.AGENTOPOLIS_TERM
  };
  if (ev.tool_name === 'Agent' || ev.tool_name === 'Task') {
    out.tool_input = {
      subagent_type: input.subagent_type,
      description: input.description,
      prompt: typeof input.prompt === 'string' ? input.prompt.slice(0, 400) : undefined,
      run_in_background: input.run_in_background
    };
  }
  // un proceso en segundo plano impide cerrar esa terminal por ahorro
  if (input.run_in_background && !out.tool_input) out.tool_input = { run_in_background: true };
  if ((ev.tool_name === 'Agent' || ev.tool_name === 'Task') && ev.hook_event_name === 'PostToolUse') {
    const txt = JSON.stringify(ev.tool_response || '').slice(0, 4000);
    out.async_launched = /async agent launched|working in the background|run_in_background/i.test(txt);
    const m = txt.match(/agentId[\\"':\s]+([a-z0-9]{8,})/i);
    if (m) out.launched_agent_id = m[1];
  }
  if (ev.hook_event_name === 'Stop' && Array.isArray(ev.background_tasks)) out.background = ev.background_tasks.length > 0;
  if (ev.hook_event_name === 'UserPromptSubmit' && typeof ev.prompt === 'string') out.prompt = ev.prompt.slice(0, 400);
  return out;
}

async function main() {
  setTimeout(done, 4000).unref(); // red de seguridad
  try {
    const raw = await readStdin();
    let ev; try { ev = JSON.parse(raw); } catch { return done(); }
    await send(JSON.stringify(slim(ev)));
  } catch { /* nunca molestar a Claude */ }
  done();
}

if (require.main === module) main();
module.exports = { slim };
