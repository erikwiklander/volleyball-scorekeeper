import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export async function runTeams(
  args,
  { env = process.env, request = fetch, read = readFile } = {},
) {
  const [command, ...rest] = args;
  if (!['list', 'get', 'create', 'update'].includes(command))
    throw new Error(
      'Usage: node scripts/teams.mjs list | get <id> | create --file <team.json> [--logo <image>] [--id <uuid>] | update <id> --file <patch.json> [--logo <image>]',
    );
  let id = ['get', 'update'].includes(command)
    ? rest.shift()
    : command === 'create'
      ? randomUUID()
      : undefined;
  if (id !== undefined && !uuid.test(id))
    throw new Error('Team ID must be a UUID.');
  if (['get', 'update'].includes(command) && !id)
    throw new Error('Team ID is required.');
  const options = {};
  while (rest.length) {
    const flag = rest.shift();
    if (
      !['--file', '--logo', '--id'].includes(flag) ||
      !rest.length ||
      options[flag]
    )
      throw new Error(
        'Invalid or duplicate option. Use --file, optional --logo, and --id for creation.',
      );
    options[flag] = rest.shift();
  }
  const writing = ['create', 'update'].includes(command);
  if (options['--id']) {
    if (command !== 'create' || !uuid.test(options['--id']))
      throw new Error('--id accepts a UUID for creation only.');
    id = options['--id'];
  }
  if (writing && !options['--file']) throw new Error('--file is required.');
  if (!writing && Object.keys(options).length)
    throw new Error('Read commands do not accept file options.');
  const base = new URL(
    env.SCOREKEEPER_API_URL ||
      'https://ew-volleyball-scorekeeper.web.app/api/v1/',
  );
  if (
    base.protocol !== 'https:' &&
    !(
      base.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
    )
  )
    throw new Error('API URL must use HTTPS (or local HTTP).');
  if (base.username || base.password || base.search || base.hash)
    throw new Error(
      'API URL must not include credentials, query, or fragment.',
    );
  base.pathname = base.pathname.replace(/\/$/, '') + '/';
  const token = (
    env.SCOREKEEPER_API_TOKEN ||
    (await read(
      env.SCOREKEEPER_API_TOKEN_FILE || '.scorekeeper/team-api-token',
      'utf8',
    ).catch(() => ''))
  ).trim();
  if (!token || /\s/.test(token))
    throw new Error(
      'Set SCOREKEEPER_API_TOKEN or save a token in .scorekeeper/team-api-token.',
    );
  const url = new URL('teams' + (id ? '/' + id : ''), base);
  async function send(method, body, extra = {}) {
    let response;
    try {
      response = await request(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...extra,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new Error(
        `Could not reach the team API. Check its URL and deployment.${writing ? ` Check team ID ${id} before retrying a write.` : ''}`,
      );
    }
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error(
        'The endpoint did not return JSON. Check API deployment and URL.',
      );
    }
    if (!response.ok)
      throw new Error(
        `Team API ${response.status}: ${data.error || 'request failed'}`,
      );
    return data;
  }
  if (!writing) return send('GET');
  let body;
  try {
    body = JSON.parse(await read(options['--file'], 'utf8'));
  } catch {
    throw new Error('Could not read the team JSON file.');
  }
  if (!body || Array.isArray(body) || typeof body !== 'object')
    throw new Error('Team JSON must be an object.');
  if (options['--logo']) {
    const extension = options['--logo'].split('.').pop().toLowerCase();
    const mime = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp' }[
      extension
    ];
    if (!mime) throw new Error('Logo must be a PNG, JPEG, or WebP file.');
    const image = await read(options['--logo']);
    if (image.length > 1_100_000)
      throw new Error('Logo file must be smaller than 1.1 MB.');
    body.logo = `data:image/${mime};base64,${image.toString('base64')}`;
  }
  if (command === 'create') return send('PUT', body, { 'If-None-Match': '*' });
  const current = await send('GET');
  return send('PATCH', body, { 'If-Match': `"${current.revision}"` });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const result = await runTeams(process.argv.slice(2));
    // Uploads return the complete team; keep base64 artwork out of terminal/chat logs.
    console.log(
      JSON.stringify(
        result,
        (key, value) => (key === 'logo' ? '[embedded logo]' : value),
        2,
      ),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
