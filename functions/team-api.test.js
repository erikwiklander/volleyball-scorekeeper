import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { createTeamApiHandler } from './team-api.js';
import { runTeams } from '../scripts/teams.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const at = Date.parse('2026-12-12T12:00:00Z');
function harness() {
  const data = new Map();
  let time = at;
  let race;
  let disabled = false;
  const snap = (value) => ({ val: () => structuredClone(value ?? null) });
  const database = {
    ref(path) {
      return {
        get: async () => snap(data.get(path)),
        set: async (value) => {
          data.set(path, structuredClone(value));
        },
        remove: async () => {
          data.delete(path);
        },
        transaction: async (change) => {
          let value = change(structuredClone(data.get(path) ?? null));
          if (race) {
            race(data, path);
            race = undefined;
            value = change(structuredClone(data.get(path) ?? null));
          }
          if (value !== undefined) data.set(path, structuredClone(value));
          return {
            committed: value !== undefined,
            snapshot: snap(data.get(path)),
          };
        },
      };
    },
  };
  const handler = createTeamApiHandler({
    database,
    now: () => time,
    allowedOrigins: ['https://score.example'],
    auth: {
      verifyIdToken: async (token, checkRevoked) => {
        assert.equal(checkRevoked, true);
        if (!['google-a', 'google-b', 'anonymous'].includes(token))
          throw new Error('bad token');
        return {
          uid: token === 'google-b' ? 'user-b' : 'user-a',
          firebase: {
            sign_in_provider:
              token === 'anonymous' ? 'anonymous' : 'google.com',
          },
        };
      },
      getUser: async () => ({
        disabled,
        providerData: [{ providerId: 'google.com' }],
      }),
    },
  });
  async function call(method, path = '/api/v1/teams', body, headers = {}) {
    const all = {
      authorization: 'Bearer google-a',
      'content-type': 'application/json',
      ...headers,
    };
    const response = {
      code: 200,
      headers: {},
      status(code) {
        this.code = code;
        return this;
      },
      set(k, v) {
        this.headers[k] = v;
        return this;
      },
      json(value) {
        this.body = value;
        return this;
      },
      send() {
        return this;
      },
    };
    await handler(
      { method, path, body, get: (key) => all[key.toLowerCase()] },
      response,
    );
    return response;
  }
  const create = (body = { name: 'PVA 15 Mizuno', primaryColor: '#ca1c17' }) =>
    call('PUT', `/api/v1/teams/${id}`, body, { 'if-none-match': '*' });
  return {
    data,
    call,
    create,
    advance: (ms) => {
      time += ms;
    },
    race: (fn) => {
      race = fn;
    },
    disable: () => {
      disabled = true;
    },
  };
}

test('authentication rejects missing, invalid, revoked and anonymous credentials', async () => {
  const h = harness();
  for (const authorization of [
    '',
    'Bearer bad',
    'Bearer anonymous',
    'Bearer skt1.invalid.bad',
  ]) {
    const res = await h.call('GET', undefined, undefined, { authorization });
    assert.equal(res.code, 401);
    assert.equal(res.headers['Cache-Control'], 'private, no-store');
  }
  assert.equal(h.data.size, 0);
});

test('API keys are hashed, scoped, expire, rotate, revoke and honor disabled accounts', async () => {
  const h = harness();
  const issue = () => h.call('POST', '/api/v1/team-access');
  const first = await issue();
  const headers = { authorization: `Bearer ${first.body.token}` };
  assert.equal(first.code, 201);
  assert.equal(first.body.expiresAt, at + 30 * 86_400_000);
  assert.ok(!JSON.stringify([...h.data.values()]).includes(first.body.token));
  assert.equal((await h.call('GET', undefined, undefined, headers)).code, 200);
  assert.equal(
    (await h.call('POST', '/api/v1/team-access', undefined, headers)).code,
    401,
  );
  assert.equal(
    (await h.call('DELETE', '/api/v1/team-access', undefined, headers)).code,
    401,
  );
  await issue();
  assert.equal((await h.call('GET', undefined, undefined, headers)).code, 401);
  const second = await issue();
  const next = { authorization: `Bearer ${second.body.token}` };
  h.disable();
  assert.equal((await h.call('GET', undefined, undefined, next)).code, 401);
  const other = harness();
  const third = await other.call('POST', '/api/v1/team-access');
  const auth = { authorization: `Bearer ${third.body.token}` };
  other.advance(30 * 86_400_000);
  assert.equal((await other.call('GET', undefined, undefined, auth)).code, 401);
  const fourth = await other.call('POST', '/api/v1/team-access');
  assert.equal((await other.call('DELETE', '/api/v1/team-access')).code, 204);
  assert.equal(
    (
      await other.call('GET', undefined, undefined, {
        authorization: `Bearer ${fourth.body.token}`,
      })
    ).code,
    401,
  );
});

