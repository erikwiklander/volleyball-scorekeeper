import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  matchesTeamPage,
  directoryChangeMatters,
  refreshTeamPage,
  syncGameTeamPages,
} from './team-pages.js';
const page = {
  ownerUid: 'owner',
  teamId: 'roots',
  name: 'Roots 15-2 Blue',
  createdAt: 1,
};
const game = (extra = {}) => ({
  ownerUid: 'owner',
  published: true,
  revision: 1,
  updatedAt: 1000,
  match: {
    status: 'completed',
    home: { name: 'Roots 15-2 Blue' },
    away: { name: 'Hawks' },
  },
  ...extra,
});
function database(initial) {
  const state = structuredClone(initial);
  let defer;
  const read = (path) =>
    path.split('/').reduce((value, key) => value?.[key], state) ?? null;
  const write = (path, value) => {
    const keys = path.split('/');
    const leaf = keys.pop();
    const parent = keys.reduce((value, key) => (value[key] ??= {}), state);
    if (value === null) delete parent[leaf];
    else parent[leaf] = structuredClone(value);
  };
  return {
    state,
    read,
    write,
    deferNextTransaction(callback) {
      defer = callback;
    },
    ref(path) {
      let field, equal;
      return {
        orderByChild(key) {
          field = key;
          return this;
        },
        equalTo(value) {
          equal = value;
          return this;
        },
        async get() {
          const value = structuredClone(read(path));
          return {
            val: () =>
              field
                ? Object.fromEntries(
                    Object.entries(value ?? {}).filter(
                      ([, item]) => item[field] === equal,
                    ),
                  )
                : value,
          };
        },
        async remove() {
          write(path, null);
        },
        async transaction(fn) {
          if (defer) {
            const wait = defer;
            defer = undefined;
            await wait();
          }
          const result = fn(read(path));
          if (result !== undefined) write(path, result);
        },
      };
    },
  };
}
test('team membership is owner-scoped, uses stable IDs and supports older published names', () => {
  assert.equal(matchesTeamPage(page, game()), true);
  assert.equal(matchesTeamPage(page, game({ ownerUid: 'other' })), false);
  assert.equal(matchesTeamPage(page, game({ published: false })), false);
  assert.equal(
    matchesTeamPage(
      page,
      game({ match: { home: { teamId: 'different', name: page.name } } }),
    ),
    false,
  );
  assert.equal(
    matchesTeamPage(
      page,
      game({ match: { away: { teamId: 'roots', name: 'Match override' } } }),
    ),
    true,
  );
  assert.equal(
    matchesTeamPage(
      page,
      game({ match: { sport: 'football', home: { name: page.name } } }),
    ),
    false,
  );
  assert.equal(
    directoryChangeMatters(game(), game({ revision: 2, updatedAt: 2000 })),
    false,
  );
  assert.equal(
    directoryChangeMatters(game(), game({ published: false })),
    true,
  );
});
test('backfills published games, resolves old appearance IDs privately, and exposes only a directory', async () => {
  const db = database({
    teamPages: { roots: page },
    matches: {
      old: game(),
      stopped: game({ published: false }),
      other: game({ ownerUid: 'other' }),
      override: game({
        gameId: 'private-game',
        match: { home: { name: 'Match override' }, away: { name: 'Hawks' } },
      }),
    },
    users: {
      owner: {
        games: {
          'private-game': {
            deleted: false,
            payload: JSON.stringify({
              match: {
                home: { teamId: 'roots' },
                recapContext: 'private',
                startedAt: '2026-12-12T10:00:00.000Z',
              },
              events: ['private history'],
            }),
          },
        },
      },
    },
  });
  await refreshTeamPage(db, 'roots');
  assert.equal(db.read('teamPageGames/roots/old').published, true);
  assert.equal(db.read('teamPageGames/roots/stopped').published, false);
  assert.equal(db.read('teamPageGames/roots/other'), null);
  assert.equal(db.read('teamPageGames/roots/override').published, true);
  assert.equal(
    db.read('teamPageGames/roots/override').startedAt,
    Date.parse('2026-12-12T10:00:00.000Z'),
  );
  assert.deepEqual(
    Object.keys(db.read('teamPageGames/roots/override')).sort(),
    ['published', 'revision', 'startedAt'],
  );
  db.write(
    'matches/old',
    game({ published: false, revision: 2, match: undefined }),
  );
  await syncGameTeamPages(db, 'old');
  assert.equal(db.read('teamPageGames/roots/old').published, false);
});
test('a delayed backfill cannot restore a game after sharing stops', async () => {
  const db = database({ teamPages: { roots: page }, matches: { old: game() } });
  let release, entered;
  const ready = new Promise((resolve) => {
    entered = resolve;
  });
  db.deferNextTransaction(() => {
    entered();
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  const backfill = refreshTeamPage(db, 'roots');
  await ready;
  db.write(
    'matches/old',
    game({ published: false, revision: 2, match: undefined }),
  );
  await syncGameTeamPages(db, 'old');
  release();
  await backfill;
  assert.equal(db.read('teamPageGames/roots/old').published, false);
  assert.equal(db.read('teamPageGames/roots/old').revision, 2);
});
