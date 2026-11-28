import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { writeTuning } from './scripts/tuning-writer.ts';

/**
 * Dev-only: lets the tuning panel's "make permanent" button write the current values into the defaults
 * in src/tuning.ts (POST /__tuning/save with the tuning JSON). Not part of the built game.
 */
function tuningSaver(): Plugin {
  return {
    name: 'tuning-saver',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__tuning/save', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          try {
            const file = resolve(server.config.root, 'src/tuning.ts');
            const { src, changed } = writeTuning(readFileSync(file, 'utf8'), JSON.parse(body));
            if (changed.length) writeFileSync(file, src);
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ changed }));
          } catch (e) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: String(e) }));
          }
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [tuningSaver()],
  server: { port: 5173, strictPort: true },
  test: { include: ['tests/**/*.test.ts'] },
} as any);
