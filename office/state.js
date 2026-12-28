// Agentopolis: estado de las salas (una por sesión de Claude Code, Codex o Gemini) a partir de los eventos de los hooks.
'use strict';

const path = require('path');
const { MAX_DESKS, DESKS_PER_POD } = require('./config');

const ROOM_TTL_MS = 12 * 60 * 60 * 1000; // salas inactivas 12h se eliminan
const AGENT_TOOLS = new Set(['Agent', 'Task']);
// cada hook es un proceso aparte: un evento puede adelantar al PreToolUse que abre el puesto
const EARLY_TTL_MS = 5000;
const MAX_EARLY = 20;

// herramientas con las que un agente se queda esperando a que el usuario conteste
const ASKING_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);
// los hooks son procesos sueltos: el PreToolUse de lo que pide permiso puede llegar un poco después de la petición
const LATE_TOOL_MS = 2000;
const MAX_WAITING = 20;
const IRIS = 'iris';
// cómo puede acabar un agente según cómo está: los avisos llegan desordenados, y el final real puede corregir al supuesto
const ENDINGS = {
  trabajando: new Set(['terminado', 'fallido', 'interrumpido']),
  interrumpido: new Set(['terminado', 'fallido'])
};
const ENDING_TEXT = { terminado: 'terminó', fallido: 'falló', interrumpido: 'quedó interrumpido' };
// lo que se apunta a un agente por su agent_id: si el enlace era de otro puesto, va con él
const LINKED_FIELDS = ['agentId', 'tools', 'lastTool', 'status', 'endedAt', 'result'];

// aviso interno de que ha terminado un subagente o un proceso en segundo plano: no lo escribe el usuario
const isTaskNotification = prompt => /^\s*<task-notification>/.test(prompt || '');
const folderName = cwd => path.basename(cwd) || cwd; // en la raíz de una unidad basename está vacío

// Con la app cerrada no llegan eventos: lo que estaba "en marcha" al guardar ya no es fiable.
function settle(saved) {
  const rooms = saved && typeof saved.rooms === 'object' && saved.rooms ? saved.rooms : {};
  // las tareas del tablón tuvieron una sala cada una; ahora comparten la de la ventana General
  const kept = Object.entries(rooms).filter(([id]) => !id.startsWith('tablon-'));
  return { rooms: Object.fromEntries(kept.map(([id, r]) => [id, {
    ...r,
    closed: true,
    term: null,
    waiting: [],
    iris: { ...r.iris, status: r.board ? 'esperando' : 'fuera', lastTool: '' },
    agents: Object.fromEntries(Object.entries(r.agents || {}).map(([k, a]) => [k,
      a.status === 'trabajando' ? { ...a, status: 'interrumpido', endedAt: r.lastAt } : a]))
  }])) };
}

