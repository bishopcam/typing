import { BlurFilter, BufferImageSource, Container, Rectangle, Sprite, Texture } from 'pixi.js';
import { T } from '../../tuning';
import type { GlyphAtlas } from '../glyphs';
import { BlockParticles } from './particles';

type Stops = [number, number, number, number][];

/** Tuning sections for each flame stage, in order (ember, flame, violet, jet). */
export const FLAME_STAGES = ['fireEmber', 'fireFlame', 'fireViolet', 'fireJet'] as const;
export const FLAME_NAMES = ['ember', 'flame', 'violet', 'jet'] as const;
/** The settings every stage has (ember's extra tint/spark settings aren't blended). */
export type FlameProfile = (typeof T)['fireFlame'];
type NumKey = { [K in keyof FlameProfile]: FlameProfile[K] extends number ? K : never }[keyof FlameProfile];

const blended = { ...T.fireFlame };
const NUM_KEYS = (Object.keys(blended) as (keyof FlameProfile)[]).filter((k) => typeof blended[k] === 'number') as NumKey[];
/** The flame settings at a (fractional) stage 0..3, blended between neighbouring stages (numbers only). */
export function flameProfile(stage: number): FlameProfile {
  const s = Math.max(0, Math.min(FLAME_STAGES.length - 1, stage));
  const a = T[FLAME_STAGES[Math.floor(s)]];
  const b = T[FLAME_STAGES[Math.min(FLAME_STAGES.length - 1, Math.floor(s) + 1)]];
  const k = s - Math.floor(s);
  for (const key of NUM_KEYS) blended[key] = a[key] + (b[key] - a[key]) * k;
  return blended;
}

const rgb = (hex: string): [number, number, number] => {
  const v = parseInt(hex.replace('#', ''), 16) || 0;
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};

/**
 * Each stage's palette (heat 0..1 -> color) comes from its five tuned colours: edge (flame tips and
 * edges) through low, mid and hot to the core (the hottest blocks, at the letters). `contrast` bends the
 * heat scale: above 1 more of the flame sits in the edge colours, below 1 more in the core.
 */
function stageStops(p: FlameProfile): Stops {
  const c = [p.colEdge, p.colLow, p.colMid, p.colHot, p.colCore].map(rgb);
  return [[0, 0, 0, 0], [0.15, ...c[0]], [0.35, ...c[1]], [0.55, ...c[2]], [0.78, ...c[3]], [1, ...c[4]]];
}

const stageLuts: Uint8Array[] = FLAME_STAGES.map(() => new Uint8Array(256 * 4));
const stageKeys: string[] = FLAME_STAGES.map(() => '');
/** Bumped whenever a stage palette is rebuilt, so fires know to re-blend. */
let paletteVersion = 0;
function refreshPalettes() {
  FLAME_STAGES.forEach((sec, i) => {
    const p = T[sec];
    const key = `${p.colEdge}${p.colLow}${p.colMid}${p.colHot}${p.colCore}${p.contrast}`;
    if (key === stageKeys[i]) return;
    stageKeys[i] = key;
    stageLuts[i] = buildLut(stageStops(p), p.contrast);
    paletteVersion++;
  });
}

function buildLut(stops: Stops, contrast = 1): Uint8Array {
  const lut = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const h = Math.pow(i / 255, Math.max(0.05, contrast));
    let k = 0;
    while (k < stops.length - 2 && stops[k + 1][0] < h) k++;
    const [h0, r0, g0, b0] = stops[k];
    const [h1, r1, g1, b1] = stops[k + 1];
    const t = Math.min(1, Math.max(0, (h - h0) / (h1 - h0)));
    const a = Math.min(1, Math.max(0, (h - 0.03) / 0.2));
    const aa = a * a * (3 - 2 * a);
    lut[i * 4] = (r0 + (r1 - r0) * t) * aa;
    lut[i * 4 + 1] = (g0 + (g1 - g0) * t) * aa;
    lut[i * 4 + 2] = (b0 + (b1 - b0) * t) * aa;
    lut[i * 4 + 3] = 255 * aa;
  }
  return lut;
}
function lutColor(lut: Uint8Array, heat: number): number {
  const i = Math.max(0, Math.min(255, Math.round(heat * 255))) * 4;
  const a = lut[i + 3] / 255 || 1;
  return (Math.round(lut[i] / a) << 16) | (Math.round(lut[i + 1] / a) << 8) | Math.round(lut[i + 2] / a);
}

