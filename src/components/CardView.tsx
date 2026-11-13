import { useEffect, useId, useRef, useState } from 'react';
import { ChevronRight, Crown, Gamepad2, Handshake, UserRound, UsersRound } from 'lucide-react';
import courtArtwork from '../assets/cards/family-court.webp';
import groupArtwork from '../assets/cards/family-group.webp';
import miniGameArtwork from '../assets/cards/family-mini-game.webp';
import personalArtwork from '../assets/cards/family-personal.webp';
import teamArtwork from '../assets/cards/family-team.webp';
import { presentCard } from '../game/cardPresentation.ts';
import { familyName } from '../game/types.ts';
import type { ActiveCard, Choice, CupCourtSession, Family } from '../game/types.ts';
import { AudioComparison } from './AudioComparison.tsx';
import { AudioRecorder } from './AudioRecorder.tsx';

export const familyIcons = { court: Crown, personal: UserRound, group: UsersRound, team: Handshake, mini_game: Gamepad2 };
const familyArtwork = {
  court: courtArtwork,
  personal: personalArtwork,
  group: groupArtwork,
  team: teamArtwork,
  mini_game: miniGameArtwork,
} satisfies Record<Family, string>;

function Timer({ deadline }: { deadline: number }) {
  const getSeconds = () => Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  const [seconds, setSeconds] = useState(getSeconds);
  useEffect(() => {
    if (!seconds) return;
    const timer = window.setInterval(() => setSeconds(getSeconds()), 100);
    return () => window.clearInterval(timer);
  }, [deadline, seconds]);
  return <p className="duel-timer" aria-label={seconds ? `${seconds} seconds left` : 'Time is up'}>{seconds ? `${seconds}s` : 'Time!'}</p>;
}

type CardAction = 'tap' | 'skip' | 'return' | 'redirect';
interface CardProps {
  card: ActiveCard;
  session: CupCourtSession;
  busy: boolean;
  onAction: (action: CardAction) => void;
  onChoose: (choice: Choice) => void;
  onRecord: (instanceId: string, blob: Blob) => Promise<boolean>;
  onMissing: (id: string) => void;
}
export function CardView({ card, session, busy, onAction, onChoose, onRecord, onMissing }: CardProps) {
  const id = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const { template, stageIndex, runtime } = card;
  const presentation = presentCard(card);
  const Icon = familyIcons[template.family];
  const showPass = template.interactionType !== 'simple' && !['resolved', 'canceled'].includes(card.status);
  const hasReturn = template.interactionType === 'escalation' && (runtime.level ?? 1) < template.config.levels.length;
  const hasRedirect = template.interactionType === 'nomination_reveal' && template.config.redirect && stageIndex === 1 && !runtime.redirected;
  const privateStage = template.interactionType === 'liar_bluff' && stageIndex === 1;

  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [card.instanceId, stageIndex]);
  function press() {
    if (session.settings.haptics && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) navigator.vibrate?.(12);
    onAction('tap');
  }
  return (
    <article className={`playing-card family-${template.family}${presentation.reveal ? ' is-reveal' : ''}`} aria-labelledby={`${id}-title`}>
      <div className="card-scroll" ref={scroller}>
        <div className="card-inner">
          {presentation.hint && <button className="card-hit" aria-label={presentation.hint}
            aria-describedby={`${id}-title ${id}-text`} disabled={busy} onClick={press} />}
          <img className="card-artwork" src={familyArtwork[template.family]} alt="" aria-hidden="true" draggable={false} />
          <div className="card-emblem" aria-hidden="true">
            <span className="emblem-rays left"><i /><i /><i /></span>
            {template.family === 'personal'
              ? <span className="emblem-icon personal-emblem" />
              : <Icon className="emblem-icon" strokeWidth={2.15} />}
            <span className="emblem-rays right"><i /><i /><i /></span>
          </div>
          <span className="family-label">{familyName(template.family)}</span>
          <div className="card-copy" aria-live="polite">
            <h1 id={`${id}-title`}>{presentation.title}</h1>
            <span className="card-divider" aria-hidden="true" />
            <p id={`${id}-text`}>{presentation.text}</p>
            {presentation.detail && <p className="card-detail">{presentation.detail}</p>}
          </div>
          {template.interactionType === 'duel' && stageIndex === 1 && runtime.deadline !== undefined && <Timer deadline={runtime.deadline} />}
          {privateStage && template.interactionType === 'liar_bluff' && (
            <div className="private-options">
              {template.config.options.map((option, index) => (
                <p key={option}><span>{option}</span><strong>{runtime.safe === (index === 0 ? 'a' : 'b') ? 'Safe' : 'Decoy'}</strong></p>
              ))}
            </div>
          )}
          {template.interactionType === 'liar_bluff' && stageIndex === 3 && (
            <div className="card-controls option-grid">
              <button className="card-option" disabled={busy} onClick={() => onChoose('a')}>{template.config.options[0]}</button>
              <button className="card-option" disabled={busy} onClick={() => onChoose('b')}>{template.config.options[1]}</button>
            </div>
          )}
          {template.interactionType === 'duel' && stageIndex === 2 && (
            <div className="card-controls">
              <div className="option-grid">
                <button className="card-option" disabled={busy} onClick={() => onChoose('a')}>{template.config.contenderA}</button>
                <button className="card-option" disabled={busy} onClick={() => onChoose('b')}>{template.config.contenderB}</button>
              </div>
              <button className="card-text-button" disabled={busy} onClick={() => onChoose('tie')}>Call it a tie</button>
            </div>
          )}
          {template.interactionType === 'delayed_audio' && stageIndex === 0 && (
            runtime.audioStage === 'comparison'
              ? <AudioComparison key={card.instanceId} sessionId={session.id} media={runtime.media ?? []} busy={busy} choose={onChoose} missing={onMissing} />
              : <AudioRecorder key={card.instanceId} seconds={template.config.recordingSeconds} disabled={busy} onSave={blob => onRecord(card.instanceId, blob)} />
          )}
          <div className="card-footer">
            {presentation.hint && <div className="card-hint" aria-hidden="true">
              <span className="hint-ticks"><i /><i /><i /></span>
              <span className="card-hint-label">{presentation.hint}</span>
              <ChevronRight size={26} strokeWidth={2.6} />
              <span className="hint-ticks right"><i /><i /><i /></span>
            </div>}
            {(hasReturn || hasRedirect || showPass) && <div className="card-secondary">
              {hasReturn && <button className="card-text-button" disabled={busy} onClick={() => onAction('return')}>Return harder</button>}
              {hasRedirect && <button className="card-text-button" disabled={busy} onClick={() => onAction('redirect')}>Redirect</button>}
              {showPass && <button className="card-text-button" disabled={busy} onClick={() => onAction('skip')}>Pass</button>}
            </div>}
          </div>
        </div>
      </div>
    </article>
  );
}