test('creation uses the authenticated owner and does not overwrite records on retry', async () => {
  const h = harness();
  const created = await h.create();
  assert.equal(created.code, 201);
  assert.equal(created.body.team.primaryColor, '#CA1C17');
  assert.equal(created.body.team.sport, 'volleyball');
  assert.equal(created.headers.ETag, '"1"');
  const saved = h.data.get(`users/user-a/teams/${id}`);
  assert.equal(saved.schemaVersion, 1);
  assert.equal(saved.team.id, id);
  assert.equal(saved.team.createdAt, new Date(at).toISOString());
  assert.equal(saved.deleted, false);
  assert.match(saved.mutationId, /^[0-9a-f-]{36}$/);
  assert.equal((await h.create()).code, 412);
  assert.equal(
    (
      await h.call('GET', `/api/v1/teams/${id}`, undefined, {
        authorization: 'Bearer google-b',
      })
    ).code,
    404,
  );
  assert.equal(h.data.size, 1);
});

test('updates preserve omitted fields, remove nullable optional fields and reject stale revisions', async () => {
  const h = harness();
  await h.create({
    name: 'Legacy',
    shortName: 'TX Legacy',
    primaryColor: '#53bfda',
    secondaryColor: '#541d86',
  });
  h.advance(1000);
  const changed = await h.call(
    'PATCH',
    `/api/v1/teams/${id}`,
    { primaryColor: '#CA1C17', secondaryColor: null },
    { 'if-match': '"1"' },
  );
  assert.equal(changed.code, 200);
  assert.equal(changed.body.revision, 2);
  assert.equal(changed.body.team.shortName, 'TX Legacy');
  assert.equal(changed.body.team.name, 'Legacy');
  assert.equal(changed.body.team.createdAt, new Date(at).toISOString());
  assert.ok(!('secondaryColor' in changed.body.team));
  assert.equal(
    (
      await h.call(
        'PATCH',
        `/api/v1/teams/${id}`,
        { name: 'Stale' },
        { 'if-match': '"1"' },
      )
    ).code,
    412,
  );
  assert.equal(
    (
      await h.call('PATCH', `/api/v1/teams/${id}`, {
        name: 'Missing precondition',
      })
    ).code,
    428,
  );
  h.race((data, path) => {
    const value = data.get(path);
    value.revision++;
    value.team.name = 'Concurrent browser edit';
  });
  assert.equal(
    (
      await h.call(
        'PATCH',
        `/api/v1/teams/${id}`,
        { name: 'API edit' },
        { 'if-match': '"2"' },
      )
    ).code,
    412,
  );
  assert.equal(
    h.data.get(`users/user-a/teams/${id}`).team.name,
    'Concurrent browser edit',
  );
});

test('rejects invalid input, unknown fields, unsafe paths, unsupported methods and remote logos', async () => {
  const h = harness();
  for (const body of [
    null,
    [],
    {},
    { name: 'Team', primaryColor: 'red' },
    { name: ' ', primaryColor: '#123456' },
    { name: 'Team', primaryColor: '#123456', ownerUid: 'user-b' },
    { name: 'Team', primaryColor: '#123456', shortName: 'x'.repeat(21) },
    { name: 'Team', primaryColor: '#123456', sport: 'soccer' },
    {
      name: 'Team',
      primaryColor: '#123456',
      logo: 'https://example.com/logo.png',
    },
    {
      name: 'Team',
      primaryColor: '#123456',
      logo: 'data:image/png;base64,aGVsbG8=',
    },
  ])
    assert.equal((await h.create(body)).code, 400);
  assert.equal(
    (
      await h.call('PUT', `/api/v1/teams/${id}`, {
        name: 'A',
        primaryColor: '#123456',
      })
    ).code,
    428,
  );
  assert.equal(
    (
      await h.call(
        'PATCH',
        `/api/v1/teams/${id}`,
        {},
        { 'content-type': 'text/plain' },
      )
    ).code,
    415,
  );
  for (const path of [
    '/api/v1/teams/../team-access',
    '/api/v1/users/user-b/teams',
    '/api/v1/teams/not-a-uuid',
  ])
    assert.equal((await h.call('GET', path)).code, 404);
  assert.equal((await h.call('DELETE', `/api/v1/teams/${id}`)).code, 405);
  assert.equal(h.data.size, 0);
});

