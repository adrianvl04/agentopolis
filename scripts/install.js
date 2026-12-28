#!/usr/bin/env node
// Agentopolis: instalador.
//
// Claude Code (también desde el IDE: VS Code, Antigravity, Cursor…, donde /plugin no está disponible):
//   node scripts/install.js              → activa agentopolis en ~/.claude/settings.json
//   node scripts/install.js --with-ecc   → además ECC (plugin de terceros, en una versión fijada)
//   node scripts/install.js --repair     → repara plugins marcados como instalados pero sin archivos
//   node scripts/install.js --uninstall  → desinstala agentopolis (tus datos se conservan)
//
// Otros CLI (solo añaden los hooks que avisan a la oficina; no instalan nada más):
//   node scripts/install.js --codex           → ~/.codex/hooks.json (o $CODEX_HOME/hooks.json)
//   node scripts/install.js --gemini          → ~/.gemini/settings.json
//   node scripts/install.js --uninstall-codex | --uninstall-gemini
//
// Antes de cambiar un archivo guarda una copia (<archivo>.bak-<fecha>) y lo escribe de forma atómica.
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const CLAUDE = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const SETTINGS = path.join(CLAUDE, 'settings.json');
const PLUGINS = path.join(CLAUDE, 'plugins');

const MARKETPLACES = {
  agentopolis: { source: { source: 'github', repo: 'adrianvl04/agentopolis' } },
  ecc: { source: { source: 'github', repo: 'affaan-m/ECC' } }
};
// código de terceros: se instala exactamente esta versión revisada (ECC v2.2.3), no lo último que haya en GitHub
const PINNED = { ecc: 'c05b2d6614f62f6db0047669aa4eefb223d478f9' };

// ---------- archivos ----------
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw new Error(`No se puede leer ${file} (no se ha cambiado nada): ${err.message}`);
  }
}

const KEEP_BACKUPS = 3; // las copias llevan lo mismo que el original (a veces claves): no se acumulan

// borra las copias .bak-<fecha> más antiguas de ese archivo
function pruneBackups(file) {
  const dir = path.dirname(file), prefix = `${path.basename(file)}.bak-`;
  const old = fs.readdirSync(dir).filter(n => n.startsWith(prefix)).sort().slice(0, -KEEP_BACKUPS);
  for (const n of old) fs.rmSync(path.join(dir, n), { force: true });
}

/**
 * Copia de seguridad del archivo anterior y escritura atómica: o queda el nuevo entero, o el de antes.
 * El nuevo conserva los permisos del original.
 */
