export function escapeHtml(value) {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character],
  );
}
export function validMetadata(metadata) {
  return (
    metadata?.published === true &&
    [metadata.home, metadata.away].every(
      (name) =>
        typeof name === 'string' && name.length > 0 && name.length <= 100,
    )
  );
}
export function renderPreview(shell, metadata, pageUrl, origin) {
  const valid = validMetadata(metadata);
  const imageUrl =
    valid && Buffer.isBuffer(metadata.image)
      ? `${pageUrl.split('?')[0]}/matchup.png?v=${metadata.imageVersion}`
      : undefined;
  const title = valid
    ? `${metadata.home} vs ${metadata.away} — Live score`
    : 'Live score — Scorekeeper';
  const description = valid
    ? `Follow ${metadata.home} vs ${metadata.away} on Scorekeeper.`
    : 'Open Scorekeeper to check whether this live score is available.';
  const tags = `
    <meta name="description" content="${escapeHtml(description)}" />
    <meta name="robots" content="noindex" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Scorekeeper" />
    <meta property="og:title" content="${escapeHtml(title)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:url" content="${escapeHtml(pageUrl)}" />
    ${
      imageUrl
        ? `<meta property="og:image" content="${escapeHtml(imageUrl)}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:alt" content="${escapeHtml(metadata.home)} vs ${escapeHtml(metadata.away)}" />`
        : ''
    }
    <meta name="twitter:card" content="${imageUrl ? 'summary_large_image' : 'summary'}" />
    <meta name="twitter:title" content="${escapeHtml(title)}" />
    <meta name="twitter:description" content="${escapeHtml(description)}" />
    ${imageUrl ? `<meta name="twitter:image" content="${escapeHtml(imageUrl)}" />` : ''}`;
  return shell
    .replace('<head>', '<head>\n    <base href="/" />')
    .replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(title)}</title>`)
    .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/?>/, '')
    .replace('</head>', `${tags}\n</head>`);
}
export function renderTeamPreview(shell, page, url) {
  const valid =
    typeof page?.name === 'string' &&
    page.name.length > 0 &&
    page.name.length <= 100;
  const title = valid
    ? `${page.name} — Games & live scores`
    : 'Team games — Scorekeeper';
  const description = valid
    ? `Follow ${page.name}: live scores, the latest result and previous games. Bookmark this link for game day.`
    : 'Follow your team’s live games and results on Scorekeeper.';
  const tags = `<meta name="description" content="${escapeHtml(description)}" /><meta name="robots" content="noindex" /><meta property="og:type" content="website" /><meta property="og:title" content="${escapeHtml(title)}" /><meta property="og:description" content="${escapeHtml(description)}" /><meta property="og:url" content="${escapeHtml(url)}" />`;
  return shell
    .replace('<head>', '<head>\n    <base href="/" />')
    .replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(title)}</title>`)
    .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/?>/, '')
    .replace('</head>', `${tags}\n</head>`);
}

// Bound database lookups and cached team assets as well as scaling.
export function cachedMetadata(
  read,
  { now = Date.now, ttl = 60_000, capacity = 256, lookupsPerMinute = 60 } = {},
) {
  const cache = new Map();
  let windowStart = now();
  let lookups = 0;
  return async (id) => {
    const time = now();
    const cached = cache.get(id);
    if (cached && cached.expires > time) return cached.value;
    cache.delete(id);
    if (time - windowStart >= 60_000) {
      windowStart = time;
      lookups = 0;
    }
    if (lookups >= lookupsPerMinute) {
      const error = new Error('Preview lookup limit reached');
      error.status = 429;
      throw error;
    }
    lookups++;
    const value = await read(id);
    if (cache.size >= capacity) cache.delete(cache.keys().next().value);
    cache.set(id, { value, expires: time + ttl });
    return value;
  };
}
// Old cached shells may request deleted entry files under live or team links.
// Bootstrap this deployment instead; never alias arbitrary chunks to an entry point.
export function legacyAsset(shell, path) {
  const match = path.match(
    /^\/(?:(?:live|teams)\/)?assets\/index-[a-zA-Z0-9_-]+\.(js|css)$/,
  );
  if (!match) return;
  const styles = [
    ...shell.matchAll(
      /<link\b[^>]*rel="stylesheet"[^>]*href="([^"<>]+)"[^>]*>/g,
    ),
  ].map((match) => new URL(match[1], 'https://scorekeeper.example/').pathname);
  if (match[1] === 'css') {
    return {
      type: 'css',
      body: styles
        .map((href) => `@import url(${JSON.stringify(href)});`)
        .join('\n'),
    };
  }
  const entry = shell.match(/<script\b[^>]*type="module"[^>]*src="([^"<>]+)"/);
  if (!entry) return;
  const src = new URL(entry[1], 'https://scorekeeper.example/').pathname;
  return {
    type: 'js',
    body: `// Recover an older cached live viewer without clearing any saved data.
const base = document.querySelector('base') || document.createElement('base');
base.href = '/';
document.head.prepend(base);
for (const href of ${JSON.stringify(styles)}) {
  if (![...document.querySelectorAll('link[rel="stylesheet"]')].some(link => new URL(link.href).pathname === href)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.append(link);
  }
}
await import(${JSON.stringify(src)});
`,
  };
}
export function createPreviewHandler({
  readMetadata,
  readTeamMetadata,
  shell,
  origin,
}) {
  origin = new URL(origin).origin;
  return async (request, response) => {
    response.set('Cache-Control', 'no-store');
    response.set('X-Content-Type-Options', 'nosniff');
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.set('Allow', 'GET, HEAD');
      response.status(405).send('Method not allowed');
      return;
    }
    const requested = new URL(request.originalUrl, origin);
    const path = requested.pathname;
    const recovery = legacyAsset(shell, path);
    if (recovery) {
      response.type(recovery.type).status(200).send(recovery.body);
      return;
    }
    const team = path.match(/^\/teams\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/);
    if (team && team[1].length <= 80 && readTeamMetadata) {
      try {
        const metadata = await readTeamMetadata(team[1]);
        response.set('Cache-Control', 'public, max-age=30, s-maxage=30');
        response
          .type('html')
          .status(200)
          .send(
            renderTeamPreview(shell, metadata, `${origin}/teams/${team[1]}`),
          );
      } catch {
        response
          .type('html')
          .status(503)
          .send(renderTeamPreview(shell, null, `${origin}/teams/${team[1]}`));
      }
      return;
    }
    const route = path.match(
      /^\/live\/([a-zA-Z0-9_-]{1,128})(?:\/(matchup\.png))?\/?$/,
    );
    if (!route) {
      response.status(404).send('Live score link not found');
      return;
    }
    let metadata;
    let status = 200;
    try {
      metadata = await readMetadata(route[1]);
      // Team appearance is cached; live scores still come directly from Firebase.
      response.set('Cache-Control', 'public, max-age=0, s-maxage=60');
    } catch (error) {
      status = error.status === 429 ? 429 : 503;
      response.set('Retry-After', '60');
    }
    if (route[2]) {
      if (status !== 200) {
        response.status(status).send('Preview image unavailable');
        return;
      }
      if (!validMetadata(metadata) || !Buffer.isBuffer(metadata.image)) {
        response.status(404).send('Matchup image unavailable');
        return;
      }
      response.type('png').status(200).send(metadata.image);
      return;
    }
    const suffix =
      requested.searchParams.get('preview') === '2' ? '?preview=2' : '';
    response
      .type('html')
      .status(status)
      .send(renderPreview(shell, metadata, origin + path + suffix, origin));
  };
}
