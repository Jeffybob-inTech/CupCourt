import { cardSchema, submissionSchema } from '../../supabase/functions/_shared/card-schema.ts';
import type { GuestDraft } from '../../supabase/functions/_shared/card-schema.ts';
import type { Action, Family, Intensity, RuleExpiry } from './types.ts';

export interface CardDraft {
  family: Family;
  action: Action;
  title: string;
  description: string;
  intensity: Intensity;
  template: 'simple' | 'persistent_rule' | 'nomination_reveal' | 'escalation';
  expiry: RuleExpiry;
  redirect: boolean;
  reveal: string;
  levelTwo: string;
  levelThree: string;
  spacing: number;
}

export function createCustomCard(draft: CardDraft, id: string) {
  const fields = {
    id, slug: id, title: draft.title, description: draft.description,
    family: draft.family, primaryAction: draft.action, intensity: draft.intensity,
    actions: [draft.action], minPlayers: ['personal', 'group'].includes(draft.family) ? 1 : 2,
    maxPlayers: null, expectedDurationSeconds: 20, physical: false,
  };
  const version = 1;
  switch (draft.template) {
    case 'simple':
      return cardSchema.safeParse({ ...fields, interactionType: draft.template, modifiers: [], config: { version } });
    case 'persistent_rule':
      return cardSchema.safeParse({
        ...fields, interactionType: draft.template, modifiers: ['persistence'],
        config: {
          version, ruleText: draft.description, expires: draft.expiry,
          scope: draft.family === 'team' ? 'team' : draft.family === 'personal' ? 'turn' : 'group',
        },
      });
    case 'nomination_reveal':
      return cardSchema.safeParse({
        ...fields, interactionType: draft.template, modifiers: draft.redirect ? ['redirection'] : [],
        config: { version, redirect: draft.redirect, stages: [
          { type: 'nomination', text: draft.description }, { type: 'reveal', text: draft.reveal },
        ] },
      });
    case 'escalation':
      return cardSchema.safeParse({
        ...fields, interactionType: draft.template, modifiers: ['escalation'],
        config: {
          version, minDrawSpacing: draft.spacing,
          levels: [draft.description, draft.levelTwo, ...(draft.levelThree.trim() ? [draft.levelThree] : [])].map((text, index) => ({ text, level: index + 1 })),
        },
      });
  }
}

export function guestCard(draft: GuestDraft, submissionId: string) {
  const result = submissionSchema.parse(draft);
  return cardSchema.parse({
    id: `guest-${submissionId}`, slug: `guest-${submissionId}`,
    title: result.title, description: result.description, family: result.family, primaryAction: result.action,
    intensity: 'party', actions: [result.action], interactionType: 'simple', config: { version: 1 },
    modifiers: [], minPlayers: 1, maxPlayers: null, expectedDurationSeconds: 20, physical: false,
  });
}
