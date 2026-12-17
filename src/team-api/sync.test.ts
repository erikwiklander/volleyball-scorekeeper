import { expect, it } from 'vitest';
// The backend is a native ESM module deployed independently from the TS app.
// @ts-expect-error JavaScript backend has no TypeScript declaration.
import { createTeamApiHandler } from '../../functions/team-api.js';
import { emptySnapshot } from '../domain';
import { applyCloudTeam, cloudTeamRecordSchema } from '../team-sync/model';

it('API-created and patched records validate and arrive through the existing team sync', async () => {
  let record: unknown = null;
  const handler = createTeamApiHandler({
    auth: {
      verifyIdToken: async () => ({
        uid: 'owner',
        firebase: { sign_in_provider: 'google.com' },
      }),
    },
    database: {
      ref: () => ({
        transaction: async (change: (current: unknown) => unknown) => {
          record = change(record);
          return { committed: true, snapshot: { val: () => record } };
        },
      }),
    },
  });
  const id = crypto.randomUUID();
  const response = {
    set() {},
    status() {
      return this;
    },
    json() {},
  };
  const data = emptySnapshot();
  for (const method of ['PUT', 'PATCH']) {
    const headers: Record<string, string> = {
      authorization: 'Bearer google',
      'content-type': 'application/json',
      ...(method === 'PUT' ? { 'if-none-match': '*' } : { 'if-match': '"1"' }),
    };
    await handler(
      {
        method,
        path: `/api/v1/teams/${id}`,
        get: (key: string) => headers[key],
        body:
          method === 'PUT'
            ? {
                name: 'Legacy',
                shortName: 'TX Legacy',
                primaryColor: '#53BFDA',
                secondaryColor: '#541D86',
              }
            : { primaryColor: '#CA1C17', secondaryColor: null },
      },
      response,
    );
    applyCloudTeam(data, 'owner', id, cloudTeamRecordSchema.parse(record));
  }
  expect(data.teams).toHaveLength(1);
  expect(data.teams[0]).toMatchObject({
    id,
    name: 'Legacy',
    shortName: 'TX Legacy',
    primaryColor: '#CA1C17',
  });
  expect(data.teams[0].secondaryColor).toBeUndefined();
  expect(data.teamLinks[0].remoteRevision).toBe(2);
  expect(data.teamQueue).toEqual([]);
});
