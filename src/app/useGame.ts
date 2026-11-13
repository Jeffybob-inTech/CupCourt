import { useCallback, useEffect, useRef, useState } from 'react';
import { defaultPacks } from '../cards/seedCards.ts';
import { mediaInSave, reduceGame, startGame } from '../game/engine.ts';
import type { CardDefinition, GameEvent, GameSettings, Pack, SaveGame } from '../game/types.ts';
import { commitGame, readDraftCards, readGame, readPacks, readPreferences, recording, saveDraftCards, savePacks, savePreferences } from '../lib/indexedDb.ts';
import { fetchCatalog } from '../lib/supabase.ts';
import { randomId } from '../lib/random.ts';

type PlayerEvent = GameEvent extends infer Event ? Event extends { now: number } ? Omit<Event, 'now'> : never : never;

function withDefaults(packs: Pack[]) {
  return [...new Map([...defaultPacks, ...packs].map(pack => [pack.id, pack])).values()];
}

function message(error: unknown) {
  return error instanceof Error ? error.message : 'Cup Court could not save that change.';
}

export function useGame() {
  const [saved, setSaved] = useState<SaveGame | null>(null);
  const latest = useRef<SaveGame | null>(null);
  const [loading, setLoading] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [warning, setWarning] = useState<string | null>(null);
  const [packs, setPacks] = useState(defaultPacks);
  const [preferences, setPreferences] = useState<GameSettings>(readPreferences);
  const [localCards, setLocalCards] = useState<CardDefinition[]>(readDraftCards);
  const invalid = useRef(false);
  const memoryOnly = useRef(false);

  const setSave = useCallback((next: SaveGame | null) => {
    latest.current = next;
    setSaved(next);
  }, []);

  const loadGame = useCallback(async () => {
    try {
      const { save, invalid: bad } = await readGame();
      memoryOnly.current = false;
      invalid.current = bad;
      setWarning(bad ? 'The saved game could not be read. Starting a new game will replace it.' : null);
      setSave(save);
      return save;
    } catch {
      memoryOnly.current = true;
      setWarning('Browser storage is unavailable. This game can run in this tab, but it cannot resume after a refresh.');
      return latest.current;
    } finally {
      setLoading(false);
    }
  }, [setSave]);

  useEffect(() => { void loadGame(); }, [loadGame]);
  useEffect(() => {
    const controller = new AbortController();
    let mounted = true;
    void (async () => {
      const cached = await readPacks().catch(() => []);
      if (mounted && cached.length) setPacks(withDefaults(cached));
      const remote = await fetchCatalog(controller.signal).catch(() => []);
      if (mounted && remote.length) {
        setPacks(withDefaults(remote));
        void savePacks(remote).catch(() => undefined);
      }
    })();
    return () => { mounted = false; controller.abort(); };
  }, []);

  async function exclusive(work: () => Promise<void>) {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    try {
      if (!memoryOnly.current) setWarning(null);
      await work();
      return true;
    } catch (error) {
      setWarning(message(error));
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function apply(event: GameEvent, audio?: Blob) {
    const base = latest.current;
    if (!base) return;
    const outcome = reduceGame(base, event, packs);
    if (outcome.save === base) {
      if (audio) throw new Error('That recording no longer belongs to the current card.');
      return;
    }
    if (memoryOnly.current && audio) throw new Error('This browser could not save the recording. You can skip this challenge.');
    if (!memoryOnly.current) {
      await commitGame(base, outcome.save, {
        deleteMedia: outcome.deleteMedia,
        recording: audio && event.type === 'recorded' ? { id: event.mediaId, blob: audio, sessionId: base.state.id } : undefined,
      });
    }
    setSave(outcome.save);
  }

  const dispatch = (event: PlayerEvent) => exclusive(() => apply({ ...event, now: Date.now() } as GameEvent));

  async function start() {
    return exclusive(async () => {
      const selected = packs.some(pack => pack.id === preferences.packId) ? preferences : { ...preferences, packId: defaultPacks[0].id };
      const next = startGame({
        id: randomId(), now: Date.now(), seed: crypto.getRandomValues(new Uint32Array(1))[0],
        settings: selected, customCards: localCards,
      }, packs);
      if (!memoryOnly.current) await commitGame(latest.current, next, { replace: true, replaceInvalid: invalid.current });
      invalid.current = false;
      setSave(next);
      saveDraftCards([]);
      setLocalCards([]);
      setPlaying(true);
    });
  }

  async function resume() {
    return exclusive(async () => {
      const current = await loadGame();
      if (!current) {
        setPlaying(false);
        return;
      }
      if (!memoryOnly.current) {
        const liveMedia = mediaInSave({ ...current, undo: null });
        for (const id of liveMedia) {
          if (!await recording(id, current.state.id)) await apply({ type: 'media_missing', mediaId: id, now: Date.now() });
        }
        const base = latest.current;
        if (base?.undo) {
          const undoOnly = [...mediaInSave(base)].filter(id => !liveMedia.has(id));
          const blobs = await Promise.all(undoOnly.map(id => recording(id, base.state.id)));
          if (blobs.some(blob => blob === null)) {
            const next = { ...base, revision: base.revision + 1, undo: null };
            await commitGame(base, next, { deleteMedia: undoOnly });
            setSave(next);
          }
        }
      }
      setPlaying(true);
    });
  }

  function restart() {
    return exclusive(async () => {
      if (!memoryOnly.current) await commitGame(latest.current, null, { replace: true, replaceInvalid: invalid.current });
      invalid.current = false;
      setSave(null);
      setPlaying(false);
      saveDraftCards([]);
      setLocalCards([]);
    });
  }

  async function changeSettings(settings: GameSettings) {
    const ok = !playing || await dispatch({ type: 'settings', settings });
    if (ok) {
      savePreferences(settings);
      setPreferences(settings);
    }
    return ok;
  }

  async function addCards(cards: CardDefinition[], sessionId?: string) {
    if (sessionId) return exclusive(async () => {
      if (latest.current?.state.id !== sessionId) throw new Error('This room belongs to an earlier game.');
      await apply({ type: 'add_cards', cards, now: Date.now() });
    });
    if (playing) return dispatch({ type: 'add_cards', cards });
    const next = [...localCards, ...cards].slice(0, 120);
    saveDraftCards(next);
    setLocalCards(next);
    return true;
  }

  function storeRecording(instanceId: string, blob: Blob) {
    return exclusive(() => apply({
      type: 'recorded', now: Date.now(), instanceId, mediaId: randomId(),
    }, blob));
  }

  return {
    saved, playing, loading, busy, warning, packs, preferences, localCards,
    dispatch, start, resume, restart, changeSettings, addCards, storeRecording,
    home: () => setPlaying(false), reload: loadGame,
  };
}
