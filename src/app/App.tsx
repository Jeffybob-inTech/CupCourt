import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ArrowRight, BookOpen, ChevronDown, ChevronRight, CircleHelp, Crown,
  History, Layers3, Menu, Plus, RotateCcw, Settings2, Undo2, UsersRound, Zap,
} from 'lucide-react';
import { CardView, familyIcons } from '../components/CardView.tsx';
import { CardStack } from '../components/CardStack.tsx';
import { CardCreator } from '../components/CardCreator.tsx';
import { HostRoom } from '../components/HostRoom.tsx';
import { PlayerRoom } from '../components/PlayerRoom.tsx';
import { Overlay } from '../components/Overlay.tsx';
import { families, familyName, intensities } from '../game/types.ts';
import type { ActiveEffect, CardDefinition, CupCourtSession, GameSettings, Pack } from '../game/types.ts';
import { closeRetiredRooms, markGuestRoomRetired } from '../lib/roomStorage.ts';
import { closeGuestRoom } from '../lib/supabase.ts';
import { useGame } from './useGame.ts';

const panels = {
  menu: 'Game Menu', create: 'Create a Card', guests: 'Invite Players', packs: 'Change Pack',
  settings: 'Challenge Settings', rules: 'Active Challenges', history: 'Card History',
  session: 'Session', restart: 'Restart Game', 'new-game': 'New Game', help: 'How to Play', customize: 'Customize Deck',
};
type Panel = keyof typeof panels;

function RoundProgress({ state }: { state: CupCourtSession }) {
  const target = state.estimatedRoundLength === null ? null : Math.max(2, Math.round(state.estimatedRoundLength));
  const percent = target ? Math.min(100, state.drawsThisRound / target * 100) : null;
  return <div className="round-progress">
    <div className={`round-track ${percent === 100 ? 'is-full' : ''}`} role={target ? 'progressbar' : undefined}
      aria-label={target ? 'Estimated loop progress' : undefined} aria-valuemin={target ? 0 : undefined}
      aria-valuemax={target ?? undefined} aria-valuenow={target ? Math.min(target, state.drawsThisRound) : undefined}
      aria-valuetext={target ? `${state.drawsThisRound} draws, about ${target} per loop` : undefined}>
      {percent !== null && <div className="round-fill" style={{ width: `${percent}%` }} />}
    </div>
    <span>{target ? `${state.drawsThisRound}/${target}` : `${state.drawsThisRound} ${state.drawsThisRound === 1 ? 'draw' : 'draws'}`}</span>
  </div>;
}

function effectLabel(effect: ActiveEffect, state: CupCourtSession) {
  const scope = { group: 'Whole circle', team: 'Selected team', turn: 'Selected player' }[effect.scope];
  if (effect.expiresRound !== null) return `${scope} · ${effect.expiresRound === state.currentRound + 1 ? 'Until the next round' : `Until round ${effect.expiresRound}`}`;
  if (effect.expiresDraw !== null) return `${scope} · Ends in ${effect.expiresDraw - state.totalDraws} draws`;
  return `${scope} · Until dismissed`;
}

function MenuRow({ icon, children, onClick }: { icon: ReactNode; children: ReactNode; onClick: () => void }) {
  return <button className="menu-row" onClick={onClick}>{icon}<span>{children}</span><ChevronRight size={17} className="menu-chevron" /></button>;
}

// These are previews of cards available in the selected pack, not a separate demo deck.
function coverCards(packs: Pack[], settings: GameSettings, localCards: CardDefinition[]): CardDefinition[] {
  const pack = packs.find(item => item.id === settings.packId);
  const cards = new Map((pack?.entries ?? []).map(entry => [entry.card.slug, entry.card]));
  for (const card of localCards) cards.set(card.slug, card);

  const intensityLevel = { chill: 0, party: 1, wild: 2 };
  const eligible = [...cards.values()].filter(card =>
    settings.families.includes(card.family)
    && intensityLevel[card.intensity] <= intensityLevel[settings.intensity]
    && (settings.audio || card.interactionType !== 'delayed_audio')
    && (settings.physical || !card.physical)
    && (settings.miniGames || (card.family !== 'mini_game' && card.interactionType !== 'duel'))
    && !(card.interactionType === 'simple' && card.config.callbackFamily),
  );

  // Prefer two short, distinct examples when they exist in the current deck.
  const favorites = ['wrong-answers-only', 'the-alibi', 'chosen-one', 'forbidden-word', 'motivational-speaker'];
  eligible.sort((a, b) => {
    const rank = (card: CardDefinition) => {
      const index = favorites.indexOf(card.slug);
      return index < 0 ? favorites.length : index;
    };
    return rank(a) - rank(b);
  });
  const first = eligible[0];
  const second = eligible.find(card => card.family !== first?.family) ?? eligible[1];
  return [first, second].filter((card): card is CardDefinition => Boolean(card));
}

