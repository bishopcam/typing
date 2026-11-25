/** Small seedable PRNG (mulberry32). Pure, so sims and tests are reproducible. */
export interface Rng {
  (): number;
  int(maxExclusive: number): number;
  range(min: number, max: number): number;
  pick<T>(xs: readonly T[]): T;
}

export function makeRng(seed = (Math.random() * 2 ** 32) >>> 0): Rng {
  let a = seed >>> 0;
  const next = (() => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Rng;
  next.int = (n) => Math.floor(next() * n);
  next.range = (min, max) => min + next() * (max - min);
  next.pick = (xs) => xs[Math.floor(next() * xs.length)];
  return next;
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent exponential approach factor for a given half-life. */
export const halfLifeK = (dtMs: number, halfLifeMs: number) => 1 - Math.pow(2, -dtMs / Math.max(1, halfLifeMs));