function createState({ saved, getTeams, getAgentConfig }) {
  const state = settle(saved);
  const early = new Map(); // id de sala -> [{ at, ev }] que esperan a su PreToolUse; no se guarda en disco

  // equipo de un subagent_type: nombre exacto (con o sin prefijo "plugin:") o comodín "*-sufijo"
  function teamFor(type) {
    const short = String(type).split(':').pop();
    return (getTeams() || []).find(t => t.types.some(p =>
      p.startsWith('*') ? short.endsWith(p.slice(1)) : p === type || p === short)) || null;
  }

  function hash(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }
  function nameFor(type, room) {
    const short = String(type).split(':').pop();
    const names = getAgentConfig().names || {};
    const busyNames = new Set(Object.values(room.agents).filter(a => a.status === 'trabajando').map(a => a.name));
    const fixed = names[`${room.provider}:${type}`] || names[`${room.provider}:${short}`] || names[type] || names[short];
    if (fixed && !busyNames.has(fixed)) return fixed;
    const pool = getAgentConfig().pool && getAgentConfig().pool.length ? getAgentConfig().pool : ['Agente'];
    const used = new Set([...busyNames, ...Object.values(names)]);
    const start = hash(type) % pool.length;
    for (let i = 0; i < pool.length; i++) {
      const n = pool[(start + i) % pool.length];
      if (!used.has(n)) return n;
    }
    return pool[start];
  }


  function clip(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  function getRoom(ev) {
    const id = ev.session_id || 'sin-sesion';
    let room = state.rooms[id];
    if (!room) {
      room = state.rooms[id] = {
        id,
        provider: ev.provider || 'claude',
        project: ev.board ? 'General' : ev.cwd ? folderName(ev.cwd) : 'proyecto',
        cwd: ev.cwd || '',
        startedAt: Date.now(),
        lastAt: Date.now(),
        closed: false,
        turn: 0,
        iris: { status: 'esperando', task: '', lastTool: '', tools: 0 },
        agents: {},
        waiting: [], // [{ who, tool, kind: 'permiso' | 'respuesta', at }]: quién espera al usuario
        tasks: [],
        log: []
      };
    }
    if (ev.cwd && !room.cwd) { room.cwd = ev.cwd; room.project = folderName(ev.cwd); }
    room.lastAt = Date.now();
    room.closed = false;
    if (room.iris.status === 'fuera') room.iris.status = 'esperando'; // sesión retomada
    if (ev.board) room.board = true; // la ventana General
    if (ev.term) room.term = ev.term; // sesión lanzada desde la terminal de la oficina
    room.provider = ev.provider || room.provider || 'claude'; // salas guardadas antes de haber proveedores
    return room;
  }

  function freeDesk(room, type) {
    const busy = new Set(Object.values(room.agents).filter(a => a.status === 'trabajando').map(a => a.desk));
    const taken = new Set(Object.values(room.agents).map(a => a.desk));
    // mismo tipo de un turno anterior → vuelve a su puesto
    const same = Object.values(room.agents).find(a => a.type === type && a.turn !== room.turn && !busy.has(a.desk));
    if (same) return same.desk;
    // su equipo tiene isla propia → un puesto libre allí; si no, el de un agente terminado
    // en un turno anterior (los de este turno siguen visibles en el panel); si no, otra isla
    const team = teamFor(type);
    if (team) {
      const own = Array.from({ length: DESKS_PER_POD }, (_, k) => team.pod * DESKS_PER_POD + k);
      const free = own.find(i => !taken.has(i));
      if (free !== undefined) return free;
      const stale = Object.values(room.agents)
        .filter(a => own.includes(a.desk) && a.status !== 'trabajando' && a.turn !== room.turn && !busy.has(a.desk))
        .sort((x, y) => (x.endedAt || 0) - (y.endedAt || 0))[0];
      if (stale) return stale.desk;
    }
    for (let i = 0; i < MAX_DESKS; i++) if (!taken.has(i)) return i;
    const oldest = Object.values(room.agents).filter(a => !busy.has(a.desk)).sort((x, y) => (x.endedAt || 0) - (y.endedAt || 0))[0];
    if (oldest) return oldest.desk;
    // todos ocupados: se comparte el puesto con menos gente
    const load = Array(MAX_DESKS).fill(0);
    for (const a of Object.values(room.agents)) if (a.status === 'trabajando') load[a.desk] += 1;
    return load.indexOf(Math.min(...load));
  }

  function pruneAgents(room) {
    // al reutilizar un puesto, quitar el agente terminado que lo ocupaba
    const byDesk = {};
    for (const a of Object.values(room.agents)) {
      if (!byDesk[a.desk] || byDesk[a.desk].startedAt < a.startedAt) byDesk[a.desk] = a;
    }
    for (const [id, a] of Object.entries(room.agents)) {
      if (byDesk[a.desk] !== a && a.status !== 'trabajando') delete room.agents[id];
    }
  }

  function log(room, text) {
    room.log.push({ at: Date.now(), text: clip(text, 140) });
    if (room.log.length > 60) room.log.splice(0, room.log.length - 60);
  }

  function findAgentByAgentId(room, agentId) {
    if (!agentId) return null;
    return Object.values(room.agents).find(a => a.agentId === agentId) || null;
  }

  // el puesto que abrió esta herramienta; Gemini no manda tool_use_id: el más antiguo de ese tipo en marcha
  function agentOfCall(room, ev) {
    if (ev.tool_use_id) return room.agents[ev.tool_use_id];
    const type = (ev.tool_input && ev.tool_input.subagent_type) || null;
    return Object.values(room.agents)
      .filter(a => (a.status === 'trabajando' || (a.status === 'interrumpido' && a.turn === room.turn)) && !a.background && (!type || a.type === type))
      .sort((x, y) => (y.status === 'trabajando') - (x.status === 'trabajando') || x.startedAt - y.startedAt)[0];
  }

  // ---------- a quién tiene que contestar el usuario ----------
  const whoIs = (ev, sub) => (sub ? sub.id : ev.agent_id || IRIS); // un agente sin puesto también cuenta
  function wait(room, who, tool, kind) {
    room.waiting = [...room.waiting.filter(w => w.who !== who), { who, tool: clip(tool, 60), kind, at: Date.now() }].slice(-MAX_WAITING);
  }
  const stopWaiting = (room, who) => { room.waiting = room.waiting.filter(w => w.who !== who); };
  /** Ese agente ha seguido: ya no espera, salvo que sea el aviso atrasado de lo mismo que pide permiso. */
  function resume(room, who, tool) {
    const w = room.waiting.find(x => x.who === who);
    if (w && !(w.tool === clip(tool, 60) && Date.now() - w.at < LATE_TOOL_MS)) stopWaiting(room, who);
  }

  /** La respuesta puede llegar por dos avisos: vale más la de la herramienta que el último mensaje. */
  function keepResult(a, text, fromTool) {
    if (a && text && (fromTool || !a.result)) a.result = text;
  }

  /**
   * SubagentStart no dice qué llamada lo originó, así que dos agentes en paralelo pueden quedar cruzados.
   * La respuesta de la herramienta sí trae el par exacto: se deshace el cruce con todo lo que se apuntó.
   */
  function confirmLink(room, a, agentId) {
    const other = Object.values(room.agents).find(x => x !== a && x.agentId === agentId);
    if (other && (other.linked || other.turn !== a.turn)) other.agentId = null; // reanudado: lo que hizo antes sigue siendo suyo
    else if (other) {
      const mine = LINKED_FIELDS.map(k => a[k]);
      LINKED_FIELDS.forEach((k, i) => { a[k] = other[k]; other[k] = mine[i]; });
      const swap = { [a.id]: other.id, [other.id]: a.id };
      room.waiting = room.waiting.map(w => ({ ...w, who: swap[w.who] || w.who }));
    }
    a.agentId = agentId;
    a.linked = true;
  }

  /** @param {'terminado' | 'fallido' | 'interrumpido'} status @param {boolean} [late] un fallo confirmado corrige también a «terminado» */
  function finishAgent(room, a, status, late = false) {
    if (!a) return;
    const allowed = ENDINGS[a.status];
    if (!(allowed && allowed.has(status)) && !(late && a.status === 'terminado' && status === 'fallido')) return;
    stopWaiting(room, a.id);
    a.status = status;
    a.endedAt = Date.now();
    log(room, `${a.name} ${ENDING_TEXT[status]}: ${a.description}`);
    const stillWorking = Object.values(room.agents).some(x => x.status === 'trabajando');
    if (!stillWorking && room.iris.status === 'repartiendo') room.iris.status = 'revisando';
  }

  const heldFor = room => (early.get(room.id) || []).filter(x => Date.now() - x.at < EARLY_TTL_MS);
  function holdEarly(room, ev) {
    early.set(room.id, [...heldFor(room), { at: Date.now(), ev }].slice(-MAX_EARLY));
  }

  // aplica a un agente recién sentado lo que llegó antes que él: enlace, respuesta y final
  function replayEarly(room, a) {
    let held = heldFor(room);
    early.delete(room.id);
    const take = match => {
      const found = held.find(x => match(x.ev));
      if (!found) return;
      held = held.filter(x => x !== found);
      apply(found.ev);
    };
    const back = held.map(x => x.ev).find(ev => ev.tool_use_id === a.id);
    const launched = back && back.launched_agent_id;
    take(ev => ev.hook_event_name === 'SubagentStart' && (launched ? ev.agent_id === launched : !ev.agent_type || ev.agent_type === a.type));
    take(ev => ev === back);
    take(ev => ev.hook_event_name === 'SubagentStop' && ev.agent_id === a.agentId);
    if (held.length) early.set(room.id, held); // son de otros agentes
  }

  function apply(ev) {
    const e = ev.hook_event_name;
    const room = getRoom(ev);
    room.waiting ||= []; // salas guardadas por una versión anterior
    const tool = ev.tool_name || '';
    const input = ev.tool_input || {};
    const fromSub = findAgentByAgentId(room, ev.agent_id);
    // si pidió permiso antes de tener puesto, a partir de ahora la petición es de su puesto
    if (fromSub) room.waiting = room.waiting.map(w => (w.who === ev.agent_id ? { ...w, who: fromSub.id } : w));

    switch (e) {
      case 'SessionStart':
        log(room, `Iris entra en ${room.project}`);
        break;

      case 'UserPromptSubmit':
        if (isTaskNotification(ev.prompt)) { room.iris.status = 'revisando'; break; } // no lo ha escrito el usuario
        room.waiting = []; // con una petición en pantalla no se puede escribir: si quedaba alguna, se canceló
        room.turn += 1;
        room.iris.status = 'pensando';
        room.iris.result = '';
        room.iris.task = clip(ev.prompt, 160);
        room.tasks.push({ turn: room.turn, text: room.iris.task, at: Date.now() });
        if (room.tasks.length > 20) room.tasks.shift();
        log(room, `Nueva tarea: ${room.iris.task}`);
        break;

      case 'PreToolUse': {
        const who = whoIs(ev, fromSub);
        if (ASKING_TOOLS.has(tool) && !room.board) wait(room, who, tool, 'respuesta');
        else resume(room, who, tool);
        if (AGENT_TOOLS.has(tool)) {
          const type = input.subagent_type || 'general-purpose';
          const id = ev.tool_use_id || `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
          const desk = freeDesk(room, type);
          const a = {
            id, type, desk,
            name: nameFor(type, room),
            description: clip(input.description || input.prompt || type, 80),
            prompt: clip(input.prompt, 280),
            status: 'trabajando',
            turn: room.turn,
            startedAt: Date.now(),
            tools: 0, lastTool: '', agentId: null,
            background: !!input.run_in_background,
            owner: ev.owner || null // el agente del tablón que lo ha pedido
          };
          room.agents[id] = a;
          pruneAgents(room);
          if (!(room.board && room.iris.status === 'pensando')) room.iris.status = 'repartiendo'; // en General sigue contestando
          log(room, `Iris asigna a ${a.name} (${type}): ${a.description}`);
          replayEarly(room, a);
        } else if (fromSub) {
          fromSub.tools += 1;
          fromSub.lastTool = clip(tool, 40);
        } else if (!ev.agent_id) {
          room.iris.tools += 1;
          room.iris.lastTool = clip(tool, 40);
          if (room.iris.status === 'pensando' || room.iris.status === 'esperando' || room.iris.status === 'revisando') {
            const working = Object.values(room.agents).some(x => x.status === 'trabajando');
            room.iris.status = working ? 'repartiendo' : 'trabajando';
          }
        }
        break;
      }

      case 'PermissionRequest': {
        const who = whoIs(ev, fromSub);
        if (!room.board) wait(room, who, tool, ASKING_TOOLS.has(tool) ? 'respuesta' : 'permiso');
        break;
      }

      case 'SubagentStart': {
        if (findAgentByAgentId(room, ev.agent_id)) break;
        // enlaza el agent_id con el puesto creado en PreToolUse
        const cand = Object.values(room.agents)
          .filter(a => a.status === 'trabajando' && !a.agentId && (!ev.agent_type || a.type === ev.agent_type))
          .sort((x, y) => x.startedAt - y.startedAt)[0]
          || Object.values(room.agents).filter(a => a.status === 'trabajando' && !a.agentId).sort((x, y) => x.startedAt - y.startedAt)[0];
        if (cand) cand.agentId = ev.agent_id || null;
        else if (ev.agent_id) holdEarly(room, ev);
        break;
      }

      case 'SubagentStop':
        if (fromSub) { keepResult(fromSub, ev.result, false); finishAgent(room, fromSub, 'terminado'); }
        else if (ev.agent_id) { stopWaiting(room, ev.agent_id); holdEarly(room, ev); }
        break;

      case 'PostToolUse':
        if (AGENT_TOOLS.has(tool)) {
          const a = agentOfCall(room, ev);
          if (a && ev.launched_agent_id) confirmLink(room, a, ev.launched_agent_id);
          // lanzado en segundo plano: devuelve al momento; se cierra con SubagentStop
          if (a && ev.async_launched) a.background = true;
          else if (a && !a.background) { keepResult(a, ev.result, true); finishAgent(room, a, 'terminado'); }
          else if (!a && ev.tool_use_id) holdEarly(room, ev);
        } else stopWaiting(room, whoIs(ev, fromSub)); // el usuario ya ha contestado
        break;

      case 'PostToolUseFailure':
        if (AGENT_TOOLS.has(tool)) {
          const a = agentOfCall(room, ev);
          if (a) finishAgent(room, a, 'fallido', true);
          else if (ev.tool_use_id) holdEarly(room, ev);
        } else stopWaiting(room, whoIs(ev, fromSub));
        break;

      case 'Stop': {
        // Iris no acaba el turno con un agente a medias, salvo que vaya en segundo plano: si queda alguno, se interrumpió
        if (!room.board) for (const a of Object.values(room.agents)) if (!a.background) finishAgent(room, a, 'interrumpido');
        const working = Object.values(room.agents).some(x => x.status === 'trabajando');
        room.iris.status = working ? 'repartiendo' : 'esperando';
        room.iris.lastTool = '';
        stopWaiting(room, IRIS);
        if (ev.result) room.iris.result = ev.result;
        log(room, 'Iris ha terminado el turno');
        break;
      }

      case 'SessionEnd':
        room.closed = true;
        room.waiting = [];
        room.iris.status = 'fuera';
        for (const a of Object.values(room.agents)) finishAgent(room, a, 'interrumpido');
        log(room, 'Sesión cerrada');
        break;

      // ---------- solo de la propia aplicación (queue/stage.js); la tubería no los admite ----------
      case 'TaskStart':
        room.turn += 1;
        log(room, `Empieza: ${ev.prompt}`);
        break;

      case 'IrisThink':
        room.iris.status = 'pensando';
        break;

      case 'IrisRest':
        room.iris.status = Object.values(room.agents).some(a => a.status === 'trabajando') ? 'repartiendo' : 'esperando';
        break;

      case 'WorkerEnd':
        finishAgent(room, fromSub, ev.ok ? 'terminado' : 'fallido');
        for (const a of Object.values(room.agents)) if (a.owner === ev.agent_id) finishAgent(room, a, 'terminado');
        if (room.iris.status !== 'pensando') room.iris.status = 'esperando';
        break;

      default:
        return null;
    }
    return room;
  }

  /** El usuario ha contestado en la terminal de la oficina: hasta el siguiente aviso no se sabe más. @returns {object | null} la sala, si ha cambiado */
  function answered(id) {
    const room = state.rooms[id];
    if (!room || !(room.waiting || []).length) return null;
    room.waiting = room.waiting.slice(1); // el CLI enseña las peticiones de una en una
    return room;
  }

  // devuelve los ids de las salas caducadas, ya eliminadas
  function expire(now = Date.now()) {
    const old = Object.keys(state.rooms).filter(id => now - state.rooms[id].lastAt > ROOM_TTL_MS);
    for (const id of old) { delete state.rooms[id]; early.delete(id); }
    return old;
  }

  return { state, apply, answered, expire };
}

module.exports = { createState, isTaskNotification };
