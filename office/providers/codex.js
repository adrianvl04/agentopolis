// Agentopolis: Codex CLI (ChatGPT). Sus hooks usan los mismos nombres de evento que Claude Code;
// los subagentes se lanzan con la herramienta spawn_agent y siempre trabajan en segundo plano.
'use strict';

const path = require('path');
const { slimEvent, findIn, pathDirs, resumeArgs, firstText, IS_WIN } = require('./common');

const SPAWN_TOOLS = new Set(['spawn_agent', 'Agent']);
const NAMES = IS_WIN ? ['codex.exe', 'codex.cmd'] : ['codex'];

const agentInput = input => {
  const message = firstText(input.message, input.prompt, input.task, input.items && JSON.stringify(input.items));
  return {
    subagent_type: firstText(input.agent_type, input.subagent_type, input.role) || 'codex-agent',
    description: firstText(input.description, message && message.split('\n')[0]),
    prompt: message,
    run_in_background: true
  };
};
const launchedId = txt => (txt.match(/agent_?id[\\"':\s]+([\w-]{6,})/i) || [])[1];

function normalize(raw) {
  const ev = SPAWN_TOOLS.has(raw.tool_name) ? { ...raw, tool_name: 'Agent', original_tool_name: raw.tool_name } : raw;
  return slimEvent(ev, { agentInput, launchedId, asyncAgents: true });
}

module.exports = {
  id: 'codex',
  label: 'Codex',
  missing: 'No encuentro Codex CLI. Instálalo con «npm i -g @openai/codex» e inicia sesión con «codex login».',
  env: {},
  normalize,
  // primero la carpeta global de npm, donde lo deja «npm i -g»; después el PATH
  findBinary: (home, env = process.env) => findIn([env.APPDATA && path.join(env.APPDATA, 'npm'), ...pathDirs(env)], NAMES),
  argsFor: resumeArgs(['resume'], id => ['resume', id])
};
