import Recap from './Recap';
import FootballScorer from './FootballScorer';
import {
  calculateScore,
  periodLabel,
  sportOf,
  footballScores,
  type Sport,
} from './domain';
import LiveControls from './live/LiveControls';
import SiteAnalytics from './live/SiteAnalytics';
import TeamSyncControls from './team-sync/TeamSyncControls';
import { teamLibrary } from './team-sync/model';
import { startTeamWorker } from './team-sync/worker';
import { startLibraryWorker } from './library-sync/worker';
import { GameSyncControls } from './library-sync/Controls';
import {
  inLibrary,
  canScoreGame,
  libraryLink,
  applyLibraryRecord,
  queueCurrentLive,
} from './library-sync/model';
import { startLiveWorker } from './live/worker';
import {
  applyUpdate,
  checkForUpdates,
  getUpdateState,
  subscribeUpdates,
} from './updates';
import { MatchSetup, TeamLibrary } from './Teams';
import { saveAppearance, type TeamDraft } from './domain';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from 'react';
import { flushSync } from 'react-dom';
import { HOME_COLOR, AWAY_COLOR, teamButtonStyle } from './colors';
import type { IDBPDatabase } from 'idb';
import {
  activePoints,
  completeMatch,
  setGameContext,
  MAX_GAME_CONTEXT_LENGTH,
  deleteMatch,
  deleteTeam,
  emptySnapshot,
  endSet,
  id,
  matchResult,
  matchStartedAt,
  orderedEvents,
  scoreAction,
  setScore,
  startSet,
  syncMarker,
  type Snapshot,
  type Match,
  type Tournament,
} from './domain';
import { mutate, openDatabase, readSnapshot } from './db';
import {
  download,
  gameBackup,
  importBackup,
  matchCsv,
  tournamentBackup,
} from './export';

type Page =
  | { kind: 'home' }
  | { kind: 'tournament'; id: string }
  | { kind: 'match'; id: string };
type Modal =
  | { kind: 'tournament'; tournament?: Tournament }
  | { kind: 'newMatch'; tournamentId?: string }
  | { kind: 'endSet'; matchId: string; setId: string }
  | { kind: 'complete'; matchId: string }
  | { kind: 'deleteMatch'; match: Match }
  | { kind: 'delete'; tournament: Tournament };
const dateLabel = (value?: string) =>
  value
    ? new Date(
        value.length === 10 ? `${value}T12:00:00` : value,
      ).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '';
const tournamentDateLabel = (t: Tournament) =>
  t.endDate && t.endDate !== t.date
    ? `${dateLabel(t.date)} – ${dateLabel(t.endDate)}`
    : dateLabel(t.date);
const timeLabel = (value: string) =>
  new Date(value).toLocaleTimeString(undefined, {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
  });

function TournamentDates({ tournament }: { tournament?: Tournament }) {
  const [start, setStart] = useState(tournament?.date ?? '');
  const [end, setEnd] = useState(tournament?.endDate ?? '');
  return (
    <div className="form-grid">
      <label>
        Start date
        <input
          name="date"
          type="date"
          value={start}
          onChange={(e) => setStart(e.target.value)}
        />
      </label>
      <label>
        End date (optional)
        <input
          name="endDate"
          type="date"
          value={end}
          onChange={(e) => setEnd(e.target.value)}
        />
      </label>
    </div>
  );
}

