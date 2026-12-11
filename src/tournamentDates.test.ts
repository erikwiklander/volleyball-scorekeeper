import { describe, expect, it } from 'vitest';
import { emptySnapshot } from './domain';
import { importBackup, tournamentBackup, tournamentSchema } from './export';
import { parseLibraryPayload } from './library-sync/model';

const tournament = {
  id: 't',
  name: 'FAST Warm Up',
  date: '2026-12-12',
  endDate: '2026-12-13',
  createdAt: '2026-12-11T12:00:00.000Z',
  updatedAt: '2026-12-11T12:00:00.000Z',
};

describe('tournament date ranges', () => {
  it('preserves both dates through backup export and import', () => {
    const source = emptySnapshot();
    source.tournaments.push(tournament);
    const restored = emptySnapshot();
    importBackup(tournamentBackup(source, tournament.id), restored);
    expect(restored.tournaments[0]).toMatchObject({
      date: tournament.date,
      endDate: tournament.endDate,
    });
  });

  it('preserves the end date when reading cloud tournament metadata', () => {
    expect(
      parseLibraryPayload('tournaments', tournament.id, {
        schemaVersion: 1,
        revision: 1,
        mutationId: crypto.randomUUID(),
        deviceId: crypto.randomUUID(),
        deleted: false,
        updatedAt: Date.now(),
        payload: JSON.stringify(tournament),
      }),
    ).toEqual(tournament);
  });

  it('accepts existing single-day and undated records', () => {
    const { endDate: _end, ...singleDay } = tournament;
    expect(tournamentSchema.parse(singleDay)).toEqual(singleDay);
    const { date: _start, ...undated } = singleDay;
    expect(tournamentSchema.parse(undated)).toEqual(undated);
    expect(
      tournamentSchema.safeParse({ ...tournament, endDate: tournament.date })
        .success,
    ).toBe(true);
  });

  it.each([
    { endDate: '2026-12-11' },
    { date: undefined },
    { endDate: '2026-02-30' },
  ])('rejects invalid date ranges: %j', (changes) => {
    expect(
      tournamentSchema.safeParse({ ...tournament, ...changes }).success,
    ).toBe(false);
  });
});
