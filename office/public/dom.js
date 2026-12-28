// Crear elementos sin HTML: todo texto que venga de fuera acaba en textContent.
/** @param {...(string | Node | null)} children los huecos (null, undefined, '') se ignoran */
export function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.filter(c => c !== null && c !== undefined && c !== ''));
  return el;
}
export const button = (text, onclick, main = false) => h('button', { type: 'button', className: main ? 'btn main' : 'btn', textContent: text, onclick });
