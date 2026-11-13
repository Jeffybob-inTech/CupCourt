import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Check, Copy, Link2, RotateCcw, Send, X } from 'lucide-react';
import { submissionSchema } from '../../supabase/functions/_shared/card-schema.ts';
import type { GuestDraft } from '../../supabase/functions/_shared/card-schema.ts';
import { guestCard } from '../game/cardCreator.ts';
import { actions, families, familyName } from '../game/types.ts';
import type { CardDefinition } from '../game/types.ts';
import { readGuestRoom, saveGuestRoom } from '../lib/indexedDb.ts';
import type { GuestRoom } from '../lib/indexedDb.ts';
import {
  closeGuestRoom, createGuestRoom, guestRoomStatus, guestRoomsConfigured, listGuestCards, moderateGuestCard, submitGuestCard,
} from '../lib/supabase.ts';
import type { GuestSubmission } from '../lib/supabase.ts';
import { randomId } from '../lib/random.ts';

function errorMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : 'That request could not be completed.';
}

export function GuestPanel({ sessionId, cards, onAdd }: {
  sessionId: string; cards: CardDefinition[]; onAdd: (cards: CardDefinition[]) => Promise<boolean>;
}) {
  const [room, setRoom] = useState(() => readGuestRoom(sessionId));
  const [list, setList] = useState<GuestSubmission[]>([]);
  const [qr, setQr] = useState('');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const onAddRef = useRef(onAdd);
  const cardsRef = useRef(cards);
  onAddRef.current = onAdd;
  cardsRef.current = cards;

  const link = room ? `${window.location.origin}/submit/${room.code}` : '';
  const refresh = useCallback(async (current: GuestRoom) => {
    if (inFlight.current || !navigator.onLine) return;
    inFlight.current = true;
    try {
      const result = await listGuestCards(current);
      setList(result);
      const missing = result.filter(item => item.status === 'approved' && !cardsRef.current.some(card => card.id === `guest-${item.id}`));
      if (missing.length) await onAddRef.current(missing.map(item => guestCard(item.draft, item.id)));
      setError('');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally { inFlight.current = false; }
  }, []);

  useEffect(() => {
    if (!room) return;
    void refresh(room);
    const timer = window.setInterval(() => void refresh(room), 8_000);
    return () => window.clearInterval(timer);
  }, [room, refresh]);

  useEffect(() => {
    let alive = true;
    setQr('');
    if (link) void import('qrcode')
      .then(({ default: qrCode }) => qrCode.toDataURL(link, { margin: 2, width: 260, color: { dark: '#170c20', light: '#ffffff' } }))
      .then(data => { if (alive) setQr(data); }, () => { if (alive) setError('The QR code failed. Share the guest link instead.'); });
    return () => { alive = false; };
  }, [link]);

  async function action(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setFeedback('');
    setError('');
    try { await work(); } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }

  if (!guestRoomsConfigured) return <p className="panel-copy">Guest submissions become available when the host connects a Supabase project. You can still create cards on this phone.</p>;

  return (
    <div className="form-stack">
      {!room ? <>
        <p className="panel-copy">Open a guest link so friends can suggest cards from their phones. You choose which suggestions enter this deck.</p>
        <button className="primary-button" disabled={busy} onClick={() => void action(async () => {
          const next = await createGuestRoom();
          saveGuestRoom(sessionId, next);
          setRoom(next);
          setList([]);
        })}><Link2 size={19} /> Open guest submissions</button>
      </> : <>
        <div className="guest-qr">
          {qr && <img src={qr} width={176} height={176} alt="QR code to suggest a Cup Court card" />}
          <div><p className="panel-copy">Scan to suggest a card.</p>
            <button className="secondary-button" onClick={() => void action(async () => {
              if (!navigator.clipboard) { setFeedback('Select the guest link to share it.'); return; }
              try { await navigator.clipboard.writeText(link); setFeedback('Guest link copied.'); }
              catch { setFeedback('Select the guest link to share it.'); }
            })}><Copy size={16} /> Copy guest link</button>
            <a className="text-button guest-open-link" href={link} target="_blank" rel="noreferrer">Open guest form</a>
          </div>
        </div>
        <div className="panel-heading"><h3>Suggestions</h3><button className="icon-button" aria-label="Refresh suggestions" disabled={busy} onClick={() => void refresh(room)}><RotateCcw size={18} /></button></div>
        {!list.length && <p className="panel-copy">Waiting for suggestions.</p>}
        {list.map(item => <div className="review-item" key={item.id}>
          <div className="panel-heading"><strong>{item.draft.title}</strong><span className="muted-tag">{item.status}</span></div>
          <p>{item.draft.description}</p>
          {item.status === 'pending' && <div className="form-actions">
            <button className="secondary-button" disabled={busy} onClick={() => void action(async () => {
              const updated = await moderateGuestCard(room, item.id, 'rejected');
              setList(items => items.map(entry => entry.id === updated.id ? updated : entry));
            })}><X size={16} /> Reject</button>
            <button className="primary-button" disabled={busy} onClick={() => void action(async () => {
              const updated = await moderateGuestCard(room, item.id, 'approved');
              setList(items => items.map(entry => entry.id === updated.id ? updated : entry));
              if (!await onAdd([guestCard(updated.draft, updated.id)])) throw new Error('Approved. The local deck will retry on refresh.');
            })}><Check size={16} /> Approve</button>
          </div>}
        </div>)}
        <button className="text-button" disabled={busy} onClick={() => void action(async () => {
          await closeGuestRoom(room);
          saveGuestRoom(sessionId, null);
          setRoom(null);
          setList([]);
        })}>Close guest submissions</button>
      </>}
      {feedback && <p className="panel-copy wrap-link" role="status">{feedback} {feedback.startsWith('Select') && <a href={link}>{link}</a>}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  );
}

export function GuestSubmissionPage({ code }: { code: string }) {
  const [open, setOpen] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<GuestDraft>({ family: 'personal', action: 'perform', title: '', description: '' });
  const requestId = useRef(randomId());

  const check = useCallback(async () => {
    setError('');
    setOpen(null);
    if (!guestRoomsConfigured || !/^[a-f0-9]{20}$/.test(code)) { setOpen(false); return; }
    try { setOpen((await guestRoomStatus(code)).open); }
    catch (cause) { setError(errorMessage(cause)); }
  }, [code]);
  useEffect(() => { void check(); }, [check]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const trap = String(new FormData(event.currentTarget).get('website') ?? '');
    const valid = submissionSchema.safeParse(draft);
    if (!valid.success) { setError('Check the title and challenge text.'); return; }
    setBusy(true);
    setError('');
    try {
      await submitGuestCard(code, valid.data, trap, requestId.current);
      setDone(true);
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }

  return (
    <main className="guest-page">
      <div className="guest-card">
        <a href="/" className="brand-word">UNFILTERED <span>·</span> CUP COURT</a>
        <h1>{done ? 'Card submitted' : 'Suggest a card'}</h1>
        {done ? <p className="panel-copy">The host will review your suggestion.</p> : open ? <>
          <p className="panel-copy">Keep it short and give the circle something to do.</p>
          <form className="form-stack" onSubmit={event => void submit(event)}>
            <div className="option-grid">
              <label>Family<select value={draft.family} onChange={event => { requestId.current = randomId(); setDraft({ ...draft, family: event.target.value as GuestDraft['family'] }); }}>
                {families.map(family => <option key={family} value={family}>{familyName(family)}</option>)}
              </select></label>
              <label>Action<select value={draft.action} onChange={event => { requestId.current = randomId(); setDraft({ ...draft, action: event.target.value as GuestDraft['action'] }); }}>
                {actions.filter(action => action !== 'record').map(action => <option key={action} value={action}>{action[0].toUpperCase() + action.slice(1)}</option>)}
              </select></label>
            </div>
            <label>Title<input required minLength={2} maxLength={64} value={draft.title} onChange={event => { requestId.current = randomId(); setDraft({ ...draft, title: event.target.value }); }} /></label>
            <label>Challenge<textarea required maxLength={260} rows={4} value={draft.description} onChange={event => { requestId.current = randomId(); setDraft({ ...draft, description: event.target.value }); }} /></label>
            <label className="honeypot" aria-hidden="true">Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
            <button className="primary-button" disabled={busy}><Send size={18} /> {busy ? 'Submitting…' : 'Submit card'}</button>
          </form>
        </> : open === false ? <p className="panel-copy">{guestRoomsConfigured ? 'This submission room is closed or expired.' : 'Guest submissions are unavailable on this deployment.'}</p>
          : error ? <button className="secondary-button" onClick={() => void check()}><RotateCcw size={17} /> Retry connection</button>
            : <p className="panel-copy" role="status">Checking the guest room…</p>}
        {error && <p className="error-text" role="alert">{error}</p>}
      </div>
    </main>
  );
}
