import { describe, expect, it } from 'vitest';
import { defaultPacks, partyCards } from '../src/cards/seedCards.ts';
import { createCustomCard } from '../src/game/cardCreator.ts';
import type { CardDraft } from '../src/game/cardCreator.ts';
import { mediaInSave, reduceGame, startGame } from '../src/game/engine.ts';
import { presentCard } from '../src/game/cardPresentation.ts';
import { estimateRoundLength } from '../src/game/roundEstimator.ts';
import { defaultSettings } from '../src/game/types.ts';
import type { GameEvent, GameSettings, Pack, SaveGame } from '../src/game/types.ts';
import { restoreSave } from '../src/lib/indexedDb.ts';
import { cardSchema } from '../supabase/functions/_shared/card-schema.ts';

const pick = (slug: string) => partyCards.find(card => card.slug === slug)!;
const pack = (...slugs: string[]): Pack => ({
  id: 'test-pack', name: 'Test Pack', description: '', entries: slugs.map(slug => ({ card: pick(slug), weight: 1 })),
});
type Input = GameEvent extends infer Event ? Event extends { now: number } ? Omit<Event, 'now'> : never : never;
function game(packs = defaultPacks, seed = 17, options: Partial<GameSettings> = {}) {
  let now = 100;
  let saved = startGame({
    id: 'test', now, seed, settings: { ...defaultSettings, packId: packs[0].id, ...options },
  }, packs);
  return {
    event(event: Input) {
      const next = reduceGame(saved, { ...event, now: ++now }, packs);
      saved = next.save;
      return next;
    },
    get saved() { return saved; },
    get state() { return saved.state; },
    get card() { return saved.state.currentCard!; },
    set saved(value: SaveGame) { saved = value; },
  };
}

describe('draw and loop engine', () => {
  it('starts immediately with a single main draw and restores its exact state', () => {
    const run = game();
    expect(run.state.currentRound).toBe(1);
    expect(run.state.drawsThisRound).toBe(1);
    expect(run.state.estimatedRoundLength).toBeNull();
    expect(run.card.template.slug).toBe('chosen-one');
    expect(restoreSave(JSON.parse(JSON.stringify(run.saved)))).toEqual(run.saved);
  });

  it('reveals a Court challenge without counting another draw and undo gives draws unique identities', () => {
    const run = game();
    const first = run.card.instanceId;
    run.event({ type: 'tap' });
    expect(run.state.totalDraws).toBe(1);
    expect(run.card.instanceId).toBe(first);
    expect(presentCard(run.card).text).toContain('three objects');
    run.event({ type: 'tap' });
    const second = run.card.instanceId;
    expect(run.state.totalDraws).toBe(2);
    run.event({ type: 'undo' });
    expect(run.card.instanceId).toBe(first);
    expect(run.card.stageIndex).toBe(1);
    run.event({ type: 'tap' });
    expect(run.card.instanceId).not.toBe(second);
    expect(run.card.template.slug).toBe('motivational-speaker');
  });

  it('starts a group rule, expires it at a loop boundary and restores it on undo', () => {
    const run = game();
    for (let step = 0; step < 4; step++) run.event({ type: 'tap' });
    expect(run.state.activeEffects[0].text).toContain('literally');
    const snapshot = run.saved.state;
    run.event({ type: 'end_loop' });
    expect(run.state.currentRound).toBe(2);
    expect(run.state.activeEffects).toEqual([]);
    expect(run.state.estimatedRoundLength).toBe(snapshot.drawsThisRound);
    run.event({ type: 'undo' });
    expect(run.state.currentRound).toBe(1);
    expect(run.state.activeEffects).toEqual(snapshot.activeEffects);
  });

  it('defers an unresolved interaction across a loop without incrementing the new draw count', () => {
    const run = game([pack('chosen-one', 'motivational-speaker')]);
    const original = run.card;
    run.event({ type: 'end_loop' });
    expect(run.card).toEqual(original);
    expect(run.state.drawsThisRound).toBe(0);
    expect(run.state.estimatedRoundLength).toBeNull();
    const previous = run.saved;
    run.event({ type: 'end_loop' });
    expect(run.saved).toBe(previous);
    run.event({ type: 'undo' });
    expect(run.state.drawsThisRound).toBe(1);
    expect(run.state.currentRound).toBe(1);
  });

  it('estimates two completed loops and adapts gradually while ignoring accidental short loops', () => {
    const run = game([pack('motivational-speaker', 'the-alibi')]);
    for (let step = 0; step < 3; step++) run.event({ type: 'tap' });
    run.event({ type: 'end_loop' });
    expect(run.state.estimatedRoundLength).toBe(4);
    for (let step = 0; step < 5; step++) run.event({ type: 'tap' });
    run.event({ type: 'end_loop' });
    expect(run.state.estimatedRoundLength).toBe(5);
    for (let step = 0; step < 8; step++) run.event({ type: 'tap' });
    run.event({ type: 'end_loop' });
    expect(run.state.estimatedRoundLength).toBeCloseTo(6.4);
    expect(estimateRoundLength([1, 4, 6, 1])).toBe(5);
  });

  it('caps active rules, replaces keyed rules, and expires draw-limited effects', () => {
    const run = game([pack('forbidden-word', 'no-letter-e')]);
    run.event({ type: 'tap' });
    run.event({ type: 'tap' });
    expect(run.state.activeEffects).toHaveLength(1);
    expect(run.state.activeEffects[0].text).toContain('literally');
    expect(run.state.notice).toContain('replaced');
    const drawRules = game([pack('no-letter-e', 'motivational-speaker', 'the-alibi', 'weather-report', 'bad-expert')]);
    drawRules.saved = { ...drawRules.saved, state: { ...drawRules.state, activeEffects: [{
      id: 'old', sourceInstanceId: 'source', text: 'Temporary', scope: 'group', startRound: 1,
      startDraw: 1, expiresDraw: 3, expiresRound: null,
    }] } };
    drawRules.event({ type: 'skip' });
    expect(drawRules.state.activeEffects.some(effect => effect.id === 'old')).toBe(true);
    drawRules.event({ type: 'skip' });
    expect(drawRules.state.activeEffects.some(effect => effect.id === 'old')).toBe(false);
    const capped = game([pack('titles-only')]);
    capped.saved = { ...capped.saved, state: { ...capped.state, activeEffects: ['a', 'b', 'c'].map(id => ({
      id, sourceInstanceId: id, text: id, scope: 'group', startRound: 1, startDraw: 1, expiresDraw: null, expiresRound: null,
    })) } };
    capped.event({ type: 'tap' });
    expect(capped.state.activeEffects.map(item => item.id)).not.toContain('a');
    expect(capped.state.activeEffects).toHaveLength(3);
    expect(capped.state.notice).toContain('oldest');
  });

  it('honors pack and family changes on future draws without replacing the active card', () => {
    const run = game();
    const current = run.card.instanceId;
    run.event({ type: 'settings', settings: { ...run.state.settings, packId: 'classic-cup', families: ['personal'], intensity: 'chill' } });
    expect(run.card.instanceId).toBe(current);
    run.event({ type: 'tap' });
    run.event({ type: 'tap' });
    for (let step = 0; step < 18; step++) {
      expect(run.card.template.family).toBe('personal');
      expect(run.card.template.intensity).toBe('chill');
      run.event({ type: 'tap' });
    }
  });

  it('deterministically reshuffles a small deck and avoids immediate duplicates', () => {
    const packs = [pack('wrong-subtitles', 'the-alibi', 'weather-report')];
    const a = game(packs);
    const b = game(packs);
    let last = '';
    for (let step = 0; step < 30; step++) {
      expect(a.card.template.slug).toBe(b.card.template.slug);
      expect(a.card.template.slug).not.toBe(last);
      last = a.card.template.slug;
      if (step % 3 === 2) expect(new Set(a.state.drawnCardHistory.slice(-3).map(entry => entry.slug)).size).toBe(3);
      a.event({ type: 'tap' });
      b.event({ type: 'tap' });
    }
  });
});

