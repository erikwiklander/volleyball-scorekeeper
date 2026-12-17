import { afterEach, expect, it, vi } from 'vitest';
import { groupTeamGames, teamSlug, teamPageUrl, type TeamGame } from './model';
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it('creates a stable Roots address and preserves the viewer host and deployment base', () => {
  expect(teamSlug('Roots 15-2 Blue')).toBe('roots-15-2-blue');
  vi.stubGlobal('document', { baseURI: 'https://scorer.example/app/' });
  vi.stubEnv('VITE_LIVE_BASE_URL', 'https://viewer.example/');
  expect(teamPageUrl('roots-15-2-blue')).toBe(
    'https://viewer.example/teams/roots-15-2-blue',
  );
  vi.stubEnv('VITE_LIVE_BASE_URL', '');
  expect(teamPageUrl('roots-15-2-blue')).toBe(
    'https://scorer.example/app/teams/roots-15-2-blue',
  );
});
it('prioritizes active games over newer unstarted games and sorts results by game date', () => {
  const games = [
    { publicId: 'older', startedAt: 1, match: { status: 'completed' } },
    { publicId: 'live', startedAt: 2, match: { status: 'in_progress' } },
    { publicId: 'latest', startedAt: 3, match: { status: 'completed' } },
    { publicId: 'upcoming', startedAt: 4, match: { status: 'not_started' } },
  ] as TeamGame[];
  const groups = groupTeamGames(games);
  expect(groups.live.map((g) => g.publicId)).toEqual(['live']);
  expect(groups.completed.map((g) => g.publicId)).toEqual(['latest', 'older']);
  expect(groups.upcoming.map((g) => g.publicId)).toEqual(['upcoming']);
});
