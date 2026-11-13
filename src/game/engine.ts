import { cardSchema } from '../../supabase/functions/_shared/card-schema.ts';
import { estimateRoundLength } from './roundEstimator.ts';
import { isComplex, nextRandom, selectDraw } from './scheduler.ts';
import { defaultSettings, effectExpiry, settingsSchema } from './types.ts';
import type {
  ActiveCard, ActiveEffect, CardDefinition, Choice, CupCourtSession, GameEvent, GameTransition, Pack, SaveGame, StartOptions,
} from './types.ts';

const maxCustomCards = 120;
type Rule = Omit<Extract<CardDefinition, { interactionType: 'persistent_rule' }>['config'], 'version'>;

function expireEffects(state: CupCourtSession, upcomingDraw = state.totalDraws) {
  return state.activeEffects.filter(effect =>
    (effect.expiresRound === null || effect.expiresRound > state.currentRound)
    && (effect.expiresDraw === null || effect.expiresDraw > upcomingDraw),
  );
}

function draw(state: CupCourtSession, packs: Pack[]): CupCourtSession {
  const activeEffects = expireEffects(state, state.totalDraws + 1);
  const picked = selectDraw({ ...state, activeEffects }, packs);
  if (!picked) return { ...state, currentCard: null };
  const serial = state.deckState.serial + 1;
  const instanceId = `${state.id}:${serial}`;
  const template = picked.template;
  const totalDraws = state.totalDraws + 1;
  const runtime: ActiveCard['runtime'] = {};
  let rng = picked.seed;
  if (template.interactionType === 'liar_bluff') {
    const random = nextRandom(rng);
    rng = random.seed;
    runtime.safe = random.value < 0.5 ? 'a' : 'b';
  }
  if (template.interactionType === 'delayed_audio') {
    runtime.audioStage = picked.pending?.type ?? 'first';
    runtime.media = picked.pending?.media ?? [];
    runtime.chainId = picked.pending?.chainId ?? instanceId;
  }
  if (template.interactionType === 'escalation') runtime.level = picked.escalation?.level ?? 1;
  if (template.interactionType === 'simple' && template.config.callbackFamily) {
    const family = template.config.callbackFamily;
    runtime.callback = state.drawnCardHistory.findLast(entry => entry.family === family)?.title;
  }
  return {
    ...state, totalDraws, drawsThisRound: state.drawsThisRound + 1, activeEffects,
    currentCard: { instanceId, template, stageIndex: 0, status: template.interactionType === 'delayed_audio' ? 'waiting' : 'active', runtime },
    drawnCardHistory: [...state.drawnCardHistory, {
      instanceId, cardId: template.id, slug: template.slug,
      family: template.family, title: picked.pending?.type === 'challenger' ? 'The Challenger' : picked.pending?.type === 'comparison' ? 'Meow Court' : template.title,
      round: state.currentRound, complex: isComplex(template),
    }].slice(-60),
    pendingEvents: state.pendingEvents.filter(event => event !== picked.pending),
    escalatedCards: state.escalatedCards.filter(entry => entry !== picked.escalation),
    deckState: { rng, serial, cycleSeen: picked.cycleSeen ?? state.deckState.cycleSeen },
  };
}

export function startGame(options: StartOptions, packs: Pack[]): SaveGame {
  const state: CupCourtSession = {
    schemaVersion: 2, id: options.id, createdAt: options.now, updatedAt: options.now,
    currentRound: 1, totalDraws: 0, drawsThisRound: 0, completedRoundLengths: [], estimatedRoundLength: null,
    currentCard: null, drawnCardHistory: [], activeEffects: [], pendingEvents: [], escalatedCards: [],
    customCards: options.customCards ?? [], settings: options.settings ?? defaultSettings,
    deckState: { rng: options.seed >>> 0, serial: 0, cycleSeen: [] }, notice: null,
  };
  return { state: draw(state, packs), revision: 0, undo: null };
}

function updateCard(state: CupCourtSession, card: ActiveCard, stageIndex: number, runtime = card.runtime, status: ActiveCard['status'] = 'active') {
  return { ...state, currentCard: { ...card, stageIndex, runtime, status } };
}

function applyRule(state: CupCourtSession, card: ActiveCard, rule: Rule): CupCourtSession {
  const id = card.instanceId + ':rule';
  if (state.activeEffects.some(effect => effect.id === id)) return state;
  const active: ActiveEffect = {
    id, sourceInstanceId: card.instanceId, text: rule.ruleText, scope: rule.scope,
    startRound: state.currentRound, startDraw: state.totalDraws,
    ...effectExpiry(rule.expires, state.currentRound, state.totalDraws),
    ...(rule.replacesKey ? { replacesKey: rule.replacesKey } : {}),
  };
  const replaced = rule.replacesKey && state.activeEffects.find(effect => effect.replacesKey === rule.replacesKey);
  const retained = replaced ? state.activeEffects.filter(effect => effect.id !== replaced.id) : state.activeEffects;
  const notice = replaced ? 'The new rule replaced an earlier rule.' : retained.length >= 3 ? 'The oldest rule ended to make room for this one.' : 'New rule is in play.';
  return { ...state, activeEffects: [...retained, active].slice(-3), notice };
}

