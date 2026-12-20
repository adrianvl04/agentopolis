#!/usr/bin/env node
// Agentopolis: instalador para quien usa Claude Code desde el IDE (VS Code, Antigravity, Cursor…),
// donde el comando /plugin no está disponible.
//
//   node scripts/install.js            → activa agentopolis + ECC en ~/.claude/settings.json
//   node scripts/install.js --no-ecc   → solo agentopolis
//   node scripts/install.js --repair   → repara plugins marcados como instalados pero sin archivos
//   node scripts/install.js --uninstall→ quita agentopolis de settings.json
//
// Antes de tocar settings.json guarda una copia: settings.json.bak-<fecha>.
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const CLAUDE = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const SETTINGS = path.join(CLAUDE, 'settings.json');
const PLUGINS = path.join(CLAUDE, 'plugins');
const args = new Set(process.argv.slice(2));

const MARKETPLACES = {
  agentopolis: { source: { source: 'github', repo: 'adrianvl04/agentopolis' } },
  ecc: { source: { source: 'github', repo: 'affaan-m/ECC' } }
};

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw new Error(`No se puede leer ${file}: ${err.message}`);
  }
}

function writeSettings(settings) {
  fs.mkdirSync(CLAUDE, { recursive: true });
  if (fs.existsSync(SETTINGS)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(SETTINGS, `${SETTINGS}.bak-${stamp}`);
  }
  fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2) + '\n');
}

function install() {
  const settings = readJson(SETTINGS, {});
  const wanted = args.has('--no-ecc') ? ['agentopolis'] : ['agentopolis', 'ecc'];
  const extra = { ...(settings.extraKnownMarketplaces || {}) };
  const enabled = { ...(settings.enabledPlugins || {}) };
  for (const name of wanted) {
    extra[name] = extra[name] || MARKETPLACES[name];
    enabled[`${name}@${name}`] = true;
  }
  writeSettings({ ...settings, extraKnownMarketplaces: extra, enabledPlugins: enabled });
  console.log(`Activado en ${SETTINGS}: ${wanted.map(n => `${n}@${n}`).join(', ')}`);
  // La extensión del IDE no siempre descarga los plugins declarados en settings.json:
  // los instalamos directamente (clon del marketplace + copia en caché + registro).
  for (const name of wanted) {
    try { directInstall(name); } catch (err) { console.warn(`No se pudo instalar ${name} directamente: ${err.message}`); }
  }
  console.log('Cierra y vuelve a abrir Claude Code (o el IDE) para cargarlos.');
}

function directInstall(name) {
  const id = `${name}@${name}`;
  const knownFile = path.join(PLUGINS, 'known_marketplaces.json');
  const installedFile = path.join(PLUGINS, 'installed_plugins.json');
  const known = readJson(knownFile, {});
  const installed = readJson(installedFile, { version: 2, plugins: {} });
  installed.plugins = installed.plugins || {};
  const current = (installed.plugins[id] || [])[0];
  if (current && fs.existsSync(path.join(current.installPath, '.claude-plugin'))) {
    console.log(`${id} ya estaba instalado.`);
    return;
  }

  const repo = MARKETPLACES[name].source.repo;
  const market = path.join(PLUGINS, 'marketplaces', name);
  if (!fs.existsSync(path.join(market, '.git'))) {
    fs.mkdirSync(path.dirname(market), { recursive: true });
    execFileSync('git', ['clone', '--depth', '1', '-q', `https://github.com/${repo}.git`, market], { stdio: 'inherit' });
  }
  const sha = execFileSync('git', ['-C', market, 'rev-parse', 'HEAD']).toString().trim();
  const manifest = readJson(path.join(market, '.claude-plugin', 'plugin.json'), {});
  const version = manifest.version || sha.slice(0, 12);
  const dst = path.join(PLUGINS, 'cache', name, name, version);
  fs.mkdirSync(dst, { recursive: true });
  const tar = execFileSync('git', ['-C', market, 'archive', 'HEAD'], { maxBuffer: 1 << 30 });
  execFileSync('tar', ['-x'], { cwd: dst, input: tar, maxBuffer: 1 << 30 }); // cwd: evita rutas Windows en argumentos

  const now = new Date().toISOString();
  known[name] = { source: MARKETPLACES[name].source, installLocation: market, lastUpdated: now };
  installed.plugins[id] = [{
    scope: 'user', installPath: dst, version, installedAt: now, lastUpdated: now, gitCommitSha: sha,
    entryDeclarations: { strict: false, relativeSource: './' }
  }];
  fs.mkdirSync(PLUGINS, { recursive: true });
  fs.writeFileSync(knownFile, JSON.stringify(known, null, 2));
  fs.writeFileSync(installedFile, JSON.stringify(installed, null, 2));
  console.log(`Instalado ${id} (${version}) en ${dst}`);
}

function uninstall() {
  const settings = readJson(SETTINGS, {});
  const extra = { ...(settings.extraKnownMarketplaces || {}) };
  const enabled = { ...(settings.enabledPlugins || {}) };
  delete extra.agentopolis;
  delete enabled['agentopolis@agentopolis'];
  writeSettings({ ...settings, extraKnownMarketplaces: extra, enabledPlugins: enabled });
  console.log('Agentopolis desactivado. Reinicia Claude Code.');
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
      fs.mkdirSync(dst, { recursive: true });
      try {
        const tar = execFileSync('git', ['-C', src, 'archive', entry.gitCommitSha || 'HEAD'], { maxBuffer: 1 << 30 });
        execFileSync('tar', ['-x'], { cwd: dst, input: tar, maxBuffer: 1 << 30 });
      } catch {
        fs.cpSync(src, dst, { recursive: true, filter: p => !p.split(path.sep).includes('.git') });
      }
      console.log(`Reparado ${id} → ${dst}`);
      fixed++;
    }
  }
  console.log(fixed ? 'Reinicia Claude Code.' : 'No había nada que reparar.');
}

try {
  if (args.has('--repair')) repair();
  else if (args.has('--uninstall')) uninstall();
  else install();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
