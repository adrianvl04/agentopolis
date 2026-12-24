// Agentopolis: lo que cada persona elige en la ventana «Tu oficina» (nombre, lema, logo, estilo y color).
'use strict';

const MAX_NAME = 40;
const MAX_TAGLINE = 60;
const MAX_LOGO_CHARS = 400 * 1024;
const PNG_PREFIX = 'data:image/png;base64,';
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const HEX = /^#[0-9a-f]{6}$/i;
const SOFT_ALPHA = '33'; // 20 % de opacidad en #rrggbbaa

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const objOr = v => (isObj(v) ? v : {});
const oneLine = s => s.replace(/[\s\x00-\x1f\x7f]+/g, ' ').trim();
const fail = error => ({ ok: false, error });

function isPng(logo) {
  if (typeof logo !== 'string' || logo.length > MAX_LOGO_CHARS || !logo.startsWith(PNG_PREFIX)) return false;
  const body = logo.slice(PNG_PREFIX.length);
  return /^[A-Za-z0-9+/]+={0,2}$/.test(body) && Buffer.from(body, 'base64').subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC);
}

/**
 * @param {{ name: unknown, tagline?: unknown, style: unknown, accent?: unknown, logo?: unknown }} input logo ausente: se deja el que hay
 * @param {string[]} styleIds
 * @returns {{ ok: true, value: { name: string, tagline: string, style: string, accent: string | null, logo?: string } } | { ok: false, error: string }}
 */
function validateBranding({ name, tagline = '', style, accent = null, logo }, styleIds) {
  if (typeof name !== 'string' || !oneLine(name)) return fail('Escribe el nombre de tu oficina.');
  if (oneLine(name).length > MAX_NAME) return fail(`El nombre no puede pasar de ${MAX_NAME} caracteres.`);
  if (typeof tagline !== 'string' || oneLine(tagline).length > MAX_TAGLINE) return fail(`El lema no puede pasar de ${MAX_TAGLINE} caracteres.`);
  if (!styleIds.includes(style)) return fail('Elige uno de los estilos de la lista.');
  if (accent !== null && !(typeof accent === 'string' && HEX.test(accent))) return fail('El color elegido no es válido.');
  if (logo !== undefined && !isPng(logo)) return fail('El logo no es válido. Prueba con otra imagen.');
  const value = { name: oneLine(name), tagline: oneLine(tagline), style, accent: accent && accent.toLowerCase() };
  return { ok: true, value: logo === undefined ? value : { ...value, logo } };
}

// el color propio tiñe la escena y los paneles; sin él mandan los del estilo
function withAccent(theme, accent) {
  const { accent: _a, ...rest } = objOr(theme);
  const { accent: _b, accentSoft: _c, ...panel } = objOr(rest.panel);
  if (!accent) return { ...rest, panel };
  return { ...rest, accent, panel: { ...panel, accent, accentSoft: accent + SOFT_ALPHA } };
}

/** Nuevo office.json del usuario: conserva todo lo que la ventana no edita. */
function applyBranding(user, { name, tagline, style, accent, logo }) {
  const { wordmark, ...brand } = objOr(user.brand);
  const kept = wordmark && brand.name === name ? { wordmark } : {}; // el wordmark es el nombre partido en trozos
  return {
    ...user, style,
    brand: { ...brand, ...kept, name, tagline, ...(logo ? { logo } : {}) },
    theme: withAccent(user.theme, accent)
  };
}

module.exports = { validateBranding, applyBranding, isObj, objOr, isPng, PNG_PREFIX, MAX_LOGO_CHARS };
