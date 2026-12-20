'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadOfficeConfig, openAppearance, FILES } = require('../office/config');
const { validateBranding, applyBranding, MAX_LOGO_CHARS } = require('../office/branding');
const { cleanSvg, createLogoArtist } = require('../office/logo');

const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64')}`;
const STYLE_IDS = Object.keys(JSON.parse(fs.readFileSync(FILES.styles, 'utf8')));
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><circle r="9"/></svg>';

function tempOffice(t, user) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-brand-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const files = { ...FILES, user: path.join(dir, 'office.json') };
  if (user !== undefined) fs.writeFileSync(files.user, typeof user === 'string' ? user : JSON.stringify(user));
  return files;
}
function open(t, files, onChange = () => {}) {
  const a = openAppearance(onChange, files);
  t.after(() => a.close());
  return a;
}
const saved = files => JSON.parse(fs.readFileSync(files.user, 'utf8'));

// ---------- configuración ----------
test('sin office.json propio sale la marca neutra y se pide crear la oficina', t => {
  const page = open(t, tempOffice(t)).page();
  assert.equal(page.brand.name, 'Agentopolis');
  assert.equal(page.setup, true);
  assert.equal(page.teams.length, 4);
  assert.deepEqual(Object.keys(page.styles), STYLE_IDS);
});

test('con nombre propio no se vuelve a preguntar', t => {
  assert.equal(open(t, tempOffice(t, { brand: { name: 'Faro' } })).page().setup, false);
});

test('el estilo se aplica entre el plugin y los cambios del usuario', t => {
  const files = tempOffice(t, { style: 'oceano', theme: { floor: '#123456', panel: { text: '#eeeeee' } }, people: { Iris: { hair: '#ff0000' } } });
  const cfg = loadOfficeConfig(undefined, files), style = JSON.parse(fs.readFileSync(files.styles, 'utf8')).oceano;
  assert.equal(cfg.theme.floor, '#123456');
  assert.equal(cfg.theme.wall, style.theme.wall);
  assert.equal(cfg.theme.panel.text, '#eeeeee');
  assert.equal(cfg.theme.panel.glass, style.theme.panel.glass);
  assert.deepEqual([cfg.people.Iris.hair, cfg.people.Iris.shirt, cfg.people.Iris.role], ['#ff0000', style.people.Iris.shirt, 'Coordinadora']);
});

test('un estilo que no existe vuelve al de por defecto', t => {
  for (const style of ['nada', '__proto__', 5]) {
    const cfg = loadOfficeConfig(undefined, tempOffice(t, { style }));
    assert.equal(cfg.style, 'clasico');
    assert.ok(cfg.theme.floor);
  }
});

test('todos los estilos definen los mismos colores', () => {
  const styles = Object.values(JSON.parse(fs.readFileSync(FILES.styles, 'utf8')));
  const keys = s => [Object.keys(s.theme).filter(k => k !== 'fontsUrl').sort(), Object.keys(s.theme.panel).sort()];
  for (const s of styles) { assert.ok(s.label); assert.deepEqual(keys(s), keys(styles[0])); }
});

// ---------- guardar ----------
test('guardar conserva lo que la ventana no edita y avisa una sola vez', t => {
  const files = tempOffice(t, { teams: [], people: { Iris: { shirt: '#fff' } }, theme: { floor: '#111111' } });
  let changes = 0;
  const a = open(t, files, () => { changes += 1; });
  assert.deepEqual(a.save({ name: 'Faro', tagline: 'Luz', style: 'oceano', accent: '#ff8800', logo: PNG }), { ok: true });
  const user = saved(files);
  assert.deepEqual([user.teams, user.people.Iris.shirt, user.theme.floor], [[], '#fff', '#111111']);
  assert.deepEqual(user.brand, { name: 'Faro', tagline: 'Luz', logo: PNG });
  assert.deepEqual([a.page().setup, a.page().accent, a.page().theme.accent], [false, '#ff8800', '#ff8800']);
  a.check(); // lo que haría la vigilancia del fichero
  assert.equal(changes, 1);
  assert.deepEqual(fs.readdirSync(path.dirname(files.user)), ['office.json']);
});

test('un office.json mal formado no se sobrescribe ni pide crear la oficina', t => {
  const files = tempOffice(t, '{ "brand": ');
  const a = open(t, files);
  assert.equal(a.page().setup, false);
  assert.ok(a.page().theme.floor);
  const res = a.save({ name: 'Faro', style: 'oceano' });
  assert.equal(res.ok, false);
  assert.match(res.error, /office\.json/);
  assert.equal(fs.readFileSync(files.user, 'utf8'), '{ "brand": ');
});

test('el logo y el wordmark se mantienen solo cuando corresponde', () => {
  const user = { brand: { name: 'Sol Mar', wordmark: ['Sol', 'Mar'], logo: 'x' } };
  const same = applyBranding(user, { name: 'Sol Mar', tagline: '', style: 'oceano', accent: null });
  assert.deepEqual(same.brand, { name: 'Sol Mar', wordmark: ['Sol', 'Mar'], logo: 'x', tagline: '' });
  const other = applyBranding(user, { name: 'Luna', tagline: '', style: 'oceano', accent: null, logo: PNG });
  assert.deepEqual(other.brand, { name: 'Luna', logo: PNG, tagline: '' });
  assert.deepEqual(user.brand.wordmark, ['Sol', 'Mar']); // el original no se toca
});

test('quitar el color propio devuelve el del estilo', () => {
  const base = { name: 'A', tagline: '', style: 'oceano' };
  const withAccent = applyBranding({ theme: { floor: '#111111' } }, { ...base, accent: '#ff8800' });
  assert.equal(withAccent.theme.panel.accent, '#ff8800');
  assert.deepEqual(applyBranding(withAccent, { ...base, accent: null }).theme, { floor: '#111111', panel: {} });
});

