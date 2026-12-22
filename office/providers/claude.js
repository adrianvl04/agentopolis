// Agentopolis: Claude Code. Sus hooks ya usan el formato de la oficina.
'use strict';

const fs = require('fs');
const path = require('path');
const { slimEvent, findIn, pathDirs, resumeArgs, jsonLines, IS_WIN } = require('./common');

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

// ---------- sin ventana, para el tablón ----------
// Nada que salga del equipo: ni remotos de git, ni GitHub, ni publicar, ni dejar otros agentes programados.
const SHELL_DENIED = ['git push', 'git remote', 'gh'].flatMap(c => ['Bash', 'PowerShell'].flatMap(s => [`${s}(${c})`, `${s}(${c} *)`]));
const DENIED = [...SHELL_DENIED, 'Artifact', 'RemoteTrigger', 'CronCreate', 'PushNotification'];
// sin conectores (correo, tareas…) y sin los ajustes del proyecto, que el propio agente podría haber cambiado
const HEADLESS = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-prompts', 'none',
  '--strict-mcp-config', '--setting-sources', 'user', '--no-session-persistence'];
const KINDS = {
  ask: ['--safe-mode', '--tools', ''],
  read: ['--permission-mode', 'manual', '--tools', 'Read,Grep,Glob'],
  write: ['--permission-mode', 'auto', '--disallowedTools', DENIED.join(',')]
};

/**
 * Argumentos para trabajar sin ventana; las instrucciones van siempre por stdin.
 * @param {'ask' | 'read' | 'write'} kind sin herramientas, solo lectura o modo automático
 * @param {{ schema?: object }} [options] forma de la respuesta
 */
const headless = (kind, { schema } = {}) => [...HEADLESS, ...KINDS[kind], ...(schema ? ['--json-schema', JSON.stringify(schema)] : [])];

/** @returns {{ ok: boolean, text: string, data: object | null, limited: boolean, resetsAt: number | null }} */
function parseResult(stdout) {
  const events = jsonLines(stdout);
  const result = events.filter(e => e.type === 'result').pop();
  const limit = events.filter(e => e.type === 'rate_limit_event').map(e => e.rate_limit_info || {}).pop() || {};
  const text = String((result && result.result) || '');
  const ok = !!result && result.is_error !== true && result.subtype === 'success';
  const limited = !ok && (limit.status === 'rejected' || (!!result && result.api_error_status === 429) || /hit your .{0,40}limit/i.test(text));
  return { ok, text, data: (result && result.structured_output) || null, limited, resetsAt: limited && limit.resetsAt ? limit.resetsAt * 1000 : null };
}

module.exports = {
  id: 'claude',
  label: 'Claude Code',
  missing: 'No encuentro Claude Code. Instala la extensión en el IDE y vuelve a intentarlo.',
  // la versión la pone la extensión del IDE; si no, Claude se instala otra copia de 300 MB por su cuenta
  env: { DISABLE_AUTOUPDATER: '1' },
  normalize: ev => slimEvent(ev, { agentInput, launchedId }),
  findBinary: findClaude,
  argsFor: resumeArgs(['--resume'], id => ['--resume', id]),
  findClaude,
  headless,
  parseResult
};
