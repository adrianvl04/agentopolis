#!/usr/bin/env node
// Agentopolis: puente entre los hooks de Claude Code, Codex o Gemini y la aplicación.
// Lee el JSON del hook por stdin, lo reduce y lo envía por una tubería local.
// Nunca bloquea ni falla: si la aplicación está cerrada, sale en silencio con código 0.
'use strict';

const fs = require('fs');
const net = require('net');
const { pipePath } = require('./paths');
const providers = require('./providers');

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

// el CLI que llama: --provider=codex | gemini (sin argumento, Claude Code)
function providerFrom(argv) {
  const arg = argv.find(a => a.startsWith('--provider='));
  return providers.get(arg ? arg.slice('--provider='.length) : providers.DEFAULT);
}

/** Reduce el evento de un hook de Claude Code (el formato de la oficina). */
const slim = ev => providers.get('claude').normalize(ev);

async function main() {
  setTimeout(done, 4000).unref(); // red de seguridad
  const provider = providerFrom(process.argv.slice(2));
  // Gemini lee la salida como JSON: se escribe antes de nada para no retrasarlo
  if (provider && provider.stdout) { try { fs.writeSync(1, provider.stdout); } catch { /* sin salida */ } }
  try {
    const raw = await readStdin();
    let ev; try { ev = JSON.parse(raw); } catch { return done(); }
    const out = provider && ev && typeof ev === 'object' ? provider.normalize(ev) : null;
    if (out) await send(JSON.stringify({ ...out, provider: provider.id }));
  } catch { /* nunca molestar al CLI */ }
  done();
}

if (require.main === module) main();
module.exports = { slim, providerFrom };
