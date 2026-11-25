import { BlurFilter, BufferImageSource, Container, Rectangle, Sprite, Texture } from 'pixi.js';
import { T } from '../../tuning';
import type { GlyphAtlas } from '../glyphs';
import { BlockParticles } from './particles';

/** Heat (0..1) -> premultiplied RGBA. Dark red -> red -> orange -> yellow -> white core. */
const STOPS: [number, number, number, number][] = [
  [0.0, 0, 0, 0],
  [0.1, 70, 8, 2],
  [0.22, 150, 22, 6],
  [0.36, 225, 62, 12],
  [0.5, 255, 120, 22],
  [0.64, 255, 178, 40],
  [0.78, 255, 222, 105],
  [0.9, 255, 246, 195],
  [1.0, 255, 255, 240],
];

function buildLut(): Uint8Array {
  const lut = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const h = i / 255;
    let k = 0;
    while (k < STOPS.length - 2 && STOPS[k + 1][0] < h) k++;
    const [h0, r0, g0, b0] = STOPS[k];
    const [h1, r1, g1, b1] = STOPS[k + 1];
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
const LUT = buildLut();

export function fireColor(heat: number): number {
  const i = Math.max(0, Math.min(255, Math.round(heat * 255))) * 4;
  const a = LUT[i + 3] / 255 || 1;
  return (Math.round(LUT[i] / a) << 16) | (Math.round(LUT[i + 1] / a) << 8) | Math.round(LUT[i + 2] / a);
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

  constructor() {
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

  /** Seed glyph-shaped heat centered at (cx, cy). Call every frame while it should burn. */
  seedGlyph(atlas: GlyphAtlas, ch: string, cx: number, cy: number, fontSize: number, heat: number) {
    if (heat <= 0.01 || this.W === 0) return;
    const c = this.cell;
    const m = atlas.mask(ch, fontSize, c);
    const gx0 = Math.round((cx - (m.w * c) / 2) / c);
    const gy0 = Math.round((cy - (m.h * c) / 2) / c);
    for (let j = 0; j < m.h; j++) {
      const gy = gy0 + j;
      if (gy < 0 || gy >= this.H - 1) continue;
      for (let i = 0; i < m.w; i++) {
        const v = m.data[j * m.w + i];
        if (v < 0.18) continue;
        const gx = gx0 + i;
        if (gx < 0 || gx >= this.W) continue;
        const idx = gy * this.W + gx;
        const s = Math.min(1, v * 1.15) * heat;
        if (s > this.seed[idx]) {
          if (this.seed[idx] === 0) this.seeded.push(idx);
          this.seed[idx] = s;
        }
      }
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
    const stepMs = 1000 / Math.max(10, T.fire.stepHz);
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
  }

  private step() {
    const { W, H } = this;
    const heat = this.heat;
    const next = this.next;
    const f = T.fire;
    const k = Math.min(1, Math.max(0, this.intensity));
    const cool = f.coolMin + (f.coolMax - f.coolMin) * k;
    const drift = f.drift;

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
          let v = heat[below + sx] - this.rand() * cool;
          const s = this.seed[row + x];
          if (s > 0 && this.rand() > f.flickerOff) {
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
    const emberRate = f.embers * k;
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
        color: fireColor(0.75 + 0.2 * this.rand()),
        colorEnd: fireColor(0.2),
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
          rgba[o] = LUT[li];
          rgba[o + 1] = LUT[li + 1];
          rgba[o + 2] = LUT[li + 2];
          rgba[o + 3] = LUT[li + 3];
        }
      }
      this.source.update();
    }
    this.dirty = { x0: this.minX, x1: this.maxX, y0: this.minY, y1: this.maxY };
    const on = this.maxX >= this.minX;
    this.sprite.visible = on;
    this.sprite.alpha = T.fire.sharpAlpha;
    this.blurLayer.visible = on && T.fire.blur > 0;
    if (on) {
      const c = this.cell;
      const pad = T.fire.blur * 4 + c * 2;
      this.blurFilter.strength = T.fire.blur;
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
