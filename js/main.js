import { $, h, toast } from './dom.js';
import { ALL_CATEGORIES, activeCategories } from './categories.js';
import { CLASSIC_LETTERS, HARD_LETTERS, loadKeys, loadSettings, loadStats, saveKeys, saveSettings, saveStats } from './config.js';
import { Deck, isValid, makeEntries, nextAnswerRate, rollMisses, scoreRound, startsWithLetter, totals } from './engine.js';
import { PROVIDERS, connectionProblem } from './providers.js';
import { askJudge, askOpponent } from './referee.js';
import { openSettings } from './settings-ui.js';
import { play, setVolume } from './sound.js';

const settings = loadSettings();
const keys = loadKeys();
let stats = loadStats();

const WORDS = 'One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen Twenty'.split(' ');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

// phase: idle -> (spinning) -> ready -> playing <-> paused -> judging -> results
let phase = 'idle';
let letter = '';
let round = null;      // the round being played or shown
let rounds = [];       // every scored round of this match
let answerRate = 0;
let letterDeck, categoryDeck;
let clock = null;      // { total, left, endsAt, handle }
let abort = new AbortController();
const activity = [];   // AI requests and errors, for the log

/* ---- Connections ---- */
function getConnection(role) {
  const conf = role === 'judge' && settings.judge.provider === 'same' ? settings.opponent : settings[role];
  return { ...conf, key: keys[conf.provider] ?? '', baseUrl: settings.customUrl };
}
const hasOpponent = () => !connectionProblem(getConnection('opponent'));
const hasJudge = () => settings.judge.provider !== 'self' && !connectionProblem(getConnection('judge'));
const opponentName = () => PROVIDERS[settings.opponent.provider]?.name ?? 'AI';

function note(text, error = false) {
  activity.unshift({ at: new Date(), text, error });
  activity.length = Math.min(activity.length, 100);
}
const usage = (r) => `${(r.ms / 1000).toFixed(1)} s${r.tokens ? `, ${r.tokens.toLocaleString()} tokens` : ''}`;

/* ---- Decks ---- */
function updateLetterDeck() {
  letterDeck.update([...CLASSIC_LETTERS, ...(settings.hardLetters ? HARD_LETTERS : [])], { repeat: settings.repeatLetters });
}
function updateCategoryDeck() {
  const on = activeCategories(settings);
  categoryDeck.update(on.length ? on : ALL_CATEGORIES, { repeat: settings.repeatCategories });
}

/* ---- Round flow ---- */
function setPhase(next) {
  phase = next;
  document.body.dataset.phase = next;
  renderControls();
}

async function drawLetter() {
  if (phase !== 'idle' && phase !== 'ready') return;
  const old = letter;
  letter = letterDeck.draw(old ? [old] : []);
  if (phase === 'ready') letterDeck.putBack(old); // a re-draw doesn't use the letter up
  setPhase('spinning');
  const out = $('letter');
  out.classList.remove('landed');
  if (!reducedMotion.matches) {
    out.setAttribute('aria-live', 'off');
    for (let i = 0; i < 12; i++) {
      out.textContent = letterDeck.items[Math.floor(Math.random() * letterDeck.items.length)];
      play('spin');
      await new Promise((r) => setTimeout(r, 35 + i * 6));
    }
    out.setAttribute('aria-live', 'polite');
  }
  out.textContent = letter;
  out.classList.add('landed');
  play('letter');
  setPhase('ready');
  $('altBtn').focus({ preventScroll: true });
}

function startRound() {
  if (phase !== 'ready') return;
  const categories = categoryDeck.drawMany(settings.categoryCount);
  round = {
    letter, categories, rules: structuredClone(settings),
    ai: makeEntries(categories.map(() => ''), letter, settings), player: null,
    aiPlayed: hasOpponent(), aiName: opponentName(), aiReady: Promise.resolve(), aiState: 'none',
    recorded: false, judgeFailed: false,
  };
  if (round.aiPlayed) round.aiReady = opponentTurn(round, abort.signal);
  renderInputs();
  startClock(settings.timerSec);
  play('start');
  setPhase('playing');
  document.querySelector('.row input')?.focus();
}