// ---------- validación ----------
test('valida nombre, lema, estilo, color y logo', () => {
  const good = { name: '  Mi\n oficina ', tagline: ' Hola ', style: 'oceano', accent: '#AABBCC', logo: PNG };
  assert.deepEqual(validateBranding(good, STYLE_IDS).value, { name: 'Mi oficina', tagline: 'Hola', style: 'oceano', accent: '#aabbcc', logo: PNG });
  const bad = [
    { name: ' ' }, { name: 5 }, { name: 'x'.repeat(41) }, { tagline: 'x'.repeat(61) }, { tagline: {} },
    { style: 'nada' }, { style: '__proto__' }, { accent: 'red' }, { accent: '#fff;}' },
    { logo: 'https://malo/x.png' }, { logo: 'data:image/svg+xml;base64,AAAA' }, { logo: null },
    { logo: `data:image/png;base64,${Buffer.from('no es un png').toString('base64')}` },
    { logo: PNG + 'A'.repeat(MAX_LOGO_CHARS) }
  ];
  for (const b of bad) {
    const r = validateBranding({ ...good, ...b }, STYLE_IDS);
    assert.equal(r.ok, false, JSON.stringify(b).slice(0, 60));
    assert.ok(r.error);
  }
  assert.equal('logo' in validateBranding({ name: 'A', style: 'oceano' }, STYLE_IDS).value, false);
});

// ---------- logo dibujado ----------
test('extrae el svg y rechaza lo peligroso', () => {
  assert.equal(cleanSvg(`Aquí va:\n\`\`\`svg\n${SVG}\n\`\`\``), SVG);
  assert.ok(cleanSvg('<svg viewBox="0 0 1 1"><use href="#a"/><path fill="url(#b)"/></svg>').includes('xmlns='));
  const inner = ['<script>1</script>', '<foreignObject/>', '<g onload="x()"/>', '<rect/onclick="x()"/>', '<image href="https://malo/x"/>', '<image xlink:href="data:image/png,x"/>',
    '<path fill="url(https://malo)"/>', '<style>@import "x"</style>', 'x'.repeat(70000)];
  for (const i of inner) assert.equal(cleanSvg(`<svg xmlns="http://www.w3.org/2000/svg">${i}</svg>`), null, i.slice(0, 40));
  assert.equal(cleanSvg('no puedo'), null);
});

function fakeArtist(claudePath = () => 'claude') {
  const sent = [], calls = [];
  const execFile = (exe, args, opts, done) => {
    const call = { args, opts, done, input: null, killed: false };
    calls.push(call);
    return { stdin: { on() {}, end(s) { call.input = s; } }, kill() { call.killed = true; } };
  };
  return { sent, calls, artist: createLogoArtist({ execFile, claudePath, env: { CLAUDECODE: '1' }, cwd: os.tmpdir(), emit: m => sent.push(m) }) };
}
const reply = (result, is_error = false) => JSON.stringify({ type: 'result', is_error, result });

test('Claude dibuja sin herramientas y con la descripción fuera de la línea de órdenes', () => {
  const f = fakeArtist();
  f.artist.draw({ id: 1, description: '  un faro --x ' });
  const { args, opts, input, done } = f.calls[0];
  assert.equal(args[args.indexOf('--tools') + 1], '');
  for (const flag of ['-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence']) assert.ok(args.includes(flag), flag);
  assert.ok(!args.some(a => a.includes('faro')));
  assert.match(input, /un faro --x/);
  assert.equal(opts.env.CLAUDECODE, undefined);
  assert.ok(opts.timeout > 0);
  done(null, reply(SVG));
  assert.deepEqual(f.sent, [{ type: 'logo:done', id: 1, svg: SVG }]);
});

test('cada fallo del dibujo tiene su explicación', () => {
  const cases = [
    [null, reply('Not logged in · Please run /login', true), /sesión/],
    [Object.assign(new Error('x'), { code: 1 }), reply("You've hit your session limit", true), /límite/],
    [Object.assign(new Error('x'), { killed: true }), '', /tardado/],
    [Object.assign(new Error('x'), { code: 1 }), 'basura', /No se ha podido/],
    [null, reply('no puedo dibujar eso'), /No se ha podido/]
  ];
  for (const [err, out, expected] of cases) {
    const f = fakeArtist();
    f.artist.draw({ id: 7, description: 'un faro' });
    f.calls[0].done(err, out);
    assert.equal(f.sent.length, 1);
    assert.deepEqual([f.sent[0].type, f.sent[0].id], ['logo:error', 7]);
    assert.match(f.sent[0].text, expected);
  }
});

test('sin descripción o sin Claude Code no se lanza nada', () => {
  const none = fakeArtist(() => null);
  none.artist.draw({ id: 1, description: 'un faro' });
  assert.match(none.sent[0].text, /Claude Code/);
  const f = fakeArtist();
  for (const description of ['  ', 5, 'x'.repeat(301)]) f.artist.draw({ id: 2, description });
  assert.equal(f.calls.length, 0);
  assert.equal(f.sent.length, 3);
});

test('solo hay un dibujo a la vez y el cancelado no responde', () => {
  const f = fakeArtist();
  f.artist.draw({ id: 1, description: 'a' });
  f.artist.draw({ id: 2, description: 'b' });
  assert.equal(f.calls[0].killed, true);
  f.calls[0].done(Object.assign(new Error('x'), { killed: true }), '');
  assert.deepEqual(f.sent, []);
  f.artist.cancel();
  assert.equal(f.calls[1].killed, true);
  f.calls[1].done(null, reply(SVG));
  assert.deepEqual(f.sent, []);
});