function cancelAudio(state: CupCourtSession, chainId: string | undefined) {
  return { ...state, pendingEvents: state.pendingEvents.filter(event => event.chainId !== chainId) };
}

function tap(state: CupCourtSession, card: ActiveCard, now: number, packs: Pack[]) {
  const { template, stageIndex, runtime } = card;
  const cleared = { ...state, notice: null };
  switch (template.interactionType) {
    case 'simple':
    case 'escalation':
      return draw(cleared, packs);
    case 'persistent_rule':
      return draw(applyRule(cleared, card, template.config), packs);
    case 'nomination_reveal':
      return stageIndex === 0 ? updateCard(cleared, card, 1) : draw(cleared, packs);
    case 'team_formation':
      if (stageIndex === 0) return updateCard(cleared, card, 1);
      return draw(template.config.rule ? applyRule(cleared, card, template.config.rule) : cleared, packs);
    case 'duel':
      if (stageIndex === 0) return updateCard(cleared, card, 1, { ...runtime, deadline: now + template.config.seconds * 1000 });
      if (stageIndex === 1) return updateCard(cleared, card, 2, runtime, 'waiting');
      return stageIndex === 3 ? draw(cleared, packs) : state;
    case 'liar_bluff':
      if (stageIndex === 5) return draw(cleared, packs);
      if (stageIndex === 3) return state;
      return updateCard(cleared, card, stageIndex + 1, runtime, stageIndex === 2 ? 'waiting' : 'active');
    case 'delayed_audio':
      return stageIndex === 1 ? draw(cleared, packs) : state;
  }
}

function recorded(state: CupCourtSession, event: Extract<GameEvent, { type: 'recorded' }>) {
  const card = state.currentCard;
  if (!card || card.instanceId !== event.instanceId || card.stageIndex !== 0
    || card.template.interactionType !== 'delayed_audio' || card.runtime.audioStage === 'comparison'
    || !state.settings.audio || !card.runtime.chainId || !event.mediaId) return state;
  const media = [...(card.runtime.media ?? []), event.mediaId];
  const chainId = card.runtime.chainId;
  return {
    ...updateCard(state, card, 1, { ...card.runtime, media }, 'resolved'),
    pendingEvents: [...state.pendingEvents, {
      id: card.instanceId + ':follow-up', parentInstanceId: card.instanceId, chainId,
      type: card.runtime.audioStage === 'first' ? 'challenger' : 'comparison',
      template: card.template, media, minEligibleDraw: state.totalDraws + card.template.config.minDrawSpacing + 1,
      eligibleRound: state.currentRound,
    }],
  } satisfies CupCourtSession;
}

function choose(state: CupCourtSession, choice: Choice) {
  const card = state.currentCard;
  if (!card) return state;
  const { interactionType } = card.template;
  const valid = (interactionType === 'liar_bluff' && card.stageIndex === 3 && choice !== 'tie')
    || (interactionType === 'duel' && card.stageIndex === 2)
    || (interactionType === 'delayed_audio' && card.runtime.audioStage === 'comparison' && card.stageIndex === 0);
  return valid
    ? updateCard(state, card, card.stageIndex + 1, { ...card.runtime, choice }, interactionType === 'liar_bluff' ? 'active' : 'resolved')
    : state;
}

function endLoop(state: CupCourtSession, packs: Pack[]) {
  if (state.drawsThisRound === 0) return state;
  const completedRoundLengths = [...state.completedRoundLengths, state.drawsThisRound].slice(-24);
  const next = {
    ...state, currentRound: state.currentRound + 1, completedRoundLengths, drawsThisRound: 0,
    estimatedRoundLength: estimateRoundLength(completedRoundLengths), notice: null,
  };
  next.activeEffects = expireEffects(next);
  const card = next.currentCard;
  if (!card || card.template.interactionType === 'simple' || card.status === 'resolved') return draw(next, packs);
  return { ...next, notice: 'New round. Finish or skip this card to keep drawing.' };
}