function writeJsonSafe(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let mode = 0o600;
  if (fs.existsSync(file)) {
    mode = fs.statSync(file).mode & 0o777;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(file, `${file}.bak-${stamp}`);
    pruneBackups(file);
  }
  const tmp = `${file}.tmp-${crypto.randomBytes(6).toString('hex')}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode });
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

// ---------- Claude Code ----------
/** Plugins que se activan: ECC solo si se pide expresamente. */
const pluginsFor = args => (args.has('--with-ecc') ? ['agentopolis', 'ecc'] : ['agentopolis']);

function install(args) {
  const settings = readJson(SETTINGS, {});
  const wanted = pluginsFor(args);
  const extra = { ...(settings.extraKnownMarketplaces || {}) };
  const enabled = { ...(settings.enabledPlugins || {}) };
  for (const name of wanted) {
    extra[name] = extra[name] || MARKETPLACES[name];
    enabled[`${name}@${name}`] = true;
  }
  writeJsonSafe(SETTINGS, { ...settings, extraKnownMarketplaces: extra, enabledPlugins: enabled });
  console.log(`Activado en ${SETTINGS}: ${wanted.map(n => `${n}@${n}`).join(', ')}`);
  // La extensión del IDE no siempre descarga los plugins declarados en settings.json:
  // los instalamos directamente (clon del marketplace + copia en caché + registro).
  for (const name of wanted) {
    try { directInstall(name); } catch (err) { console.warn(`No se pudo instalar ${name} directamente: ${err.message}`); }
  }
  console.log('Cierra y vuelve a abrir Claude Code (o el IDE) para cargarlos.');
}

// clona el marketplace; si tiene versión fijada, trae y usa solo ese commit
function fetchMarketplace(name, market) {
  const url = `https://github.com/${MARKETPLACES[name].source.repo}.git`;
  const pin = PINNED[name];
  if (!fs.existsSync(path.join(market, '.git'))) {
    fs.mkdirSync(path.dirname(market), { recursive: true });
    if (pin) {
      execFileSync('git', ['init', '-q', market], { stdio: 'inherit' });
      execFileSync('git', ['-C', market, 'remote', 'add', 'origin', url], { stdio: 'inherit' });
    } else {
      execFileSync('git', ['clone', '--depth', '1', '-q', url, market], { stdio: 'inherit' });
    }
  } else if (!pin) {
    try { execFileSync('git', ['-C', market, 'pull', '-q', '--ff-only'], { stdio: 'inherit' }); }
    catch (err) { console.warn(`No se pudo actualizar ${market}; se usa la versión que hay: ${err.message}`); }
  }
  if (!pin) return execFileSync('git', ['-C', market, 'rev-parse', 'HEAD']).toString().trim();
  execFileSync('git', ['-C', market, 'fetch', '-q', '--depth', '1', 'origin', pin], { stdio: 'inherit' });
  execFileSync('git', ['-C', market, 'checkout', '-q', '--detach', pin], { stdio: 'inherit' });
  return pin;
}

// copia el contenido de un clon git (sin .git) a dst; si falla git archive o tar, copia los archivos
function copyPlugin(src, dst, commit) {
  fs.mkdirSync(dst, { recursive: true });
  try {
    const tar = execFileSync('git', ['-C', src, 'archive', commit], { maxBuffer: 1 << 30 });
    execFileSync('tar', ['-x'], { cwd: dst, input: tar, maxBuffer: 1 << 30 }); // cwd: evita rutas Windows en argumentos
  } catch {
    fs.cpSync(src, dst, { recursive: true, filter: p => !path.relative(src, p).split(path.sep).includes('.git') });
  }
}

function directInstall(name) {
  const id = `${name}@${name}`;
  const knownFile = path.join(PLUGINS, 'known_marketplaces.json');
  const installedFile = path.join(PLUGINS, 'installed_plugins.json');
  const known = readJson(knownFile, {});
  const installed = readJson(installedFile, { version: 2, plugins: {} });
  const plugins = installed.plugins || {};
  const current = (plugins[id] || [])[0];
  if (current && fs.existsSync(path.join(current.installPath, '.claude-plugin')) && (!PINNED[name] || current.gitCommitSha === PINNED[name])) {
    console.log(`${id} ya estaba instalado.`);
    return;
  }

  const market = path.join(PLUGINS, 'marketplaces', name);
  const sha = fetchMarketplace(name, market);
  const manifest = readJson(path.join(market, '.claude-plugin', 'plugin.json'), {});
  const version = manifest.version || sha.slice(0, 12);
  const dst = path.join(PLUGINS, 'cache', name, name, version);
  copyPlugin(market, dst, sha);

  const now = new Date().toISOString();
  writeJsonSafe(knownFile, { ...known, [name]: { source: MARKETPLACES[name].source, installLocation: market, lastUpdated: now } });
  writeJsonSafe(installedFile, {
    ...installed,
    plugins: {
      ...plugins,
      [id]: [{
        scope: 'user', installPath: dst, version, installedAt: now, lastUpdated: now, gitCommitSha: sha,
        entryDeclarations: { strict: false, relativeSource: './' }
      }]
    }
  });
  console.log(`Instalado ${id} (${version}, ${sha.slice(0, 12)}) en ${dst}`);
}

