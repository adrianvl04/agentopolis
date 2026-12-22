// Agentopolis: tareas en carpetas que no usan git. El agente trabaja en una copia y, cuando lo pide el usuario,
// se llevan a su carpeta solo los ficheros que han cambiado, con copia de seguridad para poder deshacerlo.
'use strict';

const fs = require('fs');
const path = require('path');
const { createHash, randomBytes } = require('crypto');
const { walk, hashOf, hashAll, copyFile, copyAll, inside } = require('./files');
const { WorkspaceError } = require('./workspace');

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
/** De una vez: un corte de luz no lo deja a medias. */
function writeJson(file, value) {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value));
  fs.renameSync(`${file}.tmp`, file);
}
const LOCKED = new Set(['EBUSY', 'EPERM', 'EACCES']);
// sin git tampoco hay costumbre de mirar un script antes de abrirlo
const RUNS_CODE = /\.(bat|cmd|ps1|vbs|hta|lnk|exe|scr|msi|reg|docm|xlsm|pptm)$/i;
const allOf = c => [...c.added, ...c.changed, ...c.removed];

/** @returns {Promise<string | null>} por qué no se puede trabajar solo en esa carpeta */
async function folderProblem(cwd) {
  try { await walk(cwd); return null; } catch (err) {
    return err instanceof WorkspaceError ? err.message : `No se puede leer la carpeta: ${err.message}`;
  }
}

/** Un enlace en medio de la ruta llevaría lo que se guarda a otra carpeta. */
function crossesLink(root, rel) {
  const parts = rel.split('/');
  return parts.some((_, i) => {
    try { return fs.lstatSync(inside(root, parts.slice(0, i + 1).join('/'))).isSymbolicLink(); } catch { return false; }
  });
}

/** Sustituye un fichero de una vez: si está abierto en otro programa falla sin dejarlo a medias. */
async function replaceFile(from, to) {
  const tmp = path.join(path.dirname(to), `.oficina-${randomBytes(4).toString('hex')}.tmp`);
  try { await copyFile(from, tmp); await fs.promises.rename(tmp, to); } finally { await fs.promises.rm(tmp, { force: true }); }
}

const nameKey = f => (process.platform === 'win32' ? f.toLowerCase() : f);