export default function App() {
  const updates = useSyncExternalStore(subscribeUpdates, getUpdateState);
  const [data, setData] = useState<Snapshot>(emptySnapshot);
  const [ready, setReady] = useState(false);
  const [sportFilter, setSportFilter] = useState<Sport | 'all'>('all');
  const [busy, setBusy] = useState(false);
  const [logoLoading, setLogoLoading] = useState(false);
  const saving = useRef(false);
  const contextDrafts = useRef(new Map<string, string>());
  const [contextEdits, setContextEdits] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [page, setPage] = useState<Page>({ kind: 'home' });
  const [modal, setModal] = useState<Modal>();
  const [offlineReady, setOfflineReady] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [showEvents, setShowEvents] = useState(false);
  const [flash, setFlash] = useState('');
  const [syncFlash, setSyncFlash] = useState<{
    number: number;
    timestamp: string;
    home: string;
    away: string;
    saved: boolean;
    setNumber: number;
    phase: 'black' | 'white' | 'blackAfter' | 'info';
  }>();
  const syncDialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (syncFlash) syncDialog.current?.showModal();
    else syncDialog.current?.close();
  }, [syncFlash]);
  useEffect(() => {
    if (!syncFlash || syncFlash.phase === 'black') return;
    const { phase, saved } = syncFlash;
    if (phase === 'info' && !saved) return;
    const timer = window.setTimeout(
      () => {
        setSyncFlash((current) =>
          current
            ? phase === 'info'
              ? undefined
              : {
                  ...current,
                  phase: phase === 'white' ? 'blackAfter' : 'info',
                }
            : undefined,
        );
      },
      phase === 'info' ? 3000 : 200,
    );
    return () => window.clearTimeout(timer);
  }, [syncFlash]);
  const db = useRef<IDBPDatabase>(undefined);
  const liveWorker = useRef<ReturnType<typeof startLiveWorker>>(undefined);
  const teamWorker = useRef<ReturnType<typeof startTeamWorker>>(undefined);
  const libraryWorker =
    useRef<ReturnType<typeof startLibraryWorker>>(undefined);
  const channel = useRef<BroadcastChannel>(undefined);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let alive = true;
    openDatabase()
      .then(async (connection) => {
        if (!alive) {
          connection.close();
          return;
        }
        db.current = connection;
        const snapshot = await readSnapshot(connection);
        if (!alive) {
          connection.close();
          return;
        }
        setData(snapshot);
        setReady(true);
        liveWorker.current = startLiveWorker(connection);
        teamWorker.current = startTeamWorker(connection);
        libraryWorker.current = startLibraryWorker(connection);
      })
      .catch(() =>
        setError(
          'Device storage could not be opened. Enable browser storage and reload to score safely.',
        ),
      );
    const refresh = () => {
      if (db.current && !saving.current)
        readSnapshot(db.current)
          .then((d) => {
            if (alive) setData(d);
          })
          .catch(() => setError('Could not refresh device storage.'));
    };
    channel.current =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel('volleyball-scorekeeper')
        : undefined;
    if (channel.current) channel.current.onmessage = refresh;
    const visibility = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const available = () => setOfflineReady(true);
    const failed = () =>
      setNotice(
        'Offline setup failed. Reconnect and reload before using the app offline.',
      );
    const connection = () => setOnline(navigator.onLine);
    const storageBlocked = () =>
      setError(
        'Close other Scorekeeper tabs or installed app windows, then reload to finish the storage update. Your saved data stays on this device.',
      );
    const storageRequired = () =>
      setError(
        'A newer Scorekeeper tab updated device storage. Reload this tab before continuing.',
      );
    window.addEventListener('live-sync', refresh);
    window.addEventListener('team-sync', refresh);
    window.addEventListener('library-sync', refresh);
    window.addEventListener('storage-upgrade-blocked', storageBlocked);
    window.addEventListener('storage-upgrade-required', storageRequired);
    window.addEventListener('offline-ready', available);
    window.addEventListener('offline-failed', failed);
    window.addEventListener('online', connection);
    window.addEventListener('offline', connection);
    document.addEventListener('visibilitychange', visibility);
    navigator.serviceWorker?.getRegistration().then((r) => {
      if (alive && r?.active) setOfflineReady(true);
    });
    return () => {
      alive = false;
      liveWorker.current?.stop();
      teamWorker.current?.stop();
      libraryWorker.current?.stop();
      db.current?.close();
      channel.current?.close();
      window.removeEventListener('live-sync', refresh);
      window.removeEventListener('team-sync', refresh);
      window.removeEventListener('library-sync', refresh);
      window.removeEventListener('storage-upgrade-blocked', storageBlocked);
      window.removeEventListener('storage-upgrade-required', storageRequired);
      window.removeEventListener('offline-ready', available);
      window.removeEventListener('offline-failed', failed);
      window.removeEventListener('online', connection);
      window.removeEventListener('offline', connection);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  useEffect(() => {
    if (modal) dialog.current?.showModal();
    else dialog.current?.close();
  }, [modal]);
  const match =
    page.kind === 'match'
      ? data.matches.find(
          (m) => m.id === page.id && inLibrary(data, 'games', m.id),
        )
      : undefined;
  const tournament = data.tournaments.find(
    (t) =>
      t.id === (page.kind === 'tournament' ? page.id : match?.tournamentId) &&
      inLibrary(data, 'tournaments', t.id),
  );
  const sets = data.sets
    .filter((s) => s.matchId === match?.id)
    .sort((a, b) => a.setNumber - b.setNumber);
  const currentSet = sets.find((s) => !s.completedAt);
  const scoring = !!(currentSet && match?.status === 'in_progress');
  useEffect(() => {
    if (!scoring) return;
    let lock: WakeLockSentinel | undefined;
    let stopped = false;
    const request = async () => {
      if (document.visibilityState !== 'visible' || lock) return;
      try {
        const acquired = await navigator.wakeLock?.request('screen');
        if (stopped) await acquired?.release();
        else {
          lock = acquired;
          acquired?.addEventListener('release', () => {
            lock = undefined;
          });
        }
      } catch {
        /* Scoring works without a wake lock. */
      }
    };
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    void request();
    document.addEventListener('visibilitychange', request);
    window.addEventListener('beforeunload', unload);
    return () => {
      stopped = true;
      void lock?.release();
      document.removeEventListener('visibilitychange', request);
      window.removeEventListener('beforeunload', unload);
    };
  }, [scoring, match?.id]);
  function editGameContext(matchId: string, value: string) {
    contextDrafts.current.set(matchId, value);
    setError('');
    setContextEdits((n) => n + 1);
  }
  useEffect(() => {
    if (busy || error || !contextDrafts.current.size) return;
    const timer = window.setTimeout(() => void commit(() => {}), 500);
    return () => window.clearTimeout(timer);
  }, [contextEdits, busy, error]);
  async function commit(change: (draft: Snapshot) => void, after?: () => void) {
    if (!db.current || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const pendingContexts = [...contextDrafts.current];
      const next = await mutate(db.current, (draft) => {
        // Flush typed context in the SAME transaction as completion or a point,
        // so closing quickly cannot generate a recap from an older note.
        for (const [matchId, value] of pendingContexts) {
          const game = draft.matches.find((m) => m.id === matchId);
          if (
            game &&
            game.status !== 'completed' &&
            canScoreGame(draft, matchId) &&
            (game.recapContext ?? '') !== value
          )
            setGameContext(draft, matchId, value, Date.now());
        }
        change(draft);
      });
      for (const [matchId, value] of pendingContexts)
        if (contextDrafts.current.get(matchId) === value)
          contextDrafts.current.delete(matchId);
      setData(next);
      channel.current?.postMessage('changed');
      void liveWorker.current?.wake();
      if (next.teamQueue.length) void teamWorker.current?.wake();
      if (next.libraryQueue.length) void libraryWorker.current?.wake();
      after?.();
    } catch (err) {
      setSyncFlash(undefined);
      setError(
        `Not saved. ${err instanceof Error ? err.message : 'Device storage failed.'} Please try again before continuing.`,
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  function navigate(next: Page) {
    setPage(next);
    setShowEvents(false);
    setNotice('');
  }
  async function takeOverScoring() {
    if (!match || !db.current || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      if (!navigator.onLine)
        throw new Error('Connect before taking over scoring.');
      const state = await readSnapshot(db.current);
      const link = libraryLink(state, 'games', match.id);
      if (!link || !inLibrary(state, 'games', match.id))
        throw new Error('Reopen this game before taking over.');
      const api = await import('./live/firebase');
      const remote = await new Promise<
        Awaited<ReturnType<typeof api.takeOverGame>>
      >((resolve, reject) => {
        const timer = window.setTimeout(
          () =>
            reject(
              new Error(
                'Takeover is taking too long. Reconnect and check this game’s latest state.',
              ),
            ),
          20_000,
        );
        api
          .takeOverGame(
            link.ownerUid,
            match.id,
            state.teamSync.deviceId,
            link.revision,
          )
          .then(resolve, reject)
          .finally(() => window.clearTimeout(timer));
      });
      await mutate(
        db.current,
        (d) => {
          if (d.teamSync.ownerUid !== link.ownerUid)
            throw new Error(
              'The account changed. Sign in with the game owner.',
            );
          applyLibraryRecord(d, 'games', match.id, link.ownerUid, remote);
        },
        { queueLibrary: false, queueLive: false, queueTeams: false },
      );
      const next = await mutate(db.current, (d) =>
        queueCurrentLive(d, match.id),
      );
      setData(next);
      channel.current?.postMessage('changed');
      void libraryWorker.current?.wake();
      void liveWorker.current?.wake();
      setNotice('This device now controls the game. You can continue scoring.');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not take over scoring. Try again when connected.',
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  function openMatch(matchId: string) {
    const m = data.matches.find(
      (item) => item.id === matchId && inLibrary(data, 'games', item.id),
    );
    if (!m) return;
    if (m.status === 'completed') {
      navigate({ kind: 'match', id: matchId });
      return;
    }
    void commit(
      (d) => {
        const latest = d.matches.find((item) => item.id === matchId);
        if (!latest) throw new Error('Match no longer exists.');
        if (!inLibrary(d, 'games', matchId))
          throw new Error('The account changed. Reopen this game.');
        d.appState = {
          id: 'current',
          activeTournamentId: latest.tournamentId,
          activeMatchId: matchId,
          activeSetId: d.sets.find(
            (s) => s.matchId === matchId && !s.completedAt,
          )?.id,
        };
      },
      () => navigate({ kind: 'match', id: matchId }),
    );
  }
  function addPoint(action: 'HOME_POINT' | 'AWAY_POINT' | 'UNDO') {
    if (!match || !currentSet) return;
    const at = Date.now();
    void commit(
      (d) => scoreAction(d, match.id, currentSet.id, action, at),
      () => {
        navigator.vibrate?.(15);
        setFlash(action);
        setTimeout(() => setFlash(''), 180);
      },
    );
  }
  function flashSync() {
    if (!match || !currentSet || syncFlash || saving.current) return;
    const matchId = match.id;
    const setId = currentSet.id;
    flushSync(() =>
      setSyncFlash({
        number: 0,
        timestamp: '',
        home: match.homeTeam,
        away: match.awayTeam,
        setNumber: currentSet.setNumber,
        saved: false,
        phase: 'black',
      }),
    );
    // First show black. The synchronization instant is the start of the white
    // pulse, captured after the transaction read, immediately before DOM commit.
    window.setTimeout(() => {
      if (document.visibilityState !== 'visible') {
        setSyncFlash(undefined);
        setNotice('Sync interrupted. Keep the app visible and tap again.');
        return;
      }
      void commit(
        (d) => {
          if (document.visibilityState !== 'visible')
            throw new Error('Keep the app visible during sync.');
          const event = syncMarker(d, matchId, Date.now(), setId);
          event.syncCue = 'black-white-black-v1';
          const latest = d.matches.find((m) => m.id === matchId)!;
          flushSync(() =>
            setSyncFlash({
              number: event.syncNumber!,
              timestamp: event.timestamp,
              home: latest.homeTeam,
              away: latest.awayTeam,
              setNumber: event.setNumber!,
              saved: false,
              phase: 'white',
            }),
          );
        },
        () => {
          setSyncFlash((current) =>
            current ? { ...current, saved: true } : undefined,
          );
        },
      );
    }, 250);
  }
  function exportTournament(t: Tournament) {
    download(
      JSON.stringify(tournamentBackup(data, t.id), null, 2),
      `${t.name}.json`,
      'application/json',
    );
  }
  async function importFile(file?: File) {
    if (!file) return;
    try {
      if (file.size > 20_000_000)
        throw new Error('Choose a backup smaller than 20 MB.');
      const raw: unknown = JSON.parse(await file.text());
      let importedPage: Page = { kind: 'home' };
      let importedTournament = false;
      await commit(
        (d) => {
          const newId = importBackup(raw, d);
          importedTournament = d.tournaments.some((t) => t.id === newId);
          importedPage = {
            kind: importedTournament ? 'tournament' : 'match',
            id: newId,
          };
        },
        () => {
          navigate(importedPage);
          setNotice(
            importedTournament
              ? 'Backup imported as a new tournament.'
              : 'Backup imported as a new game.',
          );
        },
      );
    } catch (error) {
      console.error('Backup read failed', error);
      setError(
        error instanceof DOMException && error.name === 'NotReadableError'
          ? 'The browser could not read this file. Select a local copy and try again. Nothing was imported.'
          : 'This file is not a valid Scorekeeper backup, or exceeds 20 MB. Nothing was imported.',
      );
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (logoLoading) return;
    const fields = new FormData(event.currentTarget);
    const value = (key: string) => String(fields.get(key) ?? '').trim();
    const at = Date.now();
    const now = new Date(at).toISOString();
    if (modal?.kind === 'tournament') {
      if (!value('name')) return;
      if (value('endDate') && !value('date')) {
        setError('Choose a start date when setting an end date.');
        return;
      }
      if (value('endDate') && value('endDate') < value('date')) {
        setError('End date must be on or after the start date.');
        return;
      }
      const tournamentId = modal.tournament?.id ?? id();
      void commit(
        (d) => {
          const existing = d.tournaments.find((t) => t.id === tournamentId);
          if (
            modal.tournament &&
            (!existing || !inLibrary(d, 'tournaments', tournamentId))
          )
            throw new Error(
              'This tournament is no longer available in your account.',
            );
          const record: Tournament = {
            id: tournamentId,
            name: value('name'),
            date: value('date') || undefined,
            endDate: value('endDate') || undefined,
            location: value('location') || undefined,
            defaultTeamId: value('defaultTeamId') || undefined,
            defaultTeamName: value('defaultTeamName') || undefined,
            defaultTeamShortName: value('defaultTeamShortName') || undefined,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
          };
          if (existing) Object.assign(existing, record);
          else d.tournaments.push(record);
          d.appState.activeTournamentId = tournamentId;
        },
        () => {
          setModal(undefined);
          navigate({ kind: 'tournament', id: tournamentId });
        },
      );
    }
    if (modal?.kind === 'newMatch') {
      const homeDraft = JSON.parse(value('homeAppearance')) as TeamDraft;
      const awayDraft = JSON.parse(value('awayAppearance')) as TeamDraft;
      const matchId = id();
      const tournamentId = modal.tournamentId;
      void commit(
        (d) => {
          if (tournamentId && !d.tournaments.some((t) => t.id === tournamentId))
            throw new Error('Tournament no longer exists.');
          if (tournamentId && !inLibrary(d, 'tournaments', tournamentId))
            throw new Error('The account changed. Reopen this tournament.');
          const home = saveAppearance(d, homeDraft, now);
          const away = saveAppearance(d, awayDraft, now);
          d.matches.push({
            id: matchId,
            sport: value('sport') === 'football' ? 'football' : 'volleyball',
            tournamentId,
            home,
            away,
            homeTeam: home.displayName,
            awayTeam: away.displayName,
            homeColor: home.color,
            awayColor: away.color,
            status: 'not_started',
            createdAt: now,
            updatedAt: now,
          });
          setGameContext(d, matchId, value('recapContext'), Date.parse(now));
          d.appState = {
            id: 'current',
            activeTournamentId: tournamentId,
            activeMatchId: matchId,
          };
        },
        () => {
          setModal(undefined);
          navigate({ kind: 'match', id: matchId });
          void navigator.storage?.persist?.();
        },
      );
    }
    if (modal?.kind === 'deleteMatch') {
      const { id: matchId, tournamentId } = modal.match;
      void commit(
        (d) => deleteMatch(d, matchId),
        () => {
          setModal(undefined);
          navigate(
            tournamentId && data.tournaments.some((t) => t.id === tournamentId)
              ? { kind: 'tournament', id: tournamentId }
              : { kind: 'home' },
          );
        },
      );
    }
    if (
      modal?.kind === 'delete' &&
      value('confirm') === modal.tournament.name
    ) {
      const tournamentId = modal.tournament.id;
      void commit(
        (d) => {
          const matches = new Set(
            d.matches
              .filter((m) => m.tournamentId === tournamentId)
              .map((m) => m.id),
          );
          d.tournaments = d.tournaments.filter((t) => t.id !== tournamentId);
          d.matches = d.matches.filter((m) => !matches.has(m.id));
          d.sets = d.sets.filter((s) => !matches.has(s.matchId));
          d.events = d.events.filter((e) => e.tournamentId !== tournamentId);
          if (d.appState.activeTournamentId === tournamentId)
            d.appState = { id: 'current' };
        },
        () => {
          setModal(undefined);
          navigate({ kind: 'home' });
        },
      );
    }
  }
  const acceptsSport = (m: Match) =>
    sportFilter === 'all' || sportOf(m) === sportFilter;
  const libraryTeams = teamLibrary(data);
  const libraryMatches = data.matches.filter((m) =>
    inLibrary(data, 'games', m.id),
  );
  const libraryTournaments = data.tournaments.filter((t) =>
    inLibrary(data, 'tournaments', t.id),
  );
  const standaloneGames = libraryMatches
    .filter(
      (m) =>
        (!m.tournamentId ||
          !libraryTournaments.some((t) => t.id === m.tournamentId)) &&
        acceptsSport(m),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const unfinished = libraryMatches
    .filter((m) => m.status !== 'completed' && acceptsSport(m))
    .sort(
      (a, b) =>
        Number(b.id === data.appState.activeMatchId) -
          Number(a.id === data.appState.activeMatchId) ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
  function matchCard(m: (typeof data.matches)[number]) {
    const active = data.sets.find((s) => s.matchId === m.id && !s.completedAt);
    const score = active && setScore(data, active.id);
    const result = matchResult(data, m.id);
    const startedAt = matchStartedAt(data, m);
    return (
      <button
        className="list-card"
        key={m.id}
        onClick={() => openMatch(m.id)}
        disabled={busy}
      >
        <span>
          <strong>
            {m.homeTeam} <span className="muted">vs</span> {m.awayTeam}
          </strong>
          <small>
            {sportOf(m) === 'football'
              ? (() => {
                  const total = calculateScore(
                    data.events.filter((e) => e.matchId === m.id),
                  );
                  return `Football · ${m.status === 'completed' ? 'Final' : active ? periodLabel('football', active.setNumber) : 'Ready to resume'} · ${total.homeScore}–${total.awayScore}`;
                })()
              : m.status === 'completed'
                ? `Final · ${result.home}–${result.away} sets${result.tied ? ` · ${result.tied} tied` : ''}`
                : active
                  ? `In progress · Set ${active.setNumber} · ${score!.homeScore}–${score!.awayScore}`
                  : m.status === 'not_started'
                    ? 'Ready to start Set 1'
                    : 'Between sets · Ready to resume'}
          </small>
          {startedAt && (
            <small>
              <time dateTime={startedAt}>
                {dateLabel(startedAt)} ·{' '}
                {new Date(startedAt).toLocaleTimeString(undefined, {
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </time>
            </small>
          )}
        </span>
        <span aria-hidden="true">↗</span>
      </button>
    );
  }
  const score = currentSet
    ? setScore(data, currentSet.id)
    : { homeScore: 0, awayScore: 0 };
  const result = match ? matchResult(data, match.id) : undefined;
  const startedAt = match && matchStartedAt(data, match);
  return (
    <div className={`shell ${scoring ? 'is-scoring' : ''}`}>
      <header className="brand">
        <div className="brand-icon" aria-hidden="true">
          ◉
        </div>
        <div>
          <span className="eyebrow">YOUR SIDELINE COMPANION</span>
          <div className="brand-title">
            Scorekeeper<span className="brand-dot">.</span>
          </div>
        </div>
        <span className="connection">
          {!online ? 'Offline' : offlineReady ? 'Offline ready' : 'On device'}
        </span>
      </header>
      {error && (
        <div className="error" role="alert">
          {error}
          <button onClick={() => setError('')}>Dismiss</button>
        </div>
      )}
      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}
      {!ready ? (
        <p>
          {error
            ? 'Storage is unavailable.'
            : 'Opening your courtside notebook…'}
        </p>
      ) : (
        <main inert={updates.applying}>
          {page.kind === 'home' && (
            <>
              <div className="intro">
                <span className="eyebrow">EVERY POINT. EVERY MATCH.</span>
                <h1>Stay in the game.</h1>
                <p>Two teams. One game. Ready when you are.</p>
                <button
                  className="primary new-game"
                  onClick={() => setModal({ kind: 'newMatch' })}
                  disabled={busy}
                >
                  + New game
                </button>
              </div>
              <div
                className="toolbar sport-filter"
                role="group"
                aria-label="Filter games by sport"
              >
                {(['all', 'volleyball', 'football'] as const).map((sport) => (
                  <button
                    key={sport}
                    aria-pressed={sportFilter === sport}
                    onClick={() => setSportFilter(sport)}
                  >
                    {sport === 'all'
                      ? 'All sports'
                      : sport === 'volleyball'
                        ? 'Volleyball'
                        : 'Football'}
                  </button>
                ))}
              </div>
              {unfinished.length > 0 && (
                <section className="resume">
                  <span className="eyebrow">PICK UP WHERE YOU LEFT OFF</span>
                  <h2>
                    {unfinished[0].homeTeam} vs {unfinished[0].awayTeam}
                  </h2>
                  <p>
                    {data.tournaments.find(
                      (t) => t.id === unfinished[0].tournamentId,
                    )?.name ?? 'One-off game'}
                    {(() => {
                      const s = data.sets.find(
                        (s) => s.matchId === unfinished[0].id && !s.completedAt,
                      );
                      const v =
                        sportOf(unfinished[0]) === 'football'
                          ? calculateScore(
                              data.events.filter(
                                (e) => e.matchId === unfinished[0].id,
                              ),
                            )
                          : s && setScore(data, s.id);
                      return s
                        ? ` · ${periodLabel(sportOf(unfinished[0]), s.setNumber)} · ${v!.homeScore}–${v!.awayScore}`
                        : ' · Ready to resume';
                    })()}
                  </p>
                  <button
                    className="lime"
                    onClick={() => openMatch(unfinished[0].id)}
                    disabled={busy}
                  >
                    Resume match <span aria-hidden="true">→</span>
                  </button>
                </section>
              )}
              <section>
                <div className="section-heading">
                  <h2>
                    Your games{' '}
                    <span className="count">{standaloneGames.length}</span>
                  </h2>
                </div>
                {standaloneGames.length ? (
                  <div className="match-list">
                    {standaloneGames.map(matchCard)}
                  </div>
                ) : (
                  <div className="empty">
                    <h3>A fresh court.</h3>
                    <p>
                      Start a game with just team names and colors. No
                      tournament setup needed.
                    </p>
                  </div>
                )}
              </section>
              <TeamSyncControls
                online={online}
                busy={busy}
                cached={!!data.teamSync.ownerUid}
                conflict={data.teamSync.conflict}
                historyNotice={data.teamSync.libraryNotice}
                onDismissHistory={() =>
                  void commit((d) => {
                    delete d.teamSync.libraryNotice;
                  })
                }
                onDismiss={() =>
                  void commit((draft) => {
                    delete draft.teamSync.conflict;
                  })
                }
              />
              <SiteAnalytics />
              <TeamLibrary
                initialSport={
                  sportFilter === 'football' ? 'football' : 'volleyball'
                }
                error={error}
                teams={libraryTeams.filter(
                  (t) => sportFilter === 'all' || sportOf(t) === sportFilter,
                )}
                busy={busy}
                onDelete={(teamId, done) => {
                  void commit((d) => {
                    if (!teamLibrary(d).some((team) => team.id === teamId))
                      throw new Error(
                        'The team account changed. Reopen the team before deleting it.',
                      );
                    deleteTeam(d, teamId);
                  }, done);
                }}
                onSave={(team, done, editing) => {
                  void commit((d) => {
                    const existing = d.teams.find((t) => t.id === team.id);
                    if (
                      existing &&
                      !teamLibrary(d).some((item) => item.id === team.id)
                    )
                      throw new Error(
                        'The team account changed. Reopen the team before editing it.',
                      );
                    if (editing && !existing)
                      throw new Error(
                        'This team has been deleted in another tab. Close this editor and add a new team if needed.',
                      );
                    if (existing) Object.assign(existing, team);
                    else d.teams.push(team);
                  }, done);
                }}
              />
              <details className="optional-tournaments">
                <summary>
                  Tournaments (optional) · {libraryTournaments.length}
                </summary>
                <p>Group several games together when you need to.</p>
                <button onClick={() => setModal({ kind: 'tournament' })}>
                  + New tournament
                </button>
                <div className="tournaments">
                  {[...libraryTournaments]
                    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                    .map((t) => (
                      <button
                        className="tournament-card"
                        key={t.id}
                        onClick={() =>
                          navigate({ kind: 'tournament', id: t.id })
                        }
                      >
                        <span className="eyebrow">
                          {tournamentDateLabel(t) || 'TOURNAMENT'}
                        </span>
                        <h3>{t.name}</h3>
                        <div className="card-bottom">
                          <span>
                            {
                              libraryMatches.filter(
                                (m) => m.tournamentId === t.id,
                              ).length
                            }{' '}
                            games
                          </span>
                          <span aria-hidden="true">↗</span>
                        </div>
                      </button>
                    ))}
                </div>
              </details>
              <div className="backup-row">
                <label className="file-button">
                  Import backup
                  <input
                    type="file"
                    accept=".json,application/json"
                    disabled={busy}
                    onChange={async (e) => {
                      const input = e.currentTarget;
                      await importFile(input.files?.[0]);
                      input.value = '';
                    }}
                  />
                </label>
                <span>
                  Sign in for cloud backup. Exports keep an extra copy.
                </span>
              </div>
              <details className="help">
                <summary>Install & use offline</summary>
                <p>
                  On iPhone, open in Safari, tap Share, then Add to Home Screen.
                  On Android, use your browser’s Install app option. Wait for
                  “Offline ready” before leaving your connection.
                </p>
                <p>
                  Sign in with the same Google account to access your library on
                  other devices. Clearing browser storage removes local records,
                  including changes that have not synced. Check that cloud
                  backup has finished, or export an extra copy. Timestamps use
                  your device’s clock; check it before recording.
                </p>
              </details>
            </>
          )}
          {page.kind === 'tournament' && tournament && (
            <>
              <button
                className="back"
                onClick={() => navigate({ kind: 'home' })}
              >
                ← All tournaments
              </button>
              <div className="intro">
                <span className="eyebrow">
                  {tournamentDateLabel(tournament) || 'TOURNAMENT'}
                  {tournament.location && ` · ${tournament.location}`}
                </span>
                <h1>{tournament.name}</h1>
                <p>
                  {tournament.defaultTeamName
                    ? `Following ${tournament.defaultTeamName}`
                    : 'One tournament. Every match in one place.'}
                </p>
              </div>
              <div className="toolbar">
                <button
                  onClick={() => setModal({ kind: 'tournament', tournament })}
                >
                  Edit details
                </button>
                <button onClick={() => exportTournament(tournament)}>
                  Export tournament JSON
                </button>
              </div>
              <div className="section-heading">
                <h2>Matches</h2>
                <button
                  className="primary"
                  onClick={() =>
                    setModal({ kind: 'newMatch', tournamentId: tournament.id })
                  }
                >
                  + New match
                </button>
              </div>
              <div className="match-list">
                {libraryMatches
                  .filter((m) => m.tournamentId === tournament.id)
                  .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                  .map(matchCard)}
              </div>
              {!libraryMatches.some(
                (m) => m.tournamentId === tournament.id,
              ) && (
                <div className="empty">
                  <h3>Ready for the first whistle.</h3>
                  <p>Add a match, then start Set 1 when play begins.</p>
                </div>
              )}
              <details className="danger-zone">
                <summary>Tournament management</summary>
                <p>
                  Deleting a tournament also deletes all its matches and events.
                </p>
                <button
                  className="danger"
                  onClick={() => setModal({ kind: 'delete', tournament })}
                >
                  Delete tournament
                </button>
              </details>
            </>
          )}
          {page.kind === 'match' && match && (
            <>
              <button
                className="back"
                onClick={() =>
                  navigate(
                    tournament
                      ? { kind: 'tournament', id: tournament.id }
                      : { kind: 'home' },
                  )
                }
              >
                ←{' '}
                {scoring
                  ? 'Save & leave scoring'
                  : tournament?.name || 'All games'}
              </button>
              <div className="match-heading">
                <span className="eyebrow">
                  {tournament?.name ?? 'One-off game'}
                </span>
                <h1>
                  {match.homeTeam} <span className="muted">vs</span>{' '}
                  {match.awayTeam}
                </h1>
                <div className="set-bar">
                  <span className="badge">
                    {scoring
                      ? periodLabel(
                          sportOf(match),
                          currentSet!.setNumber,
                        ).toUpperCase()
                      : match.status === 'completed'
                        ? 'MATCH COMPLETE'
                        : sportOf(match) === 'football'
                          ? sets.length === 2
                            ? 'HALFTIME'
                            : 'BETWEEN QUARTERS'
                          : 'BETWEEN SETS'}
                  </span>
                  <span>
                    {busy ? 'Saving…' : '✓ Saved on device'}
                    {sportOf(match) === 'volleyball' && (
                      <>
                        {' '}
                        · Sets {result!.home}–{result!.away}
                      </>
                    )}
                  </span>
                </div>
              </div>
              <GameSyncControls
                data={data}
                matchId={match.id}
                online={online}
                busy={busy}
                onTakeOver={() => void takeOverScoring()}
              />
              <fieldset
                className="scorer-controls"
                disabled={!canScoreGame(data, match.id)}
                aria-label="Scoring controls"
              >
                {match.status === 'completed' && (
                  <Recap
                    path={
                      data.teamSync.ownerUid
                        ? `recaps/${data.teamSync.ownerUid}/${match.id}`
                        : undefined
                    }
                    scoreKey={JSON.stringify([
                      match.homeTeam,
                      match.awayTeam,
                      sets.map((s) => {
                        const score = setScore(data, s.id);
                        return [s.setNumber, score.homeScore, score.awayScore];
                      }),
                    ])}
                  />
                )}
                {sportOf(match) === 'football' ? (
                  <FootballScorer
                    data={data}
                    match={match}
                    current={currentSet}
                    periods={sets}
                    busy={busy}
                    onScore={(action, type) => {
                      if (currentSet) {
                        const at = Date.now();
                        void commit((d) =>
                          scoreAction(
                            d,
                            match.id,
                            currentSet.id,
                            action,
                            at,
                            type,
                          ),
                        );
                      }
                    }}
                    onUndo={() => addPoint('UNDO')}
                    onStart={() => {
                      const at = Date.now();
                      void commit((d) => startSet(d, match.id, at));
                    }}
                    onEnd={() =>
                      currentSet &&
                      setModal({
                        kind: 'endSet',
                        matchId: match.id,
                        setId: currentSet.id,
                      })
                    }
                    onComplete={() =>
                      setModal({ kind: 'complete', matchId: match.id })
                    }
                  />
                ) : scoring ? (
                  <>
                    <div className="score-grid">
                      <button
                        disabled={busy}
                        className={`score-button home ${flash === 'HOME_POINT' ? 'flash' : ''}`}
                        style={teamButtonStyle(match.homeColor ?? HOME_COLOR)}
                        onClick={() => addPoint('HOME_POINT')}
                        aria-label={`Add point for ${match.homeTeam}`}
                      >
                        <span className="team-side">HOME</span>
                        {match.home?.logo && (
                          <img
                            className="team-logo"
                            src={match.home.logo}
                            alt=""
                          />
                        )}
                        <span className="team-name">{match.homeTeam}</span>
                        <span className="score">{score.homeScore}</span>
                        <span className="point-label">+ POINT</span>
                      </button>
                      <button
                        disabled={busy}
                        className={`score-button away ${flash === 'AWAY_POINT' ? 'flash' : ''}`}
                        style={teamButtonStyle(match.awayColor ?? AWAY_COLOR)}
                        onClick={() => addPoint('AWAY_POINT')}
                        aria-label={`Add point for ${match.awayTeam}`}
                      >
                        <span className="team-side">AWAY</span>
                        {match.away?.logo && (
                          <img
                            className="team-logo"
                            src={match.away.logo}
                            alt=""
                          />
                        )}
                        <span className="team-name">{match.awayTeam}</span>
                        <span className="score">{score.awayScore}</span>
                        <span className="point-label">+ POINT</span>
                      </button>
                    </div>
                    <p className="sr-only" aria-live="polite">
                      {match.homeTeam} {score.homeScore}, {match.awayTeam}{' '}
                      {score.awayScore}
                    </p>
                    <div className="scoring-actions">
                      <button
                        className="undo"
                        onClick={() => addPoint('UNDO')}
                        disabled={
                          busy ||
                          !activePoints(
                            data.events.filter(
                              (e) => e.setId === currentSet!.id,
                            ),
                          ).length
                        }
                      >
                        ↶ Undo last point
                      </button>
                      <button
                        onClick={() =>
                          setModal({
                            kind: 'endSet',
                            matchId: match.id,
                            setId: currentSet!.id,
                          })
                        }
                        disabled={busy}
                      >
                        End set
                      </button>
                    </div>
                  </>
                ) : match.status !== 'completed' ? (
                  <div className="between">
                    <h2>
                      {sets.length ? 'Take a breather.' : 'Ready when you are.'}
                    </h2>
                    <p>
                      {sets.length
                        ? 'The last set is saved. Start the next one or wrap up the match.'
                        : 'Start the first set at the whistle. Every point gets an exact timestamp.'}
                    </p>
                    <div className="toolbar">
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={() => {
                          const at = Date.now();
                          void commit((d) => startSet(d, match.id, at));
                        }}
                      >
                        Start Set {sets.length + 1}
                      </button>
                      {sets.length > 0 && (
                        <button
                          disabled={busy}
                          onClick={() =>
                            setModal({ kind: 'complete', matchId: match.id })
                          }
                        >
                          Complete match
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <section className="final-score">
                    <span className="eyebrow">FINAL · SETS WON</span>
                    <div>
                      {result!.home} <span>–</span> {result!.away}
                    </div>
                    {result!.tied > 0 && <p>{result!.tied} tied set(s)</p>}
                  </section>
                )}
                {sportOf(match) === 'volleyball' &&
                  match.status !== 'completed' && (
                    <div className="sync-row">
                      <button
                        onClick={flashSync}
                        disabled={busy || !!syncFlash || !currentSet}
                      >
                        ⊙ Video sync marker
                      </button>
                      <small>
                        {currentSet
                          ? 'Record this set, face the camera, then tap for the black–white–black flash.'
                          : 'Start the next set before recording a sync marker.'}
                      </small>
                    </div>
                  )}
              </fieldset>
              {(match.status !== 'completed' || match.recapContext) && (
                <details className="game-context">
                  <summary>
                    Game context
                    {match.status !== 'completed' ? ' (optional)' : ''}
                  </summary>
                  <label htmlFor={`game-context-${match.id}`}>
                    Context for the AI recap
                  </label>
                  <textarea
                    id={`game-context-${match.id}`}
                    rows={3}
                    maxLength={MAX_GAME_CONTEXT_LENGTH}
                    placeholder="Last game of the season, first game for this Roots team…"
                    value={
                      contextDrafts.current.get(match.id) ??
                      match.recapContext ??
                      ''
                    }
                    readOnly={
                      match.status === 'completed' ||
                      !canScoreGame(data, match.id)
                    }
                    onChange={(e) =>
                      editGameContext(match.id, e.currentTarget.value)
                    }
                  />
                  <small>
                    {match.status === 'completed'
                      ? 'Saved with the completed game.'
                      : !canScoreGame(data, match.id)
                        ? 'Only the active scorekeeper can edit these notes.'
                        : contextDrafts.current.has(match.id)
                          ? 'Saving game context…'
                          : 'Saved automatically. You can edit until you complete the match.'}{' '}
                    These notes help shape the AI recap and may appear in the
                    shared recap.
                  </small>
                </details>
              )}
              {sets.length > 0 && (
                <section className="set-history">
                  <h2>
                    {sportOf(match) === 'football'
                      ? 'Quarter scores'
                      : 'Set history'}
                  </h2>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>
                            {sportOf(match) === 'football' ? 'Quarter' : 'Set'}
                          </th>
                          <th>{match.homeTeam}</th>
                          <th>{match.awayTeam}</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sets.map((s) => {
                          const v = setScore(data, s.id);
                          return (
                            <tr key={s.id}>
                              <th>
                                {sportOf(match) === 'football'
                                  ? periodLabel('football', s.setNumber)
                                  : s.setNumber}
                              </th>
                              <td>{v.homeScore}</td>
                              <td>{v.awayScore}</td>
                              <td>{s.completedAt ? 'Final' : 'Live'}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
              {startedAt && (
                <p className="match-times">
                  Started {dateLabel(startedAt)} · {timeLabel(startedAt)}
                  {match.completedAt && (
                    <>
                      {' '}
                      <br />
                      Ended {dateLabel(match.completedAt)} ·{' '}
                      {timeLabel(match.completedAt)}
                    </>
                  )}
                </p>
              )}
              <div className="toolbar">
                <button onClick={() => setShowEvents(!showEvents)}>
                  {showEvents ? 'Hide' : 'View'} events
                </button>
                <button
                  onClick={() =>
                    download(
                      matchCsv(data, match.id),
                      `${match.homeTeam}-vs-${match.awayTeam}.csv`,
                      'text/csv;charset=utf-8',
                    )
                  }
                >
                  Export match CSV
                </button>
              </div>
              {!tournament && (
                <div className="toolbar">
                  <button
                    onClick={() =>
                      download(
                        JSON.stringify(gameBackup(data, match.id), null, 2),
                        `${match.homeTeam}-vs-${match.awayTeam}.json`,
                        'application/json',
                      )
                    }
                  >
                    Export game backup
                  </button>
                </div>
              )}
              {showEvents && (
                <section>
                  <h2>Event history</h2>
                  <p className="muted">
                    Original actions are retained, including corrections. Times
                    shown in your current time zone.
                  </p>
                  <ol className="event-list">
                    {orderedEvents(
                      data.events.filter((e) => e.matchId === match.id),
                    ).map((e) => (
                      <li key={e.id}>
                        <time dateTime={e.timestamp}>
                          {dateLabel(e.timestamp)} · {timeLabel(e.timestamp)}
                        </time>
                        <span>
                          {e.scoringType
                            ? `${e.action === 'HOME_POINT' ? 'Home' : 'Away'} ${footballScores[e.scoringType].label} +${footballScores[e.scoringType].points}`
                            : e.action
                                .replaceAll('_', ' ')
                                .toLowerCase()
                                .replace(
                                  'set ',
                                  sportOf(match) === 'football'
                                    ? 'quarter '
                                    : 'set ',
                                )}
                          {e.syncNumber ? ` · Sync ${e.syncNumber}` : ''}
                          {e.setNumber
                            ? ` · ${periodLabel(sportOf(match), e.setNumber)}`
                            : ''}
                        </span>
                        <strong>
                          {e.homeScore}–{e.awayScore}
                        </strong>
                      </li>
                    ))}
                  </ol>
                </section>
              )}
              <LiveControls
                key={match.id}
                match={match}
                broadcast={data.broadcasts.find((b) => b.id === match.id)}
                busy={busy || !canScoreGame(data, match.id)}
                viewOnly={!canScoreGame(data, match.id)}
                online={online}
                onStart={(ownerUid) => {
                  void commit((d) => {
                    if (!d.matches.some((m) => m.id === match.id))
                      throw new Error('Match no longer exists.');
                    const existing = d.broadcasts.find(
                      (b) => b.id === match.id,
                    );
                    if (existing) {
                      if (existing.ownerUid !== ownerUid)
                        throw new Error(
                          'This live link belongs to a different publishing identity.',
                        );
                      existing.enabled = true;
                    } else
                      d.broadcasts.push({
                        id: match.id,
                        publicId: id(),
                        ownerUid,
                        enabled: true,
                        revision: 0,
                        syncedRevision: 0,
                      });
                  });
                }}
                onStop={() => {
                  void commit((d) => {
                    const existing = d.broadcasts.find(
                      (b) => b.id === match.id,
                    );
                    if (existing) existing.enabled = false;
                  });
                }}
              />
              <details className="danger-zone">
                <summary>Match management</summary>
                <p>
                  Delete this match and its scoring history. Synced deletions
                  apply across your account’s devices.
                </p>
                <button
                  className="danger"
                  disabled={
                    busy || !!syncFlash || !canScoreGame(data, match.id)
                  }
                  onClick={() => {
                    setError('');
                    setModal({ kind: 'deleteMatch', match });
                  }}
                >
                  Delete match
                </button>
              </details>
            </>
          )}
          {page.kind !== 'home' && !(match || tournament) && (
            <div className="empty">
              <h2>This record is no longer available.</h2>
              <button onClick={() => navigate({ kind: 'home' })}>
                Back to home
              </button>
            </div>
          )}
        </main>
      )}
      <section className="app-updates" aria-label="App updates">
        {updates.message && <p role="status">{updates.message}</p>}
        {updates.available && (
          <>
            <button
              className="primary"
              disabled={
                !ready ||
                scoring ||
                busy ||
                logoLoading ||
                !!modal ||
                !!syncFlash ||
                updates.applying
              }
              onClick={() => {
                if (!saving.current && !scoring) void applyUpdate();
              }}
            >
              Update & reload
            </button>
            {scoring && (
              <small>
                Use “Save & leave scoring” before loading the update.
              </small>
            )}
          </>
        )}
        <button
          disabled={updates.checking || updates.applying}
          onClick={() => void checkForUpdates()}
        >
          {updates.checking ? 'Checking…' : 'Check for updates'}
        </button>
      </section>
      <footer>
        <span>SCOREKEEPER</span>
        <span className="build-version" title={`Built ${__BUILD_TIME__}`}>
          v{__APP_VERSION__} · {__BUILD_REVISION__}
        </span>
      </footer>
      <dialog
        ref={syncDialog}
        className={`sync-flash sync-${syncFlash?.phase ?? 'info'}`}
        aria-label="Video synchronization marker"
        onCancel={(e) => {
          if (!syncFlash?.saved || syncFlash.phase !== 'info')
            e.preventDefault();
          else setSyncFlash(undefined);
        }}
      >
        {syncFlash?.phase === 'info' && (
          <div className="sync-card">
            <p className="sync-title">SYNC {syncFlash.number}</p>
            <p className="sync-set">SET {syncFlash.setNumber}</p>
            <h2>
              {syncFlash.home}
              <span>vs</span>
              {syncFlash.away}
            </h2>
            <time dateTime={syncFlash.timestamp}>{syncFlash.timestamp}</time>
            <p>{syncFlash.saved ? 'Marker saved' : 'Saving marker…'}</p>
            <button
              disabled={!syncFlash.saved}
              onClick={() => setSyncFlash(undefined)}
            >
              Back to match
            </button>
          </div>
        )}
      </dialog>
      <dialog
        ref={dialog}
        onCancel={(e) => {
          if (busy || logoLoading) e.preventDefault();
          else setModal(undefined);
        }}
        onClose={() => {
          if (!busy && !logoLoading) setModal(undefined);
        }}
      >
        {modal && (
          <form onSubmit={submit}>
            <div className="dialog-heading">
              <h2>
                {modal.kind === 'tournament'
                  ? modal.tournament
                    ? 'Edit tournament'
                    : 'New tournament'
                  : modal.kind === 'newMatch'
                    ? modal.tournamentId
                      ? 'New match'
                      : 'New game'
                    : modal.kind === 'endSet'
                      ? `End ${periodLabel(sportOf(data.matches.find((m) => m.id === modal.matchId)), data.sets.find((s) => s.id === modal.setId)?.setNumber ?? 0)}?`
                      : modal.kind === 'complete'
                        ? 'Complete this match?'
                        : modal.kind === 'deleteMatch'
                          ? 'Delete this match?'
                          : 'Delete tournament?'}
              </h2>
            </div>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {modal.kind === 'tournament' && (
              <>
                <label>
                  Tournament name
                  <input
                    name="name"
                    required
                    maxLength={120}
                    autoFocus
                    defaultValue={modal.tournament?.name}
                    placeholder="Grizzly Classic"
                  />
                </label>
                <TournamentDates tournament={modal.tournament} />
                <label>
                  Location
                  <input
                    name="location"
                    maxLength={160}
                    defaultValue={modal.tournament?.location}
                    placeholder="Optional"
                  />
                </label>
                <label>
                  Default saved team
                  <select
                    name="defaultTeamId"
                    defaultValue={modal.tournament?.defaultTeamId ?? ''}
                  >
                    <option value="">None</option>
                    {libraryTeams.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Default team name
                  <input
                    name="defaultTeamName"
                    maxLength={100}
                    defaultValue={modal.tournament?.defaultTeamName}
                    placeholder="Vandegrift"
                  />
                </label>
                <label>
                  Team short name
                  <input
                    name="defaultTeamShortName"
                    maxLength={20}
                    defaultValue={modal.tournament?.defaultTeamShortName}
                    placeholder="VHS (optional)"
                  />
                </label>
              </>
            )}
            {modal.kind === 'newMatch' && (
              <>
                <MatchSetup
                  initialSport={
                    sportFilter === 'football' ? 'football' : 'volleyball'
                  }
                  teams={libraryTeams}
                  defaultTeamId={
                    data.tournaments.find((t) => t.id === modal.tournamentId)
                      ?.defaultTeamId
                  }
                  defaultTeamName={
                    data.tournaments.find((t) => t.id === modal.tournamentId)
                      ?.defaultTeamName
                  }
                  onLoading={setLogoLoading}
                />
                <label htmlFor="new-game-context">
                  Game context (optional)
                </label>
                <textarea
                  id="new-game-context"
                  name="recapContext"
                  rows={3}
                  maxLength={MAX_GAME_CONTEXT_LENGTH}
                  placeholder="Last game of the season, first game for this Roots team…"
                />
                <small>
                  Help the AI tell the story. You can edit these notes until you
                  complete the match; they may appear in the shared recap.
                </small>
              </>
            )}
            {modal.kind === 'endSet' &&
              (() => {
                const m = data.matches.find((m) => m.id === modal.matchId)!;
                if (!m) return <p>This match has been deleted.</p>;
                const s = setScore(data, modal.setId);
                return (
                  <div className="confirm-scores">
                    <p>
                      {m.homeTeam}
                      <strong>{s.homeScore}</strong>
                    </p>
                    <p>
                      {m.awayTeam}
                      <strong>{s.awayScore}</strong>
                    </p>
                    <small>
                      Once ended, this{' '}
                      {sportOf(m) === 'football' ? 'quarter' : 'set'} is
                      read-only.
                    </small>
                  </div>
                );
              })()}
            {modal.kind === 'complete' && (
              <p>
                All scores and events will be saved. Completed matches are
                read-only.
              </p>
            )}
            {modal.kind === 'deleteMatch' && (
              <>
                <p>
                  <strong>
                    {modal.match.homeTeam} vs {modal.match.awayTeam}
                  </strong>
                </p>
                <p>
                  {dateLabel(modal.match.createdAt)} ·{' '}
                  {modal.match.status === 'completed'
                    ? 'Completed'
                    : modal.match.status === 'in_progress'
                      ? 'In progress'
                      : 'Not started'}
                </p>
                <p>
                  This permanently deletes the match, all its scores, periods,
                  undo history, and sync markers. This cannot be undone.
                </p>
                <p>
                  Saved teams
                  {modal.match.tournamentId ? ', the tournament,' : ''} and
                  other matches will be kept.
                </p>
                {data.broadcasts.some(
                  (b) => b.id === modal.match.id && b.enabled,
                ) && (
                  <p>
                    The live link will stop showing scores when this device
                    connects.
                  </p>
                )}
              </>
            )}
            {modal.kind === 'delete' && (
              <>
                <p>
                  This permanently deletes{' '}
                  <strong>{modal.tournament.name}</strong> and all its matches
                  and events across synced devices. Export a backup first if you
                  need a copy.
                </p>
                <label>
                  Type the tournament name to confirm
                  <input
                    name="confirm"
                    required
                    autoComplete="off"
                    onChange={(e) =>
                      e.currentTarget.setCustomValidity(
                        e.currentTarget.value.trim() === modal.tournament.name
                          ? ''
                          : 'Enter the exact tournament name.',
                      )
                    }
                  />
                </label>
              </>
            )}
            <div className="dialog-actions">
              <button
                type="button"
                disabled={busy || logoLoading}
                autoFocus={modal.kind === 'deleteMatch'}
                onClick={() => {
                  setModal(undefined);
                  setError('');
                }}
              >
                Cancel
              </button>
              {modal.kind === 'endSet' || modal.kind === 'complete' ? (
                <button
                  type="button"
                  className="primary"
                  disabled={busy || logoLoading}
                  onClick={() => {
                    const at = Date.now();
                    void commit(
                      (d) =>
                        modal.kind === 'endSet'
                          ? endSet(d, modal.matchId, modal.setId, at)
                          : completeMatch(d, modal.matchId, at),
                      () => setModal(undefined),
                    );
                  }}
                >
                  {modal.kind === 'endSet'
                    ? sportOf(
                        data.matches.find((m) => m.id === modal.matchId),
                      ) === 'football'
                      ? 'End quarter'
                      : 'End set'
                    : 'Complete match'}
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={busy || logoLoading}
                  className={
                    modal.kind === 'delete' || modal.kind === 'deleteMatch'
                      ? 'danger'
                      : 'primary'
                  }
                >
                  {busy
                    ? 'Saving…'
                    : modal.kind === 'delete' || modal.kind === 'deleteMatch'
                      ? 'Delete permanently'
                      : modal.kind === 'newMatch'
                        ? modal.tournamentId
                          ? 'Create match'
                          : 'Create game'
                        : 'Save tournament'}
                </button>
              )}
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
}
