import { z } from 'zod';
import { cardSchema, submissionSchema } from '../../supabase/functions/_shared/card-schema.ts';
import type { GuestDraft } from '../../supabase/functions/_shared/card-schema.ts';
import { packSchema } from '../game/types.ts';
import type { Pack } from '../game/types.ts';
import { roomSchema } from './indexedDb.ts';
import type { GuestRoom } from './indexedDb.ts';

const url = import.meta.env.VITE_SUPABASE_URL?.replace(/\/$/, '');
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const configUrl = z.url({ protocol: /^https?$/ }).safeParse(url);
export const guestRoomsConfigured = configUrl.success && Boolean(publishableKey);
let catalogClient: Promise<import('@supabase/supabase-js').SupabaseClient> | undefined;

export async function fetchCatalog(signal: AbortSignal): Promise<Pack[]> {
  if (!configUrl.success || !publishableKey) return [];
  const endpoint = configUrl.data;
  catalogClient ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(endpoint, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } }),
  );
  const supabase = await catalogClient;
  const { data, error } = await supabase.from('card_packs')
    .select('slug,name,description,pack_cards(weight,cards(*))').order('slug').abortSignal(signal);
  if (error) throw error;
  const packs: Pack[] = [];
  for (const row of data ?? []) {
    const entries = [];
    for (const membership of row.pack_cards ?? []) {
      const card = Array.isArray(membership.cards) ? membership.cards[0] : membership.cards;
      if (!card) continue;
      const parsed = cardSchema.safeParse({
        id: card.slug ?? card.id, slug: card.slug ?? card.id, family: card.family, primaryAction: card.primary_action,
        title: card.title, description: card.description, intensity: card.intensity, interactionType: card.interaction_type,
        actions: card.actions, modifiers: card.modifiers, config: card.config, minPlayers: card.min_players,
        maxPlayers: card.max_players, expectedDurationSeconds: card.expected_duration_seconds, physical: card.physical,
      });
      if (parsed.success) entries.push({ card: parsed.data, weight: membership.weight });
    }
    const parsed = packSchema.safeParse({ id: row.slug, name: row.name, description: row.description ?? '', entries });
    if (parsed.success && parsed.data.entries.length) packs.push(parsed.data);
  }
  return packs;
}

const submission = z.strictObject({
  id: z.uuid(), draft: submissionSchema,
  status: z.enum(['pending', 'approved', 'rejected']), createdAt: z.string(),
});
export type GuestSubmission = z.infer<typeof submission>;

async function request<T>(body: unknown, schema: z.ZodType<T>, token?: string) {
  if (!guestRoomsConfigured || !url || !publishableKey) throw new Error('Guest submissions need a configured Supabase project.');
  let response: Response;
  try {
    response = await fetch(`${url}/functions/v1/cup-court`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: publishableKey, ...(token ? { 'x-host-token': token } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new Error('The guest server is unreachable. Check your connection and retry.');
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof payload?.error === 'string' ? payload.error : 'The guest server could not complete this request.');
  return schema.parse(payload);
}
export const createGuestRoom = () => request({ operation: 'create' }, roomSchema);
export const listGuestCards = (room: GuestRoom) => request({ operation: 'list', code: room.code }, z.array(submission), room.token);
export const moderateGuestCard = (room: GuestRoom, id: string, status: 'approved' | 'rejected') =>
  request({ operation: 'review', code: room.code, id, status }, submission, room.token);
export const closeGuestRoom = (room: GuestRoom) => request({ operation: 'close', code: room.code }, z.object({ ok: z.literal(true) }), room.token);
export const guestRoomStatus = (code: string) => request({ operation: 'status', code }, z.object({ open: z.boolean() }));
export const submitGuestCard = (code: string, draft: GuestDraft, trap: string, requestId: string) =>
  request({ operation: 'submit', code, draft, trap, requestId }, z.object({ ok: z.literal(true) }));
