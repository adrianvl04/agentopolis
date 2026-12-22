// Canal con la aplicación: mensajes internos de WebView2, sin red.
const host = window.chrome && window.chrome.webview;
const handlers = new Map();

export const connected = !!host;
export function send(type, data = {}) { if (host) host.postMessage(JSON.stringify({ ...data, type })); }
export const pickFolder = () => host && host.postMessage('host:pickFolder');
/** Carpeta donde el tablón crea proyectos nuevos. */
export const pickQueueFolder = () => host && host.postMessage('host:pickQueueFolder');
export const quitApp = () => host && host.postMessage('host:quit');
export const openLink = url => { if (host && /^https?:\/\//i.test(url)) host.postMessage(`host:open:${url}`); };
export function on(type, fn) { handlers.set(type, [...(handlers.get(type) || []), fn]); }

if (host) host.addEventListener('message', e => {
  const msg = JSON.parse(e.data);
  for (const fn of handlers.get(msg.type) || []) fn(msg);
});

const CONFIG_TIMEOUT_MS = 10000;
export function loadConfig() {
  return new Promise(resolve => {
    if (!host) { resolve({}); return; }
    on('config', m => resolve(m.config || {}));
    setTimeout(() => resolve({}), CONFIG_TIMEOUT_MS); // aspecto por defecto
    send('config');
  });
}
