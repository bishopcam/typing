import { Container, Graphics } from 'pixi.js';
import { halfLifeK } from '../core/rng';
import { TIER_AT, meterPosition } from '../core/pace/fireMeter';
import { T, hex } from '../tuning';
import { mixColor } from './glyphs';

/**
 * The heat meter, drawn as a sideways mercury thermometer: bulb on the left, tube to the right. The only
 * markings are where the letters burst into flame, each in that flame's color. Each mark is twice as hard
 * to reach as the last, and the gaps between marks grow (meter.markGrowth) to show it, and the displayed level is heavily smoothed
 * so it creeps instead of twitching — it should be glanceable, never distracting.
 */
export class HeatMeterView {
  readonly root = new Container();
  private readonly g = new Graphics();
  private shown = 0;
  private col = 0;

  constructor() {
    this.root.addChild(this.g);
    this.col = hex(T.meter.colMercury);
  }

  reset() {
    this.shown = 0;
    this.col = hex(T.meter.colMercury);
  }

  private tierColors(): number[] {
    const m = T.meter;
    return [hex(m.colGlow), hex(m.colFire), hex(m.colViolet), hex(m.colJet)];
  }

  /** (x, y) is the left end (bulb center) and the tube's vertical center. */
  update(dtMs: number, raw: number, wet: boolean, x: number, y: number) {
    const m = T.meter;
    this.root.visible = m.show;
    if (!m.show) return;
    this.shown += (meterPosition(raw, m.markGrowth) - this.shown) * halfLifeK(dtMs, m.smoothMs);
    const colors = this.tierColors();
    const r = m.bulb;
    const h = m.tube;
    const x0 = x + r * 0.6;
    const len = m.width - r * 0.6;
    const g = this.g;
    g.clear();
    this.root.alpha = m.alpha;

    // the mercury takes the color of the highest mark it has passed, easing between them
    let target = hex(m.colMercury);
    TIER_AT.forEach((at, i) => {
      if (this.shown >= meterPosition(at, m.markGrowth) - 1e-3) target = colors[i];
    });
    if (wet) target = mixColor(target, hex(T.fire.coldTint), 0.6);
    this.col = mixColor(this.col, target, halfLifeK(dtMs, m.smoothMs));

    // glass: one outline around bulb + tube (the bulb's circle doesn't cut across the tube)
    const glass = 0x3a3a3a;
    const half = Math.asin(Math.min(1, h / 2 / r));
    g.arc(x, y, r, half, Math.PI * 2 - half).stroke({ width: 1.25, color: glass });
    g.moveTo(x + r * Math.cos(half), y - h / 2).lineTo(x0 + len - h / 2, y - h / 2)
      .arc(x0 + len - h / 2, y, h / 2, -Math.PI / 2, Math.PI / 2)
      .lineTo(x + r * Math.cos(half), y + h / 2).stroke({ width: 1.25, color: glass });
    // mercury
    g.circle(x, y, r - 2).fill({ color: this.col });
    const fill = Math.max(0, len * this.shown - 1);
    if (fill > 0) g.roundRect(x0, y - h / 2 + 1.75, fill, h - 3.5, (h - 3.5) / 2).fill({ color: this.col });
    // marks: only where it bursts into flame, in that flame's color; from the tube's bottom to ~60% up
    TIER_AT.forEach((at, i) => {
      const mx = x0 + len * meterPosition(at, m.markGrowth);
      const reached = this.shown >= meterPosition(at, m.markGrowth) - 1e-3;
      g.rect(mx - 2, y + h / 2 - h * 0.6, 4, h * 0.6).fill({ color: colors[i], alpha: reached ? 0.95 : 0.4 });
    });
  }
}
