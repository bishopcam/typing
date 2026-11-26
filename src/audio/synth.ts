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

  /** Very light fire crackle. Call every frame with 0..1 fire level; it schedules sparse random pops. */
  crackle(level: number, dtSec: number) {
    const ctx = this.ready();
    if (!ctx || !this.noise || level <= 0 || T.audio.crackle <= 0) return;
    const rate = 4 + 26 * level; // pops per second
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

  /** Little rising blip for menu letters landing. */
  blip(i: number) {
    this.tick(i * 2, 0.1);
  }
}