/** Copia de config sin config[section][key]; la misma config si no estaba (no hay nada que escribir). */
function without(config, section, key) {
  const group = config[section];
  if (!group || typeof group !== 'object' || !Object.prototype.hasOwnProperty.call(group, key)) return config;
  const { [key]: _gone, ...rest } = group;
  return { ...config, [section]: rest };
}

// los hooks de Codex y Gemini pueden apuntar a un hook.js de estas carpetas: borrarlas los rompería
function usedByOtherCli(dir) {
  const prefix = `${dir.replace(/\\/g, '/')}/`.toLowerCase();
  return Object.values(CLIS).some(cli => {
    try { return fs.readFileSync(cli.file(), 'utf8').toLowerCase().includes(prefix); } catch { return false; }
  });
}

function uninstall() {
  const id = 'agentopolis@agentopolis';
  const knownFile = path.join(PLUGINS, 'known_marketplaces.json'), installedFile = path.join(PLUGINS, 'installed_plugins.json');
  // se leen los tres antes de escribir: si uno está roto no se cambia nada
  const settings = readJson(SETTINGS, {}), known = readJson(knownFile, {}), installed = readJson(installedFile, {});
  const changes = [
    [SETTINGS, settings, without(without(settings, 'extraKnownMarketplaces', 'agentopolis'), 'enabledPlugins', id)],
    [installedFile, installed, without(installed, 'plugins', id)],
    [knownFile, known, without({ known }, 'known', 'agentopolis').known]
  ];
  for (const [file, before, after] of changes) if (after !== before) writeJsonSafe(file, after);
  // los datos del usuario (~/.claude/agentopolis) no se tocan
  for (const dir of ['cache', 'marketplaces'].map(d => path.join(PLUGINS, d, 'agentopolis'))) {
    if (!fs.existsSync(dir)) continue;
    if (usedByOtherCli(dir)) { console.warn(`Se conserva ${dir}: la usan los hooks de Codex o Gemini.`); continue; }
    try { fs.rmSync(dir, { recursive: true, force: true }); }
    catch (err) { console.warn(`No se pudo borrar ${dir} (cierra Claude Code y bórrala a mano): ${err.message}`); }
  }
  console.log('Agentopolis desinstalado. Reinicia Claude Code.');
}

// Claude Code a veces registra un plugin como instalado sin copiar sus archivos a la caché.
// Esto copia el contenido del marketplace (clon git) a la ruta que espera installed_plugins.json.
function repair() {
  const installed = readJson(path.join(PLUGINS, 'installed_plugins.json'), { plugins: {} });
  const known = readJson(path.join(PLUGINS, 'known_marketplaces.json'), {});
  let fixed = 0;
  for (const [id, entries] of Object.entries(installed.plugins || {})) {
    const market = id.split('@')[1];
    const src = known[market] && known[market].installLocation;
    for (const entry of entries) {
      const dst = entry.installPath;
      if (!dst || fs.existsSync(path.join(dst, '.claude-plugin')) || !src || !fs.existsSync(src)) continue;
      copyPlugin(src, dst, entry.gitCommitSha || 'HEAD');
      console.log(`Reparado ${id} → ${dst}`);
      fixed++;
    }
  }
  console.log(fixed ? 'Reinicia Claude Code.' : 'No había nada que reparar.');
}

// ---------- Codex y Gemini ----------
const HOOK = path.join(ROOT, 'office', 'hook.js').replace(/\\/g, '/');
// la ruta va entre comillas en una orden que interpreta cmd o sh: nada que pueda romperla o expandirse
const UNSAFE_PATH = /["%$`!]/;
const hookCommand = provider => `node "${HOOK}" --provider=${provider}`;
// nuestros hooks se reconocen por la orden exacta, también los de una instalación en otra carpeta
const isOurs = h => !!h && typeof h.command === 'string' && /^node "[^"]*\/office\/hook\.js" --provider=(claude|codex|gemini)$/.test(h.command);