describe('staged games and callbacks', () => {
  it('reschedules escalations with complete intervening draws, capped at three levels', () => {
    const run = game([pack('impression-ladder', 'wrong-subtitles', 'weather-report')]);
    while (run.card.template.slug !== 'impression-ladder') run.event({ type: 'tap' });
    const initial = run.state.totalDraws;
    run.event({ type: 'return' });
    expect(run.state.escalatedCards[0].minEligibleDraw).toBe(initial + 5);
    while (run.state.totalDraws < initial + 5) run.event({ type: 'tap' });
    expect(run.card.runtime.level).toBe(2);
    run.event({ type: 'return' });
    for (let step = 0; step < 4; step++) run.event({ type: 'tap' });
    expect(run.card.runtime.level).toBe(3);
    const previous = run.saved;
    run.event({ type: 'return' });
    expect(run.saved).toBe(previous);
  });

  it('reveals team instructions and preserves the anonymously enforced effect', () => {
    const run = game([pack('shared-fate')]);
    run.event({ type: 'tap' });
    expect(run.state.activeEffects).toHaveLength(0);
    expect(run.state.totalDraws).toBe(1);
    run.event({ type: 'tap' });
    expect(run.state.activeEffects[0].scope).toBe('team');
    run.event({ type: 'dismiss_rule', id: run.state.activeEffects[0].id });
    expect(run.state.activeEffects).toHaveLength(0);
  });

  it('uses an actual earlier Court draw for a callback', () => {
    const run = game([pack('chosen-one', 'the-sequel')]);
    run.event({ type: 'tap' });
    run.event({ type: 'tap' });
    expect(run.card.runtime.callback).toBe('The Chosen One');
  });

  it('takes a private safe choice through hiding, opponent selection, and verdict without extra draws', () => {
    const run = game([pack('best-liar')]);
    const safe = run.card.runtime.safe;
    expect(safe).toBeDefined();
    expect(presentCard(run.card).title).toBe('The Best Liar');
    run.event({ type: 'tap' });
    expect(presentCard(run.card).title).toBe('For the Liar Only');
    run.event({ type: 'tap' });
    expect(presentCard(run.card).text).not.toContain('Velvet');
    run.event({ type: 'tap' });
    run.event({ type: 'choose', choice: safe! });
    expect(run.card.stageIndex).toBe(4);
    run.event({ type: 'tap' });
    expect(presentCard(run.card).text).toContain('found the safe option');
    expect(run.state.totalDraws).toBe(1);
    const outcomes = new Set(Array.from({ length: 20 }, (_, seed) => game([pack('best-liar')], seed).card.runtime.safe));
    expect(outcomes.size).toBe(2);
  });

  it('starts a timed duel with a persisted deadline and a tie or winner', () => {
    const run = game([pack('country-race')]);
    run.event({ type: 'tap' });
    expect(run.card.runtime.deadline).toBe(15101);
    const copy = restoreSave(JSON.parse(JSON.stringify(run.saved)));
    expect(copy?.state.currentCard?.runtime.deadline).toBe(15101);
    run.event({ type: 'tap' });
    run.event({ type: 'choose', choice: 'tie' });
    expect(presentCard(run.card).text).toContain('tie');
  });

  it('schedules two delayed recordings with prerequisites and cleans audio after the verdict', () => {
    const run = game([pack('first-meow', 'weather-report', 'the-alibi')], 17, { families: ['court'] });
    expect(run.card.runtime.audioStage).toBe('first');
    const first = run.card.instanceId;
    run.event({ type: 'recorded', instanceId: first, mediaId: 'one' });
    expect(run.state.pendingEvents[0].type).toBe('challenger');
    run.event({ type: 'settings', settings: { ...run.state.settings, families: ['court', 'personal'] } });
    for (let index = 0; index < 3; index++) {
      run.event({ type: 'tap' });
      expect(run.card.runtime.audioStage).toBeUndefined();
    }
    run.event({ type: 'tap' });
    expect(run.card.runtime.audioStage).toBe('challenger');
    expect(run.card.runtime.media).toEqual(['one']);
    run.event({ type: 'recorded', instanceId: run.card.instanceId, mediaId: 'two' });
    run.event({ type: 'end_loop' });
    expect(run.state.pendingEvents[0].media).toEqual(['one', 'two']);
    for (let index = 0; index < 3; index++) run.event({ type: 'tap' });
    expect(run.card.runtime.audioStage).toBe('comparison');
    run.event({ type: 'choose', choice: 'b' });
    expect(presentCard(run.card).text).toContain('Meow B wins');
    expect(run.event({ type: 'tap' }).deleteMedia.sort()).toEqual(['one', 'two']);
    expect(mediaInSave(run.saved).size).toBe(0);
  });

  it('cancels a refused recording and rejects a late asynchronous recording', () => {
    const run = game([pack('first-meow', 'weather-report')], 3, { families: ['court'] });
    const first = run.card.instanceId;
    run.event({ type: 'recorded', instanceId: first, mediaId: 'one' });
    const outcome = run.event({ type: 'skip' });
    expect(outcome.deleteMedia).toEqual(['one']);
    expect(run.state.pendingEvents).toEqual([]);
    expect(run.event({ type: 'recorded', instanceId: first, mediaId: 'two' }).save).toBe(outcome.save);
  });
});

