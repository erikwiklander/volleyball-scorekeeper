import { z } from 'zod';
import type { PublicMatch } from '../live/model';

export const teamPageSchema = z.object({
  ownerUid: z.string().min(1).max(128),
  teamId: z.uuid(),
  name: z.string().min(1).max(100),
  createdAt: z.number(),
});
export type TeamPage = z.infer<typeof teamPageSchema>;
export const teamPageIndexSchema = z.record(
  z.string().min(1).max(128),
  z.object({
    revision: z.number().int().positive(),
    published: z.boolean(),
    startedAt: z.number(),
  }),
);
export type TeamGame = {
  publicId: string;
  startedAt: number;
  match: PublicMatch;
};
export function teamSlug(name: string) {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80)
    .replace(/-$/, '');
}
export function teamPageUrl(slug: string) {
  const url = new URL(
    import.meta.env.VITE_LIVE_BASE_URL || './',
    document.baseURI,
  );
  url.pathname = `${url.pathname.replace(/\/$/, '')}/teams/${slug}`;
  url.hash = '';
  url.search = '';
  return url.href;
}
export function groupTeamGames(games: TeamGame[]) {
  const sorted = [...games].sort(
    (a, b) => b.startedAt - a.startedAt || a.publicId.localeCompare(b.publicId),
  );
  return {
    live: sorted.filter((g) => g.match.status === 'in_progress'),
    upcoming: sorted.filter((g) => g.match.status === 'not_started'),
    completed: sorted.filter((g) => g.match.status === 'completed'),
  };
}