/** The game's fire palette (the main fire's, which follows the current tier). */
let sharedLut: Uint8Array = new Uint8Array(256 * 4);

/** A color from the live fire palette (so embers and sparks match the current tier). */
export function fireColor(heat: number): number {
  return lutColor(sharedLut, heat);
}

/**
 * Block fire. A low-resolution heat grid (one cell = one visible block) runs the classic cellular fire:
 * heat rises one cell per step, cools randomly, wanders sideways. Anything can feed it by seeding
 * glyph-shaped heat (letters you just typed, counter digits); it's drawn with nearest-neighbor scaling
 * so it stays chunky — "render detailed, display crushed". It sits *behind* the text so letters stay
 * readable; a heavily blurred copy softens the flame tops so the burn still reads at a glance.
 */
export class PixelFire {
  readonly root = new Container();
  readonly embers = new BlockParticles(800);
  private readonly blurLayer = new Container();
  private readonly blurFilter = new BlurFilter({ strength: 10, quality: 3 });
  private sprite: Sprite | null = null;
  private blurSprite: Sprite | null = null;
  private source: BufferImageSource | null = null;
  private W = 0;
  private H = 0;
  private cell = 0;
  private heat = new Float32Array(0);
  private next = new Float32Array(0);
  private seed = new Float32Array(0);
  private rgba = new Uint8Array(0);
  private seeded: number[] = [];
  private acc = 0;
  private rng = 0x12345678;
  /** Active region (inclusive) from the last step. */
  private minX = 1;
  private maxX = 0;
  private minY = 1;
  private maxY = 0;
  private dirty = { x0: 1, x1: 0, y0: 1, y1: 0 };
  /** 0..1 this frame; set by whoever feeds the fire. */
  intensity = 0;
  /** 0..3 palette tier this frame (ember, flame, violet, jet); set by whoever feeds the fire. */
  tier = 1;
  /** Smoothed tier actually shown. */
  tierShown = 1;

  /** This fire's palette, blended for its tier. */
  private readonly lut = new Uint8Array(256 * 4);
  private lutTier = -1;
  private lutVersion = -1;

  /**
   * `fixedStage`: pin this fire to one flame stage (its palette and settings), ignoring `tier`. The fire
   * lab runs one fixed fire per stage so each stage's layer-wide settings (speed, blur, alpha) show at once.
   * Without it, this is the game's fire and its palette is the one `fireColor` reads.
   */
  constructor(readonly fixedStage?: number) {
    if (fixedStage === undefined) sharedLut = this.lut;
    else this.tierShown = this.tier = fixedStage;
    this.blurLayer.filters = [this.blurFilter];
    this.blurLayer.blendMode = 'add';
    this.root.addChild(this.blurLayer, this.embers.root);
  }

  private rand() {
    let s = this.rng;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.rng = s >>> 0;
    return this.rng / 4294967296;
  }

  private ensure(w: number, h: number) {
    const cell = Math.max(2, Math.round(T.fire.cell));
    const W = Math.ceil(w / cell) + 1;
    const H = Math.ceil(h / cell) + 2;
    if (W === this.W && H === this.H && cell === this.cell) return;
    this.W = W;
    this.H = H;
    this.cell = cell;
    this.heat = new Float32Array(W * H);
    this.next = new Float32Array(W * H);
    this.seed = new Float32Array(W * H);
    this.rgba = new Uint8Array(W * H * 4);
    this.minX = this.minY = 1;
    this.maxX = this.maxY = 0;
    if (this.sprite) {
      this.sprite.destroy();
      this.blurSprite?.destroy();
      this.source?.destroy();
    }
    this.source = new BufferImageSource({
      resource: this.rgba,
      width: W,
      height: H,
      format: 'rgba8unorm',
      scaleMode: 'nearest',
      alphaMode: 'premultiplied-alpha',
    });
    const tex = new Texture({ source: this.source });
    this.sprite = new Sprite(tex);
    this.sprite.scale.set(cell);
    this.sprite.blendMode = 'add';
    this.root.addChildAt(this.sprite, 1);
    this.blurSprite = new Sprite(tex);
    this.blurSprite.scale.set(cell);
    this.blurLayer.addChild(this.blurSprite);
  }

