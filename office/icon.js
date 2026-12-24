// Agentopolis: el logo de la oficina como icono de Windows, para los accesos directos y la ventana.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { isPng, PNG_PREFIX } = require('./branding');

const HEADER = 22; // cabecera del .ico (6 bytes) y su única entrada (16)
const MAX_SIDE = 256;
const IHDR_END = 24; // hasta aquí llegan el ancho y el alto en un PNG
const OURS = /^logo-[0-9a-f]{12}\.ico$/;

/** Un .ico admite un PNG tal cual. @returns {Buffer | null} null si el logo no sirve de icono */
function icoFromLogo(logo) {
  if (!isPng(logo)) return null;
  const png = Buffer.from(logo.slice(PNG_PREFIX.length), 'base64');
  if (png.length < IHDR_END) return null;
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
  if (!w || !h || w > MAX_SIDE || h > MAX_SIDE) return null;
  const head = Buffer.alloc(HEADER);
  head.writeUInt16LE(1, 2); // tipo: icono
  head.writeUInt16LE(1, 4); // una imagen
  head[6] = w % MAX_SIDE; head[7] = h % MAX_SIDE; // 256 se escribe como 0
  head.writeUInt16LE(1, 10);
  head.writeUInt16LE(32, 12);
  head.writeUInt32LE(png.length, 14);
  head.writeUInt32LE(HEADER, 18);
  return Buffer.concat([head, png]);
}

const oldIcons = (dir, keep) => fs.readdirSync(dir).filter(n => OURS.test(n) && n !== keep);

/**
 * Guarda el icono. El nombre cambia con el logo: Windows recuerda los iconos por su ruta.
 * @returns {{ name: string | null, changed: boolean }} name null: se usa el icono neutro del programa.
 *   changed: los accesos directos pueden apuntar a otro icono (también si la vez anterior quedó a medias)
 */
function writeIcon(dir, logo) {
  const ico = icoFromLogo(logo);
  if (!ico) return { name: null, changed: oldIcons(dir, null).length > 0 };
  const name = `logo-${crypto.createHash('sha256').update(ico).digest('hex').slice(0, 12)}.ico`;
  const file = path.join(dir, name), isNew = !fs.existsSync(file);
  if (isNew) {
    fs.writeFileSync(`${file}.tmp`, ico);
    fs.renameSync(`${file}.tmp`, file);
  }
  return { name, changed: isNew || oldIcons(dir, name).length > 0 };
}

/** Borra los iconos anteriores; solo cuando los accesos directos ya usan el nuevo. */
function dropOldIcons(dir, keep) {
  for (const n of oldIcons(dir, keep)) fs.rmSync(path.join(dir, n), { force: true });
}

// solo cambia los accesos que ya existen y abren esta aplicación
const SHORTCUTS = `
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject WScript.Shell
foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
  $file = Join-Path $dir 'Oficina Virtual.lnk'
  if (-not (Test-Path -LiteralPath $file)) { continue }
  $link = $shell.CreateShortcut($file)
  if ($link.TargetPath -ne $env:AGENTOPOLIS_EXE) { continue }
  $link.IconLocation = $env:AGENTOPOLIS_ICON + ',0'
  $link.Save()
}
`;

/** Orden que pone el icono en los accesos directos. */
function shortcutCommand(dir, name, env) {
  const exe = path.join(dir, 'app', 'Agentopolis.exe');
  return {
    file: path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: ['-NoProfile', '-NonInteractive', '-Command', SHORTCUTS],
    options: { windowsHide: true, env: { ...env, AGENTOPOLIS_EXE: exe, AGENTOPOLIS_ICON: name ? path.join(dir, name) : exe } }
  };
}

module.exports = { icoFromLogo, writeIcon, dropOldIcons, shortcutCommand };
