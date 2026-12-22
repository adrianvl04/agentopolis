// Agentopolis: tareas en carpetas que no usan git. El agente trabaja en una copia y, cuando lo pide el usuario,
// se llevan a su carpeta solo los ficheros que han cambiado, con copia de seguridad para poder deshacerlo.
'use strict';

const fs = require('fs');
const path = require('path');
const { walk, hashOf, hashAll, copyFile, copyAll, inside } = require('./files');
const { WorkspaceError } = require('./workspace');

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
const LOCKED = new Set(['EBUSY', 'EPERM', 'EACCES']);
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
  const tmp = `${to}.oficina-tmp`;
  try { await copyFile(from, tmp); await fs.promises.rename(tmp, to); } finally { await fs.promises.rm(tmp, { force: true }); }
}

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

  async function compare(id) {
    const before = readJson(manifest(id)), { files, links } = await walk(copies.dirOf(id));
    if (links.length) throw new WorkspaceError(`El agente ha dejado enlaces a otras carpetas (${links[0]}). No se entrega.`);
    const after = await hashAll(copies.dirOf(id), files);
    const names = Object.keys(after).sort();
    return {
      before, after,
      changes: {
        added: names.filter(f => !(f in before)),
        changed: names.filter(f => f in before && before[f] !== after[f]),
        removed: Object.keys(before).filter(f => !(f in after)).sort()
      }
    };
  }

  async function snapshot(id, base, message) {
    const { diff } = await copies.snapshot(id, base, message), { changes } = await compare(id);
    const files = allOf(changes);
    return { files, changes, diff, sensitive: copies.sensitive(files) };
  }

  /** Comprueba que cada fichero sigue como se espera; si no, no se toca nada. */
  async function expectState(root, expected) {
    for (const [rel, hash] of Object.entries(expected)) {
      if (crossesLink(root, rel)) throw new WorkspaceError(`${rel} pasa por un enlace a otra carpeta. No se ha tocado nada.`);
      if ((await hashOf(inside(root, rel))) !== hash) throw new WorkspaceError(`${rel} ha cambiado en tu carpeta mientras tanto. No se ha tocado nada.`);
    }
  }

  /**
   * Aplica unos cambios a la carpeta; si uno falla, deja los anteriores como estaban.
   * @param {{ rel: string, from: string | null, back: string | null }[]} steps from: lo nuevo; back: lo que había. null = no existe
   */
  async function applyAll(id, root, steps) {
    const set = (rel, source) => (source ? replaceFile(source, inside(root, rel)) : fs.promises.rm(inside(root, rel), { force: true }));
    const done = [];
    for (const s of steps) {
      try { await set(s.rel, s.from); done.push(s); } catch (err) {
        const stuck = [];
        for (const d of done.reverse()) await set(d.rel, d.back).catch(() => stuck.push(d.rel));
        const why = LOCKED.has(err.code) ? `${s.rel} está abierto en otro programa o protegido. Ciérralo y vuelve a intentarlo.` : `No se puede guardar ${s.rel}: ${err.message}`;
        throw new WorkspaceError(stuck.length ? `${why} Además, no se ha podido devolver a su estado: ${stuck.join(', ')}. Lo que había está en ${backupOf(id)}.` : `${why} No se ha cambiado nada.`);
      }
    }
  }

  /**
   * Lleva los cambios a la carpeta del usuario.
   * @param {string[]} seen los ficheros que ha visto el usuario en la tarjeta
   * @returns {Promise<object | null>} null si se ha guardado; si la lista ya no es la misma, la nueva, sin guardar
   */
  async function save(id, projectDir, seen) {
    if (!fs.existsSync(manifest(id))) throw new WorkspaceError('La copia de trabajo ya no existe.');
    const { before, after, changes } = await compare(id), files = allOf(changes);
    if (JSON.stringify([...files].sort()) !== JSON.stringify([...seen].sort())) return { files, changes, sensitive: copies.sensitive(files) };
    await expectState(projectDir, Object.fromEntries(files.map(f => [f, before[f] || null])));
    const kept = f => path.join(backupOf(id), 'files', ...f.split('/'));
    await fs.promises.rm(backupOf(id), { recursive: true, force: true });
    for (const f of [...changes.changed, ...changes.removed]) await copyFile(inside(projectDir, f), kept(f));
    fs.mkdirSync(backupOf(id), { recursive: true });
    writeJson(record(id), { cwd: projectDir, changes, after: Object.fromEntries(files.map(f => [f, after[f] || null])) });
    await applyAll(id, projectDir, files.map(f => ({ rel: f, from: after[f] ? inside(copies.dirOf(id), f) : null, back: before[f] ? kept(f) : null })));
    await copies.remove(id).catch(err => console.error(`No se puede borrar la copia ${id}: ${err.message}`));
    return null;
  }

  /** Deja la carpeta como estaba antes de guardar. */
  async function undo(id) {
    if (!fs.existsSync(record(id))) throw new WorkspaceError('Ya no está la copia de seguridad.');
    const { cwd, changes, after } = readJson(record(id));
    await expectState(cwd, after);
    const kept = f => path.join(backupOf(id), 'files', ...f.split('/'));
    // para poder volver atrás si algo falla a mitad hace falta también lo que hay ahora
    const now = f => path.join(backupOf(id), 'now', ...f.split('/'));
    for (const f of [...changes.added, ...changes.changed]) await copyFile(inside(cwd, f), now(f));
    await applyAll(id, cwd, allOf(changes).map(f => ({ rel: f, from: changes.added.includes(f) ? null : kept(f), back: after[f] ? now(f) : null })));
    await forget(id);
  }

  const forget = id => fs.promises.rm(backupOf(id), { recursive: true, force: true });

  return { owns: id => fs.existsSync(manifest(id)), prepare, reader, snapshot, save, undo, forget };
}

module.exports = { createFolders, folderProblem };
