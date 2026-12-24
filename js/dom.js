export const $ = (id) => document.getElementById(id);

/** h('div.card', { onclick }, child, 'text') - strings always become text nodes, never HTML. */
export function h(spec, props = {}, ...children) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k in el && !k.startsWith('aria')) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export function toast(message, { error = false, action, onAction, ms = 6000 } = {}) {
  const el = h(`div.toast${error ? '.err' : ''}`, {}, h('span', {}, message));
  if (action) el.append(h('button.btn.plain.compact', { type: 'button', onclick: () => { el.remove(); onAction(); } }, action));
  $('toasts').append(el);
  setTimeout(() => el.remove(), ms);
}
