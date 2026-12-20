// Agentopolis: carpeta de datos y nombre de la tubería, comunes a la aplicación y a los hooks.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

// datos del usuario fuera del plugin (el plugin se reemplaza al actualizar)
const DATA = process.env.AGENTOPOLIS_HOME || path.join(os.homedir(), '.claude', 'agentopolis');
const TOKEN_FILE = path.join(DATA, 'pipe-token');
const TOKEN = /^[0-9a-f]{32}$/;

function readToken() {
  try {
    const token = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
    return TOKEN.test(token) ? token : null;
  } catch { return null; }
}

/**
 * Ruta de la tubería. El nombre es aleatorio y se guarda en el perfil del usuario: con uno fácil de
 * adivinar, otro usuario del PC podría crearla antes y leer lo que mandan los hooks.
 * @param {{ create?: boolean }} [options] create: lo crea si no existe (solo la aplicación)
 * @returns {string | null} null si la aplicación no se ha abierto nunca
 */
function pipePath({ create = false } = {}) {
  let name = process.env.AGENTOPOLIS_PIPE || readToken();
  if (!name && create) {
    name = crypto.randomBytes(16).toString('hex');
    fs.writeFileSync(TOKEN_FILE, name, { mode: 0o600 });
  }
  if (!name) return null;
  return process.platform === 'win32' ? `\\\\.\\pipe\\agentopolis-${name}` : path.join(os.tmpdir(), `agentopolis-${name}.sock`);
}

module.exports = { DATA, pipePath };
