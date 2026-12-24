// Agentopolis: estado de las salas (una por sesión de Claude Code, Codex o Gemini) a partir de los eventos de los hooks.
'use strict';

const path = require('path');
const { MAX_DESKS, DESKS_PER_POD } = require('./config');

const ROOM_TTL_MS = 12 * 60 * 60 * 1000; // salas inactivas 12h se eliminan
const AGENT_TOOLS = new Set(['Agent', 'Task']);
// cada hook es un proceso aparte: un evento puede adelantar al PreToolUse que abre el puesto
const EARLY_TTL_MS = 5000;
const MAX_EARLY = 20;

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
    iris: { ...r.iris, status: r.board ? 'esperando' : 'fuera', lastTool: '' },
    agents: Object.fromEntries(Object.entries(r.agents || {}).map(([k, a]) => [k,
      a.status === 'trabajando' ? { ...a, status: 'terminado', endedAt: r.lastAt } : a]))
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
      .filter(a => a.status === 'trabajando' && !a.background && (!type || a.type === type))
      .sort((x, y) => x.startedAt - y.startedAt)[0];
  }

  function finishAgent(room, a, ok) {
    if (!a || a.status !== 'trabajando') return;
    a.status = ok ? 'terminado' : 'fallido';
    a.endedAt = Date.now();
    log(room, `${a.name} ${ok ? 'terminó' : 'falló'}: ${a.description}`);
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
    const tool = ev.tool_name || '';
    const input = ev.tool_input || {};
    const fromSub = findAgentByAgentId(room, ev.agent_id);

    switch (e) {
      case 'SessionStart':
        log(room, `Iris entra en ${room.project}`);
        break;

      case 'UserPromptSubmit':
        if (isTaskNotification(ev.prompt)) { room.iris.status = 'revisando'; break; }
        room.turn += 1;
        room.iris.status = 'pensando';
        room.iris.task = clip(ev.prompt, 160);
        room.tasks.push({ turn: room.turn, text: room.iris.task, at: Date.now() });
        if (room.tasks.length > 20) room.tasks.shift();
        log(room, `Nueva tarea: ${room.iris.task}`);
        break;

      case 'PreToolUse':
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
        if (fromSub) finishAgent(room, fromSub, true);
        else if (ev.agent_id) holdEarly(room, ev);
        break;

      case 'PostToolUse':
        if (AGENT_TOOLS.has(tool)) {
          const a = agentOfCall(room, ev);
          // lanzado en segundo plano: devuelve al momento; se cierra con SubagentStop
          if (a && ev.async_launched) { a.background = true; if (ev.launched_agent_id) a.agentId = ev.launched_agent_id; }
          else if (a && !a.background) finishAgent(room, a, true);
          else if (!a && ev.tool_use_id) holdEarly(room, ev);
        }
        break;

      case 'PostToolUseFailure':
        if (AGENT_TOOLS.has(tool)) {
          const a = agentOfCall(room, ev);
          if (a) finishAgent(room, a, false);
          else if (ev.tool_use_id) holdEarly(room, ev);
        }
        break;

      case 'Stop': {
        const working = Object.values(room.agents).some(x => x.status === 'trabajando');
        room.iris.status = working ? 'repartiendo' : 'esperando';
        room.iris.lastTool = '';
        log(room, 'Iris ha terminado el turno');
        break;
      }

      case 'SessionEnd':
        room.closed = true;
        room.iris.status = 'fuera';
        for (const a of Object.values(room.agents)) if (a.status === 'trabajando') finishAgent(room, a, true);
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
        finishAgent(room, fromSub, ev.ok);
        for (const a of Object.values(room.agents)) if (a.owner === ev.agent_id) finishAgent(room, a, true);
        if (room.iris.status !== 'pensando') room.iris.status = 'esperando';
        break;

      default:
        return null;
    }
    return room;
  }

  // devuelve los ids de las salas caducadas, ya eliminadas
  function expire(now = Date.now()) {
    const old = Object.keys(state.rooms).filter(id => now - state.rooms[id].lastAt > ROOM_TTL_MS);
    for (const id of old) { delete state.rooms[id]; early.delete(id); }
    return old;
  }

  return { state, apply, expire };
}

module.exports = { createState, isTaskNotification };