/** @param {{ copies: object, backups: string }} deps copies: createWorkspace (workspace.js), de quien usa la carpeta y el git de la copia */
function createFolders({ copies, backups }) {
  const manifest = id => path.join(copies.homeOf(id), 'manifest.json');
  const backupOf = id => path.join(backups, path.basename(copies.homeOf(id)));
  const record = id => path.join(backupOf(id), 'record.json');

  async function prepare(id, projectDir) {
    const { files } = await walk(projectDir);
    const dir = await copies.empty(id);
    await copyAll(projectDir, dir, files);
    writeJson(manifest(id), await hashAll(dir, files));
    return { base: await copies.adopt(id), branch: null, mode: 'folder' };
  }

  /** Copia para quien solo mira: puede ejecutar programas sin que lo que toque llegue al resultado. */
  async function reader(id) {
    const dir = path.join(copies.homeOf(id), 'lectura');
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    await copyAll(copies.dirOf(id), dir, (await walk(copies.dirOf(id))).files);
    return dir;
  }

  const risky = files => [...new Set([...copies.sensitive(files), ...files.filter(f => RUNS_CODE.test(f))])];

  async function compare(id) {
    const before = readJson(manifest(id)), { files, links, odd } = await walk(copies.dirOf(id));
    if (links.length) throw new WorkspaceError(`El agente ha dejado enlaces a otras carpetas (${links[0]}). No se entrega.`);
    if (odd.length) throw new WorkspaceError(`El agente ha creado un fichero con un nombre que Windows no admite (${odd[0]}). No se entrega.`);
    // para Windows, cambiar solo mayúsculas no es otro fichero
    const known = new Map(Object.keys(before).map(f => [nameKey(f), f]));
    const found = await hashAll(copies.dirOf(id), files);
    const after = Object.fromEntries(Object.entries(found).map(([f, hash]) => [known.get(nameKey(f)) || f, hash]));
    const names = Object.keys(after).sort();
    const changes = {
      added: names.filter(f => !(f in before)),
      changed: names.filter(f => f in before && before[f] !== after[f]),
      removed: Object.keys(before).filter(f => !(f in after)).sort()
    };
    const all = allOf(changes), pick = map => Object.fromEntries(all.map(f => [f, map[f] || null]));
    const result = { before: pick(before), after: pick(after) };
    // huella de todo el resultado: así se sabe si es exactamente el que se enseñó
    return { ...result, files: all, changes, sensitive: risky(all), print: createHash('sha256').update(JSON.stringify(result)).digest('hex') };
  }

  async function snapshot(id, base, message) {
    const { diff } = await copies.snapshot(id, base, message), { files, changes, sensitive, print } = await compare(id);
    return { files, changes, sensitive, print, diff };
  }

  /**
   * Cómo está cada fichero en la carpeta: como antes de guardar o como después (si un guardado se cortó a mitad).
   * Si alguno no está de ninguna de las dos formas, lo ha cambiado el usuario y no se toca nada.
   * @returns {Promise<Set<string>>} los que ya están como después
   */
  async function stateOf(root, { before, after }) {
    const applied = new Set();
    for (const rel of Object.keys(after)) {
      if (crossesLink(root, rel)) throw new WorkspaceError(`${rel} pasa por un enlace a otra carpeta. No se ha tocado nada.`);
      const hash = await hashOf(inside(root, rel));
      if (hash === after[rel]) applied.add(rel);
      else if (hash !== before[rel]) throw new WorkspaceError(`${rel} ha cambiado en tu carpeta mientras tanto. No se ha tocado nada.`);
    }
    return applied;
  }

  /**
   * Aplica unos cambios a la carpeta; si uno falla, deja los anteriores como estaban.
   * @param {{ rel: string, from: string | null, back: string | null, was: string | null }[]} steps
   *   from: lo nuevo; back: lo que había; was: la huella de lo que había. null = no existe
   */
  async function applyAll(id, root, steps) {
    const set = (rel, source) => (source ? replaceFile(source, inside(root, rel)) : fs.promises.rm(inside(root, rel), { force: true }));
    const done = [];
    for (const s of steps) {
      try {
        if ((await hashOf(inside(root, s.rel))) !== s.was) throw new Error('acaba de cambiar en tu carpeta.');
        await set(s.rel, s.from);
        done.push(s);
      } catch (err) {
        const stuck = [];
        for (const d of done.reverse()) await set(d.rel, d.back).catch(() => stuck.push(d.rel));
        const why = LOCKED.has(err.code) ? `${s.rel} está abierto en otro programa o protegido. Ciérralo y vuelve a intentarlo.` : `No se puede guardar ${s.rel}: ${err.message}`;
        throw new WorkspaceError(stuck.length ? `${why} Además, no se ha podido devolver a su estado: ${stuck.join(', ')}. Lo que había está en ${backupOf(id)}.` : `${why} No se ha cambiado nada.`);
      }
    }
  }

  const kept = (id, f) => path.join(backupOf(id), 'files', ...f.split('/'));
  const current = (id, f) => path.join(backupOf(id), 'now', ...f.split('/'));
  /** Guarda aparte lo que hay ahora, y comprueba que es lo que se esperaba. */
  async function keep(from, to, hash) {
    await copyFile(from, to);
    if ((await hashOf(to)) !== hash) throw new WorkspaceError(`${path.basename(from)} acaba de cambiar en tu carpeta. No se ha tocado nada.`);
  }

  /**
   * Lleva los cambios a la carpeta del usuario. Si se cortó a mitad, se puede repetir: sigue donde estaba.
   * @param {string} seen huella del resultado que ha visto el usuario en la tarjeta
   * @returns {Promise<object | null>} null si se ha guardado; si el resultado ya no es ese, el nuevo, sin guardar
   */
  async function save(id, projectDir, seen) {
    if (!fs.existsSync(manifest(id))) throw new WorkspaceError('La copia de trabajo ya no existe.');
    const { before, after, files, changes, sensitive, print } = await compare(id);
    if (print !== seen) return { files, detail: changes, sensitive, print };
    const applied = await stateOf(projectDir, { before, after }), left = files.filter(f => !applied.has(f));
    for (const f of files.filter(x => before[x])) {
      if (!applied.has(f)) await keep(inside(projectDir, f), kept(id, f), before[f]);
      else if ((await hashOf(kept(id, f))) !== before[f]) throw new WorkspaceError(`No está la copia de seguridad de ${f}. No se ha tocado nada.`);
    }
    fs.mkdirSync(backupOf(id), { recursive: true });
    writeJson(record(id), { cwd: projectDir, changes, before, after });
    await applyAll(id, projectDir, left.map(f => ({ rel: f, from: after[f] ? inside(copies.dirOf(id), f) : null, back: before[f] ? kept(id, f) : null, was: before[f] })));
    return null;
  }

  /** Deja la carpeta como estaba antes de guardar, aunque el guardado se cortara a mitad. */
  async function undo(id) {
    if (!fs.existsSync(record(id))) throw new WorkspaceError('Ya no está la copia de seguridad.');
    const { cwd, before, after } = readJson(record(id)), files = [...await stateOf(cwd, { before, after })];
    // para poder volver atrás si algo falla a mitad hace falta también lo que hay ahora
    for (const f of files.filter(x => after[x])) await keep(inside(cwd, f), current(id, f), after[f]);
    await applyAll(id, cwd, files.map(f => ({ rel: f, from: before[f] ? kept(id, f) : null, back: after[f] ? current(id, f) : null, was: after[f] })));
    await forget(id);
  }

  const forget = id => fs.promises.rm(backupOf(id), { recursive: true, force: true });

  return { owns: id => fs.existsSync(manifest(id)), prepare, reader, snapshot, save, undo, forget, backupOf, hasBackup: id => fs.existsSync(record(id)) };
}

module.exports = { createFolders, folderProblem };
