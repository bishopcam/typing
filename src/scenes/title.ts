import { Container } from 'pixi.js';
import type { Game, KeyInput, Scene } from '../game';
import { GlyphText } from '../render/glyphs';
import { TypedMenu } from '../render/ui/typedMenu';
import { T, hex } from '../tuning';

/** Title: a typed menu. First launch goes to the intro passage instead (it quietly sets your pace). */
export class TitleScene implements Scene {
  readonly root = new Container();
  private readonly menu: TypedMenu;
  private readonly title: GlyphText;
  private readonly info: GlyphText;

  constructor(private readonly game: Game) {
    this.title = new GlyphText(game.glyphs);
    this.info = new GlyphText(game.glyphs);
    this.menu = new TypedMenu(game.glyphs, [], game.synth);
    this.root.addChild(this.title, this.info, this.menu.root);
  }

  enter() {
    if (!this.game.profile.hasBaseline) {
      this.game.goto('typing', { mode: 'intro' });
      return;
    }
    const items = [
      {
        label: 'start',
        onSelect: () => {
          this.game.newRun();
          this.game.goto('typing', { mode: 'run' });
        },
      },
    ];
    if (import.meta.env.DEV)
      items.push({
        label: 'reset',
        onSelect: () => {
          this.game.resetProfile();
          this.game.goto('title');
        },
      });
    this.menu.setItems(items);
  }

  exit() {}

  key(k: KeyInput) {
    this.menu.key(k);
  }

  update(dtMs: number) {
    const { W, H } = this.game;
    const f = Math.min(T.text.fontSize, W / 30);
    this.title.position.set(W / 2, H * 0.2);
    this.title.set('typing roguelike', f * 0.7, hex(T.text.colTimer), 0.5);
    const b = this.game.profile.baseline;
    this.info.position.set(W / 2, H * 0.2 + f * 1.1);
    this.info.set(b ? `pace ${Math.round(b)} wpm` : '', f * 0.45, hex('#3a3a3a'), 0.5);
    this.menu.cx = W / 2;
    this.menu.itemY = H * 0.42;
    this.menu.inputY = H * 0.72;
    this.menu.fontSize = f;
    this.menu.update(dtMs / 1000);
  }
}
