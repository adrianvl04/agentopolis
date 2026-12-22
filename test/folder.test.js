'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createCopies, problemWith } = require('../office/queue/copies');

const ID = 'ab12cd34';
const IS_WIN = process.platform === 'win32';

async function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'carpeta-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const mine = path.join(root, 'mía'), work = path.join(root, 'work'), backups = path.join(root, 'backups');
  const put = (dir, files) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); } };
  put(mine, { 'informe.docx': Buffer.from([0, 1, 2, 13, 10, 255]), 'notas/uno.txt': 'uno\r\n', 'viejo.txt': 'viejo', 'node_modules/x.js': 'x', '~$informe.docx': 'bloqueo' });
  const copies = createCopies(work, backups);
  const place = await copies.prepare(ID, mine, 'x');
  const dir = copies.dirOf(ID);
  const read = f => { try { return fs.readFileSync(path.join(mine, f), 'latin1'); } catch { return null; } };
  /** El trabajo típico de un agente: uno nuevo, uno cambiado y uno borrado. */
  const agent = () => { put(dir, { 'informe.docx': 'nuevo', 'sub/extra.txt': 'extra' }); fs.rmSync(path.join(dir, 'viejo.txt')); return copies.snapshot(ID, place.base, 'x'); };
  return { root, mine, dir, copies, place, put, read, agent, backup: path.join(backups, ID) };
}

test('se copia lo útil sin tocar la carpeta, y el resultado dice qué cambia', async t => {
  const s = await setup(t);
  assert.deepEqual([s.place.mode, s.place.branch], ['folder', null]);
  assert.deepEqual(fs.readdirSync(s.dir).sort(), ['.git', 'informe.docx', 'notas', 'viejo.txt']);
  assert.deepEqual((await s.copies.snapshot(ID, s.place.base, 'x')).files, []); // ni un salto de línea cambia solo
  const { changes, files } = await s.agent();
  assert.deepEqual(changes, { added: ['sub/extra.txt'], changed: ['informe.docx'], removed: ['viejo.txt'] });
  assert.equal(files.length, 3);
  assert.deepEqual([s.read('informe.docx').length, s.read('viejo.txt')], [6, 'viejo']);
});

test('guardar aplica solo los cambios y deshacer lo deja como estaba', async t => {
  const s = await setup(t), before = s.read('informe.docx'), { print } = await s.agent();
  s.put(s.mine, { 'mio.txt': 'otra cosa' });
  assert.equal(await s.copies.save(ID, s.mine, print), null);
  assert.deepEqual(['informe.docx', 'sub/extra.txt', 'viejo.txt', 'notas/uno.txt', 'mio.txt'].map(s.read), ['nuevo', 'extra', null, 'uno\r\n', 'otra cosa']);
  await s.copies.undo(ID);
  assert.deepEqual(['informe.docx', 'sub/extra.txt', 'viejo.txt', 'mio.txt'].map(s.read), [before, null, 'viejo', 'otra cosa']);
  assert.equal(fs.existsSync(s.backup), false);
});

test('si el usuario ha cambiado uno de esos ficheros no se toca ninguno', async t => {
  for (const [file, content] of [['informe.docx', 'mío'], ['sub/extra.txt', 'mío'], ['viejo.txt', 'mío']]) {
    const s = await setup(t), { print } = await s.agent();
    s.put(s.mine, { [file]: content });
    const before = ['informe.docx', 'sub/extra.txt', 'viejo.txt'].map(s.read);
    await assert.rejects(s.copies.save(ID, s.mine, print), /ha cambiado en tu carpeta/);
    assert.deepEqual(['informe.docx', 'sub/extra.txt', 'viejo.txt'].map(s.read), before);
  }
});

test('deshacer no pisa lo que el usuario haya hecho después', async t => {
  const s = await setup(t), { print } = await s.agent();
  await s.copies.save(ID, s.mine, print);
  s.put(s.mine, { 'informe.docx': 'retocado' });
  await assert.rejects(s.copies.undo(ID), /ha cambiado/);
  assert.deepEqual(['informe.docx', 'sub/extra.txt', 'viejo.txt'].map(s.read), ['retocado', 'extra', null]);
});

