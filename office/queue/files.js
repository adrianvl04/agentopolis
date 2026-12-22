// Agentopolis: recorrer, copiar y comparar carpetas para trabajar sin git.
'use strict';

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { WorkspaceError } = require('./workspace');

const MAX_FILES = 20000;
const MAX_BYTES = 500 * 1024 * 1024;
// se pueden volver a generar o son de otra herramienta: ni se copian ni se devuelven
const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.tox', '.pytest_cache', '$recycle.bin', 'system volume information']);
const SKIP_FILES = /^(\.git|~\$.*|desktop\.ini|thumbs\.db|\.ds_store|\.oficina-[0-9a-f]+\.tmp)$/i;
// Windows no sabe tratar estos nombres como un fichero normal
const ODD_NAME = /[. ]$|:|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

const inside = (root, rel) => path.join(root, ...rel.split('/'));

/**
 * Ficheros de una carpeta, con la ruta relativa separada por «/». Los enlaces no se siguen: llevarían a otra carpeta.
 * @returns {Promise<{ files: { rel: string, size: number }[], links: string[], odd: string[] }>}
 */
async function walk(root) {
  const files = [], links = [], odd = [], pending = [''];
  let bytes = 0;
  while (pending.length) {
    const dir = pending.pop();
    const entries = await fs.promises.readdir(inside(root, dir), { withFileTypes: true });
    for (const e of entries) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (ODD_NAME.test(e.name)) odd.push(rel);
      else if (e.isSymbolicLink()) links.push(rel);
      else if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name.toLowerCase())) pending.push(rel); }
      else if (e.isFile() && !SKIP_FILES.test(e.name)) {
        const { size } = await fs.promises.stat(inside(root, rel));
        bytes += size;
        files.push({ rel, size });
        if (files.length > MAX_FILES || bytes > MAX_BYTES) {
          throw new WorkspaceError(`La carpeta es demasiado grande: se admiten hasta ${MAX_BYTES / 1024 / 1024} MB y ${MAX_FILES.toLocaleString('es')} ficheros. Añade una subcarpeta más concreta.`);
        }
      }
    }
  }
  return { files, links, odd };
}

/** Huella de un fichero, o null si no existe. */
function hashOf(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    fs.createReadStream(file).on('data', d => hash.update(d)).on('end', () => resolve(hash.digest('hex')))
      .on('error', err => (['ENOENT', 'ENOTDIR'].includes(err.code) ? resolve(null) : reject(err)));
  });
}

async function hashAll(root, files) {
  const out = {};
  for (const { rel } of files) out[rel] = await hashOf(inside(root, rel));
  return out;
}

async function copyFile(from, to) {
  await fs.promises.mkdir(path.dirname(to), { recursive: true });
  await fs.promises.copyFile(from, to);
}
async function copyAll(from, to, files) {
  await fs.promises.mkdir(to, { recursive: true });
  for (const { rel } of files) await copyFile(inside(from, rel), inside(to, rel));
}

module.exports = { walk, hashOf, hashAll, copyFile, copyAll, inside };
