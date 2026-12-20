// Agentopolis: agrupa las salas (sesiones) por carpeta, para mostrar una sola pestaña por proyecto.
'use strict';

const path = require('path');

const LIVE_MS = 10 * 60 * 1000;

// misma carpeta = misma clave, aunque cambien las mayúsculas, las barras o la barra final
function projectKey(cwd) {
  const p = path.win32.normalize(String(cwd || '')).replace(/[\\/]+$/, '');
  return (/^[a-z]:$/i.test(p) ? `${p}\\` : p).toLowerCase();
}

function groupProjects(rooms, pinned = [], now = Date.now()) {
  const byKey = new Map();
  const entry = cwd => {
    const key = projectKey(cwd);
    if (!byKey.has(key)) byKey.set(key, { key, cwd, name: path.win32.basename(cwd) || cwd, pinned: false, rooms: [] });
    return byKey.get(key);
  };
  for (const cwd of pinned) entry(cwd).pinned = true;
  for (const r of Object.values(rooms)) if (r.cwd) entry(r.cwd).rooms.push(r);
  return [...byKey.values()]
    .map(p => {
      const sorted = [...p.rooms].sort((a, b) => b.lastAt - a.lastAt);
      const live = sorted.filter(r => !r.closed && now - r.lastAt < LIVE_MS);
      return { ...p, rooms: sorted.map(r => r.id), live: live.map(r => r.id), lastAt: sorted[0] ? sorted[0].lastAt : 0 };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

module.exports = { projectKey, groupProjects };
