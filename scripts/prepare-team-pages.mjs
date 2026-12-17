import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderTeamPreview } from '../functions/preview.js';

const directory = resolve(process.argv[2] || 'dist');
const shell = readFileSync(resolve(directory, 'index.html'), 'utf8');
const origin = 'https://ew-volleyball-scorekeeper.web.app';
for (const [file, name, slug] of [
  ['team-page.html', 'Team games', ''],
  ['team-pages/roots-15-2-blue.html', 'Roots 15-2 Blue', 'roots-15-2-blue'],
]) {
  const html = renderTeamPreview(
    shell,
    slug ? { name } : null,
    `${origin}/teams/${slug}`,
  ).replace(
    '<div id="root"></div>',
    `<div id="root"><main class="shell team-public-page"><section class="team-page-hero"><span class="eyebrow">SCOREKEEPER</span><h1>${name}</h1><p role="status">Loading team games…</p><noscript>Enable JavaScript to see live scores and results.</noscript></section></main></div>`,
  );
  mkdirSync(resolve(directory, 'team-pages'), { recursive: true });
  writeFileSync(resolve(directory, file), html);
}
