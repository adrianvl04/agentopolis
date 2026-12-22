// Agentopolis: la copia donde trabaja cada tarea. Con git se entrega una rama (workspace.js);
// sin git, los ficheros cambiados esperan en la copia a que el usuario los guarde (folder.js).
'use strict';

const fs = require('fs');
const path = require('path');
const { createWorkspace, problemWith: gitProblem } = require('./workspace');
const { createFolders, folderProblem } = require('./folder');

const usesGit = cwd => fs.existsSync(path.join(cwd, '.git'));

/** @returns {Promise<string | null>} por qué los agentes no pueden trabajar solos en esa carpeta, o null si pueden */
const problemWith = cwd => (usesGit(cwd) ? gitProblem(cwd) : folderProblem(cwd));

/**
 * @param {string} root donde viven las copias
 * @param {string} backups lo que había en las carpetas antes de guardar
 */
function createCopies(root, backups) {
  const copies = createWorkspace(root), folders = createFolders({ copies, backups });
  const kind = id => (folders.owns(id) ? folders : copies);
  return {
    dirOf: copies.dirOf, exists: copies.exists, remove: copies.remove,
    prepare: (id, cwd, title) => (usesGit(cwd) ? copies : folders).prepare(id, cwd, title),
    snapshot: (id, base, message) => kind(id).snapshot(id, base, message),
    /** @returns {Promise<string | null>} el commit entregado, o null si espera en la copia */
    deliver: (id, cwd, branch) => (branch ? copies.deliver(id, cwd, branch) : Promise.resolve(null)),
    reader: folders.reader, save: folders.save, undo: folders.undo, forget: folders.forget, hasBackup: folders.hasBackup, backupOf: folders.backupOf
  };
}

module.exports = { createCopies, problemWith };