  /** A typo puts the fire out: live flames turn to rising steam and the heat is cleared. */
  douse() {
    if (this.maxX < this.minX || this.maxY < this.minY) return;
    const { W } = this;
    const c = this.cell;
    let budget = 140;
    for (let y = this.minY; y <= this.maxY && budget > 0; y++) {
      for (let x = this.minX; x <= this.maxX && budget > 0; x++) {
        const h = this.heat[y * W + x];
        if (h < 0.18 || this.rand() > 0.35) continue;
        budget--;
        this.embers.spawn({
          x: (x + 0.5) * c,
          y: (y + 0.5) * c,
          vx: (this.rand() - 0.5) * 30,
          vy: -(35 + this.rand() * 70),
          life: 0.5 + this.rand() * 0.7,
          size: this.rand() < 0.3 ? c * 2 : c,
          color: 0x8a8a8a,
          colorEnd: 0x1a1a1a,
          drag: 1.2,
          snap: c,
        });
      }
    }
    for (let y = this.minY; y <= this.maxY; y++) for (let x = this.minX; x <= this.maxX; x++) this.heat[y * W + x] = 0;
    this.seeded.forEach((i) => (this.seed[i] = 0));
    this.seeded.length = 0;
    this.dirty = { x0: this.minX, x1: this.maxX, y0: this.minY, y1: this.maxY };
    this.minX = this.minY = 1;
    this.maxX = this.maxY = 0;
    this.upload();
  }

  private setLut(tier: number) {
    refreshPalettes();
    const t = Math.max(0, Math.min(stageLuts.length - 1, tier));
    if (Math.abs(t - this.lutTier) < 0.015 && this.lutVersion === paletteVersion) return;
    this.lutTier = t;
    this.lutVersion = paletteVersion;
    const a = stageLuts[Math.floor(t)];
    const b = stageLuts[Math.min(stageLuts.length - 1, Math.floor(t) + 1)];
    const k = t - Math.floor(t);
    for (let i = 0; i < this.lut.length; i++) this.lut[i] = a[i] + (b[i] - a[i]) * k;
  }

  /** A color from this fire's palette. */
  color(heat: number): number {
    return lutColor(this.lut, heat);
  }

  /** A spark popping off a glowing letter at (x, y), just before it catches (tuned in T.fireEmber). */
  spark(x: number, y: number, fontSize: number) {
    const g = T.fireEmber;
    const c = T.fire.cell;
    const n = Math.floor(g.sparkCount) + (Math.random() < g.sparkCount % 1 ? 1 : 0);
    const col = parseInt(g.sparkColor.replace('#', ''), 16);
    const colEnd = parseInt(g.sparkColorEnd.replace('#', ''), 16);
    for (let i = 0; i < n; i++) {
      this.embers.spawn({
        x: x + (Math.random() - 0.5) * fontSize * 0.4,
        y: y - fontSize * 0.35,
        vx: (Math.random() - 0.5) * g.sparkSpread,
        vy: -g.sparkRise * (0.65 + Math.random() * 0.7),
        life: g.sparkLife * (0.7 + Math.random() * 0.6),
        size: c * g.sparkSize * (Math.random() < 0.3 ? 1.33 : 1),
        color: col,
        colorEnd: colEnd,
        gravity: g.sparkGravity,
        flicker: g.sparkFlicker,
        snap: c,
      });
    }
  }

