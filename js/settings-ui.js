import { $, h } from './dom.js';
import { PACKS, activeCategories } from './categories.js';
import { DEFAULTS, PRESETS } from './config.js';
import { PROVIDERS, connectionProblem, listModels } from './providers.js';
import { testConnection } from './referee.js';
import { play } from './sound.js';

const TABS = { ai: 'AI', game: 'Game', categories: 'Categories', look: 'Look & sound' };
let tab = 'ai';
let ctx; // { settings, keys, stats, getConnection, onChange, onKeys, onClose, resetStats }
const models = new Map(); // provider (and server) -> model ids fetched this visit
const modelKey = (id) => (id === 'custom' ? `custom|${ctx.settings.customUrl}` : id);

export function openSettings(context, startTab) {
  ctx = context;
  if (startTab) tab = startTab;
  render();
  const dialog = $('settingsDialog');
  dialog.onclose = () => ctx.onClose();
  if (!dialog.open) dialog.showModal();
}

function set(key, value) {
  ctx.settings[key] = value;
  ctx.onChange(key);
}

let uid = 0;
function field(name, hint, control) {
  const id = `f${++uid}`;
  (control.matches('input, select, textarea') ? control : control.querySelector('input, select, textarea')).id = id;
  return h('div.field', {}, h('label', { htmlFor: id }, name, hint && h('span.hint', {}, hint)), control);
}
function select(value, options, onchange) {
  const el = h('select', { onchange: () => onchange(el.value) },
    Object.entries(options).map(([v, label]) => h('option', { value: v }, label)));
  el.value = value;
  return el;
}
const choice = (key, options) => select(String(ctx.settings[key]), options, (v) =>
  set(key, typeof DEFAULTS[key] === 'number' ? Number(v) : v));
const toggle = (key) => h('input', { type: 'checkbox', checked: ctx.settings[key], onchange: (e) => set(key, e.target.checked) });

function render() {
  const pages = { ai: aiPage, game: gamePage, categories: categoriesPage, look: lookPage };
  const tabButtons = Object.entries(TABS).map(([id, label]) =>
    h('button', { type: 'button', role: 'tab', id: `tab-${id}`, 'aria-selected': String(id === tab), 'aria-controls': 'settingsPage', tabIndex: id === tab ? 0 : -1, onclick: () => go(id) }, label));
  $('settingsDialog').replaceChildren(
    h('header', {}, h('h2', { id: 'settingsTitle' }, 'Settings'),
      h('button.close', { type: 'button', 'aria-label': 'Close', onclick: close }, '×')),
    h('div.tabs', { role: 'tablist', onkeydown: arrowTabs }, tabButtons),
    h('div.body', { id: 'settingsPage', role: 'tabpanel', 'aria-labelledby': `tab-${tab}` }, pages[tab]()),
    h('footer', {},
      h('button.btn.plain.compact', { type: 'button', onclick: resetAll }, 'Restore defaults'),
      h('button.btn.primary.compact', { type: 'button', onclick: close }, 'Done')),
  );
}
const close = () => $('settingsDialog').close();
function go(id) { tab = id; render(); $(`tab-${id}`).focus(); }
function arrowTabs(e) {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!step) return;
  const ids = Object.keys(TABS);
  go(ids[(ids.indexOf(tab) + step + ids.length) % ids.length]);
}
function resetAll() {
  const { opponent, judge, customUrl, rememberKeys, customCategories, disabledCategories } = ctx.settings;
  Object.assign(ctx.settings, structuredClone(DEFAULTS), { opponent, judge, customUrl, rememberKeys, customCategories, disabledCategories });
  ctx.onChange();
  render();
}

/* ---- AI ---- */
function aiPage() {
  const s = ctx.settings;
  return [
    connectionCard('opponent', 'Opponent', { none: 'No AI (practice on your own)' }),
    connectionCard('judge', 'Judge', { same: 'Same as opponent', self: 'Me (I score my own answers)' }),
    h('h3', {}, 'Behavior'),
    field('Opponent skill', 'How many bad guesses it makes, give or take a couple. Adaptive follows how well you are doing.', choice('skill', {
      adaptive: 'Adaptive', easy: 'Easy: misses about half', medium: 'Medium: misses about a third', hard: 'Hard: misses about 1 in 10', perfect: 'Perfect: no planned misses' })),
    field('Judging', 'How forgiving the judge is', choice('strictness', { lenient: 'Lenient', standard: 'Standard', strict: 'Strict' })),
    field('Thinking effort', 'Higher is slower and costs more. Used by ChatGPT, Claude and Gemini.', choice('effort', { low: 'Low', medium: 'Medium', high: 'High' })),
    h('h3', {}, 'Your keys'),
    field('Remember keys on this device', 'Off: keys are forgotten when you close this tab', h('input', {
      type: 'checkbox', checked: s.rememberKeys, onchange: (e) => { set('rememberKeys', e.target.checked); ctx.onKeys(); } })),
    h('p.fine', {}, 'Keys are stored unencrypted in this browser and sent only to the provider they belong to. Don’t save them on a shared computer. Use a separate key with a low spending limit if your provider offers one.'),
    h('button.btn.plain.compact', { type: 'button', onclick: () => {
      for (const k of Object.keys(ctx.keys)) delete ctx.keys[k];
      ctx.onKeys(); models.clear(); render();
    } }, 'Forget all keys'),
  ];
}

