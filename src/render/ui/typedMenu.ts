import { Container, Graphics } from 'pixi.js';
import { clamp } from '../../core/rng';
import type { Synth } from '../../audio/synth';
import type { KeyInput } from '../../game';
import { T, hex } from '../../tuning';
import { BlockParticles } from '../fx/particles';
import { GlyphPool, mixColor, type GlyphAtlas } from '../glyphs';
import { Juice } from '../juice';

export interface MenuItem {
  label: string;
  onSelect: () => void;
}

interface Flyer {
  ch: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  t: number; // seconds since launch (negative = waiting for stagger)
  spin: number;
  landed: boolean;
  hit: boolean; // true = flying to an item letter, false = dud falling away
  item: number; // which item it's flying to
  ci: number; // which letter of that item
  vx: number;
  vy: number;
  x: number;
  y: number;
}

const easeOutBack = (t: number) => {
  const c1 = 2.0, c3 = c1 + 1;
  const x = clamp(t, 0, 1) - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
};
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

/**
 * Typed UI: no buttons. Type an item's name at the bottom and press space or enter — the whole word flies
 * up as one piece, slams into the item, and fills it in. Then it activates. Typos fall away.
 */
export class TypedMenu {
  readonly root = new Container();
  private readonly pool: GlyphPool;
  private readonly caret = new Graphics();
  private readonly sparks = new BlockParticles(300);
  private buffer = '';
  private flyers: Flyer[] = [];
  private filled: number[] = []; // per item: letters filled
  private pops: number[][] = []; // per item per letter: pop timer
  private juices: Juice[] = []; // per item: wobble when the word hits it
  private selected = -1;
  private selectT = 0;
  private time = 0;
  itemY = 0;
  inputY = 0;
  cx = 0;
  fontSize = 32;
  enabled = true;
  /**
   * Instant mode (in-game commands): the item fires the moment you submit and you can keep typing;
   * the flying word is just the flourish, and the item lights up briefly when it lands.
   */
  instant = false;

  constructor(
    private readonly atlas: GlyphAtlas,
    private items: MenuItem[],
    private readonly synth: Synth | null,
  ) {
    this.pool = new GlyphPool(atlas);
    this.root.addChild(this.pool.root, this.caret, this.sparks.root);
    this.setItems(items);
  }

  setItems(items: MenuItem[]) {
    this.items = items;
    this.filled = items.map(() => 0);
    this.pops = items.map((it) => it.label.split('').map(() => 0));
    this.juices = items.map(() => new Juice());
    this.buffer = '';
    this.flyers = [];
    this.selected = -1;
    this.enabled = true;
  }

  private itemX(i: number, ci: number) {
    const adv = this.atlas.adv * this.fontSize;
    const gap = 4 * adv;
    const widths = this.items.map((it) => it.label.length * adv);
    const total = widths.reduce((s, w) => s + w, 0) + gap * (this.items.length - 1);
    let x = this.cx - total / 2;
    for (let k = 0; k < i; k++) x += widths[k] + gap;
    return x + (ci + 0.5) * adv;
  }

  private inputX(ci: number, len: number) {
    const adv = this.atlas.adv * this.fontSize;
    return this.cx - (len * adv) / 2 + (ci + 0.5) * adv;
  }

  key(k: KeyInput): boolean {
    if (!this.enabled || this.selected >= 0) return false;
    if (k.kind === 'char' && k.ch) {
      if (this.buffer.length < 16) this.buffer += k.ch.toLowerCase();
      return true;
    }
    if (k.kind === 'back') {
      this.buffer = this.buffer.slice(0, -1);
      return true;
    }
    if (k.kind === 'backword') {
      this.buffer = '';
      return true;
    }
    if (k.kind === 'space' || k.kind === 'enter') {
      this.submit();
      return true;
    }
    return false;
  }

  private submit() {
    const buf = this.buffer;
    if (!buf) return;
    const idx = this.items.findIndex((it) => it.label === buf);
    const stagger = T.menu.stagger / 1000;
    if (idx >= 0) {
      if (!this.instant) {
        this.selected = idx;
        this.selectT = 0;
      }
      [...buf].forEach((ch, ci) => {
        this.flyers.push({
          ch, x0: this.inputX(ci, buf.length), y0: this.inputY, x1: this.itemX(idx, ci), y1: this.itemY,
          t: -ci * stagger, spin: 0, landed: false, hit: true, vx: 0, vy: 0, x: 0, y: 0, item: idx, ci,
        });
      });
      if (this.instant) this.items[idx].onSelect();
    } else {
      [...buf].forEach((ch, ci) => {
        const x = this.inputX(ci, buf.length);
        this.flyers.push({
          ch, x0: x, y0: this.inputY, x1: x, y1: this.inputY, t: -ci * stagger * 0.5, spin: (Math.random() - 0.5) * 8,
          landed: false, hit: false, vx: (Math.random() - 0.5) * 120, vy: -220 - Math.random() * 120, x, y: this.inputY, item: -1, ci,
        });
      });
    }
    this.buffer = '';
  }

