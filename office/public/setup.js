// Ventana «Tu oficina»: nombre, lema, logo, estilo y color. Sale sola la primera vez; después, con 🎨.
import { on, send } from './bridge.js';
import { inkFor } from './decor.js';

const $ = s => document.querySelector(s);
const LOGO_PX = 256;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const NO_NAME = 'Tu oficina';
const FONT_INITIALS = '"Inter", "Segoe UI", sans-serif';
const SVG_NS = 'http://www.w3.org/2000/svg';

const dialog = $('#setup'), form = $('#setupForm'), errorBox = $('#setupError'), drawStatus = $('#drawStatus'), drawBtn = $('#drawBtn');
const nameInput = $('#setupName'), taglineInput = $('#setupTagline'), ownAccent = $('#setupOwnAccent'), accentInput = $('#setupAccent');

let cfg = null; // lo que manda la aplicación: { brand, style, styles, accent, setup }
let images = {}; // PNG de cada opción de logo: { keep, image, draw }
let drawing = null; // número del dibujo pedido a Claude que se está esperando
let drawCount = 0;
let closing = false; // guardado: la página se va a recargar

const picked = name => (form.querySelector(`input[name="${name}"]:checked`) || {}).value;
const pick = (name, value) => { const el = [...form.elements[name]].find(i => i.value === value); if (el) el.checked = true; };
const themeNow = () => cfg.styles[picked('style')].theme;
const accentNow = () => (ownAccent.checked ? accentInput.value : themeNow().accent);

// ---------------------------------------------------------------- imágenes
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('imagen no válida'));
    img.src = src;
  });
}

// todo logo acaba siendo un PNG cuadrado: un SVG nunca se guarda ni entra en la página
async function toPng(src) {
  const img = await loadImage(src);
  const w = img.naturalWidth || LOGO_PX, h = img.naturalHeight || LOGO_PX, k = LOGO_PX / Math.max(w, h);
  return paint(ctx => ctx.drawImage(img, (LOGO_PX - w * k) / 2, (LOGO_PX - h * k) / 2, w * k, h * k));
}

function paint(draw) {
  const c = document.createElement('canvas');
  c.width = c.height = LOGO_PX;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  draw(ctx);
  return c.toDataURL('image/png');
}

