import { z } from 'zod';

export const families = ['personal', 'group', 'team', 'court', 'mini_game'] as const;
export const actions = ['avoid', 'perform', 'compete', 'record', 'judge'] as const;
export const intensities = ['chill', 'party', 'wild'] as const;
export const modifiers = ['escalation', 'formation', 'redirection', 'persistence', 'delayed_payoff', 'callback', 'hidden_information'] as const;
export const interactions = ['simple', 'nomination_reveal', 'persistent_rule', 'escalation', 'team_formation', 'duel', 'delayed_audio', 'liar_bluff'] as const;

export const familySchema = z.enum(families);
export const actionSchema = z.enum(actions);
export const intensitySchema = z.enum(intensities);
export type Family = z.infer<typeof familySchema>;
export type Action = z.infer<typeof actionSchema>;
export type Intensity = z.infer<typeof intensitySchema>;
export type Interaction = typeof interactions[number];

const line = z.string().trim().min(1).max(260);
const version = z.literal(1);
const duration = z.number().int().min(5).max(30);
const expiry = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('next_round') }),
  z.strictObject({ type: z.literal('draws'), count: z.number().int().min(1).max(12) }),
  z.strictObject({ type: z.literal('rounds'), count: z.number().int().min(2).max(4) }),
  z.strictObject({ type: z.literal('manual') }),
]);
export type RuleExpiry = z.infer<typeof expiry>;
const rule = {
  ruleText: line,
  scope: z.enum(['group', 'team', 'turn']),
  expires: expiry,
  replacesKey: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
  maxTriggerCount: z.literal(1).optional(),
};
export const configs = {
  simple: z.strictObject({ version, callbackFamily: familySchema.optional() }),
  nomination_reveal: z.strictObject({
    version,
    stages: z.tuple([
      z.strictObject({ type: z.literal('nomination'), text: line }),
      z.strictObject({ type: z.literal('reveal'), text: line }),
    ]),
    redirect: z.boolean().optional(),
  }),
  persistent_rule: z.strictObject({ version, ...rule }),
  escalation: z.strictObject({
    version,
    levels: z.array(z.strictObject({ level: z.number().int().min(1).max(3), text: line }))
      .min(2).max(3).refine(levels => levels.every((level, index) => level.level === index + 1), 'Levels must start at 1 and be consecutive.'),
    minDrawSpacing: z.number().int().min(2).max(12),
  }),
  team_formation: z.strictObject({
    version, role: z.enum(['partners', 'opponents', 'captains', 'teammates']),
    reveal: line, rule: z.strictObject(rule).optional(),
  }),
  duel: z.strictObject({ version, seconds: duration, contenderA: line, contenderB: line }),
  delayed_audio: z.strictObject({
    version, recordingSeconds: z.literal(5),
    minDrawSpacing: z.number().int().min(2).max(12),
    challengerText: line, comparisonText: line,
  }),
  liar_bluff: z.strictObject({ version, options: z.tuple([line, line]).refine(([a, b]) => a !== b) }),
};

const common = {
  id: z.string().trim().min(1).max(100),
  slug: z.string().regex(/^[a-z0-9-]+$/).max(100),
  family: familySchema,
  primaryAction: actionSchema,
  title: z.string().trim().min(2).max(64),
  description: line,
  intensity: intensitySchema,
  actions: z.array(actionSchema).max(5),
  modifiers: z.array(z.enum(modifiers)).max(7),
  minPlayers: z.number().int().min(1).max(100),
  maxPlayers: z.number().int().min(1).max(100).nullable(),
  expectedDurationSeconds: z.number().int().min(5).max(120),
  physical: z.boolean(),
};

export const cardSchema = z.discriminatedUnion('interactionType', [
  z.strictObject({ ...common, interactionType: z.literal('simple'), config: configs.simple }),
  z.strictObject({ ...common, interactionType: z.literal('nomination_reveal'), config: configs.nomination_reveal }),
  z.strictObject({ ...common, interactionType: z.literal('persistent_rule'), config: configs.persistent_rule }),
  z.strictObject({ ...common, interactionType: z.literal('escalation'), config: configs.escalation }),
  z.strictObject({ ...common, interactionType: z.literal('team_formation'), config: configs.team_formation }),
  z.strictObject({ ...common, interactionType: z.literal('duel'), config: configs.duel }),
  z.strictObject({ ...common, interactionType: z.literal('delayed_audio'), config: configs.delayed_audio }),
  z.strictObject({ ...common, interactionType: z.literal('liar_bluff'), config: configs.liar_bluff }),
]).refine(card => card.maxPlayers === null || card.maxPlayers >= card.minPlayers, {
  message: 'Maximum players must be at least the minimum.', path: ['maxPlayers'],
}).refine(card => card.primaryAction !== 'record' || card.interactionType === 'delayed_audio', {
  message: 'Recording requires a supported recording template.', path: ['primaryAction'],
});
export type CardDefinition = z.infer<typeof cardSchema>;

export const submissionSchema = z.strictObject({
  family: familySchema,
  action: actionSchema.exclude(['record']),
  title: common.title,
  description: common.description,
});
export type GuestDraft = z.infer<typeof submissionSchema>;
