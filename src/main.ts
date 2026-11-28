import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/700.css';
import { Application } from 'pixi.js';
import { createPanel } from './debug/panel';
import { Game, type KeyInput } from './game';
import { FONT, GlyphAtlas } from './render/glyphs';
import { particleStats } from './render/fx/particles';
import { TallyScene } from './scenes/tally';
import { FireLabScene } from './scenes/fireLab';
import { TitleScene } from './scenes/title';
import { TypingScene } from './scenes/typing';
import { T } from './tuning';

async function boot() {
  await Promise.all([document.fonts.load(`400 96px ${FONT}`), document.fonts.load(`700 128px ${FONT}`)]);

  const app = new Application();
  await app.init({
    background: T.text.colBg,
    resizeTo: window,
    antialias: true,
    resolution: Math.min(window.devicePixelRatio || 1, 2),
    autoDensity: true,
    preference: 'webgl',
  });
  document.body.appendChild(app.canvas);

  const game = new Game(app, new GlyphAtlas(400, 96), new GlyphAtlas(700, 128));
  game.add('title', new TitleScene(game));
  game.add('typing', new TypingScene(game));
  game.add('tally', new TallyScene(game));
  game.add('firelab', new FireLabScene(game));
  if (import.meta.env.DEV) Object.assign(window, { game, T });

  const panel = createPanel(game);
  game.refreshPanel = () => panel.pane.refresh();

  let fpsAcc = 0;
  let fpsN = 0;
  app.ticker.add((ticker) => {
    const dt = Math.min(ticker.deltaMS, 100);
    fpsAcc += dt;
    fpsN++;
    if (fpsAcc > 250) {
      game.stats.fps = (fpsN * 1000) / fpsAcc;
      fpsAcc = fpsN = 0;
    }
    game.stats.baseline = game.run?.baselineWpm ?? game.profile.baseline ?? 0;
    particleStats.live = 0;
    game.update(dt);
    game.stats.particles = particleStats.live;
  });

  window.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
    if (e.key === '`') {
      panel.toggle();
      e.preventDefault();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key !== 'Backspace') return;
    let k: KeyInput | null = null;
    const t = e.timeStamp;
    // Option/Ctrl+Backspace deletes a word (monkeytype); Cmd+Backspace does too, since it's a common Mac habit.
    if (e.key === 'Backspace') k = { kind: e.altKey || e.ctrlKey || e.metaKey ? 'backword' : 'back', t };
    else if (e.key === ' ') k = { kind: 'space', t };
    else if (e.key === 'Enter') k = { kind: 'enter', t };
    else if (e.key === 'Tab') k = { kind: 'tab', t };
    else if (e.key === 'Escape') k = { kind: 'escape', t };
    else if (e.key.length === 1 && !e.repeat) k = { kind: 'char', ch: e.key, t };
    if (!k) return;
    e.preventDefault();
    game.key(k);
  });

  game.goto('title');
}

boot();
