#!/usr/bin/env node
// Agentopolis: instala la aplicación de escritorio en ~/.claude/agentopolis/app (Windows).
//
//   node scripts/install-app.js                  → instala o actualiza, con accesos directos
//   node scripts/install-app.js --no-shortcuts   → sin accesos directos
//
// Usa solo lo que Windows ya trae: csc.exe (.NET Framework), tar.exe y WebView2 (Edge).
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { writeIcon } = require('../office/icon');
const { loadOfficeConfig } = require('../office/config');

const REPO = path.join(__dirname, '..');
const DATA = process.env.AGENTOPOLIS_HOME || path.join(os.homedir(), '.claude', 'agentopolis');
const DEST = path.join(DATA, 'app');
const EXE = path.join(DEST, 'Agentopolis.exe');
const WIN = process.env.SystemRoot || 'C:\\Windows';
const CSC = path.join(WIN, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const TAR = path.join(WIN, 'System32', 'tar.exe');
const POWERSHELL = path.join(WIN, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const CONPTY = path.join(DEST, 'node_modules', 'node-pty', 'prebuilds', 'win32-x64', 'conpty.node');

// versión y huella fijadas: si la descarga no coincide, no se instala
const SDK = {
  version: '1.0.4402.50',
  sha256: 'ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b',
  files: ['lib/net462/Microsoft.Web.WebView2.Core.dll', 'lib/net462/Microsoft.Web.WebView2.WinForms.dll', 'runtimes/win-x64/native/WebView2Loader.dll']
};
const say = text => process.stdout.write(`${text}\n`);

function checkSystem() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('La aplicación de escritorio es solo para Windows de 64 bits.');
  for (const f of [CSC, TAR, POWERSHELL]) if (!fs.existsSync(f)) throw new Error(`Falta ${f}, que debería venir con Windows.`);
}

// la aplicación abierta bloquea sus propios ficheros
function checkClosed() {
  for (const f of [EXE, CONPTY]) { // la ventana y las terminales de su proceso de fondo
    if (!fs.existsSync(f)) continue;
    try { fs.closeSync(fs.openSync(f, 'r+')); }
    catch { throw new Error('La oficina está abierta. Ciérrala y vuelve a ejecutar este instalador.'); }
  }
}

async function installSdk(tmp) {
  const url = `https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/${SDK.version}/microsoft.web.webview2.${SDK.version}.nupkg`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`No se pudo descargar WebView2 SDK (${res.status}).`);
  const zip = Buffer.from(await res.arrayBuffer());
  if (crypto.createHash('sha256').update(zip).digest('hex') !== SDK.sha256) throw new Error('La descarga de WebView2 SDK no coincide con la esperada. No se instala.');
  fs.writeFileSync(path.join(tmp, 'sdk.zip'), zip);
  execFileSync(TAR, ['-xf', 'sdk.zip', ...SDK.files], { cwd: tmp });
  for (const f of SDK.files) fs.copyFileSync(path.join(tmp, f), path.join(DEST, path.basename(f)));
}

function installNodePty() {
  for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(REPO, 'app', f), path.join(DEST, f));
  // npm es un .cmd: se ejecuta su .js con este mismo node para no pasar por cmd.exe
  const npm = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (!fs.existsSync(npm)) throw new Error(`No encuentro npm junto a ${process.execPath}.`);
  // node-pty ya trae los binarios de Windows compilados: no hace falta ejecutar sus scripts
  execFileSync(process.execPath, [npm, 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: DEST, stdio: 'inherit' });
  trimPrebuilds(path.join(DEST, 'node_modules', 'node-pty', 'prebuilds'));
}

// fuera lo de otros sistemas y los símbolos de depuración: unos 60 MB
function trimPrebuilds(dir) {
  for (const name of fs.readdirSync(dir)) {
    if (name !== 'win32-x64') fs.rmSync(path.join(dir, name), { recursive: true });
  }
  const own = path.join(dir, 'win32-x64');
  for (const name of fs.readdirSync(own)) if (name.endsWith('.pdb')) fs.rmSync(path.join(own, name));
}

function compile() {
  const refs = SDK.files.slice(0, 2).map(f => `/r:${path.join(DEST, path.basename(f))}`);
  execFileSync(CSC, ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001', `/out:${EXE}`,
    `/win32icon:${path.join(REPO, 'app', 'agentopolis.ico')}`, ...refs, path.join(REPO, 'app', 'Agentopolis.cs')], { stdio: 'inherit' });
}

function copyOffice() {
  fs.rmSync(path.join(DEST, 'office'), { recursive: true, force: true });
  fs.cpSync(path.join(REPO, 'office'), path.join(DEST, 'office'), { recursive: true });
  fs.writeFileSync(path.join(DEST, 'node-path.txt'), process.execPath);
}

// crea los accesos y retira el antiguo, que apuntaba a la dirección http
const SHORTCUTS = `
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject WScript.Shell
$desktop = [Environment]::GetFolderPath('Desktop')
foreach ($dir in @($desktop, [Environment]::GetFolderPath('Programs'))) {
  $link = $shell.CreateShortcut((Join-Path $dir 'Oficina Virtual.lnk'))
  $link.TargetPath = $env:AGENTOPOLIS_EXE
  $link.IconLocation = $env:AGENTOPOLIS_ICON + ',0'
  $link.WorkingDirectory = Split-Path $env:AGENTOPOLIS_EXE
  $link.Description = 'Agentopolis: oficina virtual con Claude Code'
  $link.Save()
}
$old = Join-Path $desktop 'Oficina Virtual.url'
if ((Test-Path $old) -and (Select-String -Path $old -Pattern '127.0.0.1:4777' -SimpleMatch -Quiet)) { Remove-Item $old }
`;
function createShortcuts() {
  const { name } = writeIcon(DATA, loadOfficeConfig().brand.logo); // al actualizar se mantiene el logo de cada uno
  const icon = name ? path.join(DATA, name) : EXE;
  execFileSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', SHORTCUTS], { stdio: 'inherit', env: { ...process.env, AGENTOPOLIS_EXE: EXE, AGENTOPOLIS_ICON: icon } });
}

async function main() {
  checkSystem();
  checkClosed();
  fs.mkdirSync(DEST, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agentopolis-'));
  try {
    say('1/4 Descargando WebView2 SDK…'); await installSdk(tmp);
    say('2/4 Instalando la terminal…'); installNodePty();
    say('3/4 Compilando la ventana…'); compile();
    say('4/4 Copiando la oficina…'); copyOffice();
    if (!process.argv.includes('--no-shortcuts')) createShortcuts();
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  say(`Listo: ${EXE}`);
}

main().catch(err => { console.error(`Error: ${err.message}`); process.exit(1); });
