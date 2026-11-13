import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, LogOut, RotateCcw, Send } from 'lucide-react';
import { submissionSchema } from '../../supabase/functions/_shared/card-schema.ts';
import type { GuestDraft } from '../../supabase/functions/_shared/card-schema.ts';
import { playerNameSchema, roomCodeSchema } from '../../supabase/functions/_shared/room-schema.ts';
import type { PlayerRoom as Membership } from '../../supabase/functions/_shared/room-schema.ts';
import { actions, families, familyName } from '../game/types.ts';
import { randomId } from '../lib/random.ts';
import { forgetPlayerToken, getOrCreatePlayerToken, readPlayerToken } from '../lib/roomStorage.ts';
import {
  guestPlayerState, guestRoomStatus, guestRoomsConfigured, joinGuestRoom, leaveGuestRoom, RoomRequestError, submitGuestCard,
} from '../lib/supabase.ts';
import { useRoomPolling } from './useRoomPolling.ts';

const initialDraft: GuestDraft = { family: 'personal', action: 'perform', title: '', description: '' };

export function PlayerRoom({ code }: { code: string }) {
  const [open, setOpen] = useState<boolean | null>(null);
  const [membership, setMembership] = useState<Membership | null>(null);
  const [name, setName] = useState('');
  const [draft, setDraft] = useState(initialDraft);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const token = useRef(readPlayerToken(code));
  const requestId = useRef(randomId());
  const request = useRef<symbol | null>(null);
  const mutation = useRef(false);

  useEffect(() => {
    function connectionChanged() { setOnline(navigator.onLine); }
    window.addEventListener('online', connectionChanged);
    window.addEventListener('offline', connectionChanged);
    return () => {
      window.removeEventListener('online', connectionChanged);
      window.removeEventListener('offline', connectionChanged);
    };
  }, []);

  const handleError = useCallback((cause: unknown) => {
    if (cause instanceof RoomRequestError && cause.status === 404) {
      setMembership(null);
      setOpen(false);
      forgetPlayerToken(code);
      token.current = null;
      setNotice('');
      setError('');
    } else if (cause instanceof RoomRequestError && cause.status === 401) {
      setMembership(null);
      setOpen(true);
      setError('Join the room to continue.');
    } else {
      setError(cause instanceof Error ? cause.message : 'The room request failed.');
    }
  }, [code]);

  const refresh = useCallback(async () => {
    if (request.current || mutation.current || !navigator.onLine) return;
    const pending = Symbol();
    request.current = pending;
    try {
      if (!guestRoomsConfigured || !roomCodeSchema.safeParse(code).success) {
        setOpen(false);
        return;
      }
      const key = token.current;
      if (key) {
        const result = await guestPlayerState(code, key).catch(cause => {
          if (cause instanceof RoomRequestError && cause.status === 401) return null;
          throw cause;
        });
        if (request.current !== pending) return;
        setMembership(result);
        setOpen(true);
      } else {
        const status = await guestRoomStatus(code);
        if (request.current !== pending) return;
        setOpen(status.open);
      }
      setError('');
    } catch (cause) {
      if (request.current === pending) handleError(cause);
    } finally {
      if (request.current === pending) request.current = null;
    }
  }, [code, handleError]);

  useEffect(() => {
    void refresh();
    return () => { request.current = null; };
  }, [online, refresh]);
  useRoomPolling(refresh, open === true && membership !== null, 12_000);

  async function action(work: () => Promise<void>) {
    if (mutation.current) return;
    mutation.current = true;
    request.current = null;
    setBusy(true);
    setError('');
    setNotice('');
    try { await work(); }
    catch (cause) { handleError(cause); }
    finally { mutation.current = false; setBusy(false); }
  }

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const valid = playerNameSchema.safeParse(name);
    if (!valid.success) { setError('Choose a nickname up to 24 characters.'); return; }
    await action(async () => {
      const key = token.current ?? getOrCreatePlayerToken(code);
      token.current = key;
      setMembership(await joinGuestRoom(code, valid.data, key));
    });
  }

  function editDraft(patch: Partial<GuestDraft>) {
    requestId.current = randomId();
    setDraft(previous => ({ ...previous, ...patch }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trap = String(new FormData(event.currentTarget).get('website') ?? '');
    const valid = submissionSchema.safeParse({
      ...draft, title: draft.title.trim() || `Prompt from ${membership?.player.name ?? 'a player'}`,
    });
    if (!valid.success) { setError('Write a prompt up to 260 characters.'); return; }
    const key = token.current;
    if (!key) return;
    await action(async () => {
      const { prompt } = await submitGuestCard(code, valid.data, trap, requestId.current, key);
      setMembership(current => current && {
        ...current, prompts: [prompt, ...current.prompts.filter(item => item.id !== prompt.id)],
      });
      setDraft(initialDraft);
      requestId.current = randomId();
      setNotice('Prompt sent to the host.');
    });
  }

  const title = membership ? 'You’re in' : open === false ? 'Room unavailable' : 'Join Cup Court';
  return (
    <main className="guest-page">
      <div className="guest-card">
        <a href="/" className="brand-word">UNFILTERED <span>·</span> CUP COURT</a>
        <h1>{title}</h1>
        {!online && open !== false && <p className="panel-copy" role="status">You’re offline. Reconnect to use the room.</p>}
        {membership ? <>
          <div className="player-name">{membership.player.name}</div>
          <p className="panel-copy">Play along with the host’s phone. Send a prompt for the deck whenever you have one.</p>
          <form className="form-stack" aria-label="Send a prompt" onSubmit={event => void submit(event)}>
            <fieldset disabled={busy || !online} className="prompt-fields">
              <label>Prompt<textarea required maxLength={260} rows={3} value={draft.description}
                onChange={event => editDraft({ description: event.target.value })} placeholder="What should the players do?" /></label>
              <details className="prompt-options">
                <summary>Card options</summary>
                <label>Title (optional)<input minLength={2} maxLength={64} value={draft.title}
                  onChange={event => editDraft({ title: event.target.value })} placeholder="The Worst Lawyer" /></label>
                <div className="option-grid">
                  <label>Family<select value={draft.family} onChange={event => editDraft({ family: event.target.value as GuestDraft['family'] })}>
                    {families.map(family => <option key={family} value={family}>{familyName(family)}</option>)}
                  </select></label>
                  <label>Action<select value={draft.action} onChange={event => editDraft({ action: event.target.value as GuestDraft['action'] })}>
                    {actions.filter(action => action !== 'record').map(action => <option key={action} value={action}>{action[0].toUpperCase() + action.slice(1)}</option>)}
                  </select></label>
                </div>
              </details>
              <label className="honeypot" aria-hidden="true">Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
              <button className="primary-button" type="submit" disabled={busy || !online}><Send size={17} /> Send prompt</button>
            </fieldset>
          </form>
          {membership.prompts.length > 0 && <section className="room-section player-prompts">
            <h2>Your prompts</h2>
            <ul className="room-roster">{membership.prompts.map(prompt => (
              <li key={prompt.id}><span>{prompt.draft.title}</span><small>{prompt.status}</small></li>
            ))}</ul>
          </section>}
          <button className="text-button leave-room" disabled={busy || !online} onClick={() => void action(async () => {
            if (!token.current) return;
            await leaveGuestRoom(code, token.current);
            setMembership(null);
            setName('');
            setNotice('You left the room.');
          })}><LogOut size={16} /> Leave room</button>
        </> : open === true ? <>
          <p className="panel-copy">Join on this phone to send prompts to the host.</p>
          <form className="form-stack" onSubmit={event => void join(event)}>
            <label>Nickname (optional)<input value={name} maxLength={24} autoComplete="off" onChange={event => setName(event.target.value)} placeholder="Get a player name automatically" /></label>
            <button className="primary-button" type="submit" disabled={busy || !online}>
              {busy ? 'Joining…' : 'Join room'} <ArrowRight size={18} />
            </button>
          </form>
        </> : open === false ? <p className="panel-copy">{guestRoomsConfigured ? 'This invite is closed, expired, or incorrect. Ask the host for a current link.' : 'Room invites are unavailable on this deployment.'}</p>
          : error ? <button className="secondary-button" disabled={!online} onClick={() => void refresh()}><RotateCcw size={17} /> Retry connection</button>
            : online && <p className="panel-copy" role="status">Checking the invite…</p>}
        {notice && <p className="panel-copy room-notice" role="status">{notice}</p>}
        {error && <p className="error-text" role="alert">{error}</p>}
      </div>
    </main>
  );
}