test('si un fichero no se puede escribir, los demás vuelven a su estado', { skip: !IS_WIN }, async t => {
  const s = await setup(t), before = s.read('informe.docx'), { print } = await s.agent();
  // uno de solo lectura se comporta como uno abierto en Word: Windows no deja sustituirlo
  fs.chmodSync(path.join(s.mine, 'informe.docx'), 0o444);
  await assert.rejects(s.copies.save(ID, s.mine, print), /abierto en otro programa o protegido[\s\S]*No se ha cambiado nada/);
  fs.chmodSync(path.join(s.mine, 'informe.docx'), 0o666);
  assert.deepEqual(['informe.docx', 'sub/extra.txt', 'viejo.txt'].map(s.read), [before, null, 'viejo']);
  assert.deepEqual(fs.readdirSync(s.mine).filter(f => f.includes('.oficina-')), []);
});

test('si la copia ya no es la que se enseñó, se vuelve a preguntar', async t => {
  const s = await setup(t), { print } = await s.agent();
  s.put(s.dir, { 'otro.txt': 'otro' });
  const again = await s.copies.save(ID, s.mine, print);
  assert.ok(again.files.includes('otro.txt'));
  s.put(s.dir, { 'otro.txt': 'mismo nombre, otro contenido' });
  assert.notEqual(await s.copies.save(ID, s.mine, again.print), null);
  assert.equal(s.read('otro.txt'), null);
});

test('un enlace no saca nada fuera de la carpeta', { skip: !IS_WIN }, async t => {
  const s = await setup(t), out = path.join(s.root, 'fuera');
  fs.mkdirSync(out);
  const { print } = await s.agent();
  fs.symlinkSync(out, path.join(s.mine, 'sub'), 'junction');
  await assert.rejects(s.copies.save(ID, s.mine, print), /enlace a otra carpeta/);
  assert.deepEqual(fs.readdirSync(out), []);
  fs.symlinkSync(out, path.join(s.dir, 'atajo'), 'junction');
  await assert.rejects(s.copies.snapshot(ID, s.place.base, 'x'), /enlaces/);
});

test('lo que toca quien solo mira no llega al resultado', async t => {
  const s = await setup(t), reading = await s.copies.reader(ID);
  fs.writeFileSync(path.join(reading, 'informe.docx'), 'roto');
  fs.writeFileSync(path.join(reading, 'script.py'), 'x');
  assert.deepEqual((await s.copies.snapshot(ID, s.place.base, 'x')).files, []);
  assert.equal(await s.copies.reader(ID), reading);
  assert.equal(fs.existsSync(path.join(reading, 'script.py')), false);
});

test('sirve cualquier carpeta, pero un repositorio tiene que estar listo', async t => {
  const s = await setup(t);
  assert.equal(await problemWith(s.mine), null);
  assert.match(await problemWith(path.join(s.root, 'no-existe')), /No se puede leer/);
  fs.mkdirSync(path.join(s.mine, '.git'));
  assert.match(await problemWith(s.mine), /repositorio/);
});

test('si la oficina se cierra a mitad de guardar, se puede terminar o deshacer', async t => {
  for (const end of ['save', 'undo']) {
    const s = await setup(t), before = s.read('informe.docx'), { print } = await s.agent();
    await s.copies.save(ID, s.mine, print);
    // como si solo hubiera dado tiempo al primero: los otros siguen como antes
    s.put(s.mine, { 'viejo.txt': 'viejo' });
    fs.rmSync(path.join(s.mine, 'sub/extra.txt'));
    if (end === 'save') await s.copies.save(ID, s.mine, print);
    if (end === 'save') assert.deepEqual(['informe.docx', 'sub/extra.txt', 'viejo.txt'].map(s.read), ['nuevo', 'extra', null]);
    await s.copies.undo(ID);
    assert.deepEqual(['informe.docx', 'sub/extra.txt', 'viejo.txt'].map(s.read), [before, null, 'viejo']);
  }
});

test('cambiar solo las mayúsculas de un nombre no es otro fichero', { skip: !IS_WIN }, async t => {
  const s = await setup(t);
  fs.renameSync(path.join(s.dir, 'viejo.txt'), path.join(s.dir, 'Viejo.TXT'));
  assert.deepEqual((await s.copies.snapshot(ID, s.place.base, 'x')).files, []);
  s.put(s.dir, { 'Viejo.TXT': 'otro' });
  const { print, changes } = await s.copies.snapshot(ID, s.place.base, 'x');
  assert.deepEqual(changes.changed, ['viejo.txt']);
  assert.equal(await s.copies.save(ID, s.mine, print), null);
  assert.equal(s.read('viejo.txt'), 'otro');
});
