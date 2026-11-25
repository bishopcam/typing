/**
 * EVERY tunable number lives here. The debug panel (backtick key) binds straight to this object,
 * and everything reads from it live, so changes apply immediately.
 *
 * Bump TUNING_VERSION when defaults change materially; saved presets from older versions are ignored.
 */
export const TUNING_VERSION = 1;

const defaults = {
  run: {
    seconds: 30,
    wordList: 'english-200' as 'english-200' | 'english-500',
  },
  text: {
    fontSize: 32,
    wordsPerRow: 10,
    rowHeight: 1.6, // × fontSize
    scrollMs: 90,
    popInMs: 160,
    fadeStartWords: 2,
    fadeEndWords: 5,
    fadeEaseMs: 350,
    caretSmoothMs: 45,
    caretWidth: 2.5,
    colBg: '#000000',
    colUntyped: '#4a4a4a',
    colTyped: '#e6e6e6',
    colError: '#c4524f',
    colExtra: '#7a2c2a',
    colCaret: '#e6e6e6',
    colTimer: '#5a5a5a',
    yCenter: 0.42, // vertical position of the text block (0..1 of screen)
  },
  ghost: {
    enabled: true,
    /** Internal hook for future stakes/items. Not a player setting. */
    speedMult: 1,
    /** Debug only: force the ghost WPM (0 = use profile baseline). */
    wpmOverride: 0,
    weighted: false,
    colBox: '#6e6e6e',
    boxAlpha: 0.9,
    aheadDimAlpha: 0.25,
    smoothMs: 30,
  },
  profile: {
    alphaUp: 0.35,
    alphaDown: 0.08,
    maxDropPct: 0.03,
    defaultWpm: 50,
    defaultPerfectRate: 0.85,
  },
  tension: {
    halfLifeMs: 200,
    behindStart: 0.35,
    behindFull: 3,
    aheadStart: 0.3,
    aheadFull: 2.5,
    catchMinDebt: 0.5,
    catchMinMs: 300,
    catchPass: 0.05,
  },
  behind: {
    tint: 0.85, // how red the debt zone gets at full tension
    glow: 0.7, // red blur glow alpha at full tension
    blur: 6, // blur strength at full tension
    smearCopies: 3,
    smearDist: 0.9, // × fontSize, how far copies stretch back toward the caret at full tension
    smearAlpha: 0.35,
    smearFrom: 0.35, // tension where the smear starts
    colDebt: '#ff3b30',
  },
  catchup: {
    preset: 'flash' as 'flash' | 'snap' | 'both' | 'none',
    flashMs: 420,
    ringBase: 30,
    ringPerSec: 45,
    colFlash: '#5dff8a',
    snapMs: 220,
    snapDist: 2.2, // × fontSize
  },
  fire: {
    enabled: true,
    cell: 4, // px per fire block
    stepHz: 60,
    startAhead: 0.12, // ahead-tension where burning starts
    coolMin: 0.22, // cooling at the start of burning (short flames)
    coolMax: 0.05, // cooling at full lead (tall flames)
    wordsMin: 1,
    wordsMax: 3,
    transform: 1, // how much the crisp letter is replaced by fire blocks (1 = fully)
    coreHeat: 0.75,
    coreHeatMax: 1,
    flickerOff: 0.12, // chance a seeded block blinks out each step
    drift: 0.35, // sideways wander
    embers: 40, // ember blocks per second at full lead
    emberLife: 0.7,
    emberRise: 70,
  },
  score: {
    letterChip: 1,
    letterValues: false,
    perfectX: 2,
    streakAdd: 0.35,
    streakCap: 20,
    aheadAdd: 0.25,
    aheadPerSec: 0.75,
    aheadCapSec: 3,
    heatStreakFull: 15,
    heatLeadFull: 1,
    heatStreakShare: 0.65,
  },
  tally: {
    fontSize: 40,
    startDelayMs: 450,
    launchMsSlow: 140,
    launchMsFast: 35,
    timeScaleMax: 1.6,
    gravity: 2.1, // × screen height per s²
    launchVx: 0.55, // × screen width per s
    launchVy: 1.25, // × screen height per s
    spread: 60,
    spin: 7,
    restitution: 0.35,
    radius: 0.42, // × fontSize
    collide: true,
    flareHeight: 0.14, // × screen height
    flareWidth: 22,
    flareMs: 260,
    sparks: 7,
    splashMaxScale: 2.5,
    countOnExit: false,
    skipSpeed: 4,
    rainbowFrom: 0.45,
    finalHoldMs: 900,
  },
  counter: {
    fontSize: 54,
    spring: 160, // reel spring stiffness
    damping: 14,
    growMax: 0.45,
    shakeMax: 4,
    punch: 0.3,
    burnFrom: 0.6, // heat where counters catch fire
    colChips: '#7fb6ff',
    colMult: '#ff7a6b',
    colTotal: '#e6e6e6',
  },
  level: {
    attempts: 3,
    targetMult: 3,
    growth: 1.25,
    /** false: targets assume a reference accuracy (rewards getting more accurate). true: your own perfect-word rate. */
    personalAccuracy: false,
  },
  menu: {
    flightMs: 520,
    stagger: 45,
  },
  modifiers: {
    injectRate: 0,
    doubleRate: 0,
  },
  audio: {
    mute: false,
    master: 0.5,
    keyClicks: false,
    tally: true,
  },
  debug: {
    autoplay: false,
    autoplayPct: 1.2, // bot speed relative to the ghost
    autoplayErr: 0.03,
    fakeLead: 0, // seconds; nonzero overrides the gap for effect testing (+ ahead, - behind)
    showFps: true,
  },
};

export type Tuning = typeof defaults;

const clone = <X>(x: X): X => JSON.parse(JSON.stringify(x));

export const T: Tuning = clone(defaults);

function assignDeep(dst: any, src: any) {
  for (const k of Object.keys(dst)) {
    if (!(k in src)) continue;
    if (dst[k] && typeof dst[k] === 'object') assignDeep(dst[k], src[k]);
    else if (typeof src[k] === typeof dst[k]) dst[k] = src[k];
  }
}

export function resetTuning() {
  assignDeep(T, clone(defaults));
}

const KEY = 'typing-roguelike:tuning';

export function saveTuning() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ v: TUNING_VERSION, t: T }));
  } catch {}
}

export function loadTuning(): boolean {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (data?.v !== TUNING_VERSION) return false;
    assignDeep(T, data.t);
    return true;
  } catch {
    return false;
  }
}

export function exportTuning(): string {
  return JSON.stringify(T, null, 2);
}

export function importTuning(json: string) {
  assignDeep(T, JSON.parse(json));
}

export const hex = (s: string) => parseInt(s.replace('#', ''), 16);
