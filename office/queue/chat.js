// Agentopolis: la conversación con Iris en General. Iris contesta sin herramientas: solo puede proponer
// tareas, contestar a la pregunta de una tarea o continuar una parada. Lo demás lo decide el usuario con un botón.
'use strict';

const prompts = require('./prompts');
const boards = require('./board');
const { askFirst, NoCli } = require('./ask');

const list = v => (Array.isArray(v) ? v.slice(0, prompts.MAX_PARTS) : []);
const text = v => (typeof v === 'string' ? v.trim() : '');
const validPart = t => !!t && Number.isInteger(t.project) && !!text(t.title) && !!text(t.detail);

/** Letras y números, sin acentos: «Metodología de la Investigación» y «MetodologiaInvestigacion» se parecen. */
const plain = s => String(s).normalize('NFD').toLowerCase().replace(/\b(de|del|la|el|los|las|y|the|of)\b/g, ' ').replace(/[^a-z0-9]/g, '');
const MIN_SIMILAR = 4;
function similar(a, b) {
  const [x, y] = [plain(a), plain(b)].sort((p, q) => p.length - q.length);
  return x === y || (x.length >= MIN_SIMILAR && y.includes(x));
}

/**
 * @param {object} deps
 * @param {() => object} deps.getBoard
 * @param {(change: (board: object) => object) => void} deps.setBoard
 * @param {(cli: string, prompt: string, schema: object) => object | null} deps.launch
 * @param {() => { key: string, cwd: string, name: string, about: string }[]} deps.projects todos los de la oficina
 * @param {() => { key: string, cwd: string, name: string }[]} deps.folders carpetas que ya hay donde se crean los proyectos
 * @param {() => boolean} deps.isRunning ¿está iniciada la cola?
 * @param {(busy: boolean) => void} deps.onThink
 * @param {() => void} deps.onChange hay algo nuevo que hacer
 */
function createChat({ getBoard, setBoard, launch, projects, folders, isRunning, onThink, onChange }) {
  let looping = false, closed = false, job = null;

  /** Qué hacer con una tarea propuesta: a la cola, o esperando una decisión del usuario. */
  function place(part, known, message) {
    const base = { title: text(part.title).slice(0, 80), kind: part.kind === 'consulta' ? 'consulta' : 'cambio' };
    const full = `${text(part.detail)}\n\nMensaje original del usuario, como contexto (lo que pida aparte de esta tarea lo lleva otro agente; no lo hagas ni lo menciones):\n${message}`;
    if (part.project !== 0) {
      const { key, cwd, name } = known[part.project - 1];
      return [full, { ...base, project: { key, cwd, name } }];
    }
    const newName = text(part.newName) || base.title;
    const twin = [...known, ...folders()].find(p => similar(p.name, newName));
    if (!twin) return [full, { ...base, newName }];
    const { key, cwd, name } = twin;
    return [full, { ...base, newName, status: 'necesita-respuesta', needs: 'similar', similar: { key, cwd, name }, question: `Ya hay una carpeta que se llama parecido: ${cwd}. ¿Se hace ahí o en un proyecto nuevo («${newName}»)?` }];
  }

  /** Aplica lo que Iris ha pedido. @returns {string[]} lo que no se ha podido hacer, para decírselo al usuario */
  function apply(data, known, message) {
    const notes = [];
    for (const part of list(data.tasks)) {
      if (!validPart(part) || part.project < 0 || part.project > known.length) { notes.push('Una de las tareas no ha quedado clara y no la he apuntado. ¿Me la repites?'); continue; }
      if (part.kind === 'consulta' && part.project === 0) { notes.push('¿En qué proyecto lo miro? No lo he apuntado.'); continue; }
      const [full, extra] = place(part, known, message), before = getBoard();
      setBoard(b => boards.addTask(b, full, extra));
      if (getBoard().tasks.length === before.tasks.length) notes.push('No caben más tareas en el tablón: quita alguna de las terminadas.');
    }
    for (const a of list(data.answers)) {
      const task = a && boards.findTask(getBoard(), a.task);
      if (!task || task.needs || task.status !== 'necesita-respuesta' || !text(a.text)) { notes.push('No he podido pasar tu respuesta a la tarea: contéstala en su tarjeta.'); continue; }
      setBoard(b => boards.answerTask(b, a.task, a.text));
    }
    for (const id of list(data.resume)) {
      const before = getBoard();
      setBoard(b => boards.retryTask(b, id));
      if (getBoard() === before) notes.push('Esa tarea no se puede continuar: no está interrumpida ni ha fallado.');
    }
    return [...new Set(notes)];
  }

  async function answer(message) {
    const known = projects(), board = getBoard();
    const at = board.chat.findIndex(m => m.id === message.id);
    const prompt = prompts.iris({ message: message.text, history: board.chat.slice(0, at), board, projects: known, running: isRunning() });
    const { data } = await askFirst(board.roles.think, cli => launch(cli, prompt, prompts.SCHEMAS.iris), {
      needsData: true, job: j => { job = j; }, check: () => { if (closed) throw new Error('La oficina se está cerrando.'); }
    });
    const notes = apply(data, known, message.text);
    setBoard(b => boards.replyTo(b, message.id, [text(data.reply) || 'Hecho.', ...notes].join('\n\n')));
    onChange();
  }

  /** Los mensajes se contestan de uno en uno y en orden. */
  async function loop() {
    if (looping || !boards.nextMessage(getBoard())) return;
    looping = true;
    try {
      onThink(true);
      for (let m = boards.nextMessage(getBoard()); m && !closed; m = boards.nextMessage(getBoard())) {
        try { await answer(m); } catch (err) {
          if (!(err instanceof NoCli)) console.error(`Iris: ${err.stack}`);
          setBoard(b => boards.failMessage(b, m.id, err.message));
        }
      }
    } finally { looping = false; onThink(false); }
  }

  return {
    say(message) { setBoard(b => boards.addMessage(b, message)); return loop(); },
    retry(id) { setBoard(b => boards.retryMessage(b, id)); return loop(); },
    close() { closed = true; if (job) job.kill(); }
  };
}

module.exports = { createChat, similar };