function Cover({ packs, settings, localCards, onOpenMenu }: {
  packs: Pack[];
  settings: GameSettings;
  localCards: CardDefinition[];
  onOpenMenu: () => void;
}) {
  const previews = coverCards(packs, settings, localCards);
  return <button className="cover-art" type="button" onClick={onOpenMenu} aria-label="Open game menu">
    <span className="cover-orbit" aria-hidden="true" />
    <span className="cover-card cover-settings">
      <span className="cover-card-top"><Menu size={16} strokeWidth={1.7} /><span>GAME MENU</span></span>
      <span className="cover-card-center cover-settings-copy">
        <Menu className="cover-settings-icon" size={27} strokeWidth={1.35} aria-hidden="true" />
        <span className="cover-card-title">Tap to open game menu</span>
      </span>
      <span className="cover-card-bottom">CUP COURT <span>✦</span> UNFILTERED</span>
    </span>
    {previews.map((card, index) => {
      const Icon = familyIcons[card.family];
      return <span key={card.slug} className={`cover-card cover-preview cover-preview-${index + 1} family-${card.family}`}>
        <span className="cover-card-top"><Icon size={16} strokeWidth={1.7} /><span>{familyName(card.family)}</span></span>
        <span className="cover-card-center">
          <span className="cover-card-title">{card.title}</span>
          <span className="cover-card-description">{card.description}</span>
        </span>
        <span className="cover-card-bottom">CUP COURT <span>✦</span> {settings.intensity.toUpperCase()}</span>
      </span>;
    })}
    {Array.from({ length: 2 - previews.length }, (_, index) => (
      <span key={`empty-${index}`} className={`cover-card cover-placeholder cover-preview-${previews.length + index + 1}`}>
        <span className="cover-card-top"><Layers3 size={16} /><span>YOUR DECK</span></span>
        <span className="cover-card-center"><span className="cover-card-title">Make it your own</span>
          <span className="cover-card-description">Enable more cards in settings.</span></span>
        <span className="cover-card-bottom">CUP COURT <span>✦</span> UNFILTERED</span>
      </span>
    ))}
  </button>;
}