  /** Seed glyph-shaped heat centered at (cx, cy). Call every frame while it should burn. */
  seedGlyph(atlas: GlyphAtlas, ch: string, cx: number, cy: number, fontSize: number, heat: number) {
    if (heat <= 0.01 || this.W === 0) return;
    const c = this.cell;
    const m = atlas.mask(ch, fontSize, c);
    const gx0 = Math.round((cx - (m.w * c) / 2) / c);
    const gy0 = Math.round((cy - (m.h * c) / 2) / c);
    const p = flameProfile(this.tierShown);
    // spread: the burning source grows around each letter, fading with distance (a fuller base)
    const R = Math.max(0, p.spread);
    const r = Math.ceil(R);
    let minI = m.w, maxI = -1, maxJ = -1;
    for (let j = 0; j < m.h; j++) {
      for (let i = 0; i < m.w; i++) {
        const v = m.data[j * m.w + i];
        if (v < 0.18) continue;
        if (i < minI) minI = i;
        if (i > maxI) maxI = i;
        if (j > maxJ) maxJ = j;
        const s = Math.min(1, v * 1.15) * heat;
        this.seedCell(gx0 + i, gy0 + j, s);
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            const d = Math.max(Math.abs(dx), Math.abs(dy));
            if (d === 0 || d > R) continue;
            this.seedCell(gx0 + i + dx, gy0 + j + dy, s * (1 - d / (R + 1)));
          }
        }
      }
    }
    // base: a second, solid bed of fire along the bottom of the letter
    if (p.base > 0 && maxI >= 0) {
      const rows = Math.max(1, Math.round(p.baseRows));
      for (let j = maxJ - rows + 1; j <= maxJ; j++) {
        for (let i = minI - r; i <= maxI + r; i++) this.seedCell(gx0 + i, gy0 + j, p.base * heat);
      }
    }
  }

  private seedCell(gx: number, gy: number, s: number) {
    if (gx < 0 || gx >= this.W || gy < 0 || gy >= this.H - 1) return;
    const idx = gy * this.W + gx;
    if (s > this.seed[idx]) {
      if (this.seed[idx] === 0) this.seeded.push(idx);
      this.seed[idx] = s;
    }
  }

  update(dtMs: number, w: number, h: number) {
    this.ensure(w, h);
    this.embers.update(dtMs / 1000);
    if (!T.fire.enabled) {
      this.seeded.forEach((i) => (this.seed[i] = 0));
      this.seeded.length = 0;
      if (this.sprite) this.sprite.visible = false;
      this.blurLayer.visible = false;
      return;
    }
    // the palette (and the stage's settings) ease toward the requested tier
    if (this.fixedStage !== undefined) this.tierShown = this.fixedStage;
    else this.tierShown += (this.tier - this.tierShown) * Math.min(1, dtMs / 250);
    this.setLut(this.tierShown);
    const stepMs = 1000 / Math.max(10, T.fire.stepHz * flameProfile(this.tierShown).speed);
    this.acc = Math.min(this.acc + dtMs, stepMs * 4);
    let stepped = false;
    while (this.acc >= stepMs) {
      this.acc -= stepMs;
      this.step();
      stepped = true;
    }
    // seeds persist until the next fixed step consumes them
    if (stepped) {
      this.seeded.forEach((i) => (this.seed[i] = 0));
      this.seeded.length = 0;
      this.upload();
    }
    this.intensity = 0;
    this.tier = 0;
  }

  private step() {
    const { W, H } = this;
    const heat = this.heat;
    const next = this.next;
    const f = T.fire;
    const k = Math.min(1, Math.max(0, this.intensity));
    // the stage's flame at full intensity; a partial intensity fades toward a low smoulder
    const p = flameProfile(this.tierShown);
    const cool = f.coolMin + (p.cool - f.coolMin) * k;
    const drift = p.drift;
    const fill = Math.max(0, Math.min(1, p.fill));

    // region to process: last active region grown by one in every direction, plus seeds
    let x0 = this.minX - 1, x1 = this.maxX + 1, y0 = this.minY - 1, y1 = this.maxY;
    for (const idx of this.seeded) {
      const x = idx % W, y = (idx / W) | 0;
      if (x < x0) x0 = x - 1;
      if (x > x1) x1 = x + 1;
      if (y < y0) y0 = y - 1;
      if (y > y1) y1 = y;
    }
    x0 = Math.max(0, x0);
    x1 = Math.min(W - 1, x1);
    y0 = Math.max(0, y0);
    y1 = Math.min(H - 2, y1);

    let nMinX = W, nMaxX = -1, nMinY = H, nMaxY = -1;
    if (x0 <= x1 && y0 <= y1) {
      for (let y = y0; y <= y1; y++) {
        const row = y * W;
        const below = row + W;
        for (let x = x0; x <= x1; x++) {
          const r = this.rand();
          let sx = x;
          if (r < drift * 0.5) sx = x > 0 ? x - 1 : x;
          else if (r > 1 - drift * 0.5) sx = x < W - 1 ? x + 1 : x;
          let v = heat[below + sx];
          // fill: blend with the neighbours below, so the flame is solid instead of speckled
          if (fill > 0) {
            const l = heat[below + (x > 0 ? x - 1 : x)];
            const rr = heat[below + (x < W - 1 ? x + 1 : x)];
            const up = y + 2 < H ? heat[below + W + x] : 0;
            const avg = (l + heat[below + x] + rr + up) * 0.25;
            if (avg > v) v += (avg - v) * fill; // gaps fill in from their neighbours; peaks stay
          }
          v -= this.rand() * cool;
          const s = this.seed[row + x];
          if (s > 0 && this.rand() > p.flicker) {
            const sv = s * (0.82 + 0.18 * this.rand());
            if (sv > v) v = sv;
          }
          if (v > 0.004) {
            next[row + x] = v;
            if (x < nMinX) nMinX = x;
            if (x > nMaxX) nMaxX = x;
            if (y < nMinY) nMinY = y;
            if (y > nMaxY) nMaxY = y;
          } else next[row + x] = 0;
        }
      }
    }
    // copy processed region back; everything outside was already zero
    for (let y = y0; y <= y1; y++) {
      const row = y * W;
      for (let x = x0; x <= x1; x++) heat[row + x] = next[row + x];
    }
    // dirty region for upload = old active ∪ processed
    this.dirty = {
      x0: Math.min(this.dirty.x0, x0),
      x1: Math.max(this.dirty.x1, x1),
      y0: Math.min(this.dirty.y0, y0),
      y1: Math.max(this.dirty.y1, y1),
    };
    this.minX = nMinX;
    this.maxX = nMaxX;
    this.minY = nMinY;
    this.maxY = nMaxY;

    // embers: loose blocks that detach from burning cells and blink out
    const emberRate = p.embers * k;
    const n = emberRate / Math.max(10, f.stepHz);
    let count = Math.floor(n) + (this.rand() < n % 1 ? 1 : 0);
    const c = this.cell;
    while (count-- > 0 && this.seeded.length) {
      const idx = this.seeded[(this.rand() * this.seeded.length) | 0];
      const gx = idx % W, gy = (idx / W) | 0;
      const big = this.rand() < 0.2;
      this.embers.spawn({
        x: (gx + 0.5) * c,
        y: (gy + 0.5) * c,
        vx: (this.rand() - 0.5) * 40,
        vy: -f.emberRise * (0.5 + this.rand()),
        life: f.emberLife * (0.5 + this.rand()),
        size: big ? c * 2 : c,
        color: this.color(0.75 + 0.2 * this.rand()),
        colorEnd: this.color(0.2),
        flicker: 0.18,
        snap: c,
      });
    }
  }

  private upload() {
    if (!this.source || !this.sprite) return;
    const { W } = this;
    const d = this.dirty;
    const heat = this.heat;
    const rgba = this.rgba;
    if (d.x0 <= d.x1 && d.y0 <= d.y1) {
      for (let y = d.y0; y <= d.y1; y++) {
        for (let x = d.x0; x <= d.x1; x++) {
          const i = y * W + x;
          const li = Math.min(255, (heat[i] * 255) | 0) * 4;
          const o = i * 4;
          rgba[o] = this.lut[li];
          rgba[o + 1] = this.lut[li + 1];
          rgba[o + 2] = this.lut[li + 2];
          rgba[o + 3] = this.lut[li + 3];
        }
      }
      this.source.update();
    }
    this.dirty = { x0: this.minX, x1: this.maxX, y0: this.minY, y1: this.maxY };
    const on = this.maxX >= this.minX;
    this.sprite.visible = on;
    const p = flameProfile(this.tierShown);
    this.sprite.alpha = p.alpha;
    this.blurLayer.visible = on && p.blur > 0;
    if (on) {
      const c = this.cell;
      const pad = p.blur * 4 + c * 2;
      this.blurFilter.strength = p.blur;
      this.blurLayer.filterArea = new Rectangle(this.minX * c - pad, this.minY * c - pad, (this.maxX - this.minX + 1) * c + pad * 2, (this.maxY - this.minY + 1) * c + pad * 2);
    }
  }

  clear() {
    this.heat.fill(0);
    this.rgba.fill(0);
    this.source?.update();
    this.minX = this.minY = 1;
    this.maxX = this.maxY = 0;
    this.embers.clear();
  }
}
