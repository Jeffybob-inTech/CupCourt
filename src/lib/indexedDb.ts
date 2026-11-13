import { openDB } from 'idb';
import type { DBSchema, IDBPDatabase } from 'idb';
import { z } from 'zod';
import { cardSchema } from '../../supabase/functions/_shared/card-schema.ts';
import { mediaInSave } from '../game/engine.ts';
import { defaultSettings, packSchema, saveSchema, settingsSchema } from '../game/types.ts';
import type { CardDefinition, GameSettings, Pack, SaveGame } from '../game/types.ts';

interface StoredAudio {
  id: string;
  sessionId: string;
  blob: Blob;
}
interface CupDB extends DBSchema {
  state: { key: 'current'; value: unknown };
  recordings: { key: string; value: StoredAudio; indexes: { 'by-session': string } };
  catalog: { key: 'packs'; value: unknown };
}
export class SessionConflict extends Error {
  constructor() {
    super('Cup Court changed in another tab. Resume the latest session to continue.');
    this.name = 'SessionConflict';
  }
}

let database: Promise<IDBPDatabase<CupDB>> | undefined;
function db() {
  database ??= openDB<CupDB>('cup-court', 2, {
    upgrade(database) {
      if (!database.objectStoreNames.contains('state')) database.createObjectStore('state');
      if (!database.objectStoreNames.contains('catalog')) database.createObjectStore('catalog');
      if (!database.objectStoreNames.contains('recordings')) {
        database.createObjectStore('recordings', { keyPath: 'id' }).createIndex('by-session', 'sessionId');
      }
    },
  }).catch(error => {
    database = undefined;
    throw error;
  });
  return database;
}

export function resetStorageConnection() {
  if (database) void database.then(connection => connection.close(), () => undefined);
  database = undefined;
}

const previousSave = z.object({
  state: z.object({ schemaVersion: z.literal(1), settings: z.record(z.string(), z.unknown()) }).passthrough(),
  revision: z.number().int().min(0).default(0),
});

export function restoreSave(value: unknown): SaveGame | null {
  const current = saveSchema.safeParse(value);
  if (current.success) return current.data;
  const previous = previousSave.safeParse(value);
  if (!previous.success) return null;
  const { state, revision } = previous.data;
  const migrated = saveSchema.safeParse({
    state: { ...state, schemaVersion: 2, settings: { ...defaultSettings, ...state.settings } },
    revision, undo: null,
  });
  return migrated.success ? migrated.data : null;
}

export async function readGame() {
  const value = await (await db()).get('state', 'current');
  const save = restoreSave(value);
  return { save, invalid: value !== undefined && save === null };
}

function updateRecoveryPointer(save: SaveGame | null) {
  try {
    if (save) localStorage.setItem('cup-court:last-session', save.state.id);
    else localStorage.removeItem('cup-court:last-session');
  } catch {
    // Game state and audio remain in IndexedDB.
  }
}

export async function commitGame(
  expected: SaveGame | null, next: SaveGame | null,
  changes: { recording?: StoredAudio; deleteMedia?: string[]; replace?: boolean; replaceInvalid?: boolean } = {},
) {
  const connection = await db();
  const tx = connection.transaction(['state', 'recordings'], 'readwrite');
  const states = tx.objectStore('state');
  const audio = tx.objectStore('recordings');
  const actualValue = await states.get('current');
  const actual = restoreSave(actualValue);
  const invalidValue = actualValue !== undefined && actual === null;
  if (actual?.state.id !== expected?.state.id || actual?.revision !== expected?.revision || (invalidValue && !changes.replaceInvalid)) {
    await tx.done;
    throw new SessionConflict();
  }
  if (changes.replace) {
    if (actual) {
      const keys = await audio.index('by-session').getAllKeys(actual.state.id);
      await Promise.all(keys.map(key => audio.delete(key)));
    } else if (invalidValue) await audio.clear();
  }
  if (changes.recording && next && mediaInSave(next).has(changes.recording.id)) await audio.put(changes.recording);
  await Promise.all((changes.deleteMedia ?? []).map(id => audio.delete(id)));
  if (next) await states.put(next, 'current');
  else await states.delete('current');
  await tx.done;
  updateRecoveryPointer(next);
}

export async function recording(id: string, sessionId: string) {
  const audio = await (await db()).get('recordings', id);
  return audio?.sessionId === sessionId ? audio.blob : null;
}

export async function readPacks() {
  const data = z.array(packSchema).safeParse(await (await db()).get('catalog', 'packs'));
  return data.success ? data.data : [];
}

export async function savePacks(packs: Pack[]) {
  await (await db()).put('catalog', packs, 'packs');
}

const preferencesKey = 'cup-court:preferences';
export function readPreferences(): GameSettings {
  try {
    const value = JSON.parse(localStorage.getItem(preferencesKey) ?? '{}');
    const result = settingsSchema.safeParse({ ...defaultSettings, ...value });
    if (result.success) return result.data;
  } catch {
    // Storage can be unavailable in private browsing.
  }
  return defaultSettings;
}
export function savePreferences(settings: GameSettings) {
  try {
    localStorage.setItem(preferencesKey, JSON.stringify(settings));
  } catch {
    // Preferences are optional.
  }
}

const draftCardsKey = 'cup-court:draft-cards';
export function readDraftCards() {
  try {
    const raw = JSON.parse(localStorage.getItem(draftCardsKey) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, 120).flatMap(item => {
      const card = cardSchema.safeParse(item);
      return card.success ? [card.data] : [];
    });
  } catch {
    return [];
  }
}
export function saveDraftCards(cards: CardDefinition[]) {
  try {
    if (cards.length) localStorage.setItem(draftCardsKey, JSON.stringify(cards));
    else localStorage.removeItem(draftCardsKey);
  } catch {
    // The cards remain available in this tab.
  }
}

export const roomSchema = z.strictObject({
  code: z.string().regex(/^[a-f0-9]{20}$/),
  token: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.string(),
});
export type GuestRoom = z.infer<typeof roomSchema>;
export function readGuestRoom(sessionId: string) {
  try {
    const data = roomSchema.safeParse(JSON.parse(localStorage.getItem(`cup-court:host:${sessionId}`) ?? 'null'));
    if (data.success && Date.parse(data.data.expiresAt) > Date.now()) return data.data;
  } catch {
    // The active session can play even when the host credential is unavailable.
  }
  return null;
}
export function saveGuestRoom(sessionId: string, room: GuestRoom | null) {
  try {
    const key = `cup-court:host:${sessionId}`;
    if (room) localStorage.setItem(key, JSON.stringify(room));
    else localStorage.removeItem(key);
  } catch {
    // A host can still moderate while the panel stays open.
  }
}