function GameApp() {
  const game = useGame();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [parent, setParent] = useState<Panel | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const previousRevision = useRef<string | null>(null);
  const debounce = useRef(0);
  const loopDebounce = useRef(0);
  const state = game.saved?.state;
  const active = game.playing ? state : undefined;
  const card = active?.currentCard;
  const settings = active?.settings ?? game.preferences;
  const [online, setOnline] = useState(navigator.onLine);
  const effectivePack = game.packs.find(pack => pack.id === settings.packId);
  const newestRule = active?.activeEffects.at(-1);

  useEffect(() => {
    const change = () => setOnline(navigator.onLine);
    window.addEventListener('online', change);
    window.addEventListener('offline', change);
    return () => { window.removeEventListener('online', change); window.removeEventListener('offline', change); };
  }, []);

  useEffect(() => {
    if (online) void closeRetiredRooms(closeGuestRoom);
  }, [online, state?.id]);

  useEffect(() => {
    const current = game.saved ? `${game.saved.state.id}:${game.saved.revision}` : null;
    if (current === previousRevision.current) return;
    previousRevision.current = current;
    const text = active?.notice ?? (game.saved?.undo?.type === 'loop' ? 'Round advanced.' : null);
    setToast(text);
  }, [active?.notice, game.saved]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function open(next: Panel, from: Panel | null = null) { setParent(from); setPanel(next); }
  const close = () => { setPanel(null); setParent(null); };
  function tap(action: 'tap' | 'skip' | 'return' | 'redirect') {
    const now = performance.now();
    if (now < debounce.current || game.busy) return;
    debounce.current = now + 240;
    void game.dispatch({ type: action });
  }
  async function start() {
    if (await game.start()) {
      if (state) markGuestRoomRetired(state.id);
      close();
    }
  }
  async function restart() {
    if (await game.restart()) {
      if (state) markGuestRoomRetired(state.id);
      close();
    }
  }
  const change = (patch: Partial<GameSettings>) => void game.changeSettings({ ...settings, ...patch });

  const packOptions = (
    <div className="pack-list">
      {game.packs.map(pack => <button className={`pack-option ${pack.id === settings.packId ? 'is-selected' : ''}`}
        key={pack.id} aria-pressed={pack.id === settings.packId} disabled={game.busy} onClick={() => change({ packId: pack.id })}>
        <Layers3 size={23} />
        <span><strong>{pack.name}</strong><small>{pack.description}</small></span>
        <span className="pack-count">{pack.entries.length}</span>
      </button>)}
    </div>
  );

  let contents: ReactNode;
  if (panel === 'menu') contents = <div className="menu-list">
    <MenuRow icon={<Plus size={20} />} onClick={() => open('create', 'menu')}>Create a Card</MenuRow>
    {active && <MenuRow icon={<UsersRound size={20} />} onClick={() => open('guests', 'menu')}>Invite Players</MenuRow>}
    <MenuRow icon={<Layers3 size={20} />} onClick={() => open('packs', 'menu')}>Change Pack</MenuRow>
    <MenuRow icon={<Settings2 size={20} />} onClick={() => open('settings', 'menu')}>Challenge Settings</MenuRow>
    {active && <MenuRow icon={<Zap size={20} />} onClick={() => open('rules', 'menu')}>Active Challenges{active.activeEffects.length ? ` · ${active.activeEffects.length}` : ''}</MenuRow>}
    {active && <MenuRow icon={<History size={20} />} onClick={() => open('history', 'menu')}>Card History</MenuRow>}
    <MenuRow icon={<CircleHelp size={20} />} onClick={() => open('help', 'menu')}>How to Play</MenuRow>
    {active && <MenuRow icon={<BookOpen size={20} />} onClick={() => open('session', 'menu')}>Session</MenuRow>}
    {active && <MenuRow icon={<RotateCcw size={20} />} onClick={() => open('restart', 'menu')}>Restart Game</MenuRow>}
  </div>;
  if (panel === 'customize') contents = <div className="form-stack">
    {packOptions}
    <MenuRow icon={<Settings2 size={20} />} onClick={() => open('settings', 'customize')}>Challenge Settings</MenuRow>
    <MenuRow icon={<Plus size={20} />} onClick={() => open('create', 'customize')}>Create a Card{game.localCards.length ? ` · ${game.localCards.length} added` : ''}</MenuRow>
  </div>;
  if (panel === 'packs') contents = packOptions;
  if (panel === 'create') contents = <CardCreator busy={game.busy} save={async newCard => {
    if ((active?.customCards ?? game.localCards).length >= 120) return false;
    const ok = await game.addCards([newCard]);
    if (ok && parent === 'customize') open('customize');
    else if (ok) close();
    return ok;
  }} />;
  if (panel === 'guests' && active) contents = <HostRoom key={active.id} sessionId={active.id}
    online={online} cards={active.customCards} onAdd={cards => game.addCards(cards, active.id)} />;
  if (panel === 'settings') contents = <div className="form-stack">
    <label>Intensity<select value={settings.intensity} disabled={game.busy} onChange={event => change({ intensity: event.target.value as GameSettings['intensity'] })}>
      {intensities.map(item => <option key={item} value={item}>{item[0].toUpperCase() + item.slice(1)}</option>)}
    </select></label>
    <fieldset><legend>Card families</legend>
      {families.map(family => {
        const Icon = familyIcons[family];
        const enabled = settings.families.includes(family);
        return <label className={`check-row family-${family}`} key={family}><Icon size={19} /> {familyName(family)}
          <input type="checkbox" checked={enabled} disabled={game.busy || (enabled && settings.families.length === 1)}
            onChange={event => change({ families: event.target.checked ? [...settings.families, family] : settings.families.filter(item => item !== family) })} />
        </label>;
      })}
    </fieldset>
    <fieldset><legend>Challenges and feedback</legend>
      <label className="check-row">Audio recording<input type="checkbox" disabled={game.busy} checked={settings.audio} onChange={event => change({ audio: event.target.checked })} /></label>
      <label className="check-row">Physical challenges<input type="checkbox" disabled={game.busy} checked={settings.physical} onChange={event => change({ physical: event.target.checked })} /></label>
      <label className="check-row">Mini-games<input type="checkbox" disabled={game.busy} checked={settings.miniGames} onChange={event => change({ miniGames: event.target.checked })} /></label>
      <label className="check-row">Haptic taps<input type="checkbox" disabled={game.busy} checked={settings.haptics} onChange={event => change({ haptics: event.target.checked })} /></label>
      <label className="check-row is-disabled">Video recording <small>Future release</small><input type="checkbox" checked={false} disabled readOnly /></label>
    </fieldset>
  </div>;
  if (panel === 'rules' && active) contents = <div className="form-stack">
    {active.activeEffects.length === 0 && <p className="panel-copy">No challenges are active.</p>}
    {[...active.activeEffects].reverse().map(effect => <div className="rule-row" key={effect.id}>
      <div><p>{effect.text}</p><small>{effectLabel(effect, active)}</small></div>
      <button className="text-button" disabled={game.busy} onClick={() => void game.dispatch({ type: 'dismiss_rule', id: effect.id })}>Dismiss</button>
    </div>)}
  </div>;
  if (panel === 'history' && active) contents = <div className="form-stack">
    {game.saved?.undo && <button className="secondary-button" disabled={game.busy} onClick={async () => {
      if (await game.dispatch({ type: 'undo' })) close();
    }}><Undo2 size={18} /> {game.saved.undo.type === 'loop' ? 'Undo loop' : 'Undo last draw'}</button>}
    <ol className="history-list">{[...active.drawnCardHistory].reverse().slice(0, 20).map(entry => {
      const Icon = familyIcons[entry.family];
      return <li key={entry.instanceId} className={`family-${entry.family}`}><Icon size={19} /><span>{entry.title}</span><small>Round {entry.round}</small></li>;
    })}</ol>
  </div>;
  if (panel === 'session' && active) contents = <div className="form-stack">
    <p className="panel-copy">Round {active.currentRound} · {active.totalDraws} total draws · {effectivePack?.name ?? 'Custom deck'}</p>
    <p className="panel-copy">{active.customCards.length} custom {active.customCards.length === 1 ? 'card' : 'cards'} in this game.</p>
    <button className="secondary-button" onClick={() => { game.home(); close(); }}>Save and return to title</button>
    <button className="text-button" onClick={() => open('restart', 'session')}>End game and clear recordings</button>
  </div>;
  if (panel === 'help') contents = <div className="help-content">
    <ol>
      <li>Put one phone in the circle. Draw a card and give everyone a turn.</li>
      <li>Do the challenge, pick an agreed alternative, or pass. For a simple card, tap the card to pass and draw again.</li>
      <li>When the phone comes full circle, press <strong>End of the Loop</strong>. The game learns about how many draws are in a loop.</li>
    </ol>
    <p>Consequences are optional. The circle can always pick a nonalcoholic alternative, or move on without a consequence.</p>
  </div>;
  if (panel === 'restart' || panel === 'new-game') contents = <div className="form-stack">
    <p className="panel-copy">This clears the saved game and recordings on this phone and closes its room when online.</p>
    <div className="form-actions">
      <button className="secondary-button" disabled={game.busy} onClick={close}>Keep game</button>
      <button className="primary-button" disabled={game.busy} onClick={() => void (panel === 'restart' ? restart() : start())}>
        {panel === 'restart' ? 'Clear game' : 'Start new game'}
      </button>
    </div>
  </div>;

  return <>
    {active ? (
      <main className={`game-screen family-${card?.template.family ?? 'court'}`}>
        <header className="game-header">
          <button className="icon-button game-menu" aria-label="Open game menu" onClick={() => open('menu')}><Menu size={24} strokeWidth={2.1} /></button>
          <RoundProgress state={active} />
          <span className="round-badge">Round <strong>{active.currentRound}</strong></span>
        </header>
        {newestRule && <button className="active-pill" onClick={() => open('rules')} aria-label={`View active challenges: ${newestRule.text}`}>
          <span className="pill-icon"><Zap size={17} fill="currentColor" /></span><span className="pill-rule">{newestRule.text}</span>
          {active.activeEffects.length > 1 && <span className="pill-count">+{active.activeEffects.length - 1}</span>}<ChevronDown size={19} />
        </button>}
        <CardStack cardId={card?.instanceId} drawSerial={active.deckState.serial}>
          {card ? <CardView card={card} session={active} busy={game.busy}
            onAction={tap} onChoose={choice => { void game.dispatch({ type: 'choose', choice }); }}
            onRecord={game.storeRecording} onMissing={mediaId => { void game.dispatch({ type: 'media_missing', mediaId }); }} />
            : <div className="playing-card empty-card">
              <Crown size={53} strokeWidth={1.5} /><h1>No eligible cards</h1>
              <p>Try a different pack or turn on another card family.</p>
              <button className="secondary-button" onClick={() => open('settings')}>Challenge settings</button>
              <button className="text-button" onClick={() => open('packs')}>Change pack</button>
            </div>}
        </CardStack>
        <footer className="game-footer">
          <button className="loop-button" disabled={game.busy || active.drawsThisRound === 0}
            onClick={() => {
              if (performance.now() < loopDebounce.current) return;
              loopDebounce.current = performance.now() + 450;
              void game.dispatch({ type: 'end_loop' });
            }}><RotateCcw size={20} strokeWidth={1.8} /> End of the Loop</button>
        </footer>
        {toast && <div className="toast" role="status">{toast}
          {game.saved?.undo?.type === 'loop' && <button onClick={() => void game.dispatch({ type: 'undo' })}>Undo loop</button>}
        </div>}
      </main>
    ) : (
      <main className="opening-screen">
        <div className="opening-texture" aria-hidden="true" />
        <div className="opening-content">
          <div className="wordmark"><span />UNFILTERED<span /></div>
          <Cover packs={game.packs} settings={settings} localCards={game.localCards} onOpenMenu={() => open('menu')} />
          <div className="opening-title">
            <h1>Cup <em>Court</em></h1>
            <p>Draw. Dare. Repeat.</p>
          </div>
          <div className="opening-actions">
            {game.loading ? <button className="primary-button opening-cta" disabled>Loading deck…</button> : game.saved ? <>
              <button className="primary-button opening-cta" disabled={game.busy} onClick={() => void game.resume()}>Resume Game <ArrowRight size={21} /></button>
              <button className="secondary-button opening-cta" disabled={game.busy} onClick={() => open('new-game')}>New Game</button>
            </> : <button className="primary-button opening-cta" disabled={game.busy} onClick={() => void start()}>Start Playing <ArrowRight size={21} /></button>}
            <div className="opening-links">
              <button className="text-button" onClick={() => open('customize')}><Layers3 size={17} /> Customize Deck</button>
              <span aria-hidden="true" />
              <button className="text-button" onClick={() => open('help')}><CircleHelp size={17} /> How to Play</button>
            </div>
          </div>
        </div>
      </main>
    )}
    {game.warning && <div className="storage-warning" role="alert">{game.warning}
      {game.warning.includes('another tab') && <button className="text-button" onClick={() => void game.resume()}>Load latest game</button>}
    </div>}
    {panel && <Overlay title={panels[panel]} onClose={close} onBack={parent ? () => open(parent, parent === 'session' ? 'menu' : null) : undefined}>{contents}</Overlay>}
  </>;
}

export function App() {
  const path = window.location.pathname.match(/^\/(?:join|submit)\/([^/]+)\/?$/);
  return path ? <PlayerRoom key={path[1]} code={path[1]} /> : <GameApp />;
}
