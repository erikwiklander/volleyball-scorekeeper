import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import sharp from 'sharp';

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const color = /^#[0-9a-fA-F]{6}$/;
const fields = [
  'name',
  'shortName',
  'sport',
  'primaryColor',
  'secondaryColor',
  'logo',
];
const optional = ['shortName', 'secondaryColor', 'logo'];
const deviceId = '00000000-0000-4000-8000-000000000001';
const digest = (value) => createHash('sha256').update(value).digest();
const keyPath = (uid) => `teamApiKeys/${uid}`;
const fail = (status, message) => Object.assign(new Error(message), { status });
const validUid = (uid) =>
  typeof uid === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(uid);

async function prepareFields(body, creating) {
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    Object.keys(body).some((key) => !fields.includes(key)) ||
    Object.keys(body).length === 0
  )
    throw fail(400, 'Supply only team fields: ' + fields.join(', ') + '.');
  const result = { ...body };
  for (const key of ['name', 'shortName']) {
    if (!(key in result) || (key === 'shortName' && result[key] === null))
      continue;
    if (typeof result[key] !== 'string') throw fail(400, `Invalid ${key}.`);
    result[key] = result[key].trim();
    if (
      result[key].length > (key === 'name' ? 100 : 20) ||
      (key === 'name' && !result[key])
    )
      throw fail(400, `Invalid ${key}.`);
  }
  for (const key of ['primaryColor', 'secondaryColor']) {
    if (!(key in result) || (key === 'secondaryColor' && result[key] === null))
      continue;
    if (typeof result[key] !== 'string' || !color.test(result[key]))
      throw fail(400, `${key} must be a six-digit hex color.`);
    result[key] = result[key].toUpperCase();
  }
  if ('sport' in result && !['volleyball', 'football'].includes(result.sport))
    throw fail(400, 'Invalid sport.');
  if (creating) {
    if (!result.name || !result.primaryColor)
      throw fail(400, 'name and primaryColor are required.');
    result.sport ??= 'volleyball';
  }
  if ('logo' in result && result.logo !== null) {
    if (
      typeof result.logo !== 'string' ||
      result.logo.length > 1_500_000 ||
      !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(
        result.logo,
      )
    )
      throw fail(400, 'logo must be a PNG, JPEG, or WebP base64 data URL.');
    try {
      const input = Buffer.from(result.logo.split(',')[1], 'base64');
      const image = sharp(input, {
        limitInputPixels: 16_777_216,
        animated: false,
      });
      const metadata = await image.metadata();
      if (!['png', 'jpeg', 'webp'].includes(metadata.format)) throw new Error();
      const png = await image
        .rotate()
        .resize(256, 256, { fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();
      result.logo = `data:image/png;base64,${png.toString('base64')}`;
    } catch {
      throw fail(
        400,
        'Could not decode logo. Use a raster image up to 16 megapixels.',
      );
    }
  }
  return result;
}

// Dependency injection keeps HTTP authentication, ownership and transaction tests
// independent of a deployed Firebase project. API keys never enter client rules.
export function createTeamApiHandler({
  database,
  auth,
  now = Date.now,
  allowedOrigins = [],
}) {
  const windows = new Map();
  async function identity(request, management) {
    const header = request.get('authorization') ?? '';
    if (!/^Bearer \S+$/.test(header))
      throw fail(401, 'A bearer token is required.');
    const token = header.slice(7);
    try {
      if (token.startsWith('skt1.')) {
        if (management) throw new Error();
        const match =
          /^skt1\.([A-Za-z0-9_-]{2,171})\.([A-Za-z0-9_-]{43})$/.exec(token);
        if (!match) throw new Error();
        const uid = Buffer.from(match[1], 'base64url').toString('utf8');
        if (
          !validUid(uid) ||
          Buffer.from(uid).toString('base64url') !== match[1]
        )
          throw new Error();
        const saved = (await database.ref(keyPath(uid)).get()).val();
        const expected = saved?.hash && Buffer.from(saved.hash, 'hex');
        if (
          !expected ||
          expected.length !== 32 ||
          !Number.isFinite(saved.expiresAt) ||
          saved.expiresAt <= now() ||
          !timingSafeEqual(expected, digest(token))
        )
          throw new Error();
        const user = await auth.getUser(uid);
        if (
          user.disabled ||
          !user.providerData.some((p) => p.providerId === 'google.com')
        )
          throw new Error();
        return uid;
      }
      const claims = await auth.verifyIdToken(token, true);
      if (
        !validUid(claims.uid) ||
        claims.firebase?.sign_in_provider !== 'google.com'
      )
        throw new Error();
      return claims.uid;
    } catch {
      throw fail(
        401,
        'Token is invalid, expired, or revoked. Sign in to generate a new token.',
      );
    }
  }
  return async (request, response) => {
    response.set('Cache-Control', 'private, no-store');
    response.set('Vary', 'Origin');
    const origin = request.get('origin');
    if (origin && !allowedOrigins.includes(origin))
      return response.status(403).json({ error: 'Origin not allowed.' });
    if (origin) {
      response.set('Access-Control-Allow-Origin', origin);
      response.set(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, If-Match, If-None-Match',
      );
      response.set(
        'Access-Control-Allow-Methods',
        'GET, PUT, PATCH, POST, DELETE, OPTIONS',
      );
      response.set('Access-Control-Expose-Headers', 'ETag');
    }
    if (request.method === 'OPTIONS') return response.status(204).send();
    try {
      const path = request.path.replace(/\/$/, '');
      const management = path === '/api/v1/team-access';
      const route = /^\/api\/v1\/teams(?:\/([0-9a-f-]+))?$/.exec(path);
      if (!management && (!route || (route[1] && !uuid.test(route[1]))))
        throw fail(404, 'Endpoint not found.');
      const uid = await identity(request, management);
      const minute = Math.floor(now() / 60_000);
      if (windows.get(uid)?.minute !== minute)
        windows.set(uid, { minute, count: 0 });
      if (++windows.get(uid).count > 120)
        throw fail(429, 'Too many requests. Retry next minute.');
      if (windows.size > 5_000)
        for (const [key, value] of windows)
          if (value.minute !== minute) windows.delete(key);

      if (management) {
        const target = database.ref(keyPath(uid));
        if (request.method === 'GET') {
          const saved = (await target.get()).val();
          return response.json({
            active: !!saved && saved.expiresAt > now(),
            expiresAt: saved?.expiresAt ?? null,
          });
        }
        if (request.method === 'DELETE') {
          await target.remove();
          return response.status(204).send();
        }
        if (request.method !== 'POST') throw fail(405, 'Method not allowed.');
        const token = `skt1.${Buffer.from(uid).toString('base64url')}.${randomBytes(32).toString('base64url')}`;
        const expiresAt = now() + 30 * 86_400_000;
        await target.set({
          hash: digest(token).toString('hex'),
          createdAt: now(),
          expiresAt,
        });
        return response.status(201).json({ token, expiresAt });
      }

      const id = route[1];
      const target = database.ref(`users/${uid}/teams${id ? '/' + id : ''}`);
      if (request.method === 'GET') {
        const saved = (await target.get()).val();
        if (!id) {
          const teams = Object.values(saved ?? {})
            .filter((r) => !r.deleted && r.team)
            .map((r) => {
              const { logo, ...team } = r.team;
              return { ...team, revision: r.revision, hasLogo: !!logo };
            });
          return response.json({ teams });
        }
        if (!saved || saved.deleted) throw fail(404, 'Team not found.');
        response.set('ETag', `"${saved.revision}"`);
        return response.json({ team: saved.team, revision: saved.revision });
      }
      if (!id || !['PUT', 'PATCH'].includes(request.method))
        throw fail(
          405,
          'Use GET to list, PUT to create, or PATCH to edit a team.',
        );
      if (!/^application\/json(?:;|$)/i.test(request.get('content-type') ?? ''))
        throw fail(415, 'Content-Type must be application/json.');
      if (
        (request.rawBody?.length ??
          Buffer.byteLength(JSON.stringify(request.body ?? null))) > 2_000_000
      )
        throw fail(413, 'Request body too large.');
      const creating = request.method === 'PUT';
      const expected = request.get('if-match');
      if (
        creating
          ? request.get('if-none-match') !== '*'
          : !/^"[1-9][0-9]{0,14}"$/.test(expected ?? '')
      )
        throw fail(
          428,
          creating
            ? 'Creation requires If-None-Match: *.'
            : 'Update requires If-Match with the quoted current revision.',
        );
      const changes = await prepareFields(request.body, creating);
      const timestamp = now();
      const mutationId = randomUUID();
      const result = await target.transaction((current) => {
        if (
          creating
            ? !!current
            : !current ||
              current.deleted ||
              current.revision !== Number(expected.slice(1, -1))
        )
          return;
        const team = {
          ...(creating ? {} : current.team),
          ...changes,
          id,
          createdAt: creating
            ? new Date(timestamp).toISOString()
            : current.team.createdAt,
          updatedAt: new Date(timestamp).toISOString(),
        };
        for (const key of optional)
          if (team[key] === null || team[key] === '') delete team[key];
        return {
          schemaVersion: 1,
          revision: (current?.revision ?? 0) + 1,
          mutationId,
          deviceId,
          deleted: false,
          updatedAt: timestamp,
          team,
        };
      });
      if (!result.committed)
        throw fail(
          412,
          'Team already exists or changed. Read it again before retrying.',
        );
      const saved = result.snapshot.val();
      response.set('ETag', `"${saved.revision}"`);
      return response
        .status(creating ? 201 : 200)
        .json({ team: saved.team, revision: saved.revision });
    } catch (error) {
      return response.status(error.status ?? 503).json({
        error: error.status
          ? error.message
          : 'Team service unavailable. Retry later.',
      });
    }
  };
}
