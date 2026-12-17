import { useEffect, useState } from 'react';
import { liveConfig, liveUrl } from '../live/config';
import { publicBroadcastSchema } from '../live/model';
import {
  groupTeamGames,
  teamPageIndexSchema,
  teamPageSchema,
  type TeamGame,
  type TeamPage,
} from './model';

export default function TeamPageView({ slug }: { slug: string }) {
  const [page, setPage] = useState<TeamPage | null>();
  const [games, setGames] = useState<Record<string, TeamGame>>({});
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    const stops: (() => void)[] = [];
    setPage(undefined);
    setGames({});
    setLoading(true);
    setError('');
    if (!liveConfig()) {
      setError('Team pages are not connected on this site yet.');
      setLoading(false);
      return;
    }
    void import('../live/firebase')
      .then((api) => {
        if (!alive) return;
        stops.push(
          api.watchConnection((value) => {
            if (alive) setConnected(value);
          }),
        );
        stops.push(
          api.watchTeamPage(
            slug,
            (raw) => {
              if (!alive) return;
              if (!raw) {
                setPage(null);
                setLoading(false);
                return;
              }
              const parsed = teamPageSchema.safeParse(raw);
              if (!parsed.success) {
                setError('This team page could not be read.');
                setLoading(false);
                return;
              }
              setPage(parsed.data);
              setError('');
            },
            () => {
              if (alive) {
                setError('Could not load this team page. Please try again.');
                setLoading(false);
              }
            },
          ),
        );
      })
      .catch(() => {
        if (alive) {
          setError('Could not connect. Please refresh when you are online.');
          setLoading(false);
        }
      });
    return () => {
      alive = false;
      stops.forEach((stop) => stop());
    };
  }, [slug]);
  useEffect(() => {
    if (!page) return;
    let alive = true;
    let stopIndex: (() => void) | undefined;
    const watched = new Map<string, () => void>();
    const pending = new Set<string>();
    const remove = (id: string) =>
      setGames((old) => {
        const next = { ...old };
        delete next[id];
        return next;
      });
    void import('../live/firebase')
      .then((api) => {
        if (!alive) return;
        stopIndex = api.watchTeamPageGames(
          slug,
          (raw) => {
            if (!alive) return;
            const parsed = teamPageIndexSchema.safeParse(raw);
            if (!parsed.success) {
              setError('The game list could not be read. Please refresh.');
              setLoading(false);
              return;
            }
            const entries = Object.entries(parsed.data).filter(
              ([, entry]) => entry.published,
            );
            const wanted = new Set(entries.map(([id]) => id));
            for (const [id, stop] of watched)
              if (!wanted.has(id)) {
                stop();
                watched.delete(id);
                pending.delete(id);
                remove(id);
              }
            for (const [id, entry] of entries) {
              if (watched.has(id)) continue;
              pending.add(id);
              const done = () => {
                pending.delete(id);
                if (!pending.size && alive) setLoading(false);
              };
              watched.set(
                id,
                api.watchMatch(
                  id,
                  (rawMatch) => {
                    if (!alive) return;
                    const broadcast = publicBroadcastSchema.safeParse(rawMatch);
                    if (
                      broadcast.success &&
                      broadcast.data.published &&
                      broadcast.data.match &&
                      broadcast.data.ownerUid === page.ownerUid
                    ) {
                      const match = broadcast.data.match;
                      const start = Date.parse(match.startedAt ?? '');
                      setGames((old) => ({
                        ...old,
                        [id]: {
                          publicId: id,
                          startedAt: Number.isFinite(start)
                            ? start
                            : entry.startedAt,
                          match,
                        },
                      }));
                    } else remove(id);
                    done();
                  },
                  () => {
                    if (alive) {
                      remove(id);
                      done();
                    }
                  },
                ),
              );
            }
            if (!pending.size) setLoading(false);
          },
          () => {
            if (alive) {
              setError(
                'Could not load the game list. Please refresh when connected.',
              );
              setLoading(false);
            }
          },
        );
      })
      .catch(() => {
        if (alive) {
          setError('Could not connect to the games. Please refresh.');
          setLoading(false);
        }
      });
    return () => {
      alive = false;
      stopIndex?.();
      watched.forEach((stop) => stop());
    };
  }, [slug, page?.ownerUid, page?.teamId]);
  useEffect(() => {
    const previous = document.title;
    document.title = page
      ? `${page.name} — Games & live scores`
      : 'Team games — Scorekeeper';
    return () => {
      document.title = previous;
    };
  }, [page?.name]);
  const grouped = groupTeamGames(Object.values(games));
  function card(game: TeamGame, featured = false) {
    const { match } = game;
    const current = Object.values(match.sets).find(
      (set) => set.setNumber === match.currentSet,
    );
    const final = match.status === 'completed';
    return (
      <a
        className={`team-game-card ${featured ? 'featured-game' : ''}`}
        href={liveUrl(game.publicId)}
        key={game.publicId}
      >
        <div className="team-game-meta">
          <span className={`game-state ${final ? '' : 'active'}`}>
            {final
              ? 'Final'
              : match.timeout
                ? 'Timeout · Play is paused'
                : match.status === 'not_started'
                  ? 'Starting soon'
                  : 'Live now'}
          </span>
          <time dateTime={new Date(game.startedAt).toISOString()}>
            {new Date(game.startedAt).toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            })}
          </time>
        </div>
        <h3>
          {match.home.name} <span className="muted">vs</span> {match.away.name}
        </h3>
        <div className="team-game-score">
          {final
            ? `${match.result.home}–${match.result.away} sets`
            : match.status === 'not_started'
              ? 'Ready for the first whistle'
              : `${current?.homeScore ?? 0}–${current?.awayScore ?? 0}`}
          <span>{final ? 'View result →' : 'Follow game →'}</span>
        </div>
        <p className="muted">
          {[
            match.tournament,
            match.location,
            !final && match.currentSet
              ? `Set ${match.currentSet}${current?.completed ? ' · Between sets' : ''}`
              : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </a>
    );
  }
  return (
    <div className="shell team-public-page">
      <header className="team-page-brand">
        <span>SCOREKEEPER</span>
        <span>No sign-in needed</span>
      </header>
      <main>
        <section className="team-page-hero">
          <span className="eyebrow">ONE TEAM. EVERY GAME.</span>
          <h1>{page?.name ?? 'Team games'}</h1>
          <p>Your place to follow along, wherever you are.</p>
          <p className="muted">
            Bookmark this page. Live scores and results update here
            automatically.
          </p>
        </section>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {page && !connected && (
          <p role="status" className="notice">
            Reconnecting… Displayed scores may be behind.
          </p>
        )}
        {page === null ? (
          <section className="empty">
            <h2>This team page isn’t available yet.</h2>
            <p>The scorer can enable it from Parent page in Scorekeeper.</p>
          </section>
        ) : loading ? (
          <p role="status">Loading team games…</p>
        ) : (
          page && (
            <>
              {grouped.live.length > 0 ? (
                <section>
                  <h2>Live now</h2>
                  {grouped.live.map((g) => card(g, true))}
                </section>
              ) : grouped.completed.length > 0 ? (
                <section>
                  <h2>Latest result</h2>
                  {card(grouped.completed[0], true)}
                </section>
              ) : null}
              {grouped.upcoming.length > 0 && (
                <section>
                  <h2>Coming up</h2>
                  {grouped.upcoming.map((g) => card(g))}
                </section>
              )}
              {grouped.completed.length > (grouped.live.length ? 0 : 1) && (
                <section>
                  <h2>Previous games</h2>
                  {grouped.completed
                    .slice(grouped.live.length ? 0 : 1)
                    .map((g) => card(g))}
                </section>
              )}
              {!Object.keys(games).length && (
                <section className="empty">
                  <h2>See you at the next whistle.</h2>
                  <p>
                    Published games will appear here automatically. Keep this
                    link for game day.
                  </p>
                </section>
              )}
            </>
          )
        )}
      </main>
      <footer>
        <span>SCOREKEEPER</span>
        <span>Made for the sidelines.</span>
      </footer>
    </div>
  );
}
