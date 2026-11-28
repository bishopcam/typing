/**
 * EVERY tunable number lives here. The debug panel (backtick key) binds straight to this object,
 * and everything reads from it live, so changes apply immediately.
 *
 * In dev, the panel's "make permanent" button writes your tweaks straight into the defaults below
 * (scripts/tuning-writer.ts via the dev server), and "undo tweaks" snaps back to them.
 */
export const TUNING_VERSION = 13;

const defaults = {
  run: {
    seconds: 30,
    wordList: 'english-200' as 'english-200' | 'english-500' | 'hemingway',
    /** Monkeytype freedom mode: backspace into any previous word, not just wrong ones. */
    freedom: false,
  },
  text: {
    fontSize: 32,
    wordsPerRow: 10,
    rowHeight: 1.6, // × fontSize
    scrollMs: 90,
    popInMs: 160,
    // Typed letters fade by time since they were typed, timed so it lands ~2 -> ~5 words back at your pace.
    fadeStartWords: 2,
    fadeEndWords: 5,
    typoTiltDeg: 14, // a mistyped letter tilts until you delete it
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
  /** Racing rival: head start, a hair under your pace, and a zero-sum race director for drama. */
  race: {
    headStartSec: 0.35, // the ghost leaves this late
    paceMult: 0.97, // ...and runs at this fraction of your baseline
    enabled: true, // race director on/off (surges, fight-back, easing)
    maxWarpSec: 0.6,
    maxRate: 0.12,
    accel: 0.8,
    comfortSec: 1.0,
    comfortHoldSec: 1.5,
    closeSec: 0.5,
    passFightSec: 1.2,
    farBehindSec: 1.5,
    settleSec: 5,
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
    aheadDimAlpha: 0.55, // ghost stays visible when it's behind you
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
    preset: 'flash' as 'flash' | 'none',
    flashMs: 420,
    ringBase: 30,
    ringPerSec: 45,
    colFlash: '#5dff8a',
  },
  /**
   * The leash: fall too far behind and the band between you and the ghost goes taut, then snaps and the
   * round ends early.
   */
  leash: {
    enabled: true,
    limitSec: 4,
    strainFrom: 0.3, // fraction of the limit where the strain starts showing
    jitter: 4, // px of shake on the debt letters at full strain
    tetherAlpha: 0.75,
    coneHeight: 1.6, // × row height, how tall the blurred cones get at the limit
    conePeak: 1.8, // >1 = stays modest then spikes hard near the limit
    dimOthers: 0.7, // how much everything outside the band dims at full strain
    snapMs: 750, // snap animation before the round ends
    colTether: '#ff3b30',
  },
  fire: {
    enabled: true,
    cell: 4, // px per fire block
    stepHz: 60,
    // The heat meter fills while you're ahead: slowly when barely ahead, much faster when way ahead (∝ lead²).
    // Tier marks at raw heat 1 / 3 / 7 / 15 (ember, flame, violet, jet): each step twice as hard as the last.
    gainPerSec: 0.12, // raw heat per second at 1 s of lead
    gainFromSec: 0.1, // lead below this gains nothing
    drainPerSec: 1.5, // raw heat lost per second while behind
    typoDropTo: 0.5, // a douse drops raw heat to this (under 1 = the fire is out, still warm)
    wetSec: 1.0, // after a douse it can't climb for this long (caret cold blue)
    burnHoldSec: 3, // a burning letter keeps burning about this long after you type it
    coolMin: 0.22, // cooling of a barely-lit fire (intensity near 0, e.g. the tally's smoulder)
    wordsMin: 1,
    wordsMax: 3,
    transform: 0, // how much the crisp letter is replaced by fire blocks (0 = letters stay readable)
    letterTint: '#ffe9b8', // burning letters shift toward this light shade
    halo: 0.7, // dark outline behind burning letters, for contrast
    dripRate: 1.5, // the occasional drip off the caret while recovering
    splashDrops: 90, // water droplets thrown up when a typo douses the fire
    coldTint: '#5fb4ff', // caret color while the fire is recovering
    emberLife: 0.7,
    emberRise: 70,
  },
  score: {
    // Letters: 4 chips, more if typed while glowing / on fire (4 -> 5, 6, 8, 10). Wrong letters are worth 0.
    letterChip: 4,
    tierEmber: 1.25,
    tierFlame: 1.5,
    tierViolet: 2,
    tierJet: 2.5,
    wrongWordX: 0.5, // a word with a wrong letter left in it scores half
    letterValues: false,
    perfectX: 2,
    streakAdd: 0.35,
    streakCap: 15,
    // per-word ahead bonus (only used if the aheadBonus rule is added back; the race multiplier replaced it)
    aheadAdd: 0.25,
    aheadPerSec: 0.75,
    aheadCapSec: 3,
    // race multiplier on the whole run: base + ahead × aheadShare^curve + fire × fireShare
    // (sim: typical run ≈ ×1.5, slow run ≈ ×0.8, ahead + on fire all run ≈ ×2.9)
    raceEnabled: false, // off: being ahead now pays through the fire tiers on each letter
    raceBase: 0.5,
    raceAhead: 1,
    raceCurve: 1.5,
    raceFire: 1.5, // fire needs a real lead and a clean run, so it's where the big race reward lives
    raceMin: 0.5,
    raceMax: 3,
    heatStreakFull: 15,
    heatLeadFull: 1,
    heatStreakShare: 0.65,
  },
  tally: {
    fontSize: 40,
    startDelayMs: 450,
    // Pacing + excitement come from the tally plan (core/scoring/tallyPlan.ts). Hype = score ÷ level goal (log
    // scale): a typical run stays calm, clearing the goal in one run is the full show, 5× the goal goes extreme.
    firstGapMs: 900, // time on the first word, to read how scoring works
    baseGapMs: 420, // an ordinary word outside a streak
    streakAccel: 0.84, // each word deeper in a perfect streak plays this much faster...
    streakAccelCap: 10, // ...for up to this many words
    missGapMs: 650, // a missed word breaks the rhythm and gets its own beat
    missMinMs: 280, // ...and keeps at least this long even when the tally is squeezed
    minGapMs: 40,
    budgetSec: 5, // the whole launch phase fits in this (calm run)...
    budgetHypeSec: 6.5, // ...or this (full-hype run)
    hypeFrom: 0.2, // score ÷ goal where any hype starts
    hypeFull: 1.0, // score ÷ goal for the full show (cleared in one run)
    hypeMax: 2.2, // cap (5× goal ≈ 2): beyond full, things get extreme
    heatGain: 0.07, // local heat per word (× word impact × streak)
    heatDecay: 0.9,
    heatFizzle: 0.35, // what a miss leaves of the heat
    fullDetailMs: 260, // beats at least this long show letter and mult pops
    briefDetailMs: 90, // ...at least this long show the word's score; shorter ones just tick
    beatShare: 0.7, // share of a word's beat spent playing out its letters and mult
    timeScaleHeat: 0.5, // flight speeds up by this much at full heat
    gravity: 2.1, // × screen height per s²
    launchVx: 0.55, // × screen width per s
    launchVy: 1.25, // × screen height per s
    spread: 60,
    spin: 7,
    restitution: 0.35,
    radius: 0.42, // × fontSize
    collide: true,
    droplets: 12, // water-splash droplets per letter
    splashSpeed: 440,
    rippleMs: 320,
    splashMaxScale: 2.5,
    countOnExit: false,
    fasterMult: 2, // each typed "faster" multiplies the tally speed by this
    speedMax: 16,
    rainbowFrom: 0.6,
    popHold: 2.5, // a pop stays up this many beats (so it's readable at the pace the tally is going)
    revealGapMs: 600, // gap between the staged end reveals at full hype (calm runs go quicker)
    litHeat: 0.4, // letters that burned during the run keep burning this much in flight
    finalHoldMs: 900,
  },
  counter: {
    fontSize: 54,
    spring: 160, // reel spring stiffness
    damping: 14, // when hot (calm counters are critically damped: no wobble)
    growMax: 0.45,
    fitChars: 6, // past this many characters a counter shrinks to keep its width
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
    stagger: 10, // tiny lag between letters so the word flies as one piece but with a little give
  },
  modifiers: {
    injectRate: 0,
    doubleRate: 0,
  },
  /** The heat thermometer above the text (right of the timer). */
  meter: {
    show: true,
    width: 330,
    tube: 10.5, // tube height (px)
    bulb: 10.5, // bulb radius (px)
    markGrowth: 1, // each stretch to the next mark is this much longer than the last (1 = even)
    smoothMs: 650, // half-life of the displayed level, so it creeps rather than twitches
    alpha: 0.75,
    colMercury: '#8a2b22',
    colEmber: '#ffd98a',
    colFlame: '#ff8a3c',
    colViolet: '#c77dff',
    colJet: '#6fd8ff',
  },
  /** Scene-change input guard: drop the tail of a typing burst that runs into a new screen. */
  input: {
    burstGapMs: 200, // keys closer together than this count as the same burst
    maxSwallowMs: 900, // never swallow longer than this after a scene change
  },
  /** Fire lab (debug screen): open it from the panel's actions. */
  // The four flame stages, each tuned on its own (fire lab). The fire blends between neighbouring stages
  // as the meter climbs: ember just past the fire mark, then flame, violet, and jet at the top.
  fireEmber: {
    cool: 0.4, // cooling per row: lower = taller flames
    core: 0.49, // how hot the letters burn (brightness / colour reach)
    embers: 8, // loose ember blocks per second
    drift: 0.2, // sideways wander
    speed: 1, // simulation speed (× fire.stepHz)
    flicker: 0.12, // chance a letter's block blinks out each step
    blur: 10, // soft glow over the flame tops
    alpha: 0.55, // the chunky block layer
    fill: 0, // 0..1: blends each block with its neighbours: fills the black gaps, more solid flame
    spread: 0, // cells: grows the burning source around each letter (a fuller, wider base)
    base: 0, // 0..1: a second, solid bed of fire along the bottom of each letter
    baseRows: 2, // how tall that bed is (cells)
    colEdge: '#370502', // palette, coolest to hottest: the flame edges and tips...
    colLow: '#760c06',
    colMid: '#aa1608',
    colHot: '#d82b0e',
    colCore: '#fa5018', // ...to the core (hottest blocks, right at the letters)
    contrast: 1, // above 1: more of the flame in the edge colours (darker edges); below 1: more core
    // ember only: the letter colour at the ember stage, and the sparks that pop off the newest letters
    // just before the fire lights (more often the closer it is) and, optionally, while ember burns
    tint: '#fd8348',
    tintMix: 0.65, // how far letters shift toward the tint
    sparkRate: 10, // sparks per second just before the fire lights (∝ closeness²)
    sparkLife: 0.35, // seconds
    sparkRise: 220, // upward speed (px/s)
    sparkSpread: 255, // sideways speed range (px/s)
    sparkGravity: 500,
    sparkSize: 0.5, // × fire.cell
    sparkBurnRate: 0, // sparks per second while the letters burn at the ember stage (not just before)
    sparkCount: 1.35, // sparks per pop (fractions: chance of one more)
    sparkFlicker: 0.12, // chance a spark blinks each frame
    sparkColor: '#e1310f',
    sparkColorEnd: '#690a04', // colour it fades to
  },
  fireFlame: {
    cool: 0.215,
    core: 1,
    embers: 10,
    drift: 0.35,
    speed: 0.25,
    flicker: 0.12,
    blur: 4,
    alpha: 0.55,
    fill: 0,
    spread: 0,
    base: 0,
    baseRows: 2,
    colEdge: '#670e04',
    colLow: '#dc3b0c',
    colMid: '#ff8d1c',
    colHot: '#ffde69',
    colCore: '#fffff0',
    contrast: 1,
  },
  fireViolet: {
    cool: 0.09,
    core: 1,
    embers: 29,
    drift: 0.52,
    speed: 0.6,
    flicker: 0.12,
    blur: 2,
    alpha: 0.55,
    fill: 0,
    spread: 0,
    base: 0,
    baseRows: 2,
    colEdge: '#460b3a',
    colLow: '#9e2887',
    colMid: '#d55fcf',
    colHot: '#b9a0ff',
    colCore: '#f5f8ff',
    contrast: 1,
  },
  fireJet: {
    cool: 0.058,
    core: 0.75,
    embers: 0,
    drift: 1.73472e-18,
    speed: 2,
    flicker: 0.12,
    blur: 3,
    alpha: 0.55,
    fill: 0,
    spread: 0,
    base: 0,
    baseRows: 2,
    colEdge: '#0e1757',
    colLow: '#1e50bc',
    colMid: '#2fa2e7',
    colHot: '#6ef0e1',
    colCore: '#f5ffff',
    contrast: 1,
  },
  lab: {
    labLevel: 1, // 1 = the stage exactly as it burns in a run; lower fades it toward a smoulder
    labTier: 1, // 0 ember, 1 flame, 2 violet, 3 jet (fractions blend); single-stage view
    labAll: true, // show every stage at once (plain, ember, flame, violet, jet), each its own layer
    labCycle: false, // sweep through all tiers automatically
    labSound: true,
  },
  /** The juice pulse: dip, then a decaying wobble + twist. Used on scoring words, counters, menu items, the ghost. */
  juice: {
    reducedMotion: false, // accessibility: turns every pulse off
    amount: 0.4,
    durSec: 0.4,
    dip: 0.6, // how much smaller it gets at the start (× amount)
    wobbleHz: 8,
    twist: 0.35, // radians of rotation wiggle (× amount)
    twistHz: 6.5,
  },
  /** Particle engine (batched ParticleContainer). */
  particles: {
    density: 1, // scales every effect's spawn count (0.5 = half, 2 = double)
    max: 6000, // per-system cap on live particles
  },
  audio: {
    mute: false,
    master: 0.5,
    keyClicks: false,
    roar: 0.22, // the fire's main sound: a soft push of air
    drone: 0.12, // a quiet pad during the run that swells as your score nears the level goal
    droneFrom: 0.15, // share of the goal where the drone starts to be heard
    crackle: 0.01, // a very sparse crackle on top
    whoosh: 0.22, // fire put out by a typo
    fizzle: 0.05, // sparks/fire dying because you fell back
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

/** The saved (default) value of a tuning entry, for showing what a tweak changed from. */
export function defaultTuning(section: string, key: string): unknown {
  return (defaults as unknown as Record<string, Record<string, unknown>>)[section]?.[key];
}

/** Sections that are debug controls, never written into the defaults. */
export const TRANSIENT_SECTIONS = ['debug', 'lab'];

/** `section.key` paths whose live value differs from the defaults in this file. */
export function changedTuning(): string[] {
  const out: string[] = [];
  const d = defaults as unknown as Record<string, Record<string, unknown>>;
  const t = T as unknown as Record<string, Record<string, unknown>>;
  for (const sec of Object.keys(d)) {
    if (TRANSIENT_SECTIONS.includes(sec)) continue;
    for (const k of Object.keys(d[sec])) if (d[sec][k] !== t[sec][k]) out.push(`${sec}.${k}`);
  }
  return out;
}

/** The tweakable (non-debug) values, for writing into the defaults. */
export function persistableTuning(): Record<string, Record<string, unknown>> {
  const t = clone(T) as unknown as Record<string, Record<string, unknown>>;
  for (const sec of TRANSIENT_SECTIONS) delete t[sec];
  return t;
}

export function exportTuning(): string {
  return JSON.stringify(T, null, 2);
}

export function importTuning(json: string) {
  assignDeep(T, JSON.parse(json));
}

export const hex = (s: string) => parseInt(s.replace('#', ''), 16);
