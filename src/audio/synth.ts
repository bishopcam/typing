import { T } from '../tuning';

/**
 * Tiny WebAudio synth. No files. The AudioContext starts on the first keypress
 * (browsers only allow sound after a user action — a typing game's first key is that action).
 * Deliberately no catch-up sound.
 */
export class Synth {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private lastThump = 0;

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    try {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 0.5;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } catch {
      this.ctx = null;
    }
  }

  private ready(): AudioContext | null {
    if (!this.ctx || !this.master || T.audio.mute) return null;
    this.master.gain.value = T.audio.master;
    return this.ctx;
  }

  private env(g: GainNode, t: number, peak: number, attack: number, decay: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  /** Optional soft key click (off by default — many players have their own keyboard sound). */
  key() {
    const ctx = this.ready();
    if (!ctx || !T.audio.keyClicks || !this.noise) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 2800 + Math.random() * 800;
    f.Q.value = 1.2;
    const g = ctx.createGain();
    this.env(g, t, 0.12, 0.002, 0.03);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t, Math.random() * 0.4, 0.05);
  }

  /** Tally tick; pitch rises with heat/streak (Balatro-style). */
  tick(semis: number, vol = 0.18) {
    const ctx = this.ready();
    if (!ctx || !T.audio.tally) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = 660 * Math.pow(2, semis / 12);
    const g = ctx.createGain();
    this.env(g, t, vol, 0.003, 0.07);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + 0.1);
  }

  /** Soft splash thump when letters hit the bottom. Rate-limited. */
  thump(vol = 0.08) {
    const ctx = this.ready();
    if (!ctx || !T.audio.tally || !this.noise) return;
    const now = performance.now();
    if (now - this.lastThump < 35) return;
    this.lastThump = now;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 500 + Math.random() * 300;
    const g = ctx.createGain();
    this.env(g, t, vol, 0.002, 0.09);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t, Math.random() * 0.3, 0.12);
  }

  /** Final total slam. */
  slam(intensity = 1) {
    const ctx = this.ready();
    if (!ctx || !T.audio.tally || !this.noise) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(160, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.35);
    const g = ctx.createGain();
    this.env(g, t, 0.5 * intensity, 0.004, 0.4);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + 0.5);
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 1200;
    const g2 = ctx.createGain();
    this.env(g2, t, 0.25 * intensity, 0.002, 0.25);
    src.connect(f).connect(g2).connect(this.master!);
    src.start(t, 0, 0.3);
  }

  /** The leash snapping: a rubber-band twang plus a crack. */
  snap() {
    const ctx = this.ready();
    if (!ctx || !this.noise) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(420, t);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.22);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1400;
    const g = ctx.createGain();
    this.env(g, t, 0.22, 0.002, 0.25);
    o.connect(lp).connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + 0.3);
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1800;
    const g2 = ctx.createGain();
    this.env(g2, t, 0.3, 0.001, 0.06);
    src.connect(hp).connect(g2).connect(this.master!);
    src.start(t, 0, 0.08);
  }

  private roar: { low: BiquadFilterNode; band: BiquadFilterNode; gain: GainNode; hissGain: GainNode } | null = null;

  /**
   * The fire's main sound: a continuous push of air, not crackle. Filtered noise whose level follows the
   * fire, with a slow flutter; hotter tiers open up the filter, and the jet tier adds a torch hiss.
   * Call every frame with level 0..1 (0 fades it out) and the shown tier 0..3.
   */
  fireRoar(level: number, tier: number) {
    const ctx = this.ready();
    if (!ctx || !this.noise) {
      if (this.roar && this.ctx) this.roar.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      return;
    }
    if (!this.roar) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noise;
      noise.loop = true;
      const low = ctx.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 900;
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 380;
      band.Q.value = 0.6;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const hiss = ctx.createBiquadFilter();
      hiss.type = 'highpass';
      hiss.frequency.value = 3200;
      const hissGain = ctx.createGain();
      hissGain.gain.value = 0;
      noise.connect(low);
      low.connect(band);
      band.connect(gain);
      gain.connect(this.master!);
      noise.connect(hiss);
      hiss.connect(hissGain);
      hissGain.connect(this.master!);
      noise.start();
      this.roar = { low, band, gain, hissGain };
    }
    const t = ctx.currentTime;
    const r = this.roar;
    const flutter = 0.82 + 0.18 * Math.sin(t * 7.3) * Math.sin(t * 2.1 + 1) + (Math.random() - 0.5) * 0.08;
    const vol = T.audio.roar * Math.pow(Math.max(0, level), 1.2) * flutter;
    r.gain.gain.setTargetAtTime(vol, t, 0.08);
    const heat = Math.max(0, Math.min(3, tier));
    r.band.frequency.setTargetAtTime(260 + 120 * heat + 180 * level, t, 0.15);
    r.low.frequency.setTargetAtTime(700 + 450 * heat, t, 0.15);
    const jet = Math.max(0, Math.min(1, heat - 2));
    r.hissGain.gain.setTargetAtTime(T.audio.roar * 0.35 * jet * level, t, 0.1);
  }

  /** Very light fire crackle. Call every frame with 0..1 fire level; it schedules sparse random pops. */
  crackle(level: number, dtSec: number) {
    const ctx = this.ready();
    if (!ctx || !this.noise || level <= 0 || T.audio.crackle <= 0) return;
    const rate = 1.5 + 6 * level; // sparse pops per second (the roar carries the fire)
    let n = 0;
    for (let p = rate * dtSec; p > 0; p--) if (Math.random() < Math.min(1, p)) n++;
    for (let i = 0; i < n; i++) {
      const t = ctx.currentTime + Math.random() * dtSec;
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 1500 + Math.random() * 4500;
      f.Q.value = 2 + Math.random() * 4;
      const g = ctx.createGain();
      const big = Math.random() < 0.12;
      this.env(g, t, T.audio.crackle * (big ? 2.2 : 0.5 + Math.random() * 0.8) * (0.4 + 0.6 * level), 0.0008, big ? 0.03 : 0.008 + Math.random() * 0.012);
      src.connect(f).connect(g).connect(this.master!);
      src.start(t, Math.random() * 0.45, 0.05);
    }
  }

  /** The fire being put out: a filtered-noise whoosh sweeping down. */
  whoosh() {
    const ctx = this.ready();
    if (!ctx || !this.noise) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 0.9;
    f.frequency.setValueAtTime(2600, t);
    f.frequency.exponentialRampToValueAtTime(260, t + 0.55);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, T.audio.whoosh), t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t);
    src.stop(t + 0.65);
  }

  /** Sparks / fire dying because you fell back: a much lighter hissing fizzle. */
  fizzle() {
    const ctx = this.ready();
    if (!ctx || !this.noise) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.setValueAtTime(5000, t);
    f.frequency.exponentialRampToValueAtTime(2200, t + 0.35);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, T.audio.fizzle), t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t, Math.random() * 0.3);
    src.stop(t + 0.45);
  }

  /** A missed word in the tally: a dull falling thud (a deflating "bwomp"), the opposite of a tick. */
  dud() {
    const ctx = this.ready();
    if (!ctx || !T.audio.tally || !this.noise) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(190, t);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.22);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, t);
    lp.frequency.exponentialRampToValueAtTime(220, t + 0.22);
    const g = ctx.createGain();
    this.env(g, t, 0.16, 0.004, 0.24);
    o.connect(lp).connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + 0.3);
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 300;
    const g2 = ctx.createGain();
    this.env(g2, t, 0.12, 0.002, 0.08);
    src.connect(f).connect(g2).connect(this.master!);
    src.start(t, Math.random() * 0.3, 0.1);
  }

  /** A missed word shattering: a short low crunch plus a brittle crack. Rate-limited. */
  private lastCrunch = 0;
  crunch() {
    const ctx = this.ready();
    if (!ctx || !this.noise || !T.audio.tally) return;
    const now = performance.now();
    if (now - this.lastCrunch < 45) return;
    this.lastCrunch = now;
    const t = ctx.currentTime;
    const low = ctx.createBufferSource();
    low.buffer = this.noise;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    const g = ctx.createGain();
    this.env(g, t, 0.22, 0.002, 0.12);
    low.connect(lp);
    lp.connect(g);
    g.connect(this.master!);
    low.start(t, Math.random() * 0.3, 0.16);
    const crack = ctx.createBufferSource();
    crack.buffer = this.noise;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 2400;
    hp.Q.value = 3;
    const g2 = ctx.createGain();
    this.env(g2, t, 0.16, 0.001, 0.04);
    crack.connect(hp);
    hp.connect(g2);
    g2.connect(this.master!);
    crack.start(t, Math.random() * 0.3, 0.06);
  }

  private droneNodes: { gain: GainNode; filter: BiquadFilterNode; shimmer: GainNode } | null = null;

  /**
   * A quiet pad under the run that swells as your score nears the level goal: an audio "you're on pace"
   * with no numbers on screen. `level` 0..1 is the volume share; `cleared` adds a high shimmer once the
   * goal is passed. Call every frame; 0 fades it out.
   */
  drone(level: number, cleared: boolean) {
    const ctx = this.ready();
    if (!ctx) {
      if (this.droneNodes && this.ctx) this.droneNodes.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
      return;
    }
    if (!this.droneNodes) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 400;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      filter.connect(gain);
      gain.connect(this.master!);
      const voices: [number, OscillatorType, number][] = [[110, 'sine', 0.5], [164.81, 'triangle', 0.22], [220.6, 'sine', 0.18]];
      for (const [f, type, v] of voices) {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.value = v;
        o.connect(g);
        g.connect(filter);
        o.start();
      }
      const shimmer = ctx.createGain();
      shimmer.gain.value = 0;
      shimmer.connect(this.master!);
      for (const f of [659.25, 880.4]) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f;
        o.connect(shimmer);
        o.start();
      }
      this.droneNodes = { gain, filter, shimmer };
    }
    const t = ctx.currentTime;
    const d = this.droneNodes;
    const k = Math.max(0, Math.min(1.2, level));
    d.gain.gain.setTargetAtTime(T.audio.drone * k, t, 0.4);
    d.filter.frequency.setTargetAtTime(380 + 1400 * Math.min(1, k), t, 0.4);
    const sh = cleared && k > 0 ? T.audio.drone * 0.12 * (0.7 + 0.3 * Math.sin(t * 3)) : 0;
    d.shimmer.gain.setTargetAtTime(sh, t, 0.3);
  }

  /** Little rising blip for menu letters landing. */
  blip(i: number) {
    this.tick(i * 2, 0.1);
  }
}
