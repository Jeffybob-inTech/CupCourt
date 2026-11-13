import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultPacks, partyCards } from '../src/cards/seedCards.ts';
import { reduceGame, startGame } from '../src/game/engine.ts';
import { defaultSettings } from '../src/game/types.ts';
import { commitGame, readGame, recording, resetStorageConnection, restoreSave, SessionConflict } from '../src/lib/indexedDb.ts';

afterEach(async () => {
  const { save } = await readGame();
  if (save) await commitGame(save, null, { replace: true });
  resetStorageConnection();
  localStorage.clear();
});

describe('local game persistence', () => {
  it('restores a revealed card and persists a recovery pointer', async () => {
    const initial = startGame({ id: 'session-one', now: 1, seed: 8 }, defaultPacks);
    await commitGame(null, initial);
    const { save } = reduceGame(initial, { type: 'tap', now: 2 }, defaultPacks);
    await commitGame(initial, save);
    resetStorageConnection();
    expect((await readGame()).save).toEqual(save);
    expect((await readGame()).save?.state.currentCard?.stageIndex).toBe(1);
    expect(localStorage.getItem('cup-court:last-session')).toBe('session-one');
  });

  it('atomically stores recording metadata and blob, rejects concurrent updates and clears on restart', async () => {
    const template = partyCards.find(card => card.slug === 'first-meow')!;
    const packs = [{ id: 'audio', name: 'Audio', description: '', entries: [{ card: template, weight: 1 }] }];
    const initial = startGame({ id: 'audio-session', now: 1, seed: 8, settings: { ...defaultSettings, packId: 'audio' } }, packs);
    await commitGame(null, initial);
    const { save } = reduceGame(initial, {
      type: 'recorded', instanceId: initial.state.currentCard!.instanceId, mediaId: 'meow', now: 2,
    }, packs);
    const blob = new NodeBlob(['recording'], { type: 'audio/webm' }) as Blob;
    await commitGame(initial, save, { recording: { id: 'meow', sessionId: 'audio-session', blob } });
    await expect(commitGame(initial, null, { replace: true })).rejects.toBeInstanceOf(SessionConflict);
    expect((await readGame()).save).toEqual(save);
    expect((await recording('meow', 'audio-session'))?.size).toBe(blob.size);
    expect(await recording('meow', 'different-session')).toBeNull();
    await commitGame(save, null, { replace: true });
    expect(await recording('meow', 'audio-session')).toBeNull();
    expect((await readGame()).save).toBeNull();
  });

  it('migrates v1 settings and drops incompatible undo data', () => {
    const current = startGame({ id: 'older', now: 1, seed: 1 }, defaultPacks);
    const legacy = JSON.parse(JSON.stringify(current));
    legacy.state.schemaVersion = 1;
    delete legacy.state.settings.haptics;
    delete legacy.state.deckState.cycleSeen;
    legacy.undo = { version: 1 };
    const result = restoreSave(legacy);
    expect(result?.state.schemaVersion).toBe(2);
    expect(result?.state.settings.haptics).toBe(false);
    expect(result?.state.deckState.cycleSeen).toEqual([]);
    expect(result?.undo).toBeNull();
    expect(restoreSave({ state: { schemaVersion: 99 } })).toBeNull();
  });
});
