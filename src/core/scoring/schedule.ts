/**
 * When each word launches in the tally. The first gap is slow enough to follow the first word; gaps then
 * shrink geometrically so the whole tally lands near `durationSec` no matter how many words you typed.
 * Big runs therefore *feel* bigger: same time, far more words, much faster at the end.
 * Returns launch times in seconds, starting at 0.
 */
export function launchSchedule(n: number, firstGapSec: number, durationSec: number, minGapSec: number, maxAccel: number): number[] {
  if (n <= 0) return [];
  const gaps = (r: number) => {
    const out: number[] = [];
    let g = firstGapSec;
    for (let i = 0; i < n - 1; i++) {
      out.push(Math.max(minGapSec, g));
      g *= r;
    }
    return out;
  };
  const total = (r: number) => gaps(r).reduce((s, g) => s + g, 0);
  let r = Math.min(1, maxAccel);
  if (total(r) > durationSec) {
    let lo = 0.01;
    let hi = r;
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2;
      if (total(mid) > durationSec) hi = mid;
      else lo = mid;
    }
    r = lo;
  }
  const times = [0];
  for (const g of gaps(r)) times.push(times[times.length - 1] + g);
  return times;
}