async function opponentTurn(r, signal) {
  answerRate = nextAnswerRate(answerRate, r.rules.skill, totals(rounds).player);
  r.aiState = 'thinking';
  r.aiMisses = rollMisses(answerRate, r.categories.length);
  try {
    const reply = await askOpponent(getConnection('opponent'), { letter: r.letter, categories: r.categories, misses: r.aiMisses, settings: r.rules, signal });
    r.ai = makeEntries(reply.answers, r.letter, r.rules);
    r.aiState = 'done';
    note(`${r.aiName} answered ${reply.answers.filter(Boolean).length} of ${r.categories.length} for ${r.letter} (${usage(reply)})`);
  } catch (e) {
    if (signal.aborted) return;
    // A round the AI couldn't play doesn't count against it.
    r.aiState = 'failed';
    r.aiPlayed = false;
    note(`${r.aiName} couldn't play: ${e.message}`, true);
    toast(`${r.aiName} is sitting this round out. ${e.message}`, { error: true, action: 'Settings', onAction: () => settingsDialog('ai'), ms: 9000 });
  }
  if (round === r) renderControls();
}

function startClock(seconds) {
  stopClock();
  clock = { total: seconds, left: seconds * 1000, endsAt: 0, lastTick: 0 };
  resumeClock();
}
function resumeClock() {
  if (clock.total) {
    clock.endsAt = performance.now() + clock.left;
    clock.handle = setInterval(tick, 100);
  }
  tick();
}
function stopClock() { if (clock) clearInterval(clock.handle); }
function tick() {
  if (!clock.total) return showTime(null, 1);
  clock.left = Math.max(0, clock.endsAt - performance.now());
  const s = Math.ceil(clock.left / 1000);
  showTime(s, clock.left / (clock.total * 1000));
  if (s <= 10 && s > 0 && s !== clock.lastTick) { clock.lastTick = s; play('tick'); }
  if (clock.left <= 0) finishRound();
}
function showTime(seconds, fraction) {
  $('seconds').textContent = seconds ?? '∞';
  $('ringFill').style.strokeDashoffset = String(100 * (1 - fraction));
  $('timer').classList.toggle('low', phase === 'playing' && seconds !== null && seconds <= 10);
}

function pause() {
  if (phase !== 'playing') return;
  stopClock();
  setPhase('paused');
  $('resumeBtn').focus();
}
function resume() {
  if (phase !== 'paused') return;
  setPhase('playing');
  resumeClock();
  (document.querySelector('.row input:placeholder-shown') ?? document.querySelector('.row input'))?.focus();
}

