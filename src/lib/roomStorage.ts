import { hostRoomSchema, roomTokenSchema } from '../../supabase/functions/_shared/room-schema.ts';
import type { GuestRoom } from '../../supabase/functions/_shared/room-schema.ts';

const hostKey = (sessionId: string) => `cup-court:host:${sessionId}`;
const playerKey = (code: string) => `cup-court:player:${code}`;
const retiredPrefix = 'cup-court:retired-host:';

export function readGuestRoom(sessionId: string) {
  try {
    const data = hostRoomSchema.safeParse(JSON.parse(localStorage.getItem(hostKey(sessionId)) ?? 'null'));
    if (data.success && Date.parse(data.data.expiresAt) > Date.now()) return data.data;
  } catch {
    // Local play can continue when browser storage is unavailable.
  }
  return null;
}

export function saveGuestRoom(sessionId: string, room: GuestRoom | null) {
  try {
    if (room) localStorage.setItem(hostKey(sessionId), JSON.stringify(room));
    else localStorage.removeItem(hostKey(sessionId));
  } catch {
    // The host can moderate while the room panel remains open.
  }
}

export function readPlayerToken(code: string) {
  try {
    const value = roomTokenSchema.safeParse(localStorage.getItem(playerKey(code)));
    return value.success ? value.data : null;
  } catch {
    return null;
  }
}

export function getOrCreatePlayerToken(code: string) {
  const saved = readPlayerToken(code);
  if (saved) return saved;
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  try {
    localStorage.setItem(playerKey(code), token);
  } catch {
    // The room can still be joined for the lifetime of this page.
  }
  return token;
}

export function forgetPlayerToken(code: string) {
  try { localStorage.removeItem(playerKey(code)); }
  catch { /* Storage may be unavailable. */ }
}

export function markGuestRoomRetired(sessionId: string) {
  try {
    if (readGuestRoom(sessionId)) localStorage.setItem(retiredPrefix + sessionId, '1');
  } catch {
    // An open room still expires on the server.
  }
}

// Only close games the host explicitly ended. A tab may have an older game in memory.
export async function closeRetiredRooms(closeRoom: (room: GuestRoom) => Promise<unknown>) {
  let keys: string[];
  try {
    keys = Object.keys(localStorage).filter(key => key.startsWith(retiredPrefix));
  } catch {
    return;
  }
  await Promise.all(keys.map(async key => {
    const id = key.slice(retiredPrefix.length);
    const room = readGuestRoom(id);
    try {
      if (room) await closeRoom(room);
      saveGuestRoom(id, null);
      localStorage.removeItem(key);
    } catch {
      // Keep the capability for another attempt when the host reconnects.
    }
  }));
}
