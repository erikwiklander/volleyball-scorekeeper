import { useState } from 'react';
import type { User } from 'firebase/auth';

export function teamApiUrl() {
  return new URL(
    '/api/v1/',
    import.meta.env.VITE_TEAM_API_URL ||
      import.meta.env.VITE_LIVE_BASE_URL ||
      document.baseURI,
  ).href;
}

export default function TeamApiAccess({
  user,
  online,
}: {
  user: User;
  online: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState('');
  const [active, setActive] = useState<boolean>();
  const [expiresAt, setExpiresAt] = useState<number>();
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  async function request(method: 'GET' | 'POST' | 'DELETE') {
    setBusy(true);
    setError('');
    if (method !== 'GET') setToken('');
    try {
      const response = await fetch(new URL('team-access', teamApiUrl()), {
        method,
        headers: { Authorization: `Bearer ${await user.getIdToken()}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 204) {
        setActive(false);
        setToken('');
        setExpiresAt(undefined);
        return;
      }
      if (!response.headers.get('Content-Type')?.includes('application/json'))
        throw new Error('Team API is unavailable. Check its deployment.');
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'API request failed.');
      setActive(method === 'POST' || data.active);
      setExpiresAt(data.expiresAt ?? undefined);
      if (method === 'POST') {
        setToken(data.token);
        setCopied(false);
      }
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : 'Could not reach the team API.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open && active === undefined && !busy)
          void request('GET');
        if (!event.currentTarget.open) setToken('');
      }}
    >
      <summary>Team API access</summary>
      <p>
        Connect Codex to read, create, and edit your saved teams. Tokens expire
        after 30 days. Existing games keep their saved appearance.
      </p>
      <label>
        API base URL
        <input readOnly value={teamApiUrl()} />
      </label>
      {active !== undefined && (
        <p role="status">
          {active
            ? `Token active${expiresAt ? ` until ${new Date(expiresAt).toLocaleString()}` : ''}.`
            : 'No active token.'}
        </p>
      )}
      <div className="toolbar">
        <button
          disabled={busy || !online || active === undefined}
          onClick={() => void request('POST')}
        >
          {active ? 'Replace API token' : 'Generate API token'}
        </button>
        <button
          disabled={busy || !online || !active}
          onClick={() => void request('DELETE')}
        >
          Revoke API token
        </button>
        {error && (
          <button
            disabled={busy || !online}
            onClick={() => void request('GET')}
          >
            Retry API connection
          </button>
        )}
      </div>
      <p>
        Replacing a token immediately revokes the previous one. Keep tokens
        private and out of chat and source control.
      </p>
      {token && (
        <>
          <label>
            New API token
            <input type="password" readOnly value={token} autoComplete="off" />
          </label>
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(token);
                setCopied(true);
              } catch {
                setError('Could not copy the token. Try again.');
              }
            }}
          >
            {copied ? 'Copied token' : 'Copy token'}
          </button>
          <p>Copy it now; closing this section hides it.</p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