async function finishRound() {
  if (phase !== 'playing') return;
  stopClock();
  play('end');
  const r = round;
  r.player = makeEntries([...document.querySelectorAll('.row input')].map((i) => i.value), r.letter, r.rules);
  document.querySelectorAll('.row input').forEach((i) => { i.readOnly = true; });
  $('timer').classList.remove('low');
  setPhase('judging');
  const { signal } = abort;
  await r.aiReady;
  if (signal.aborted) return;
  await judge(r, signal);
  if (signal.aborted) return;
  rounds.push(r);
  setPhase('results');
  renderResults();
  renderScores();
  const s = scoreRound(r, r.rules);
  play(r.aiPlayed && s.player.points < s.ai.points ? 'bad' : 'good');
  window.scrollTo({ top: 0, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
}

async function judge(r, signal) {
  const pending = [...r.player, ...r.ai].map((e, i) => ({ e, category: r.categories[i % r.categories.length] }))
    .filter(({ e }) => e.verdict === 'pending' || e.verdict === 'unjudged');
  r.judgeFailed = false;
  if (!pending.length) return;
  const settle = () => pending.forEach(({ e }) => { if (e.verdict === 'pending') e.verdict = 'unjudged'; });
  if (!hasJudge()) return settle();
  try {
    const reply = await askJudge(getConnection('judge'), pending.map(({ e, category }) => ({ category, answer: e.text })), { letter: r.letter, settings: r.rules, signal });
    reply.verdicts.forEach((v, i) => {
      if (v) Object.assign(pending[i].e, { verdict: v.valid ? 'valid' : 'invalid', reason: v.reason });
    });
    note(`Judged ${pending.length} answers (${usage(reply)})`);
    if (r.aiPlayed) note(`${r.aiName} was asked to miss about ${r.aiMisses} and missed ${r.ai.filter((e) => !isValid(e)).length}`);
    if (reply.verdicts.includes(null)) { r.judgeFailed = true; note('The judge skipped some answers', true); }
  } catch (e) {
    if (signal.aborted) return;
    r.judgeFailed = true;
    note(`Judging failed: ${e.message}`, true);
    toast(`The judge couldn’t score this round, so answers stand for now. ${e.message}`, { error: true, ms: 9000 });
  }
  settle();
}

async function retryJudge() {
  const r = round, { signal } = abort;
  setPhase('judging');
  await judge(r, signal);
  if (signal.aborted) return;
  setPhase('results');
  renderResults();
  renderScores();
}

/** Lifetime stats are banked when leaving a round, once any overruling is done. */
function bankRound() {
  if (!round?.player || round.recorded || !rounds.includes(round)) return;
  const { player } = scoreRound(round, round.rules);
  round.recorded = true;
  stats.rounds++;
  stats.points += player.points;
  stats.valid += player.valid;
  stats.answers += player.count;
  stats.bestRound = Math.max(stats.bestRound, player.points);
  saveStats(stats);
}

const matchDone = () => settings.roundsPerMatch > 0 && rounds.length >= settings.roundsPerMatch;

function nextRound() {
  if (phase !== 'results') return;
  bankRound();
  if (matchDone()) return showMatchResult();
  clearBoard();
  drawLetter();
}

function clearBoard() {
  round = null;
  setPhase('idle');
  renderPlaceholders();
  showTime(settings.timerSec || null, 1);
}

function newMatch() {
  abort.abort();
  abort = new AbortController();
  stopClock();
  rounds = [];
  letter = '';
  answerRate = 0;
  $('letter').textContent = '–';
  letterDeck = new Deck([]);
  categoryDeck = new Deck([]);
  updateLetterDeck();
  updateCategoryDeck();
  clearBoard();
  renderScores();
}

function showMatchResult() {
  const t = totals(rounds);
  const versus = rounds.some((r) => r.aiPlayed);
  const diff = t.player.points - t.ai.points;
  const title = !versus ? 'Match complete' : diff > 0 ? `${settings.playerName === 'You' ? 'You win' : `${settings.playerName} wins`}!` : diff < 0 ? `${opponentName()} wins` : 'It’s a tie';
  if (versus && !rounds.counted) {
    rounds.counted = true;
    stats.matchesPlayed++;
    if (diff > 0) stats.matchesWon++;
    saveStats(stats);
  }
  play(diff > 0 || !versus ? 'win' : 'bad');
  $('matchTitle').textContent = title;
  const summary = `Chategories: ${settings.playerName} ${t.player.points}${versus ? `, ${opponentName()} ${t.ai.points}` : ''} over ${rounds.length} round${rounds.length > 1 ? 's' : ''} (${rounds.map((r) => r.letter).join(', ')})`;
  $('matchBody').replaceChildren(
    h('div.final', {}, h('div', {}, h('b', {}, String(t.player.points)), settings.playerName),
      versus && h('div', {}, h('b', {}, String(t.ai.points)), opponentName())),
    h('div.chips', {},
      h('button.btn.primary', { type: 'button', onclick: () => { $('matchDialog').close(); newMatch(); } }, 'New match'),
      h('button.btn.plain', { type: 'button', onclick: async () => {
        try { await navigator.clipboard.writeText(summary); toast('Result copied'); } catch { toast(summary, { ms: 12000 }); }
      } }, 'Copy result')),
  );
  $('matchDialog').showModal();
}

/* ---- Rendering ---- */
function renderPlaceholders() {
  $('rows').replaceChildren(...Array.from({ length: settings.categoryCount }, (_, i) =>
    h('li.row', {}, h('span.num', {}, `${i + 1}.`), h('span.cat', {}, `Chategory ${WORDS[i]}`))));
}

function renderInputs() {
  $('rows').replaceChildren(...round.categories.map((category, i) => {
    const input = h('input', {
      type: 'text', id: `a${i}`, placeholder: `${round.letter}…`, maxLength: 80, autocomplete: 'off', autocapitalize: 'words', spellcheck: false, enterkeyhint: 'next',
      oninput: () => {
        const text = input.value.trim(), ok = startsWithLetter(text, round.letter, round.rules);
        input.classList.toggle('fits', ok);
        input.classList.toggle('misfit', !!text && !ok);
      },
    });
    return h('li.row', {}, h('span.num', {}, `${i + 1}.`), h('label.cat', { htmlFor: `a${i}` }, category), input);
  }));
}

const REASONS = { letter: () => `Doesn’t start with ${round.letter}`, repeat: () => 'Already used this round' };

function answerCell(entry, points, matched, who, index) {
  const ok = isValid(entry), blank = entry.verdict === 'blank';
  let why = REASONS[entry.verdict]?.() ?? entry.reason;
  if (matched) why = 'Same answer, so neither scores';
  if (entry.override !== null) why = 'You overruled this';
  const cell = h(`div.ans.${ok ? 'ok' : 'no'}${blank ? '.none' : ''}`, { 'data-who': round.aiPlayed ? (who === 'p' ? settings.playerName : round.aiName) : null },
    h('span.mark', { role: 'img', 'aria-label': blank ? 'No answer' : ok ? 'Valid' : 'Not valid' }, blank ? '–' : ok ? '✓' : '✗'),
    h('span.text', {}, blank ? 'No answer' : entry.text),
    h('span.pts', {}, points ? `+${points}` : ''),
    why && h('span.why', {}, why));
  if (!blank) {
    cell.append(h('button.link.overrule', { type: 'button', id: `o-${who}-${index}`, 'aria-label': `Overrule: mark ${entry.text} ${ok ? 'not valid' : 'valid'}`, onclick: () => {
      const natural = entry.verdict === 'valid' || entry.verdict === 'unjudged';
      entry.override = !ok === natural ? null : !ok;
      play('click');
      renderResults(false);
      renderScores();
      $(`o-${who}-${index}`)?.focus();
    } }, entry.override !== null ? 'Undo' : 'Overrule'));
  }
  return cell;
}

/** Turns a category off for future rounds, or back on. This round's score is unaffected. */
function categoryCell(category, index) {
  const off = settings.disabledCategories.includes(category);
  return h(`div.cat${off ? '.off' : ''}`, {}, h('span.cat-name', {}, category),
    h('button.link', { type: 'button', id: `c-${index}`, 'aria-label': `${off ? 'Turn on' : 'Turn off'} category: ${category}`, onclick: () => {
      settings.disabledCategories = off ? settings.disabledCategories.filter((c) => c !== category) : [...settings.disabledCategories, category];
      saveSettings(settings);
      updateCategoryDeck();
      play('click');
      renderResults(false);
      $(`c-${index}`).focus();
    } }, off ? 'Turned off. Turn back on' : 'Turn off category'));
}

function renderResults(animate = true) {
  const { rows } = scoreRound(round, round.rules);
  const solo = round.aiPlayed ? '' : '.solo';
  $('rows').replaceChildren(
    h('li', { role: 'presentation' }, h(`div.colhead${solo}`, {}, h('span'), h('span', {}, 'Category'), h('span', {}, settings.playerName), solo ? null : h('span', {}, round.aiName))),
    ...rows.map((row, i) => {
      const li = h(`li.row.result${solo}`, {}, h('span.num', {}, `${i + 1}.`), categoryCell(row.category, i),
        answerCell(round.player[i], row.playerPoints, row.matched, 'p', i),
        solo ? null : answerCell(round.ai[i], row.aiPoints, row.matched, 'a', i));
      if (animate) li.style.animationDelay = `${i * 40}ms`; else li.style.animation = 'none';
      return li;
    }));
}

function renderScores() {
  const t = totals(rounds);
  const pct = (s) => (s.count ? [`${Math.round((100 * s.valid) / s.count)}%`, h('span.long', {}, ' correct')] : []);
  $('playerName').textContent = settings.playerName;
  $('playerPoints').textContent = t.player.points;
  $('playerAcc').replaceChildren(...pct(t.player));
  $('aiName').textContent = opponentName();
  $('aiPoints').textContent = t.ai.points;
  $('aiAcc').replaceChildren(...pct(t.ai));
  $('aiScore').hidden = !hasOpponent() && !rounds.some((r) => r.aiPlayed);
  $('brandWith').textContent = PROVIDERS[settings.opponent.provider] ? `with ${opponentName()}` : '';
  renderNotice();
  renderControls();
}

function renderNotice() {
  const el = $('connectNotice');
  let lead = '', text = '';
  if (settings.opponent.provider === 'none') [lead, text] = ['Connect an AI', ' to play against ChatGPT, Claude, Gemini and more. For now you’re practicing on your own.'];
  else if (!hasOpponent()) [lead, text] = [connectionProblem(getConnection('opponent')), ` to play against ${opponentName()}.`];
  el.hidden = !lead || !['idle', 'ready', 'results'].includes(phase);
  el.replaceChildren(h('b', {}, lead), text);
}

function renderControls() {
  const main = $('mainBtn'), alt = $('altBtn');
  const button = (el, label, onclick, disabled = false) => { el.textContent = label; el.onclick = onclick; el.disabled = disabled; el.hidden = !label; };
  let status = '';
  switch (phase) {
    case 'idle':
      button(main, 'Get Letter', drawLetter); button(alt, 'Start Round', null, true); break;
    case 'spinning':
      button(main, 'Get Letter', null, true); button(alt, 'Start Round', null, true); break;
    case 'ready':
      button(main, 'New Letter', drawLetter); button(alt, 'Start Round', startRound);
      status = `Name things that start with ${letter}.`; break;
    case 'playing':
      button(main, 'I’m Done', finishRound); button(alt, 'Pause', pause);
      if (round.aiState === 'thinking') status = `${round.aiName} is thinking…`;
      else if (round.aiState === 'done') status = `${round.aiName} has locked in ${round.ai.filter((e) => e.text).length} answers.`;
      else if (round.aiState === 'failed') status = `${round.aiName} is sitting this one out.`;
      break;
    case 'paused':
      button(main, 'Resume', resume); button(alt, 'Pause', null, true); break;
    case 'judging':
      button(main, 'Judging…', null, true); button(alt, '', null);
      status = round.aiState === 'thinking' ? `Waiting for ${round.aiName}…` : 'The judge is scoring your answers…'; break;
    case 'results': {
      const s = scoreRound(round, round.rules);
      button(main, matchDone() ? 'See Result' : 'Next Round', nextRound);
      if (round.judgeFailed && hasJudge()) button(alt, 'Judge Again', retryJudge);
      else button(alt, 'New Match', () => { bankRound(); newMatch(); });
      status = round.aiPlayed ? `This round: ${settings.playerName} ${s.player.points}, ${round.aiName} ${s.ai.points}.` : `This round: ${s.player.points} points.`;
      if (!hasJudge()) status += ' Overrule any answer that doesn’t fit.';
    }
  }
  $('status').textContent = status;
  $('pausedVeil').hidden = phase !== 'paused';
  $('answers').style.visibility = phase === 'paused' ? 'hidden' : '';
  const n = rounds.length + (['results'].includes(phase) || (phase === 'judging' && rounds.includes(round)) ? 0 : 1);
  $('roundLabel').textContent = settings.roundsPerMatch ? `Round ${Math.min(n, settings.roundsPerMatch)} of ${settings.roundsPerMatch}` : `Round ${n}`;
  renderNotice();
}

function renderLog() {
  const cell = (e) => (e.text ? `${isValid(e) ? '✓' : '✗'} ${e.text}` : '–');
  const items = rounds.map((r, i) => {
    const s = scoreRound(r, r.rules);
    return h('details.log-round', {},
      h('summary', {}, `Round ${i + 1}, letter ${r.letter}: ${s.player.points}${r.aiPlayed ? ` to ${s.ai.points}` : ' points'}`),
      h('table', {}, h('tr', {}, h('th', {}, 'Category'), h('th', {}, settings.playerName), r.aiPlayed && h('th', {}, r.aiName)),
        r.categories.map((c, j) => h('tr', {}, h('td', {}, c), h('td', {}, cell(r.player[j])), r.aiPlayed && h('td', {}, cell(r.ai[j]))))));
  }).reverse();
  $('logBody').replaceChildren(
    h('h3', {}, 'This match'), ...(items.length ? items : [h('p.fine', {}, 'Finished rounds appear here.')]),
    h('h3', {}, 'AI activity'), ...(activity.length
      ? activity.map((a) => h(`div.log-line${a.error ? '.err' : ''}`, {}, `${a.at.toLocaleTimeString()}  ${a.text}`))
      : [h('p.fine', {}, 'Requests to your AI provider appear here, with their time and token use.')]));
}

/* ---- Settings ---- */
function applyTheme() {
  const system = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = settings.theme === 'system' ? system : settings.theme;
}

function settingsDialog(tab) {
  if (phase === 'playing') pause();
  openSettings({
    settings, keys, stats, getConnection,
    onChange: (key) => {
      saveSettings(settings);
      applyTheme();
      setVolume(settings.volume);
      if (!key || key === 'hardLetters' || key === 'repeatLetters') updateLetterDeck();
      if (!key || ['disabledPacks', 'disabledCategories', 'customCategories', 'repeatCategories'].includes(key)) updateCategoryDeck();
      if (phase === 'idle' || phase === 'ready') { renderPlaceholders(); showTime(settings.timerSec || null, 1); }
      renderScores();
    },
    onKeys: () => { saveKeys(keys, settings.rememberKeys); renderScores(); },
    onClose: () => { renderScores(); if (phase === 'results') renderResults(false); },
    resetStats: () => { for (const k of Object.keys(stats)) stats[k] = 0; saveStats(stats); },
  }, tab);
}

/* ---- Wiring ---- */
$('settingsBtn').onclick = () => settingsDialog();
$('connectNotice').onclick = () => settingsDialog('ai');
$('logBtn').onclick = () => { if (phase === 'playing') pause(); renderLog(); $('logDialog').showModal(); };
$('helpBtn').onclick = () => { if (phase === 'playing') pause(); $('helpDialog').showModal(); };
$('resumeBtn').onclick = resume;
document.querySelectorAll('[data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });
document.querySelectorAll('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));

$('answers').addEventListener('submit', (e) => e.preventDefault());
$('answers').addEventListener('keydown', (e) => {
  if (phase !== 'playing' || e.isComposing || !e.target.matches('input') || !['Enter', 'Tab'].includes(e.key)) return;
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); finishRound(); return; }
  const inputs = [...document.querySelectorAll('.row input')];
  const next = inputs.indexOf(e.target) + (e.shiftKey ? -1 : 1);
  // Enter wraps around the list. Tab leaves it at either end, so the keyboard is never trapped.
  if (e.key === 'Tab') return;
  e.preventDefault();
  inputs[(next + inputs.length) % inputs.length].focus();
});
matchMedia('(prefers-color-scheme: light)').addEventListener('change', applyTheme);

applyTheme();
setVolume(settings.volume);
newMatch();
