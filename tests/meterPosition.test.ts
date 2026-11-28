import { describe, expect, it } from 'vitest';
import { TIER_AT, meterPosition } from '../src/core/pace/fireMeter';

describe('thermometer marks', () => {
  it('growth 1 spaces the marks evenly', () => {
    expect(TIER_AT.map((r) => meterPosition(r, 1))).toEqual([0.25, 0.5, 0.75, 1]);
  });

  it('with growth, each stretch to the next mark is longer, and the scale is continuous', () => {
    const at = [0, ...TIER_AT.map((r) => meterPosition(r, 1.5))];
    const gaps = at.slice(1).map((x, i) => x - at[i]);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i] / gaps[i - 1]).toBeCloseTo(1.5);
    expect(at[4]).toBeCloseTo(1);
    // no jumps at a mark
    expect(meterPosition(2.999, 1.5)).toBeCloseTo(meterPosition(3, 1.5), 3);
  });
});