test('normalizes actual raster logos and omits their base64 data from lists', async () => {
  const h = harness();
  const image = await sharp({
    create: { width: 600, height: 300, channels: 4, background: '#53bfda' },
  })
    .png()
    .toBuffer();
  const result = await h.create({
    name: 'Logo team',
    primaryColor: '#53BFDA',
    logo: `data:image/png;base64,${image.toString('base64')}`,
  });
  assert.equal(result.code, 201);
  const metadata = await sharp(
    Buffer.from(result.body.team.logo.split(',')[1], 'base64'),
  ).metadata();
  assert.equal(metadata.width, 256);
  assert.equal(metadata.height, 128);
  h.data.set('users/user-a/teams', {
    [id]: h.data.get(`users/user-a/teams/${id}`),
    deleted: { deleted: true },
  });
  const list = await h.call('GET');
  assert.equal(list.body.teams.length, 1);
  assert.equal(list.body.teams[0].hasLogo, true);
  assert.ok(!('logo' in list.body.teams[0]));
});

test('CORS denies unapproved origins and transient backend errors do not expose details', async () => {
  const h = harness();
  assert.equal(
    (
      await h.call('GET', undefined, undefined, {
        origin: 'https://evil.example',
      })
    ).code,
    403,
  );
  const preflight = await h.call('OPTIONS', undefined, undefined, {
    origin: 'https://score.example',
  });
  assert.equal(preflight.code, 204);
  assert.equal(
    preflight.headers['Access-Control-Allow-Origin'],
    'https://score.example',
  );
  const broken = createTeamApiHandler({
    database: {
      ref() {
        throw new Error('private credentials');
      },
    },
    auth: {
      verifyIdToken: async () => ({
        uid: 'a',
        firebase: { sign_in_provider: 'google.com' },
      }),
    },
  });
  const res = {
    status(code) {
      this.code = code;
      return this;
    },
    set() {},
    json(body) {
      this.body = body;
    },
  };
  await broken(
    {
      path: '/api/v1/teams',
      method: 'GET',
      get: (key) => (key === 'authorization' ? 'Bearer google-a' : undefined),
    },
    res,
  );
  assert.equal(res.code, 503);
  assert.ok(!JSON.stringify(res.body).includes('private credentials'));
});

test('request size and per-account rate limits are enforced before writing', async () => {
  const h = harness();
  assert.equal(
    (
      await h.create({
        name: 'A',
        primaryColor: '#123456',
        logo: 'a'.repeat(2_000_000),
      })
    ).code,
    413,
  );
  for (let i = 0; i < 119; i++) assert.equal((await h.call('GET')).code, 200);
  assert.equal((await h.call('GET')).code, 429);
  h.advance(60_000);
  assert.equal((await h.call('GET')).code, 200);
  assert.equal(h.data.size, 0);
});

test('CLI fetches current revision for updates, embeds logo files and rejects insecure destinations', async () => {
  const requests = [];
  const env = {
    SCOREKEEPER_API_TOKEN: 'test-secret',
    SCOREKEEPER_API_URL: 'https://score.example/api/v1/',
  };
  const request = async (url, init) => {
    requests.push({ url: String(url), ...init });
    return Response.json(
      init.method === 'GET' ? { revision: 7 } : { revision: 8 },
    );
  };
  const read = async (path) =>
    path === 'logo.png' ? Buffer.from('image') : '{"primaryColor":"#53BFDA"}';
  await runTeams(['update', id, '--file', 'patch.json', '--logo', 'logo.png'], {
    env,
    request,
    read,
  });
  assert.equal(requests[1].headers['If-Match'], '"7"');
  assert.equal(JSON.parse(requests[1].body).primaryColor, '#53BFDA');
  assert.match(JSON.parse(requests[1].body).logo, /^data:image\/png;base64,/);
  assert.equal(requests[1].redirect, 'error');
  assert.ok(!requests[0].url.includes('test-secret'));
  await runTeams(['create', '--id', id, '--file', 'team.json'], {
    env,
    request,
    read,
  });
  assert.equal(requests[2].url, `https://score.example/api/v1/teams/${id}`);
  assert.equal(requests[2].headers['If-None-Match'], '*');
  await assert.rejects(
    runTeams(['list'], {
      env: { ...env, SCOREKEEPER_API_URL: 'http://example.com' },
      request,
    }),
    /HTTPS/,
  );
  await assert.rejects(runTeams(['get', '../bad'], { env, request }), /UUID/);
  await assert.rejects(
    runTeams(['list', '--file', 'ignored.json'], { env, request }),
    /Read commands/,
  );
});