function initialsLogo(name, color) {
  const letters = (name.trim() || NO_NAME).split(/\s+/).slice(0, 2).map(w => [...w][0] || '').join('').toUpperCase();
  return paint(ctx => {
    ctx.fillStyle = color; ctx.beginPath(); ctx.roundRect(0, 0, LOGO_PX, LOGO_PX, 56); ctx.fill();
    ctx.fillStyle = inkFor(color); ctx.font = `800 ${letters.length > 1 ? 112 : 144}px ${FONT_INITIALS}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(letters, LOGO_PX / 2, LOGO_PX / 2 + 8);
  });
}

const logoNow = () => (picked('logo') === 'initials' ? initialsLogo(nameInput.value, accentNow()) : images[picked('logo')] || null);

// ---------------------------------------------------------------- vista previa
function shape(svg, points, fill) {
  const p = document.createElementNS(SVG_NS, 'polygon');
  p.setAttribute('points', points); p.setAttribute('fill', fill);
  svg.appendChild(p);
}
/** Sala en miniatura con los colores de un estilo. */
function miniRoom(theme, accent) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 -6 200 128'); svg.setAttribute('aria-hidden', 'true');
  shape(svg, '10,66 100,111 190,66 190,74 100,119 10,74', theme.plinth);
  shape(svg, '100,21 190,66 100,111 10,66', theme.floor);
  shape(svg, '10,66 10,42 100,-3 100,21', theme.wall);
  shape(svg, '190,66 190,42 100,-3 100,21', `color-mix(in srgb, ${theme.wall} 88%, #000)`);
  for (const x of [26, 54]) shape(svg, `${x},${52 - (x - 10) / 2 + 2} ${x + 16},${44 - (x - 10) / 2 + 2} ${x + 16},${54 - (x - 10) / 2 + 2} ${x},${62 - (x - 10) / 2 + 2}`, theme.window);
  shape(svg, '122,20 166,42 166,55 122,33', '#16161c');
  shape(svg, '122,31 166,53 166,55 122,33', accent);
  shape(svg, '28,74 118,29 120,30 30,75', theme.lanes[0]);
  for (const [x, y] of [[62, 62], [100, 81], [138, 62]]) {
    shape(svg, `${x - 18},${y} ${x},${y + 9} ${x},${y + 17} ${x - 18},${y + 8}`, theme.woodDark);
    shape(svg, `${x + 18},${y} ${x},${y + 9} ${x},${y + 17} ${x + 18},${y + 8}`, theme.woodDark);
    shape(svg, `${x},${y - 9} ${x + 18},${y} ${x},${y + 9} ${x - 18},${y}`, theme.wood);
    shape(svg, `${x - 5},${y - 9} ${x + 5},${y - 4} ${x + 5},${y + 3} ${x - 5},${y - 2}`, accent);
  }
  return svg;
}

function renderPreview() {
  const theme = themeNow(), accent = accentNow(), [b0, b1, b2] = theme.background, box = $('#setupPreview');
  box.style.background = `radial-gradient(ellipse at 50% 30%, ${b0}, ${b1} 60%, ${b2})`;
  box.style.setProperty('--sign', accent);
  $('#previewRoom').replaceChildren(miniRoom(theme, accent));
  $('#previewName').textContent = nameInput.value.trim() || NO_NAME;
  $('#previewName').style.fontFamily = theme.displayFont;
  $('#previewTagline').textContent = taglineInput.value.trim();
  const logo = logoNow(), img = $('#previewLogo');
  img.hidden = !logo;
  if (logo) img.src = logo;
  $('#logoImage').hidden = picked('logo') !== 'image';
  $('#logoDraw').hidden = picked('logo') !== 'draw';
  accentInput.hidden = !ownAccent.checked;
}

// la vista previa usa letras de estilos que quizá no son el actual
function loadFonts() {
  if ($('#setupFonts')) return;
  const l = document.createElement('link');
  Object.assign(l, { id: 'setupFonts', rel: 'stylesheet', href: '/fonts/fonts.css' });
  // al llegar la fuente se repintan las iniciales, que se guardan como imagen
  l.onload = () => document.fonts.load('800 112px Inter').then(renderPreview, () => {});
  document.head.appendChild(l);
}

function styleCards() {
  $('#setupStyles').replaceChildren(...Object.entries(cfg.styles).map(([id, s]) => {
    const card = document.createElement('label'), input = document.createElement('input'), name = document.createElement('span');
    card.className = 'style-card';
    Object.assign(input, { type: 'radio', name: 'style', value: id });
    name.textContent = s.label;
    card.append(input, miniRoom(s.theme, s.theme.accent), name);
    card.style.setProperty('--card', s.theme.background[1]);
    return card;
  }));
}

// ---------------------------------------------------------------- logo descrito
function setDrawing(id, text = '') {
  drawing = id;
  drawBtn.textContent = id ? 'Cancelar' : images.draw ? 'Otra versión' : 'Dibujar';
  drawStatus.textContent = text;
  drawStatus.classList.toggle('busy', !!id);
}
function stopDrawing() {
  if (!drawing) return;
  send('logo:cancel');
  setDrawing(null);
}
function toggleDrawing() {
  if (drawing) { stopDrawing(); return; }
  const description = $('#drawText').value.trim();
  if (!description) { drawStatus.textContent = 'Escribe primero cómo lo imaginas.'; $('#drawText').focus(); return; }
  drawCount += 1;
  setDrawing(drawCount, 'Claude está dibujando… suele tardar menos de medio minuto.');
  send('logo:draw', { id: drawing, description });
}
on('logo:done', async m => {
  if (m.id !== drawing) return;
  try {
    const png = await toPng(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(m.svg)}`);
    if (m.id !== drawing) return; // cancelado mientras se pintaba
    images = { ...images, draw: png };
    setDrawing(null, '¿Te gusta? Si no, pide otra versión o cambia la descripción.');
  } catch { if (m.id === drawing) setDrawing(null, 'El dibujo ha salido mal. Inténtalo otra vez.'); }
  renderPreview();
});
on('logo:error', m => { if (m.id === drawing) setDrawing(null, m.text); });

async function useFile(file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  try {
    if (file.size > MAX_FILE_BYTES) throw new Error('demasiado grande');
    images = { ...images, image: await toPng(url) };
    $('#fileStatus').textContent = '';
  } catch { $('#fileStatus').textContent = 'No se puede usar ese archivo. Prueba con un PNG, JPG, WebP o SVG de menos de 10 MB.'; }
  finally { URL.revokeObjectURL(url); }
  renderPreview();
}

// ---------------------------------------------------------------- abrir y guardar
/** @param {{ brand: object, style: string, styles: object, accent: string | null, setup: boolean }} config */
export function openSetup(config) {
  if (dialog.open || !config.styles) return;
  cfg = config;
  const { name = '', tagline = '', logo } = cfg.brand || {};
  images = { keep: typeof logo === 'string' ? logo : null };
  form.reset();
  loadFonts();
  styleCards();
  $('#setupTitle').textContent = cfg.setup ? 'Crea tu oficina' : 'Tu oficina';
  $('#setupSave').textContent = cfg.setup ? 'Crear mi oficina' : 'Guardar cambios';
  $('#setupCancel').textContent = cfg.setup ? 'Ahora no' : 'Cancelar';
  nameInput.value = cfg.setup ? '' : name;
  taglineInput.value = tagline;
  $('#keepOption').hidden = !images.keep;
  pick('logo', images.keep ? 'keep' : 'initials');
  pick('style', cfg.style);
  ownAccent.checked = !!cfg.accent;
  accentInput.value = cfg.accent || themeNow().accent;
  showError(''); $('#fileStatus').textContent = '';
  setDrawing(null);
  renderPreview();
  dialog.showModal();
  nameInput.focus();
}

function showError(text) { errorBox.textContent = text; closing = false; $('#setupSave').disabled = false; }
on('office:error', m => showError(m.text));

function save() {
  if (closing) return;
  const mode = picked('logo'), logo = logoNow();
  if (!nameInput.value.trim()) { showError('Escribe el nombre de tu oficina.'); nameInput.focus(); return; }
  if (drawing) { showError('Espera a que termine el dibujo o cancélalo.'); return; }
  if (!logo) { showError(mode === 'draw' ? 'Dibuja el logo o elige otra opción.' : 'Elige una imagen para el logo o usa otra opción.'); return; }
  closing = true; $('#setupSave').disabled = true; errorBox.textContent = '';
  send('office:save', {
    name: nameInput.value, tagline: taglineInput.value, style: picked('style'), accent: ownAccent.checked ? accentInput.value : null,
    ...(mode === 'keep' ? {} : { logo })
  });
}

form.addEventListener('submit', e => { e.preventDefault(); save(); });
form.addEventListener('input', e => {
  errorBox.textContent = '';
  if (e.target.name === 'logo' && e.target.value !== 'draw') stopDrawing();
  if (e.target.name === 'style' && !ownAccent.checked) accentInput.value = themeNow().accent;
  renderPreview();
});
$('#setupFile').addEventListener('change', e => useFile(e.target.files[0]));
$('#drawText').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (!drawing) toggleDrawing(); } });
drawBtn.addEventListener('click', toggleDrawing);
$('#setupCancel').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', stopDrawing);
