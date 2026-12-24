'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { icoFromLogo, writeIcon, dropOldIcons, shortcutCommand } = require('../office/icon');

function logo(w, h = w, extra = 0) {
  const b = Buffer.alloc(25, extra);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return `data:image/png;base64,${b.toString('base64')}`;
}
function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-icon-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  return dir;
}

test('el logo se guarda entero dentro del .ico', () => {
  const ico = icoFromLogo(logo(256));
  assert.deepEqual([...ico.subarray(0, 8)], [0, 0, 1, 0, 1, 0, 0, 0]);
  assert.equal(ico.readUInt32LE(14), 25);
  assert.equal(ico.readUInt32LE(18), 22);
  assert.equal(ico.subarray(22).toString('base64'), logo(256).split(',')[1]);
  assert.equal(icoFromLogo(logo(48))[6], 48);
});

test('sin logo, o con uno que no sirve de icono, queda el neutro', t => {
  const dir = tempDir(t);
  for (const bad of [undefined, 'https://example.com/a.png', logo(257), logo(0), 'data:image/png;base64,iVBORw0KGgo=']) {
    assert.deepEqual(writeIcon(dir, bad), { name: null, changed: false });
  }
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('cambiar de logo cambia el nombre y el anterior se borra al final', t => {
  const dir = tempDir(t);
  const a = writeIcon(dir, logo(256));
  assert.equal(a.changed, true);
  assert.deepEqual(writeIcon(dir, logo(256)), { name: a.name, changed: false });
  const b = writeIcon(dir, logo(256, 256, 1));
  assert.notEqual(b.name, a.name);
  assert.equal(writeIcon(dir, logo(256, 256, 1)).changed, true, 'si quedó a medias se repite');
  fs.writeFileSync(path.join(dir, 'otro.ico'), '');
  dropOldIcons(dir, b.name);
  assert.deepEqual(fs.readdirSync(dir).sort(), [b.name, 'otro.ico'].sort());
  assert.equal(writeIcon(dir, logo(256, 256, 1)).changed, false);
});

test('las rutas van en el entorno y sin logo se usa el icono del programa', () => {
  const exe = path.join('C:\\datos', 'app', 'Agentopolis.exe');
  const own = shortcutCommand('C:\\datos', 'logo-0123456789ab.ico', {});
  assert.equal(own.options.env.AGENTOPOLIS_ICON, path.join('C:\\datos', 'logo-0123456789ab.ico'));
  assert.ok(!own.args.join(' ').includes('datos'));
  assert.equal(shortcutCommand('C:\\datos', null, {}).options.env.AGENTOPOLIS_ICON, exe);
});
