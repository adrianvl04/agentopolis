// Agentopolis: los CLI de IA que la oficina sabe mostrar y abrir.
'use strict';

const { launch } = require('./common');

const ALL = {
  claude: require('./claude'),
  codex: require('./codex'),
  gemini: require('./gemini')
};
const ids = Object.keys(ALL);

/** @returns {object | null} el proveedor, o null si no existe */
const get = id => (typeof id === 'string' && Object.prototype.hasOwnProperty.call(ALL, id) ? ALL[id] : null);

module.exports = { ids, get, launch, DEFAULT: 'claude' };