function connectionCard(role, title, extras) {
  const conf = ctx.settings[role];
  const id = conf.provider;
  const provider = PROVIDERS[id];
  const options = { ...extras, ...Object.fromEntries(Object.entries(PROVIDERS).map(([k, p]) =>
    [k, p.name === p.company || k === 'custom' ? p.company : `${p.name} · ${p.company}`])) };
  const card = h('section.card', {}, h('h3', {}, title),
    field('Played by', '', select(id, options, (v) => {
      ctx.settings[role] = { provider: v, model: PROVIDERS[v]?.model ?? '' };
      ctx.onChange(role);
      render();
      if (PROVIDERS[v] && (ctx.keys[v] || v === 'custom')) refreshModels(role, v);
    })));
  if (role === 'judge') card.querySelector('label').textContent = 'Judged by';
  if (!provider) return card;

  if (id === 'custom') {
    card.append(field('Server address', 'Ollama, LM Studio or any OpenAI-compatible server. It must allow requests from this site (CORS).',
      h('input', { type: 'url', value: ctx.settings.customUrl, spellcheck: false, onchange: (e) => { set('customUrl', e.target.value.trim()); refreshModels(role, id); } })));
  }
  const keyInput = h('input', {
    type: 'password', value: ctx.keys[id] ?? '', placeholder: provider.keyHint, autocomplete: 'off', spellcheck: false,
    onchange: () => {
      const v = keyInput.value.trim();
      if (v) ctx.keys[id] = v; else delete ctx.keys[id];
      ctx.onKeys();
      if (v) refreshModels(role, id);
    },
  });
  const show = h('button.btn.plain.compact', { type: 'button', onclick: () => {
    const hidden = keyInput.type === 'password';
    keyInput.type = hidden ? 'text' : 'password';
    show.textContent = hidden ? 'Hide' : 'Show';
  } }, 'Show');
  card.append(field('API key', provider.keyUrl && h('a', { href: provider.keyUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Get a key'),
    h('div.inline', {}, keyInput, show)));

  const line = h('p.result-line', { id: `line-${role}`, role: 'status' });
  card.append(field('Model', '', modelPicker(role, id)),
    h('div.chips', {},
      h('button.btn.secondary.compact', { type: 'button', onclick: () => test(role) }, 'Test connection'),
      h('button.btn.plain.compact', { type: 'button', onclick: () => refreshModels(role, id) }, 'Refresh models')),
    line);
  return card;
}

function modelPicker(role, id) {
  const wrap = h('div', { id: `model-${role}` });
  const conf = ctx.settings[role];
  const known = [...new Set([conf.model, ...(models.get(modelKey(id)) ?? PROVIDERS[id].suggested)])].filter(Boolean);
  const save = (model) => { ctx.settings[role] = { ...ctx.settings[role], model }; ctx.onChange(role); };
  const typed = () => {
    const input = h('input', { type: 'text', value: conf.model, placeholder: 'Exact model name', spellcheck: false, 'aria-label': 'Model name', onchange: (e) => save(e.target.value.trim()) });
    return input;
  };
  if (!known.length) { wrap.append(typed()); return wrap; }
  const options = Object.fromEntries(known.map((m) => [m, m]));
  options['?other'] = 'Type a model name…';
  wrap.append(select(conf.model || known[0], options, (v) => {
    if (v !== '?other') return save(v);
    const input = typed();
    input.id = wrap.firstChild.id;
    wrap.replaceChildren(input);
    input.select();
  }));
  if (!conf.model) save(known[0]);
  return wrap;
}

function say(role, message, kind = '') {
  const line = $(`line-${role}`);
  if (line) { line.textContent = message; line.className = `result-line ${kind}`; }
}

async function refreshModels(role, id) {
  const conn = { ...ctx.getConnection(role), provider: id };
  if (!conn.key && !PROVIDERS[id].keyOptional) return say(role, connectionProblem(conn), 'err');
  say(role, 'Loading models…');
  try {
    const ids = await listModels(conn);
    if (!ids.length) throw new Error('No usable models were listed. You can still type a model name.');
    models.set(modelKey(id), ids);
    for (const r of ['opponent', 'judge']) {
      const old = $(`model-${r}`);
      if (ctx.settings[r].provider !== id || !old) continue;
      const fieldId = old.firstChild.id;
      const fresh = modelPicker(r, id);
      fresh.firstChild.id = fieldId;
      old.replaceWith(fresh);
    }
    const current = ctx.settings[role].model;
    const checked = ctx.keys[id] && !PROVIDERS[id].publicModels;
    const lead = `${checked ? 'Key accepted. ' : ''}${ids.length} models available.`;
    if (ids.includes(current)) say(role, checked ? lead : `${lead} Use Test connection to check it works.`, 'ok');
    else say(role, `${lead} “${current}” isn’t one of them, so you may need to pick another.`);
  } catch (e) { say(role, e.message, 'err'); }
}

async function test(role) {
  const conn = ctx.getConnection(role);
  const problem = connectionProblem(conn);
  if (problem) return say(role, problem, 'err');
  say(role, 'Asking for a fruit that starts with A…');
  try {
    const { answer, ms } = await testConnection(conn, ctx.settings.effort);
    say(role, `Working. It answered “${answer}” in ${(ms / 1000).toFixed(1)} s.`, 'ok');
  } catch (e) { say(role, e.message, 'err'); }
}

/* ---- Game ---- */
function gamePage() {
  return [
    h('h3', {}, 'Quick setup'),
    h('div.chips', {}, Object.entries(PRESETS).map(([name, preset]) =>
      h('button.btn.plain.compact', { type: 'button', onclick: () => { Object.assign(ctx.settings, preset); ctx.onChange(); render(); } }, name))),
    h('h3', {}, 'Round'),
    field('Time limit', '', choice('timerSec', { 0: 'No limit', 30: '30 seconds', 45: '45 seconds', 60: '1 minute', 90: '1½ minutes', 120: '2 minutes', 180: '3 minutes', 300: '5 minutes' })),
    field('Categories per round', '', choice('categoryCount', Object.fromEntries([4, 6, 8, 10, 12, 16, 20].map((n) => [n, n])))),
    field('Match length', '', choice('roundsPerMatch', { 0: 'Endless', 1: '1 round', 3: '3 rounds', 5: '5 rounds', 10: '10 rounds' })),
    field('Include hard letters', 'Adds Q, U, V, X, Y and Z', toggle('hardLetters')),
    field('Letters can repeat', 'Off: a letter won’t come up again until all have been used', toggle('repeatLetters')),
    field('Categories can repeat', 'Off: a category won’t come up again until all have been used', toggle('repeatCategories')),
    h('h3', {}, 'Scoring'),
    field('Alliteration bonus', 'One point per word starting with the letter', toggle('alliterationBonus')),
    field('Skip “the”, “a” and “an”', '“The Beatles” counts for B, not T', toggle('ignoreArticles')),
    field('Matching answers cancel', 'If you and the AI give the same answer, neither scores', toggle('cancelMatches')),
    field('No repeated answers', 'The same answer only counts once per round', toggle('noRepeatAnswers')),
    h('p.fine', {}, 'Changes apply from the next round.'),
  ];
}

/* ---- Categories ---- */
function countText() {
  const n = activeCategories(ctx.settings).length, want = ctx.settings.categoryCount;
  if (!n) return 'No categories are on, so all of them will be used.';
  return n < want ? `Only ${n} on, so rounds will be shorter than ${want}.` : `${n} categories in play.`;
}

function openCategoryPicker() {
  const s = ctx.settings;
  const search = $('categorySearch');
  const items = []; // { name, box, label }
  const packs = [...PACKS, ...(s.customCategories.length ? [{ id: null, name: 'Your own categories', items: s.customCategories }] : [])];
  const count = () => { $('categoryCount').textContent = countText(); };
  const save = () => {
    // Built from the set, so names that aren't listed right now (a deleted custom one, say) are kept.
    const off = new Set(s.disabledCategories);
    for (const { name, box } of items) { if (box.checked) off.delete(name); else off.add(name); }
    set('disabledCategories', [...off]);
    count();
  };
  const groups = packs.map((p) => {
    const mine = p.items.map((name) => {
      const box = h('input', { type: 'checkbox', checked: !s.disabledCategories.includes(name), onchange: save });
      const item = { name, box, label: h('label.pack', {}, h('span', {}, name), box) };
      items.push(item);
      return item;
    });
    const grid = h('div.packs', {}, mine.map((i) => i.label));
    const packOff = () => p.id !== null && s.disabledPacks.includes(p.id);
    const sync = () => { grid.classList.toggle('dim', packOff()); mine.forEach((i) => { i.box.disabled = packOff(); }); };
    sync();
    const head = h('h3.pack-head', {}, h('span', {}, p.name), p.id !== null && h('input', {
      type: 'checkbox', checked: !packOff(), 'aria-label': `${p.name} pack`, onchange: (e) => {
        set('disabledPacks', e.target.checked ? s.disabledPacks.filter((x) => x !== p.id) : [...s.disabledPacks, p.id]);
        sync(); count();
      } }));
    return { el: h('section', {}, head, grid), mine };
  });
  const none = h('p.fine', { hidden: true }, 'No categories match.');
  const filter = () => {
    const q = search.value.trim().toLowerCase();
    for (const g of groups) {
      g.mine.forEach((i) => { i.label.hidden = !i.name.toLowerCase().includes(q); });
      g.el.hidden = g.mine.every((i) => i.label.hidden);
    }
    none.hidden = groups.some((g) => !g.el.hidden);
    $('categoriesOn').textContent = q ? 'Turn these on' : 'All on';
    $('categoriesOff').textContent = q ? 'Turn these off' : 'All off';
  };
  const bulk = (on) => { items.forEach((i) => { if (!i.label.hidden && !i.box.disabled) i.box.checked = on; }); save(); };
  search.value = '';
  search.oninput = filter;
  $('categoriesOn').onclick = () => bulk(true);
  $('categoriesOff').onclick = () => bulk(false);
  $('categoryBody').replaceChildren(none, ...groups.map((g) => g.el));
  filter();
  count();
  const dialog = $('categoryDialog');
  dialog.onclose = () => {
    if (!$('settingsDialog').open) return;
    const top = $('settingsPage').scrollTop;
    render();
    $('settingsPage').scrollTop = top;
    $('pickCategories').focus({ preventScroll: true });
  };
  dialog.showModal();
}

function categoriesPage() {
  const s = ctx.settings;
  const setPacks = (off) => { set('disabledPacks', off); render(); };
  const mine = h('textarea', { value: s.customCategories.join('\n'), placeholder: 'One category per line', onchange: () => {
    set('customCategories', [...new Set(mine.value.split('\n').map((x) => x.trim().slice(0, 80)).filter(Boolean))]);
    updateCount();
  } });
  const count = h('p.fine');
  const updateCount = () => {
    count.textContent = countText();
  };
  updateCount();
  const packCount = (p) => {
    const on = p.items.filter((c) => !s.disabledCategories.includes(c)).length;
    return on === p.items.length ? `${on} categories` : `${on} of ${p.items.length} categories on`;
  };
  return [
    h('h3', {}, 'Packs'),
    h('div.packs', {}, PACKS.map((p) => h('label.pack', {}, h('span', {}, p.name, h('small', {}, packCount(p))),
      h('input', { type: 'checkbox', checked: !s.disabledPacks.includes(p.id), onchange: (e) => {
        set('disabledPacks', e.target.checked ? ctx.settings.disabledPacks.filter((x) => x !== p.id) : [...ctx.settings.disabledPacks, p.id]);
        updateCount();
      } })))),
    h('div.chips.gap', {},
      h('button.btn.secondary.compact', { type: 'button', id: 'pickCategories', onclick: openCategoryPicker }, 'Choose individual categories…'),
      h('button.btn.plain.compact', { type: 'button', onclick: () => setPacks([]) }, 'All packs on'),
      h('button.btn.plain.compact', { type: 'button', onclick: () => setPacks(PACKS.map((p) => p.id)) }, 'All packs off')),
    count,
    h('h3', {}, h('label', { htmlFor: 'mine' }, 'Your own categories')),
    Object.assign(mine, { id: 'mine' }),
  ];
}

/* ---- Look & sound ---- */
function lookPage() {
  const s = ctx.settings, st = ctx.stats;
  return [
    field('Your name', '', h('input', { type: 'text', value: s.playerName, maxLength: 20, onchange: (e) => set('playerName', e.target.value.trim() || DEFAULTS.playerName) })),
    field('Theme', '', choice('theme', { dark: 'Dark', light: 'Light', system: 'Match my device' })),
    field('Sound volume', '', h('input', { type: 'range', min: 0, max: 100, step: 5, value: s.volume, onchange: (e) => { set('volume', Number(e.target.value)); play('letter'); } })),
    h('h3', {}, 'Your record'),
    h('p', {}, st.rounds
      ? `${st.rounds} rounds, ${st.points} points, best round ${st.bestRound}. ${Math.round((100 * st.valid) / Math.max(1, st.answers))}% of categories answered correctly. ${st.matchesWon} of ${st.matchesPlayed} matches won.`
      : 'Finish a round to start your record.'),
    st.rounds > 0 && h('button.btn.plain.compact', { type: 'button', onclick: () => { ctx.resetStats(); render(); } }, 'Clear record'),
  ].filter(Boolean);
}
