// Los CLI que la oficina sabe abrir, tal como se ven en la página (los mismos ids que office/providers).
export const PROVIDERS = {
  claude: { label: 'Claude Code', short: 'Claude', commands: { new: '/clear', pick: '/resume', model: '/model' } },
  codex: { label: 'Codex (ChatGPT)', short: 'Codex', commands: { new: '/new', pick: '/resume', model: '/model' } },
  gemini: { label: 'Gemini', short: 'Gemini', commands: { new: '/clear', pick: '/resume', model: '/model' } }
};
export const DEFAULT_PROVIDER = 'claude';

/** Datos del CLI; si no se conoce, los de Claude Code. */
export const providerOf = id => (Object.prototype.hasOwnProperty.call(PROVIDERS, id) ? PROVIDERS[id] : PROVIDERS[DEFAULT_PROVIDER]);
