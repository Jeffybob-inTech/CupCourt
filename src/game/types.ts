import { z } from 'zod';
import {
  cardSchema, families, familySchema, intensitySchema,
} from '../../supabase/functions/_shared/card-schema.ts';
import type { CardDefinition, Family, RuleExpiry } from '../../supabase/functions/_shared/card-schema.ts';

export type { CardDefinition, Family, Intensity, Action, Interaction, RuleExpiry } from '../../supabase/functions/_shared/card-schema.ts';
export { actions, families, intensities } from '../../supabase/functions/_shared/card-schema.ts';

export const settingsSchema = z.strictObject({
  packId: z.string().min(1),
  intensity: intensitySchema,
  families: z.array(familySchema).min(1).max(families.length),
  audio: z.boolean(),
  physical: z.boolean(),
  miniGames: z.boolean(),
  video: z.boolean(),
  haptics: z.boolean(),
});
export type GameSettings = z.infer<typeof settingsSchema>;

export const defaultSettings: GameSettings = {
  packId: 'party-mix', intensity: 'party', families: [...families],
  audio: true, physical: true, miniGames: true, video: false, haptics: false,
};

export const packSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  entries: z.array(z.strictObject({ card: cardSchema, weight: z.number().int().min(1).max(1000) })),
});
export type Pack = z.infer<typeof packSchema>;

const effectSchema = z.strictObject({
  id: z.string(), sourceInstanceId: z.string(), text: z.string(),
  scope: z.enum(['group', 'team', 'turn']),
  startRound: z.number().int().min(1), startDraw: z.number().int().min(1),
  expiresRound: z.number().int().min(1).nullable(),
  expiresDraw: z.number().int().min(1).nullable(),
  replacesKey: z.string().optional(),
});
export type ActiveEffect = z.infer<typeof effectSchema>;

const audioRefSchema = z.string().min(1);
const audioStage = z.enum(['first', 'challenger', 'comparison']);
export type AudioStage = z.infer<typeof audioStage>;
const choiceSchema = z.enum(['a', 'b', 'tie']);
export type Choice = z.infer<typeof choiceSchema>;
const runtimeSchema = z.strictObject({
  level: z.number().int().min(1).max(3).optional(),
  redirected: z.boolean().optional(),
  callback: z.string().optional(),
  safe: z.enum(['a', 'b']).optional(),
  choice: choiceSchema.optional(),
  deadline: z.number().int().min(0).optional(),
  audioStage: audioStage.optional(),
  chainId: z.string().optional(),
  media: z.array(audioRefSchema).max(2).optional(),
});
export const activeCardSchema = z.strictObject({
  instanceId: z.string(),
  template: cardSchema,
  stageIndex: z.number().int().min(0).max(6),
  status: z.enum(['active', 'waiting', 'resolved', 'canceled']),
  runtime: runtimeSchema,
});
export type ActiveCard = z.infer<typeof activeCardSchema>;
const pendingSchema = z.strictObject({
  id: z.string(), chainId: z.string(), parentInstanceId: z.string(),
  type: z.enum(['challenger', 'comparison']),
  template: cardSchema,
  minEligibleDraw: z.number().int().min(1),
  eligibleRound: z.number().int().min(1),
  media: z.array(audioRefSchema).min(1).max(2),
});
const escalationSchema = z.strictObject({
  template: cardSchema,
  sourceInstanceId: z.string(), level: z.number().int().min(2).max(3),
  minEligibleDraw: z.number().int().min(1),
});
const historySchema = z.strictObject({
  instanceId: z.string(), cardId: z.string(), slug: z.string(), family: familySchema,
  title: z.string(), round: z.number().int().min(1), complex: z.boolean(),
});
export const sessionSchema = z.strictObject({
  schemaVersion: z.literal(2),
  id: z.string(), createdAt: z.number().int(), updatedAt: z.number().int(),
  currentRound: z.number().int().min(1),
  totalDraws: z.number().int().min(0),
  drawsThisRound: z.number().int().min(0),
  completedRoundLengths: z.array(z.number().int().min(0)).max(24),
  estimatedRoundLength: z.number().positive().nullable(),
  currentCard: activeCardSchema.nullable(),
  drawnCardHistory: z.array(historySchema).max(60),
  activeEffects: z.array(effectSchema).max(3),
  pendingEvents: z.array(pendingSchema).max(2),
  escalatedCards: z.array(escalationSchema),
  customCards: z.array(cardSchema).max(120),
  settings: settingsSchema,
  deckState: z.strictObject({ rng: z.number().int().min(0).max(0xffffffff), serial: z.number().int().min(0), cycleSeen: z.array(z.string()).default([]) }),
  notice: z.string().nullable(),
});
export type CupCourtSession = z.infer<typeof sessionSchema>;
export const saveSchema = z.strictObject({
  state: sessionSchema,
  revision: z.number().int().min(0),
  undo: z.strictObject({ type: z.enum(['draw', 'loop']), state: sessionSchema }).nullable(),
});
export type SaveGame = z.infer<typeof saveSchema>;

export interface StartOptions {
  id: string;
  now: number;
  seed: number;
  settings?: GameSettings;
  customCards?: CardDefinition[];
}
type BasicEvent = 'tap' | 'skip' | 'return' | 'redirect' | 'end_loop' | 'undo' | 'draw';
export type GameEvent =
  | { [Type in BasicEvent]: { type: Type; now: number } }[BasicEvent]
  | { type: 'recorded'; now: number; instanceId: string; mediaId: string }
  | { type: 'media_missing'; now: number; mediaId: string }
  | { type: 'choose'; now: number; choice: Choice }
  | { type: 'dismiss_rule'; now: number; id: string }
  | { type: 'settings'; now: number; settings: GameSettings }
  | { type: 'add_cards'; now: number; cards: CardDefinition[] };
export interface GameTransition {
  save: SaveGame;
  deleteMedia: string[];
}

export function familyName(family: Family) {
  return { personal: 'Personal', group: 'Group', team: 'Team', court: 'Court', mini_game: 'Mini-Game' }[family];
}

export function effectExpiry(expiry: RuleExpiry, round: number, draw: number) {
  return {
    expiresRound: expiry.type === 'next_round' ? round + 1 : expiry.type === 'rounds' ? round + expiry.count : null,
    expiresDraw: expiry.type === 'draws' ? draw + expiry.count + 1 : null,
  };
}
