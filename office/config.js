// Agentopolis: aspecto de la oficina (marca, estilo, equipos, personajes).
// Se mezclan por sección: office.json del plugin, el estilo elegido y el office.json del usuario.
'use strict';

const fs = require('fs');
const path = require('path');
const { DATA } = require('./paths');
const { validateBranding, applyBranding, isObj, objOr } = require('./branding');

const MAX_DESKS = 12;
const DESKS_PER_POD = 3;
const POD_COUNT = MAX_DESKS / DESKS_PER_POD;
const WATCH_MS = 2000;
const FILES = {
  office: path.join(__dirname, 'office.json'),
  styles: path.join(__dirname, 'styles.json'),
  user: path.join(DATA, 'office.json')
};
// el agents.json del usuario, si existe, sustituye al que trae el plugin
const AGENT_FILES = { user: path.join(DATA, 'agents.json'), plugin: path.join(__dirname, 'agents.json') };
const DEFAULT_AGENTS = { names: {}, pool: ['Pol', 'Lia', 'Nora', 'Jan'] };

// {} si no existe; null si está mal formado (p. ej. a medio guardar)
function readJson(file) {
  try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return isObj(v) ? v : null; }
  catch (err) { if (err.code === 'ENOENT') return {}; console.error(`${path.basename(file)} no válido (${file}): ${err.message}`); return null; }
}

// solo equipos utilizables: isla 0..3 y patrones de texto (evita errores en teamFor/freeDesk)
function cleanTeams(teams) {
  if (!Array.isArray(teams)) return [];
  return teams.filter(t => isObj(t) && Number.isInteger(t.pod) && t.pod >= 0 && t.pod < POD_COUNT)
    .map(t => ({ ...t, types: Array.isArray(t.types) ? t.types.filter(p => typeof p === 'string' && p) : [] }));
}

// retocar un campo de la marca, del panel o de una persona no borra el resto
function mergeLayer(base, over) {
  const theme = { ...objOr(base.theme), ...objOr(over.theme), panel: { ...objOr(objOr(base.theme).panel), ...objOr(objOr(over.theme).panel) } };
  const basePeople = objOr(base.people), overPeople = objOr(over.people);
  const names = Object.keys({ ...basePeople, ...overPeople });
  const people = Object.fromEntries(names.map(n => [n, { ...objOr(basePeople[n]), ...objOr(overPeople[n]) }]));
  return { ...base, ...over, brand: { ...objOr(base.brand), ...objOr(over.brand) }, theme, people };
}

const hasStyle = (styles, id) => typeof id === 'string' && Object.prototype.hasOwnProperty.call(styles, id);

function loadOfficeConfig(previous, files = FILES) {
  const base = readJson(files.office), styles = readJson(files.styles), user = readJson(files.user);
  if (previous && !(base && styles && user)) return previous; // se conserva la última configuración buena
  const { _info: _a, ...baseRest } = objOr(base), { _info: _b, ...userRest } = objOr(user);
  const style = hasStyle(objOr(styles), userRest.style) ? userRest.style : baseRest.style;
  const { theme, people } = objOr(objOr(styles)[style]);
  const merged = mergeLayer(mergeLayer(baseRest, { theme, people }), userRest);
  return { ...merged, style, teams: cleanTeams(merged.teams) };
}

// en un temporal y renombrando: un corte a medias no deja el fichero roto
function writeAtomic(file, value) {
  const tmp = `${file}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(tmp, file);
  } catch (err) { fs.rmSync(tmp, { force: true }); throw err; }
}

/**
 * Aspecto vigente, vigilando sus ficheros.
 * @param {() => void} onChange solo si ha cambiado de verdad (no con ficheros a medio guardar) o al guardar
 */
function openAppearance(onChange, files = FILES) {
  let current = loadOfficeConfig(undefined, files);
  const styles = () => objOr(readJson(files.styles));

  function check() {
    const next = loadOfficeConfig(current, files);
    if (next === current || JSON.stringify(next) === JSON.stringify(current)) return;
    current = next;
    onChange();
  }

  // lo que necesita la página; setup: aún no han puesto nombre a su oficina
  function page() {
    const user = readJson(files.user), accent = objOr(objOr(user).theme).accent;
    return { ...current, styles: styles(), accent: typeof accent === 'string' ? accent : null, setup: !!user && !objOr(user.brand).name };
  }

  function save(change) {
    const checked = validateBranding(change, Object.keys(styles()));
    if (!checked.ok) return checked;
    const user = readJson(files.user);
    if (!user) return { ok: false, error: `No se ha guardado: ${files.user} (office.json) está mal formado. Corrígelo o bórralo y vuelve a intentarlo.` };
    try { writeAtomic(files.user, applyBranding(user, checked.value)); }
    catch (err) { console.error(`No se puede guardar ${files.user}: ${err.message}`); return { ok: false, error: 'No se ha podido guardar tu oficina en el disco.' }; }
    current = loadOfficeConfig(current, files);
    onChange();
    return { ok: true };
  }

  const watched = Object.values(files);
  for (const f of watched) fs.watchFile(f, { interval: WATCH_MS }, check);
  return { current: () => current, page, save, check, close: () => { for (const f of watched) fs.unwatchFile(f, check); } };
}

/** Nombres de los agentes vigentes, vigilando los dos ficheros: el del usuario puede crearse o borrarse en marcha. */
function openAgentNames(files = AGENT_FILES) {
  const load = previous => {
    const own = fs.existsSync(files.user);
    return readJson(own ? files.user : files.plugin) || previous || (own && readJson(files.plugin)) || DEFAULT_AGENTS;
  };
  let current = load(null);
  const check = () => { current = load(current); }; // mal formado (a medio guardar): se conserva lo último bueno
  const watched = Object.values(files);
  for (const f of watched) fs.watchFile(f, { interval: WATCH_MS }, check);
  return { current: () => current, check, close: () => { for (const f of watched) fs.unwatchFile(f, check); } };
}

module.exports = { loadOfficeConfig, openAppearance, openAgentNames, FILES, MAX_DESKS, DESKS_PER_POD };