/** Hooks de Codex: los mismos eventos que Claude Code. Timeout en segundos. */
function codexHooks(command) {
  // sin async: no todas las versiones de Codex lo admiten, y hook.js termina en menos de medio segundo
  const handler = { type: 'command', command, timeout: 10 };
  const events = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'SubagentStart', 'SubagentStop', 'Stop', 'SessionEnd'];
  return {
    ...Object.fromEntries(events.map(e => [e, [{ hooks: [handler] }]])),
    PostToolUse: [{ matcher: 'Agent|spawn_agent', hooks: [handler] }]
  };
}

/** Hooks de Gemini CLI. Timeout en milisegundos; Gemini espera a cada hook, así que corto. */
function geminiHooks(command) {
  const handler = { name: 'agentopolis', type: 'command', command, timeout: 3000 };
  const events = ['SessionStart', 'BeforeAgent', 'BeforeTool', 'Notification', 'AfterAgent', 'SessionEnd'];
  return {
    ...Object.fromEntries(events.map(e => [e, [{ hooks: [handler] }]])),
    AfterTool: [{ matcher: 'delegate_to_agent|codebase_investigator', hooks: [handler] }]
  };
}

// quita nuestros hooks de una lista de grupos { matcher, hooks: [...] } sin tocar los ajenos
const withoutOurs = groups => groups
  .map(g => (g && Array.isArray(g.hooks) ? { ...g, hooks: g.hooks.filter(h => !isOurs(h)) } : g))
  .filter(g => !g || !Array.isArray(g.hooks) || g.hooks.length > 0);

/** Devuelve una copia de hooks con los nuestros puestos (ours) o quitados (ours = null). */
function mergeHooks(existing, ours) {
  const base = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {};
  const out = {};
  for (const [event, groups] of Object.entries(base)) {
    if (!Array.isArray(groups)) { out[event] = groups; continue; } // otros ajustes del CLI
    const kept = withoutOurs(groups);
    if (kept.length) out[event] = kept;
  }
  for (const [event, groups] of Object.entries(ours || {})) out[event] = [...(out[event] || []), ...groups];
  return out;
}

const CLIS = {
  codex: {
    file: () => path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'hooks.json'),
    hooks: codexHooks,
    after: 'Abre Codex y acepta los hooks nuevos con /hooks (Codex pide revisarlos antes de usarlos).'
  },
  gemini: {
    file: () => path.join(os.homedir(), '.gemini', 'settings.json'),
    hooks: geminiHooks,
    after: 'Reinicia Gemini CLI. Puedes verlos con /hooks panel.'
  }
};

function setCliHooks(name, add) {
  if (add && UNSAFE_PATH.test(HOOK)) throw new Error(`Mueve el repositorio a una carpeta sin ${'" % $ ` !'} en la ruta: ${HOOK}`);
  const cli = CLIS[name];
  const file = cli.file();
  const config = readJson(file, {});
  const hooks = mergeHooks(config.hooks, add ? cli.hooks(hookCommand(name)) : null);
  writeJsonSafe(file, { ...config, hooks });
  console.log(add ? `Hooks de ${name} añadidos en ${file}. ${cli.after}` : `Hooks de ${name} quitados de ${file}.`);
  if (add) console.log(`Apuntan a ${HOOK}: no borres esta carpeta (o vuelve a ejecutar el instalador desde la nueva).`);
}

function main(argv) {
  const args = new Set(argv);
  const clis = Object.keys(CLIS).filter(n => args.has(`--${n}`) || args.has(`--uninstall-${n}`));
  if (clis.length) { for (const n of clis) setCliHooks(n, args.has(`--${n}`)); return; }
  if (args.has('--repair')) repair();
  else if (args.has('--uninstall')) uninstall();
  else install(args);
}

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}
module.exports = { pluginsFor, mergeHooks, codexHooks, geminiHooks, isOurs, hookCommand, writeJsonSafe, copyPlugin, PINNED };
