import { emptySnapshot, saveAppearance } from '../../src/domain';
import { gameBackup } from '../../src/export';

// Exercise compatibility with a backup created before setup became volleyball-only.
export function legacyFootballBackup() {
  const data = emptySnapshot();
  const now = '2026-10-04T12:00:00.000Z';
  const home = saveAppearance(
    data,
    { name: 'Tigers', primaryColor: '#225588', sport: 'football' },
    now,
  );
  const away = saveAppearance(
    data,
    { name: 'Bears', primaryColor: '#882255', sport: 'football' },
    now,
  );
  data.matches.push({
    id: 'legacy-football',
    sport: 'football',
    home,
    away,
    homeColor: home.color,
    awayColor: away.color,
    homeTeam: home.displayName,
    awayTeam: away.displayName,
    status: 'not_started',
    createdAt: now,
    updatedAt: now,
  });
  return {
    name: 'legacy-football.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(gameBackup(data, 'legacy-football'))),
  };
}