function evolve(state: CupCourtSession, event: Exclude<GameEvent, { type: 'undo' }>, packs: Pack[]): CupCourtSession {
  const card = state.currentCard;
  switch (event.type) {
    case 'tap':
      return card ? tap(state, card, event.now, packs) : state;
    case 'draw':
      return card ? state : draw(state, packs);
    case 'skip':
      if (!card) return state;
      return draw({ ...cancelAudio(state, card.runtime.chainId), notice: null }, packs);
    case 'return': {
      if (!card || card.template.interactionType !== 'escalation') return state;
      const level = (card.runtime.level ?? 1) + 1;
      if (level > card.template.config.levels.length) return state;
      return draw({
        ...state, notice: `Returned at level ${level}.`,
        escalatedCards: [...state.escalatedCards, {
          template: card.template, sourceInstanceId: card.instanceId, level,
          minEligibleDraw: state.totalDraws + card.template.config.minDrawSpacing + 1,
        }],
      }, packs);
    }
    case 'redirect':
      return card?.template.interactionType === 'nomination_reveal' && card.template.config.redirect && card.stageIndex === 1 && !card.runtime.redirected
        ? updateCard(state, card, 1, { ...card.runtime, redirected: true })
        : state;
    case 'recorded':
      return recorded(state, event);
    case 'choose':
      return choose(state, event.choice);
    case 'media_missing': {
      const pending = state.pendingEvents.find(entry => entry.media.includes(event.mediaId));
      if (card?.runtime.media?.includes(event.mediaId)) {
        return draw({ ...cancelAudio(state, card.runtime.chainId), notice: 'A recording was unavailable. Meow Court was skipped.' }, packs);
      }
      return pending ? { ...cancelAudio(state, pending.chainId), notice: 'A recording was unavailable. Meow Court was canceled.' } : state;
    }
    case 'end_loop':
      return endLoop(state, packs);
    case 'dismiss_rule':
      return state.activeEffects.some(effect => effect.id === event.id)
        ? { ...state, activeEffects: state.activeEffects.filter(effect => effect.id !== event.id), notice: 'Rule dismissed.' }
        : state;
    case 'settings': {
      const parsed = settingsSchema.safeParse(event.settings);
      if (!parsed.success || !packs.some(pack => pack.id === parsed.data.packId)
        || JSON.stringify(parsed.data) === JSON.stringify(state.settings)) return state;
      const deckState = parsed.data.packId === state.settings.packId ? state.deckState : { ...state.deckState, cycleSeen: [] };
      const next = { ...state, settings: parsed.data, deckState };
      if (state.settings.audio && !next.settings.audio) {
        next.pendingEvents = [];
        if (card?.template.interactionType === 'delayed_audio') {
          return draw({ ...next, notice: 'Recording is off. The audio challenge was canceled.' }, packs);
        }
      }
      return card ? next : draw(next, packs);
    }
    case 'add_cards': {
      const cards = new Map(state.customCards.map(item => [item.id, item]));
      let changed = false;
      for (const entry of event.cards) {
        const parsed = cardSchema.safeParse(entry);
        if (!parsed.success || cards.has(parsed.data.id) || cards.size >= maxCustomCards) continue;
        cards.set(parsed.data.id, parsed.data);
        changed = true;
      }
      if (!changed) return state;
      const next = { ...state, customCards: [...cards.values()], notice: 'Custom card added to this deck.' };
      return card ? next : draw(next, packs);
    }
  }
}

export function mediaInSave(save: SaveGame | null) {
  const refs = new Set<string>();
  for (const state of [save?.state, save?.undo?.state]) {
    if (!state) continue;
    for (const id of state.currentCard?.runtime.media ?? []) refs.add(id);
    for (const event of state.pendingEvents) for (const id of event.media) refs.add(id);
  }
  return refs;
}

export function reduceGame(save: SaveGame, event: GameEvent, packs: Pack[]): GameTransition {
  const state = save.state;
  let next: SaveGame;
  if (event.type === 'undo') {
    if (!save.undo) return { save, deleteMedia: [] };
    const previous = save.undo.state;
    next = {
      state: {
        ...previous, updatedAt: event.now, notice: save.undo.type === 'loop' ? 'Loop restored.' : 'Draw undone.',
        deckState: { ...previous.deckState, serial: Math.max(previous.deckState.serial, state.deckState.serial) },
      },
      undo: null, revision: save.revision + 1,
    };
  } else {
    const evolved = evolve(state, event, packs);
    if (evolved === state) return { save, deleteMedia: [] };
    const cardChanged = state.currentCard?.instanceId !== evolved.currentCard?.instanceId;
    const audioExit = state.currentCard?.template.interactionType === 'delayed_audio'
      && (event.type === 'skip' || event.type === 'media_missing' || (cardChanged && state.currentCard.runtime.audioStage === 'comparison'));
    let undo: SaveGame['undo'] = null;
    if (event.type === 'end_loop') undo = { type: 'loop', state };
    else if (cardChanged && !audioExit && ['tap', 'skip', 'return', 'draw'].includes(event.type)) undo = { type: 'draw', state };
    next = { state: { ...evolved, updatedAt: event.now }, revision: save.revision + 1, undo };
  }
  const retained = mediaInSave(next);
  return { save: next, deleteMedia: [...mediaInSave(save)].filter(id => !retained.has(id)) };
}
