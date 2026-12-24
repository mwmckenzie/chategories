// Small synthesised effects, so there are no audio files to download or license.
let ctx = null, volume = 0.5;
export const setVolume = (percent) => { volume = Math.min(1, Math.max(0, percent / 100)); };

function note(freq, at, length, { type = 'sine', gain = 0.25, slide = 0 } = {}) {
  const osc = ctx.createOscillator(), amp = ctx.createGain(), t = ctx.currentTime + at;
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slide) osc.frequency.exponentialRampToValueAtTime(slide, t + length);
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain * volume), t + 0.01);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(amp).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + length + 0.02);
}

const SOUNDS = {
  click: () => note(620, 0, 0.05, { type: 'triangle', gain: 0.15 }),
  spin: () => note(880, 0, 0.03, { type: 'square', gain: 0.05 }),
  letter: () => { note(660, 0, 0.12); note(990, 0.09, 0.22); },
  start: () => { note(440, 0, 0.1); note(554, 0.1, 0.1); note(659, 0.2, 0.25); },
  tick: () => note(1200, 0, 0.04, { type: 'square', gain: 0.07 }),
  end: () => note(320, 0, 0.6, { type: 'sawtooth', gain: 0.18, slide: 160 }),
  good: () => { note(523, 0, 0.1); note(659, 0.09, 0.1); note(784, 0.18, 0.28); },
  bad: () => note(220, 0, 0.3, { type: 'triangle', slide: 150 }),
  win: () => [523, 659, 784, 1047].forEach((f, i) => note(f, i * 0.12, 0.3)),
};

export function play(name) {
  if (!volume) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
    SOUNDS[name]?.();
  } catch { /* no audio available */ }
}