  update(dt: number) {
    this.time += dt;
    const f = this.fontSize;
    const flight = T.menu.flightMs / 1000;
    const colDim = hex(T.text.colUntyped);
    const colLit = hex(T.text.colTyped);
    const colHint = mixColor(colDim, colLit, 0.45);
    this.pool.begin();

    // items: prefix-matched letters light up, filled letters are white and pop when hit
    this.items.forEach((it, i) => {
      const jz = this.juices[i];
      jz?.update(dt);
      const match = it.label.startsWith(this.buffer) && this.buffer.length > 0;
      [...it.label].forEach((ch, ci) => {
        let col = colDim;
        if (ci < this.filled[i] || this.pops[i][ci] > 0.05) col = colLit;
        else if (match && ci < this.buffer.length) col = colHint;
        const pop = this.pops[i][ci];
        if (pop > 0) this.pops[i][ci] = Math.max(0, pop - dt * 4);
        // the whole word wobbles around its center when hit
        const cx = this.itemX(i, (it.label.length - 1) / 2);
        const js = jz ? jz.scale : 1;
        const x = cx + (this.itemX(i, ci) - cx) * js;
        const sp = this.pool.get(ch, x, this.itemY - pop * f * 0.25, f, col, 1);
        sp.scale.set(sp.scale.x * (1 + pop * 0.5) * js);
        sp.rotation = jz ? jz.rotation : 0;
      });
    });

    // input buffer
    const len = this.buffer.length;
    [...this.buffer].forEach((ch, ci) => this.pool.get(ch, this.inputX(ci, len), this.inputY, f, colLit, 1));
    this.caret.clear();
    if (this.enabled && this.selected < 0) {
      const adv = this.atlas.adv * f;
      const cx = this.inputX(len, len) - adv / 2;
      const blink = 0.55 + 0.45 * Math.cos(this.time * 5);
      this.caret.rect(cx - 1.25, this.inputY - f * 0.57, 2.5, f * 1.15).fill({ color: colLit, alpha: blink });
    }

    // flyers
    for (const fl of this.flyers) {
      fl.t += dt;
      if (fl.t < 0) {
        this.pool.get(fl.ch, fl.x0, fl.y0, f, colLit, 1);
        continue;
      }
      if (fl.hit) {
        const k = fl.t / flight;
        if (k >= 1 && !fl.landed) {
          fl.landed = true;
          const ci = fl.ci;
          if (!this.instant) this.filled[fl.item] = Math.max(this.filled[fl.item], ci + 1);
          if (this.pops[fl.item]) this.pops[fl.item][ci] = 1;
          if (ci === 0) {
            this.juices[fl.item]?.up(0.8);
            this.synth?.blip(4);
            this.synth?.thump(0.12);
          }
          for (let s = 0; s < 6; s++) {
            this.sparks.spawn({
              x: fl.x1, y: fl.y1, vx: (Math.random() - 0.5) * 260, vy: -60 - Math.random() * 200, life: 0.35,
              size: 4, color: colLit, colorEnd: 0x303030, gravity: 700, snap: 4,
            });
          }
        }
        if (fl.landed) continue;
        // the word flies as one piece: up past the slot, then settles into it, swelling mid-flight
        const x = fl.x0 + (fl.x1 - fl.x0) * easeInOut(k);
        const y = fl.y0 + (fl.y1 - fl.y0) * easeOutBack(k);
        const sp = this.pool.get(fl.ch, x, y, f, colLit, 1);
        sp.scale.set(sp.scale.x * (1 + 0.28 * Math.sin(Math.PI * clamp(k, 0, 1))));
      } else {
        fl.vy += 900 * dt;
        fl.x += fl.vx * dt;
        fl.y += fl.vy * dt;
        const a = clamp(1 - fl.t / 0.9, 0, 1);
        if (a <= 0) continue;
        const sp = this.pool.get(fl.ch, fl.x, fl.y, f, colDim, a);
        sp.rotation = fl.spin * fl.t;
      }
    }
    this.flyers = this.flyers.filter((fl) => (fl.hit ? !(this.instant && fl.landed) : fl.t < 1));
    this.pool.end();
    this.sparks.update(dt);

    // activate once every letter has landed
    if (this.selected >= 0) {
      const item = this.items[this.selected];
      if (this.filled[this.selected] >= item.label.length) {
        this.selectT += dt;
        if (this.selectT > 0.18 && this.enabled) {
          this.enabled = false;
          item.onSelect();
        }
      }
    }
  }
}
