// Pure game rules. No DOM and no network, so it can be unit-tested.

const ARTICLE = /^(the|an|a)\s+(?=\S)/i;

export function cleanAnswer(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
}
const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const stripEdge = (w) => w.replace(/^[^\p{L}\p{N}]+/u, '');

function significantWords(text, ignoreArticles) {
  let t = fold(cleanAnswer(text));
  if (ignoreArticles) t = t.replace(ARTICLE, '');
  return t.split(' ').map(stripEdge).filter(Boolean);
}

export function startsWithLetter(text, letter, { ignoreArticles = true } = {}) {
  return significantWords(text, ignoreArticles)[0]?.startsWith(letter.toLowerCase()) ?? false;
}

/** One point, or one per word starting with the letter when the bonus is on. */
export function answerPoints(text, letter, { alliterationBonus = true, ignoreArticles = true } = {}) {
  if (!alliterationBonus) return 1;
  const n = significantWords(text, ignoreArticles).filter((w) => w.startsWith(letter.toLowerCase())).length;
  return Math.max(1, n);
}

export const sameAnswer = (a, b) => {
  const norm = (s) => fold(cleanAnswer(s)).replace(ARTICLE, '').replace(/[^\p{L}\p{N}]/gu, '');
  return norm(a) !== '' && norm(a) === norm(b);
};

/** Draws without replacement; starts over when it runs dry. */
export class Deck {
  constructor(items, { repeat = false, random = Math.random } = {}) {
    this.random = random;
    this.used = new Set();
    this.update(items, { repeat });
  }
  /** Changes what's in the deck without forgetting what has already been drawn. */
  update(items, { repeat = this.repeat } = {}) {
    this.items = [...new Set(items)];
    this.repeat = repeat;
  }
  draw(exclude = []) {
    if (!this.items.length) return undefined;
    const available = () => this.items.filter((x) => !this.used.has(x) && !exclude.includes(x));
    let options = available();
    if (!options.length) {
      this.used.clear();
      options = available();
      if (!options.length) options = this.items;
    }
    const item = options[Math.floor(this.random() * options.length)];
    if (!this.repeat) this.used.add(item);
    return item;
  }
  /** Draws n different items, or every item if there are fewer than n. */
  drawMany(n) {
    const out = [];
    while (out.length < Math.min(n, this.items.length)) out.push(this.draw(out));
    return out;
  }
  putBack(item) { this.used.delete(item); }
}

const SKILL = { easy: 0.5, medium: 0.7, hard: 0.9, perfect: 1 };

/**
 * Share of categories the AI should get right. "Adaptive" is the original rule:
 * a rolling blend, weighted 4:1 towards how well the player is doing.
 */
export function nextAnswerRate(previousRate, skill, playerTally) {
  if (skill !== 'adaptive') return SKILL[skill] ?? SKILL.medium;
  const target = playerTally.count ? playerTally.valid / playerTally.count : 0.9;
  return Math.max(0.15, (previousRate + target * 4) / 5);
}

/**
 * How many answers the AI should get wrong this round. Rolls two three-sided
 * dice around the average, so it lands within 2 either way and most often close
 * to it (within 1 for short rounds). A perfect player never misses.
 */
export function rollMisses(rate, count, random = Math.random) {
  if (rate >= 1) return 0;
  const die = () => Math.floor(random() * 3) - 1;
  const offset = count >= 8 ? die() + die() : die();
  return Math.min(count, Math.max(0, Math.round((1 - rate) * count) + offset));
}

/**
 * verdict: blank | letter | repeat (settled locally)
 *          pending (sent to the judge) | valid | invalid | unjudged
 */
export function makeEntries(texts, letter, settings) {
  const seen = [];
  return texts.map((raw) => {
    const text = cleanAnswer(raw);
    let verdict = 'pending';
    if (!text) verdict = 'blank';
    else if (!startsWithLetter(text, letter, settings)) verdict = 'letter';
    else if (settings.noRepeatAnswers && seen.some((s) => sameAnswer(s, text))) verdict = 'repeat';
    if (verdict === 'pending') seen.push(text);
    return { text, verdict, reason: '', override: null };
  });
}

/** With nobody to judge it, a well-formed answer stands until the player says otherwise. */
export const isValid = (e) => e.override ?? (e.verdict === 'valid' || e.verdict === 'unjudged');

export function scoreRound(round, settings) {
  const tally = () => ({ points: 0, valid: 0, count: round.categories.length });
  const player = tally(), ai = tally();
  const rows = round.categories.map((category, i) => {
    const p = round.player[i], a = round.ai[i];
    const matched = settings.cancelMatches && isValid(p) && isValid(a) && sameAnswer(p.text, a.text);
    const pts = (e) => (isValid(e) && !matched ? answerPoints(e.text, round.letter, settings) : 0);
    const row = { category, matched, playerPoints: pts(p), aiPoints: pts(a) };
    player.points += row.playerPoints; ai.points += row.aiPoints;
    player.valid += isValid(p); ai.valid += isValid(a);
    return row;
  });
  return { rows, player, ai };
}

/** Each round keeps the rules it was played under, so later settings changes don't rescore it. */
export function totals(rounds) {
  const sum = { player: { points: 0, valid: 0, count: 0 }, ai: { points: 0, valid: 0, count: 0 } };
  for (const r of rounds) {
    const s = scoreRound(r, r.rules);
    for (const who of ['player', 'ai']) {
      if (who === 'ai' && !r.aiPlayed) continue;
      for (const k of ['points', 'valid', 'count']) sum[who][k] += s[who][k];
    }
  }
  return sum;
}

export function shuffle(list, random = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
