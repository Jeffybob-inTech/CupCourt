import type { CardDefinition, CupCourtSession, Pack } from './types.ts';

export function nextRandom(seed: number) {
  const nextSeed = (seed + 0x6d2b79f5) >>> 0;
  let value = Math.imul(nextSeed ^ (nextSeed >>> 15), nextSeed | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return { seed: nextSeed, value: ((value ^ (value >>> 14)) >>> 0) / 0x100000000 };
}

const intensityLevel = { chill: 0, party: 1, wild: 2 };
const openers = ['chosen-one', 'motivational-speaker', 'forbidden-word'];

export function isComplex(card: CardDefinition) {
  return ['liar_bluff', 'duel', 'delayed_audio'].includes(card.interactionType);
}

function allowed(card: CardDefinition, state: CupCourtSession) {
  const settings = state.settings;
  return settings.families.includes(card.family)
    && intensityLevel[card.intensity] <= intensityLevel[settings.intensity]
    && (settings.audio || card.interactionType !== 'delayed_audio')
    && (settings.physical || !card.physical)
    && (settings.miniGames || (card.family !== 'mini_game' && card.interactionType !== 'duel'));
}

function createsRule(card: CardDefinition) {
  return card.interactionType === 'persistent_rule'
    || (card.interactionType === 'team_formation' && Boolean(card.config.rule));
}

function canReplaceRule(card: CardDefinition, state: CupCourtSession) {
  const rule = card.interactionType === 'persistent_rule' ? card.config : card.interactionType === 'team_formation' ? card.config.rule : undefined;
  return Boolean(rule?.replacesKey && state.activeEffects.some(effect => effect.replacesKey === rule.replacesKey));
}

type Draw = { template: CardDefinition; seed: number; cycleSeen?: string[]; pending?: CupCourtSession['pendingEvents'][number]; escalation?: CupCourtSession['escalatedCards'][number] };

export function selectDraw(state: CupCourtSession, packs: Pack[]): Draw | null {
  const upcomingDraw = state.totalDraws + 1;
  const last = state.drawnCardHistory.at(-1);
  const pending = state.pendingEvents.find(event =>
    event.minEligibleDraw <= upcomingDraw && event.eligibleRound <= state.currentRound
    && event.template.interactionType === 'delayed_audio'
    && event.media.length === (event.type === 'challenger' ? 1 : 2)
    && allowed(event.template, state) && !last?.complex,
  );
  if (pending) return { template: pending.template, pending, seed: state.deckState.rng };

  const escalation = state.escalatedCards.find(entry =>
    entry.minEligibleDraw <= upcomingDraw && allowed(entry.template, state) && last?.slug !== entry.template.slug,
  );
  if (escalation) return { template: escalation.template, escalation, seed: state.deckState.rng };

  const pack = packs.find(item => item.id === state.settings.packId);
  const entries = new Map((pack?.entries ?? []).map(entry => [entry.card.slug, entry]));
  for (const card of state.customCards) entries.set(card.slug, { card, weight: 3 });
  const audioInProgress = state.pendingEvents.some(event => event.template.interactionType === 'delayed_audio');
  const eligible = [...entries.values()].filter(({ card }) =>
    allowed(card, state)
    && (card.interactionType !== 'delayed_audio' || !audioInProgress)
    && !state.escalatedCards.some(entry => entry.template.slug === card.slug)
    && (card.config.version === 1)
    && (card.interactionType !== 'simple' || !card.config.callbackFamily
      || state.drawnCardHistory.some(entry => entry.family === card.config.callbackFamily)),
  );
  const nonRepeating = eligible.filter(({ card }) => card.slug !== last?.slug);
  const pool = nonRepeating.length ? nonRepeating : eligible;
  const paced = pool.filter(({ card }) => !last?.complex || !isComplex(card));
  // A very small custom deck may offer only complex cards. Keep playing in that case.
  const candidates = paced.length ? paced : pool;
  if (!candidates.length) return null;

  const ruleLimit = candidates.filter(({ card }) =>
    state.activeEffects.length < 3 || !createsRule(card) || canReplaceRule(card, state),
  );
  const limited = ruleLimit.length ? ruleLimit : candidates;
  const seen = new Set(state.deckState.cycleSeen);
  if (!eligible.some(({ card }) => !seen.has(card.slug))) seen.clear();
  const unused = limited.filter(({ card }) => !seen.has(card.slug));
  const cycle = unused.length ? unused : limited;
  function selected(template: CardDefinition, seed: number): Draw {
    return { template, seed, cycleSeen: [...seen.add(template.slug)] };
  }
  const opener = cycle.find(({ card }) => card.slug === openers[state.totalDraws]);
  if (opener) return selected(opener.card, state.deckState.rng);

  const recent = new Set(state.drawnCardHistory.slice(-4).map(entry => entry.slug));
  const fresh = cycle.filter(({ card }) => !recent.has(card.slug));
  const variety = fresh.length ? fresh : cycle;
  const recentFamily = state.drawnCardHistory.slice(-2);
  const weighted = variety.map(entry => ({
    ...entry,
    weight: entry.weight * (recentFamily.length === 2 && recentFamily.every(item => item.family === entry.card.family) ? 0.4 : 1),
  }));
  const { seed, value } = nextRandom(state.deckState.rng);
  let cursor = value * weighted.reduce((sum, entry) => sum + entry.weight, 0);
  for (const entry of weighted) {
    cursor -= entry.weight;
    if (cursor < 0) return selected(entry.card, seed);
  }
  return selected(weighted[weighted.length - 1].card, seed);
}
