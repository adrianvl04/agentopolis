// Agentopolis: Claude Code. Sus hooks ya usan el formato de la oficina.
'use strict';

const fs = require('fs');
const path = require('path');
const { slimEvent, findIn, pathDirs, resumeArgs, IS_WIN } = require('./common');

const BIN = IS_WIN ? 'claude.exe' : 'claude';
const IDE_DIRS = ['.antigravity-ide', '.antigravity', '.vscode', '.cursor'];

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
  return findIn([path.join(home, '.local', 'bin'), ...pathDirs(env)], [BIN]);
}

const agentInput = input => ({
  subagent_type: input.subagent_type,
  description: input.description,
  prompt: input.prompt,
  run_in_background: input.run_in_background
});
const launchedId = txt => (txt.match(/agentId[\\"':\s]+([a-z0-9]{8,})/i) || [])[1];

module.exports = {
  id: 'claude',
  label: 'Claude Code',
  missing: 'No encuentro Claude Code. Instala la extensión en el IDE y vuelve a intentarlo.',
  // la versión la pone la extensión del IDE; si no, Claude se instala otra copia de 300 MB por su cuenta
  env: { DISABLE_AUTOUPDATER: '1' },
  normalize: ev => slimEvent(ev, { agentInput, launchedId }),
  findBinary: findClaude,
  argsFor: resumeArgs(['--resume'], id => ['--resume', id]),
  findClaude
};
