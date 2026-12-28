// Agentopolis: Gemini CLI. Sus eventos tienen otros nombres y no traen tool_use_id ni avisos
// de subagente: un subagente es una herramienta más que termina cuando acaba esa herramienta.
'use strict';

const path = require('path');
const { slimEvent, findIn, pathDirs, resumeArgs, firstText, askJson, findJson, IS_WIN } = require('./common');

const EVENTS = {
  SessionStart: 'SessionStart',
  BeforeAgent: 'UserPromptSubmit',
  BeforeTool: 'PreToolUse',
  AfterTool: 'PostToolUse',
  AfterAgent: 'Stop',
  SessionEnd: 'SessionEnd'
};
// herramientas de Gemini CLI que delegan en un subagente
const AGENT_TOOLS = new Set(['delegate_to_agent', 'codebase_investigator']);
const NAMES = IS_WIN ? ['gemini.exe', 'gemini.cmd'] : ['gemini'];

const agentInput = (input, tool) => {
  const prompt = firstText(input.objective, input.prompt, input.query, input.task);
  return {
    subagent_type: firstText(input.agent_name, input.subagent_type) || tool,
    description: firstText(input.description, prompt && prompt.split('\n')[0]),
    prompt
  };
};

function normalize(raw) {
  // el único aviso que interesa es que espera un permiso
  if (raw.hook_event_name === 'Notification') {
    if (raw.notification_type !== 'ToolPermission') return null;
    const { tool_name: tool, toolName } = raw.details && typeof raw.details === 'object' ? raw.details : {};
    return slimEvent({ ...raw, hook_event_name: 'PermissionRequest', tool_name: firstText(tool, toolName) }, { agentInput });
  }
  const name = Object.prototype.hasOwnProperty.call(EVENTS, raw.hook_event_name) ? EVENTS[raw.hook_event_name] : null;
  if (!name) return null;
  const agent = AGENT_TOOLS.has(raw.tool_name);
  return slimEvent({ ...raw, hook_event_name: name, ...(agent ? { tool_name: 'Agent', original_tool_name: raw.tool_name } : {}) }, { agentInput });
}

// ---------- sin ventana, para el tablón ----------
// Según la documentación de Gemini CLI; sin probar todavía con una cuenta real. Al ejecutar solo se
// aprueban los cambios en ficheros: los comandos (también los tests) se deniegan.
const MODE = { ask: 'plan', read: 'plan', write: 'auto_edit' };
const headless = kind => ['--output-format', 'json', '--approval-mode', MODE[kind], '--allowed-mcp-server-names', 'ninguno', '--skip-trust'];

function parseResult(stdout) {
  const r = findJson(stdout) || {};
  const ok = typeof r.response === 'string' && !r.error;
  const text = ok ? r.response : String((r.error && r.error.message) || '');
  // el aviso de límite no está documentado: lo que no se reconozca cuenta como fallo
  return { ok, text, data: ok ? findJson(text) : null, limited: !ok && /quota|RESOURCE_EXHAUSTED/i.test(text), resetsAt: null };
}

module.exports = {
  id: 'gemini',
  label: 'Gemini',
  missing: 'No encuentro Gemini CLI. Instálalo con «npm i -g @google/gemini-cli» y ábrelo una vez para iniciar sesión.',
  env: {},
  stdout: '{}', // Gemini lee la salida de cada hook como JSON
  normalize,
  // primero la carpeta global de npm, donde lo deja «npm i -g»; después el PATH
  findBinary: (home, env = process.env) => findIn([env.APPDATA && path.join(env.APPDATA, 'npm'), ...pathDirs(env)], NAMES),
  argsFor: resumeArgs(['--resume'], id => ['--resume', id]),
  experimental: true,
  headless,
  parseResult,
  withSchema: askJson
};
