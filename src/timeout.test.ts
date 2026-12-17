import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import {
  emptySnapshot,
  startSet,
  setMatchTimeout,
  scoreAction,
  endSet,
  completeMatch,
  calculateScore,
} from './domain';
import { gameBackup, importBackup } from './export';
import { mutate, openDatabase, readSnapshot } from './db';
import { publicMatch, publicMatchSchema } from './live/model';

function fixture() {
  const data = emptySnapshot();
  const time = new Date().toISOString();
  data.matches.push({
    id: 'm',
    homeTeam: 'Eagles',
    awayTeam: 'Hawks',
    status: 'not_started',
    createdAt: time,
    updatedAt: time,
  });
  return data;
}

it('timeouts require an active set and leave point history and scores unchanged', () => {
  const data = fixture();
  expect(() =>
    setMatchTimeout(data, 'm', 'missing', true, Date.now()),
  ).toThrow();
  startSet(data, 'm', Date.now());
  const set = data.sets[0].id;
  scoreAction(data, 'm', set, 'HOME_POINT', Date.now());
  const events = structuredClone(data.events);
  setMatchTimeout(data, 'm', set, true, Date.now());
  expect(data.events).toEqual(events);
  expect(calculateScore(data.events)).toEqual({ homeScore: 1, awayScore: 0 });
  expect(publicMatchSchema.parse(publicMatch(data, 'm')).timeout).toBe(true);
  setMatchTimeout(data, 'm', set, false, Date.now());
  expect(publicMatch(data, 'm').timeout).toBeUndefined();
  setMatchTimeout(data, 'm', set, true, Date.now());
  scoreAction(data, 'm', set, 'AWAY_POINT', Date.now());
  expect(data.matches[0].timeout).toBeUndefined();
  setMatchTimeout(data, 'm', set, true, Date.now());
  endSet(data, 'm', set, Date.now());
  expect(data.matches[0].timeout).toBeUndefined();
  expect(() => setMatchTimeout(data, 'm', set, true, Date.now())).toThrow();
  completeMatch(data, 'm', Date.now());
  expect(publicMatch(data, 'm').timeout).toBeUndefined();
});

it('persists offline timeouts and coalesces live updates through reload and resume', async () => {
  const name = 'timeout-' + crypto.randomUUID();
  let db = await openDatabase(name);
  await mutate(db, (d) => {
    Object.assign(d, fixture());
    startSet(d, 'm', Date.now());
    d.broadcasts.push({
      id: 'm',
      publicId: 'public',
      ownerUid: 'owner',
      enabled: true,
      revision: 0,
      syncedRevision: 0,
    });
  });
  await mutate(db, (d) =>
    setMatchTimeout(d, 'm', d.sets[0].id, true, Date.now()),
  );
  db.close();
  db = await openDatabase(name);
  const saved = await readSnapshot(db);
  expect(saved.matches[0].timeout).toBe(true);
  expect(saved.syncQueue).toHaveLength(1);
  expect(saved.syncQueue[0].match?.timeout).toBe(true);
  const restored = emptySnapshot();
  importBackup(JSON.parse(JSON.stringify(gameBackup(saved, 'm'))), restored);
  expect(restored.matches[0].timeout).toBe(true);
  const resumed = await mutate(db, (d) =>
    setMatchTimeout(d, 'm', d.sets[0].id, false, Date.now()),
  );
  expect(resumed.syncQueue).toHaveLength(1);
  expect(resumed.syncQueue[0].revision).toBeGreaterThan(
    saved.syncQueue[0].revision,
  );
  expect(resumed.syncQueue[0].match?.timeout).toBeUndefined();
  expect(resumed.events).toEqual(saved.events);
  db.close();
});
