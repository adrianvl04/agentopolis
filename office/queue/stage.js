// Agentopolis: cómo se ve en la oficina lo que hacen los CLI del tablón. Todos salen en una sola sala,
// «General»: cada fase es una persona con su mesa, y las herramientas que use se le apuntan a ella.
'use strict';

const path = require('path');
const { projectKey } = require('../projects');

const ROOM = 'general';
const ROLES = { Planificar: 'Planifica', Ejecutar: 'Ejecuta', Corregir: 'Ejecuta', Revisar: 'Revisa', Consultar: 'Consulta' };
// dentro de la copia estos avisos son del agente, no de la conversación con Iris; y los permisos se resuelven solos
const OWN_TURN = new Set(['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'Stop', 'PermissionRequest']);

/**
 * @param {(ev: object) => void} apply aplica un evento a la oficina
 * @param {string} work carpeta de las copias: lo que llegue de ahí nunca es una conversación del usuario
 */
function createStage(apply, work) {
  const runs = new Map(); // identificador de terminal -> ¿sigue trabajando?
  const inWork = `${projectKey(work)}${path.win32.sep}`;
  const show = (hook_event_name, extra = {}) => apply({ hook_event_name, session_id: ROOM, board: true, ...extra });

  return {
    /** Empieza una tarea: los puestos de la anterior se pueden reutilizar. */
    task: title => show('TaskStart', { prompt: title }),
    /** Iris está leyendo o contestando un mensaje. */
    think: () => show('IrisThink'),
    rest: () => show('IrisRest'),

    /** Un CLI que no se enseña como agente (el de la propia Iris). */
    hide(term) { runs.set(term, false); },
    enter(term, { phase, title }) {
      runs.set(term, true);
      const type = ROLES[phase] || phase;
      show('PreToolUse', { tool_name: 'Agent', tool_use_id: term, tool_input: { subagent_type: type, description: title } });
      show('SubagentStart', { agent_id: term, agent_type: type });
    },
    leave(term, ok) {
      if (!runs.get(term)) return;
      runs.set(term, false); // los avisos de los hooks pueden llegar tarde: ya no cuentan
      show('WorkerEnd', { agent_id: term, ok });
    },

    /** @returns {object | null} el evento tal como lo ve la oficina, o null si no se enseña */
    adapt(ev) {
      if (ev.session_id === ROOM) return null; // esa sala solo la escribe la aplicación
      if (!runs.has(ev.term)) return `${projectKey(ev.cwd)}\\`.startsWith(inWork) ? null : ev;
      if (!runs.get(ev.term) || OWN_TURN.has(ev.hook_event_name)) return null;
      if (ev.hook_event_name === 'SubagentStop' && !ev.agent_id) return null;
      const { term, provider, cwd, ...rest } = ev;
      return { ...rest, session_id: ROOM, board: true, agent_id: ev.agent_id || term, owner: term };
    }
  };
}

module.exports = { createStage, ROOM };
