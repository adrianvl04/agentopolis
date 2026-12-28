// Agentopolis: piezas comunes a los proveedores (Claude Code, Codex, Gemini).
'use strict';

const fs = require('fs');
const path = require('path');

const PROMPT_CHARS = 400;
const RESPONSE_CHARS = 4000;
const RESULT_CHARS = 1500; // lo que se enseña de la respuesta de un agente
const UUID = /^[0-9a-f-]{36}$/i;
// nombres de la herramienta de subagentes tal como los ve la oficina (los de Claude Code)
const AGENT_TOOLS = new Set(['Agent', 'Task']);
const IS_WIN = process.platform === 'win32';

const text = (v, n = PROMPT_CHARS) => (typeof v === 'string' ? v.slice(0, n) : undefined);
const firstText = (...vals) => vals.find(v => typeof v === 'string' && v.trim());

/** Texto de la respuesta de una herramienta: cadena, lista de bloques { type: 'text', text } o un objeto que los lleve. Sin los datos internos que añade Claude Code. */
function responseText(res) {
  if (typeof res === 'string') return res;
  if (Array.isArray(res)) return res.map(b => (b && typeof b.text === 'string' && !/^agentId: /.test(b.text) ? b.text : '')).filter(Boolean).join('\n');
  if (!res || typeof res !== 'object') return '';
  return responseText(res.content ?? res.llmContent ?? '');
}
/** Principio de la respuesta, sin caracteres de control (salvo saltos y tabuladores), o undefined si está vacía. */
const resultText = v => String(v || '').slice(0, RESULT_CHARS * 2).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim().slice(0, RESULT_CHARS) || undefined;

/**
 * Reduce un evento ya traducido al formato de Claude Code a lo que necesita la oficina.
 * @param {object} ev evento con nombres de Claude Code (hook_event_name, tool_name, tool_input…)
 * @param {{ agentInput: (input: object, toolName: string) => object, asyncAgents?: boolean,
 *   launchedId?: (responseText: string) => string | undefined }} rules
 * @returns {object}
 */
function slimEvent(ev, rules) {
  const input = ev.tool_input && typeof ev.tool_input === 'object' ? ev.tool_input : {};
  const isAgent = AGENT_TOOLS.has(ev.tool_name);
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
  if (isAgent) {
    const a = rules.agentInput(input, ev.original_tool_name || ev.tool_name);
    out.tool_input = { subagent_type: a.subagent_type, description: a.description, prompt: text(a.prompt), run_in_background: a.run_in_background };
  }
  // un proceso en segundo plano impide cerrar esa terminal por ahorro
  if (input.run_in_background && !out.tool_input) out.tool_input = { run_in_background: true };
  if (isAgent && ev.hook_event_name === 'PostToolUse') {
    const res = ev.tool_response, fields = res && typeof res === 'object' && !Array.isArray(res) ? res : null;
    const txt = JSON.stringify(res || '').slice(0, RESPONSE_CHARS);
    // con campos se miran los campos: el texto de la respuesta puede hablar de agentes en segundo plano sin serlo
    out.async_launched = !!rules.asyncAgents || (fields
      ? fields.isAsync === true || fields.status === 'async_launched'
      : /async agent launched|working in the background/i.test(txt));
    const id = fields && typeof fields.agentId === 'string' ? fields.agentId : rules.launchedId && rules.launchedId(txt);
    if (id) out.launched_agent_id = id;
    if (!out.async_launched) out.result = resultText(responseText(res)); // en segundo plano aún no hay respuesta
  }
  if (ev.hook_event_name === 'Stop' && Array.isArray(ev.background_tasks)) out.background = ev.background_tasks.length > 0;
  if (ev.hook_event_name === 'Stop' || ev.hook_event_name === 'SubagentStop') out.result = resultText(typeof ev.last_assistant_message === 'string' ? ev.last_assistant_message : '');
  if (ev.hook_event_name === 'UserPromptSubmit') out.prompt = text(ev.prompt);
  return out;
}

// solo carpetas absolutas y locales: una entrada relativa dependería de la carpeta actual,
// y mirar una ruta de red (\\equipo\...) mandaría las credenciales de Windows a otro equipo
const usableDir = d => typeof d === 'string' && path.isAbsolute(d) && !/^[\\/]{2}/.test(d);

/** Primer ejecutable con alguno de esos nombres en las carpetas dadas. */
function findIn(dirs, names) {
  for (const d of dirs.filter(usableDir)) {
    for (const n of names) {
      const f = path.join(d, n);
      if (fs.existsSync(f)) return f;
    }
  }
  return null;
}
const pathDirs = env => String(env.PATH || env.Path || '').split(path.delimiter);

// caracteres que cmd.exe interpreta aunque vayan dentro de una ruta
const CMD_SPECIAL = /[&|<>^%!()"]/;

/**
 * Cómo arrancar un binario en la terminal. Los .cmd de npm (codex.cmd, gemini.cmd) no son
 * ejecutables de verdad: se abren con cmd.exe. Los argumentos son fijos o UUID validados, y una
 * ruta con caracteres especiales de cmd se rechaza para que no se interprete como otra orden.
 */
function launch(file, args, env = process.env) {
  if (!IS_WIN || !/\.(cmd|bat)$/i.test(file)) return { file, args };
  if (CMD_SPECIAL.test(file)) throw new Error(`la ruta ${file} tiene caracteres que cmd.exe no admite con seguridad`);
  return { file: env.ComSpec || 'cmd.exe', args: ['/d', '/c', file, ...args] };
}

/** Argumentos estándar: nueva, lista de conversaciones o una concreta (solo si es un UUID). */
const resumeArgs = (pick, withId) => (mode, saved) => {
  if (mode === 'pick') return pick;
  if (mode === 'resume' && saved && UUID.test(saved)) return withId(saved);
  return [];
};

/** Objetos de una salida con un JSON por línea; lo que no lo sea se ignora. */
const jsonLines = out => String(out).split('\n').flatMap(l => {
  try { const v = JSON.parse(l); return v && typeof v === 'object' ? [v] : []; } catch { return []; }
});

/** Para los CLI a los que la forma de la respuesta se les pide en las propias instrucciones. */
const askJson = (prompt, schema) => `${prompt}\n\nResponde solo con un objeto JSON que cumpla este esquema, sin nada antes ni después:\n${JSON.stringify(schema)}`;

/** El objeto JSON que hay en un texto, aunque venga dentro de un bloque de código, o null. */
function findJson(txt) {
  const s = String(txt), from = s.indexOf('{'), to = s.lastIndexOf('}');
  if (from < 0 || to < from) return null;
  try { return JSON.parse(s.slice(from, to + 1)); } catch { return null; }
}

module.exports = { slimEvent, RESULT_CHARS, jsonLines, askJson, findJson, findIn, pathDirs, launch, resumeArgs, firstText, IS_WIN, AGENT_TOOLS };
