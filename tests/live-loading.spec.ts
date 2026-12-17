import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { test, expect } from '@playwright/test';
// @ts-expect-error The production preview handler is plain JavaScript.
import { createPreviewHandler } from '../functions/preview.js';

for (const route of ['live', 'teams']) {
  for (const scenario of [
    'old nested assets',
    'old root assets',
    'new cached shell',
    ...(route === 'teams' ? ['static team shell'] : []),
  ]) {
    test(`${route} links load from a service-worker cache: ${scenario}`, async ({
      page,
    }) => {
      const root = resolve('dist');
      const shell = await readFile(resolve(root, 'index.html'), 'utf8');
      let cached = shell;
      if (scenario !== 'new cached shell') {
        cached = cached
          .replace(/<script>[\s\S]*?<\/script>/, '')
          .replace(
            /\.\/assets\/index-[\w-]+\.(js|css)/g,
            './assets/index-previous.$1',
          );
        if (scenario === 'old root assets')
          cached = cached.replace('<head>', '<head><base href="/">');
      }
      const recovered: string[] = [];
      const server = createServer(async (request, response) => {
        const path = new URL(request.url!, 'http://localhost').pathname;
        response.setHeader('Cache-Control', 'no-store');
        if (
          scenario === 'static team shell' &&
          path === '/teams/cached-match'
        ) {
          response.setHeader('Content-Type', 'text/html');
          response.end(await readFile(resolve(root, 'team-page.html'), 'utf8'));
          return;
        }
        if (path === '/seed') {
          response.setHeader('Content-Type', 'text/html');
          response.end('<html><body>Seed old cache</body></html>');
          return;
        }
        if (path === '/legacy-shell.html') {
          response.setHeader('Content-Type', 'text/html');
          response.end(cached);
          return;
        }
        if (path === '/legacy-sw.js') {
          response.setHeader('Content-Type', 'text/javascript');
          response.end(`
          self.addEventListener('install', event => event.waitUntil(
            caches.open('legacy-viewer').then(cache => cache.add('/legacy-shell.html'))
          ));
          self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
          self.addEventListener('fetch', event => {
            if (event.request.mode === 'navigate') event.respondWith(caches.match('/legacy-shell.html'));
          });
        `);
          return;
        }
        const file = resolve(root, '.' + path);
        if (file.startsWith(root + '/')) {
          try {
            const bytes = await readFile(file);
            response.setHeader(
              'Content-Type',
              (
                {
                  '.js': 'text/javascript',
                  '.css': 'text/css',
                  '.svg': 'image/svg+xml',
                  '.png': 'image/png',
                  '.webmanifest': 'application/manifest+json',
                } as Record<string, string>
              )[extname(file)] || 'application/octet-stream',
            );
            response.end(bytes);
            return;
          } catch {
            /* Missing old entry files fall through to the Hosting rewrite. */
          }
        }
        recovered.push(path);
        await handler(
          { method: request.method, originalUrl: request.url },
          {
            set(key: string, value: string) {
              response.setHeader(key, value);
              return this;
            },
            type(type: string) {
              response.setHeader(
                'Content-Type',
                (
                  {
                    js: 'text/javascript',
                    css: 'text/css',
                    html: 'text/html',
                  } as Record<string, string>
                )[type],
              );
              return this;
            },
            status(code: number) {
              response.statusCode = code;
              return this;
            },
            send(body: string) {
              response.end(body);
              return this;
            },
          },
        );
      });
      let handler: ReturnType<typeof createPreviewHandler>;
      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve),
      );
      const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      handler = createPreviewHandler({
        shell,
        origin,
        readMetadata: async () => null,
      });
      try {
        await page.goto(origin + '/seed');
        await page.evaluate(async (legacy) => {
          localStorage.setItem('saved-game-marker', 'kept');
          if (!legacy) return;
          await navigator.serviceWorker.register('/legacy-sw.js');
          await navigator.serviceWorker.ready;
          if (!navigator.serviceWorker.controller)
            await new Promise<void>((resolve) =>
              navigator.serviceWorker.addEventListener(
                'controllerchange',
                () => resolve(),
                { once: true },
              ),
            );
        }, scenario !== 'static team shell');
        const url = origin + `/${route}/cached-match?preview=2`;
        await page.goto(url);
        if (route === 'live') {
          await expect(page.locator('.brand-title')).toHaveText(
            'Live scoreboard.',
          );
          await expect(page.locator('.build-version')).toContainText(
            'v' + JSON.parse(await readFile('package.json', 'utf8')).version,
          );
        } else {
          await expect(page.locator('.team-page-brand')).toBeVisible();
        }
        expect(await page.evaluate(() => document.baseURI)).toBe(origin + '/');
        await expect(
          page.locator(
            route === 'live' ? '.public-scoreboard' : '.team-public-page',
          ),
        ).toHaveCSS('max-width', route === 'live' ? '780px' : '1000px');
        expect(page.url()).toBe(url);
        expect(
          await page.evaluate(() => localStorage.getItem('saved-game-marker')),
        ).toBe('kept');
        if (scenario === 'static team shell') {
          expect(recovered).not.toContain('/teams/cached-match');
        } else if (scenario !== 'new cached shell')
          expect(recovered).toContain(
            (scenario === 'old root assets' ? '' : `/${route}`) +
              '/assets/index-previous.js',
          );
        // Chromium can speculatively request relative assets before the inline
        // base script runs. Those requests also use the compatibility handler;
        // the actual page must still render with the correct base and styles.
      } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  }
}
