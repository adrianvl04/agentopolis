// La captura 📷: compone en un PNG el fondo, la escena 3D y los rótulos tal como se ven.
const visible = color => color && color !== 'transparent' && !/^rgba\(.*, 0\)$/.test(color);

/** Dibuja un rótulo HTML: fondo, borde y textos con su sitio, letra y color. */
function paintLabel(ctx, el) {
  const css = getComputedStyle(el);
  if (css.display === 'none' || css.visibility === 'hidden') return;
  const r = el.getBoundingClientRect(), line = parseFloat(css.borderTopWidth) || 0;
  ctx.save();
  if (r.width && r.height && css.display !== 'inline') {
    ctx.beginPath();
    ctx.roundRect(r.x + line / 2, r.y + line / 2, r.width - line, r.height - line, Math.min(r.height / 2, css.borderTopLeftRadius.endsWith('%') ? r.height : parseFloat(css.borderTopLeftRadius) || 0));
    if (visible(css.backgroundColor)) { ctx.fillStyle = css.backgroundColor; ctx.fill(); }
    if (line && visible(css.borderTopColor)) { ctx.strokeStyle = css.borderTopColor; ctx.lineWidth = line; ctx.stroke(); }
    if (css.overflowX === 'hidden') ctx.clip(); // nombres largos
  }
  for (const node of el.childNodes) {
    if (node.nodeType === Node.ELEMENT_NODE) { paintLabel(ctx, node); continue; }
    if (node.nodeType !== Node.TEXT_NODE || !node.data.trim()) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    ctx.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
    ctx.fillStyle = css.color; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(node.data.trim(), box.x, box.y + box.height / 2);
  }
  ctx.restore();
}

/**
 * Descarga la imagen. La escena se tiene que haber pintado en este mismo fotograma.
 * @param {{ canvas: HTMLCanvasElement, background: string[], labels: HTMLElement, name: string }} o
 */
export function downloadSnapshot({ canvas, background, labels, name }) {
  const out = document.createElement('canvas');
  out.width = canvas.width; out.height = canvas.height;
  const ctx = out.getContext('2d');
  const bg = ctx.createRadialGradient(out.width / 2, out.height * 0.3, 0, out.width / 2, out.height * 0.3, out.width * 0.75);
  [0, 0.55, 1].forEach((at, i) => bg.addColorStop(at, background[i]));
  ctx.fillStyle = bg; ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, 0, 0);
  ctx.scale(canvas.width / innerWidth, canvas.height / innerHeight);
  for (const el of labels.children) paintLabel(ctx, el);
  const a = document.createElement('a');
  a.href = out.toDataURL('image/png');
  a.download = `agentopolis-${name}-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png`;
  a.click();
}
