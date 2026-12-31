import { useEffect, useState } from 'react';
import { request } from './settings-api';
import { usePanel, wake } from './store';

type CloudState = {
  status: 'signed_in' | 'signed_out' | 'expired'; address: string;
  member: { name: string; email: string } | null; signing?: { url?: string; error?: string };
};

// Signs this computer in to Oner Cloud through the browser, the same sign-in as `oner login`.
export function Cloud({forChats = false}: {forChats?: boolean}) {
  const [state, setState] = useState<CloudState>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const account = usePanel(state => state.data?.account), amp = usePanel(state => state.data?.amp);
  const waiting = Boolean(state?.signing && !state.signing.error);
  async function act(body?: { action: 'login' | 'logout' }) {
    setBusy(true);
    try { setState(await request<CloudState>('cloud', body)); setFailure(''); }
    catch (error) { setFailure((error as Error).message); }
    finally { setBusy(false); }
  }
  useEffect(() => { act(); }, []);
  // The rest of the page, the profile above all, belongs to the account that is signed in by now.
  useEffect(() => { if (state && !waiting) void wake(); }, [state?.status, waiting]);
  useEffect(() => {
    if (!waiting || busy) return;
    const timer = setTimeout(() => void act(), 1000);
    return () => clearTimeout(timer);
  }, [waiting, busy]);
  const signIn = <button className="primary" id="cloud-sign-in" disabled={busy || waiting} onClick={() => act({ action: 'login' })}>
    {waiting ? 'Waiting for the browser…' : 'Sign in'}</button>;
  const link = waiting && state?.signing?.url && <a href={state.signing.url} target="_blank" rel="noopener">Open the sign-in page</a>;
  const error = (failure || state?.signing?.error) && <p id="cloud-error" role="alert">{failure || state!.signing!.error}</p>;
  if (forChats) return <>
    <h1>Sign in again to use Chats</h1>
    <p>Your projects will stay open.</p>
    {signIn}{link}{error}
  </>;
  return <>
    <h2>Oner Cloud</h2>
    {(state || !failure) && <p id="cloud-status" role={state?.status === 'expired' ? 'alert' : 'status'}>
      {!state ? 'Reading sign-in…' : state.status === 'signed_in' ? <>Signed in as {account?.name ?? state.member?.name}<small>{state.member?.email}</small></> :
        state.status === 'expired' ? 'Your session expired. Sign in again to see team projects.' :
        'Not signed in. Projects show what is on this computer.'}
    </p>}
    {state && <div className="actions">
      {state.status === 'signed_in' ? <button className="o-chip" id="cloud-sign-out" disabled={busy} onClick={() => act({ action: 'logout' })}>Sign out</button> : signIn}
      {state.status === 'signed_in' ? <a href={state.address + '/account'} target="_blank" rel="noopener">Manage sign-ins</a> : link}
      {state.status === 'signed_in' && amp === null && <a href={state.address + '/account#amp'} target="_blank" rel="noopener">Connect Amp</a>}
    </div>}
    {error}
  </>;
}
