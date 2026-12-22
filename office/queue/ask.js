// Agentopolis: pide algo al primer CLI disponible de una lista; si llega a su límite de uso, sigue el siguiente.
'use strict';

/** Ningún CLI de ese papel puede contestar ahora. */
class NoCli extends Error {}

/**
 * @param {string[]} clis por orden de preferencia
 * @param {(cli: string) => { done: Promise<object>, kill: () => void } | null} launch null si no está instalado
 * @param {object} [on]
 * @param {(cli: string) => boolean} [on.skip] ya se sabe que ha llegado a su límite
 * @param {(cli: string, resetsAt: number | null) => void} [on.limited]
 * @param {(job: object | null) => void} [on.job] el proceso en marcha, para poder pararlo
 * @param {() => void} [on.check] antes y después de cada intento; lanza un error si hay que dejarlo
 * @param {boolean} [on.needsData] la respuesta tiene que venir con el formato pedido
 */
async function askFirst(clis, launch, { skip = () => false, limited = () => {}, job: onJob = () => {}, check = () => {}, needsData = false } = {}) {
  let installed = false;
  for (const cli of clis) {
    if (skip(cli)) { installed = true; continue; }
    check();
    const job = launch(cli);
    if (!job) continue;
    installed = true;
    onJob(job);
    const r = await job.done.finally(() => onJob(null));
    check();
    if (r.limited) { limited(cli, r.resetsAt || null); continue; }
    if (!r.ok) throw new Error(r.text || 'El CLI ha terminado sin dar un resultado.');
    if (needsData && !r.data) throw new Error('El CLI no ha respondido con el formato esperado.');
    return { ...r, by: cli };
  }
  throw new NoCli(installed ? 'Todos los CLI configurados han llegado a su límite de uso.' : 'Ninguno de los CLI configurados está instalado.');
}

module.exports = { askFirst, NoCli };
