import { useEffect, useState } from 'react';
import type { Team } from '../domain';
import { sportOf } from '../domain';
import { liveConfig } from '../live/config';
import { teamPageSchema, teamPageUrl, teamSlug, type TeamPage } from './model';

export default function ParentPageControls({
  teams,
  online,
}: {
  teams: Team[];
  online: boolean;
}) {
  const eligible = teams.filter((t) => sportOf(t) === 'volleyball');
  const [selected, setSelected] = useState('');
  const team =
    eligible.find((t) => t.id === selected) ??
    eligible.find((t) => t.name.toLowerCase() === 'roots 15-2 blue') ??
    eligible[0];
  const [address, setAddress] = useState('');
  const [uid, setUid] = useState<string>();
  const [api, setApi] = useState<typeof import('../live/firebase')>();
  const [pages, setPages] = useState<Record<string, TeamPage>>({});
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!liveConfig()) return;
    let alive = true;
    let stop: (() => void) | undefined;
    void import('../live/firebase')
      .then((module) => {
        if (!alive) return;
        setApi(module);
        stop = module.watchPublisher((user) => {
          if (alive) {
            setUid(user && !user.isAnonymous ? user.uid : undefined);
            setPages({});
            setLoaded(false);
          }
        });
      })
      .catch(() => {
        if (alive) setError('Could not connect to parent pages.');
      });
    return () => {
      alive = false;
      stop?.();
    };
  }, []);
  useEffect(() => {
    if (!uid || !api) return;
    return api.watchOwnedTeamPages(
      uid,
      (raw) => {
        const next: Record<string, TeamPage> = {};
        if (raw && typeof raw === 'object')
          for (const [slug, value] of Object.entries(raw)) {
            const parsed = teamPageSchema.safeParse(value);
            if (parsed.success) next[slug] = parsed.data;
          }
        setPages(next);
        setLoaded(true);
      },
      () => {
        setError('Could not load your parent pages. Reconnect and try again.');
        setLoaded(false);
      },
    );
  }, [uid, api]);
  useEffect(() => {
    setAddress(teamSlug(team?.name ?? ''));
    setCopied(false);
    setError('');
  }, [team?.id, team?.name]);
  const existing = Object.entries(pages).find(
    ([, page]) => page.teamId === team?.id,
  );
  const slug = existing?.[0] ?? address;
  const url = teamPageUrl(slug);
  if (!liveConfig()) return null;
  return (
    <details className="parent-page-controls">
      <summary>Parent page</summary>
      <p>
        Give parents one permanent link for your team’s live games and previous
        results. Only games you publish are included.
      </p>
      {!uid ? (
        <p>Sign in to cloud backup & sync to create your team’s page.</p>
      ) : !eligible.length ? (
        <p>Save your team first, then create its parent page here.</p>
      ) : (
        <>
          <label>
            Team for parent page
            <select
              value={team?.id ?? ''}
              disabled={busy}
              onChange={(e) => setSelected(e.target.value)}
            >
              {eligible.map((t) => (
                <option value={t.id} key={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          {existing ? (
            <>
              <label>
                Parent page link
                <input readOnly value={url} />
              </label>
              <div className="toolbar">
                <a href={url} target="_blank" rel="noreferrer">
                  Open parent page ↗
                </a>
                <button
                  disabled={busy}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(url);
                      setCopied(true);
                    } catch {
                      setError('Copy the link from the field above.');
                    }
                  }}
                >
                  {copied ? 'Link copied' : 'Copy parent page link'}
                </button>
              </div>
              <p className="muted">
                Keep sharing games as usual. Existing published games are
                included automatically.
              </p>
            </>
          ) : (
            <>
              <label>
                Page address
                <input
                  value={address}
                  maxLength={80}
                  disabled={busy}
                  onChange={(e) => setAddress(e.target.value.toLowerCase())}
                  pattern="[a-z0-9]+(-[a-z0-9]+)*"
                />
              </label>
              <small>{url}</small>
              <button
                className="primary"
                disabled={
                  busy ||
                  !online ||
                  !loaded ||
                  !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(address)
                }
                onClick={async () => {
                  if (!team || !api) return;
                  setBusy(true);
                  setError('');
                  try {
                    await api.createTeamPage(address, team);
                  } catch (e) {
                    setError(
                      e instanceof Error
                        ? e.message
                        : 'Could not create the parent page.',
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy ? 'Creating page…' : 'Create parent page'}
              </button>
            </>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </details>
  );
}
