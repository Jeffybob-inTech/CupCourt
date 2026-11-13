import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Link2, RotateCcw, UsersRound, X } from 'lucide-react';
import type { GuestRoom, RoomRoster } from '../../supabase/functions/_shared/room-schema.ts';
import { guestCard } from '../game/cardCreator.ts';
import type { CardDefinition } from '../game/types.ts';
import { readGuestRoom, saveGuestRoom } from '../lib/roomStorage.ts';
import { closeGuestRoom, createGuestRoom, guestRoomRoster, guestRoomsConfigured, moderateGuestCard, RoomRequestError } from '../lib/supabase.ts';
import { useRoomPolling } from './useRoomPolling.ts';

export function HostRoom({ sessionId, cards, onAdd, online }: {
  sessionId: string; cards: CardDefinition[]; onAdd: (cards: CardDefinition[]) => Promise<boolean>; online: boolean;
}) {
  const [room, setRoom] = useState(() => readGuestRoom(sessionId));
  const [roster, setRoster] = useState<RoomRoster | null>(null);
  const [qr, setQr] = useState('');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<symbol | null>(null);
  const mutation = useRef(false);
  const lifecycle = useRef(0);
  const onAddRef = useRef(onAdd);
  const cardsRef = useRef(cards);
  onAddRef.current = onAdd;
  cardsRef.current = cards;

  const link = room ? `${window.location.origin}/join/${room.code}` : '';
  const refresh = useCallback(async () => {
    if (!room || request.current || mutation.current || !navigator.onLine) return;
    const pending = Symbol();
    request.current = pending;
    try {
      const result = await guestRoomRoster(room);
      if (request.current !== pending) return;
      if (!result.open) {
        saveGuestRoom(sessionId, null);
        setRoom(null);
        setRoster(null);
        setFeedback('Room closed.');
        return;
      }
      setRoster(result);
      setError('');
      const available = Math.max(0, 120 - cardsRef.current.length);
      const missing = result.prompts.filter(item => item.status === 'approved'
        && !cardsRef.current.some(card => card.id === `guest-${item.id}`)).slice(0, available);
      if (missing.length) await onAddRef.current(missing.map(item => guestCard(item.draft, item.id)));
    } catch (cause) {
      if (request.current !== pending) return;
      if (cause instanceof RoomRequestError && (cause.status === 403 || cause.status === 404)) {
        saveGuestRoom(sessionId, null);
        setRoom(null);
        setRoster(null);
        setFeedback('This room is unavailable. Open a new invite to keep playing with guests.');
        return;
      }
      setError(cause instanceof Error ? cause.message : 'Could not refresh the room.');
    } finally {
      if (request.current === pending) request.current = null;
    }
  }, [room, sessionId]);

  useEffect(() => () => {
    request.current = null;
    lifecycle.current += 1;
  }, []);
  useRoomPolling(refresh, Boolean(room), 5_000);

  useEffect(() => {
    let current = true;
    setQr('');
    if (link) void import('qrcode')
      .then(({ default: qrCode }) => qrCode.toDataURL(link, { margin: 4, width: 480, color: { dark: '#170c20', light: '#ffffff' } }))
      .then(data => { if (current) setQr(data); }, () => { if (current) setFeedback('QR unavailable. Use the invite link below.'); });
    return () => { current = false; };
  }, [link]);

  async function action(work: () => Promise<void>) {
    if (mutation.current) return;
    mutation.current = true;
    request.current = null;
    const version = lifecycle.current;
    setBusy(true);
    setFeedback('');
    setError('');
    try { await work(); }
    catch (cause) {
      if (version === lifecycle.current) setError(cause instanceof Error ? cause.message : 'The room request failed.');
    } finally {
      mutation.current = false;
      if (version === lifecycle.current) setBusy(false);
    }
  }

  async function openRoom() {
    const version = lifecycle.current;
    const next = await createGuestRoom();
    if (version !== lifecycle.current) {
      await closeGuestRoom(next);
      return;
    }
    saveGuestRoom(sessionId, next);
    setRoster(null);
    setRoom(next);
  }

  async function review(id: string, status: 'approved' | 'rejected') {
    if (!room) return;
    const updated = await moderateGuestCard(room, id, status);
    setRoster(current => current && {
      ...current,
      prompts: current.prompts.map(item => item.id === updated.id ? { ...item, ...updated } : item),
    });
    if (status === 'approved' && !await onAdd([guestCard(updated.draft, updated.id)])) {
      setFeedback('Prompt approved. The deck will pick it up on refresh.');
    }
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(link);
      setFeedback('Invite link copied.');
    } catch {
      setFeedback('Select the invite link to copy it.');
    }
  }

  if (!guestRoomsConfigured) return <p className="panel-copy">Connect Supabase to this deployment to open room invites.</p>;

  const joined = roster?.players.length ?? 0;
  const connected = roster?.players.filter(player => player.connected).length ?? 0;
  return (
    <div className="form-stack">
      {!online && <p className="panel-copy" role="status">You’re offline. Reconnect to invite players or review prompts.</p>}
      {!room ? <>
        <p className="panel-copy">Share a QR code or link. Friends can join on their phones and send prompts for you to review.</p>
        <button className="primary-button" disabled={busy || !online} onClick={() => void action(openRoom)}>
          <Link2 size={19} /> {busy ? 'Opening room…' : 'Open room'}
        </button>
      </> : <>
        <section className="room-invite" aria-label="Room invite">
          {qr && <img src={qr} width={224} height={224} alt="QR code to join Cup Court" />}
          <a className="invite-url" href={link} target="_blank" rel="noreferrer">{link}</a>
          <button className="secondary-button" onClick={() => void copyInvite()}><Copy size={16} /> Copy invite link</button>
        </section>
        <section className="room-section">
          <div className="panel-heading">
            <h3><UsersRound size={17} /> {joined} {joined === 1 ? 'phone' : 'phones'} joined</h3>
            {joined > 0 && <span className="muted-tag">{connected} connected</span>}
          </div>
          {roster === null ? <p className="panel-copy">Checking for players…</p> : joined === 0
            ? <p className="panel-copy">Waiting for players to join.</p>
            : <ul className="room-roster">{roster.players.map(player => (
              <li key={player.id}><span>{player.name}</span><small>{player.connected ? 'Connected' : 'Away'}</small></li>
            ))}</ul>}
        </section>
        <section className="room-section">
          <div className="panel-heading"><h3>Player prompts</h3><button className="icon-button" aria-label="Refresh room" disabled={busy || !online} onClick={() => void refresh()}><RotateCcw size={18} /></button></div>
          {roster?.prompts.length === 0 && <p className="panel-copy">Prompts will appear here as players send them.</p>}
          {roster?.prompts.map(item => {
            const added = cards.some(card => card.id === `guest-${item.id}`);
            return <div className="review-item" key={item.id}>
              <div className="panel-heading"><strong>{item.draft.title}</strong><span className="muted-tag">{item.status === 'approved' && !added ? 'Waiting for deck' : item.status}</span></div>
              {item.playerName && <small className="prompt-author">From {item.playerName}</small>}
              <p>{item.draft.description}</p>
              {item.status === 'pending' && <div className="form-actions">
                <button className="secondary-button" disabled={busy || !online} onClick={() => void action(() => review(item.id, 'rejected'))}><X size={16} /> Reject</button>
                <button className="primary-button" disabled={busy || !online || cards.length >= 120} onClick={() => void action(() => review(item.id, 'approved'))}><Check size={16} /> Approve</button>
              </div>}
            </div>;
          })}
        </section>
        <button className="text-button" disabled={busy || !online} onClick={() => void action(async () => {
          await closeGuestRoom(room);
          saveGuestRoom(sessionId, null);
          setRoom(null);
          setRoster(null);
          setFeedback('Room closed.');
        })}>Close room</button>
      </>}
      {feedback && <p className="panel-copy" role="status">{feedback}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  );
}