describe('content validation', () => {
  it('validates 40+ distinct seeds with all five families', () => {
    expect(partyCards.length).toBeGreaterThanOrEqual(40);
    expect(new Set(partyCards.map(card => card.slug)).size).toBe(partyCards.length);
    expect(new Set(partyCards.map(card => card.family)).size).toBe(5);
    expect(partyCards.every(card => cardSchema.safeParse(card).success)).toBe(true);
  });

  it('creates a typed custom challenge and rejects malformed configuration', () => {
    const draft: CardDraft = {
      family: 'court', action: 'judge', title: 'Custom Court', description: 'Pick a friend.', intensity: 'party',
      template: 'nomination_reveal', redirect: true, reveal: 'Name an imaginary planet.', expiry: { type: 'manual' },
      levelTwo: '', levelThree: '', spacing: 4,
    };
    const parsed = createCustomCard(draft, 'custom-test');
    expect(parsed.success).toBe(true);
    const run = game();
    run.event({ type: 'add_cards', cards: [parsed.data!] });
    expect(run.state.customCards).toHaveLength(1);
    run.event({ type: 'add_cards', cards: [parsed.data!] });
    expect(run.state.customCards).toHaveLength(1);
    expect(createCustomCard({ ...draft, reveal: '' }, 'custom-bad').success).toBe(false);
    expect(cardSchema.safeParse({ ...parsed.data, config: { version: 1, execute: 'bad' } }).success).toBe(false);
  });
});
