import { writeFileSync } from 'node:fs';
import { defaultPacks, partyCards } from '../src/cards/seedCards.ts';

const quote = (value: string | null) => value === null ? 'null' : "'" + value.replaceAll("'", "''") + "'";
const json = (value: unknown) => quote(JSON.stringify(value)) + '::jsonb';
const packs = defaultPacks.map(pack => `  (${[quote(pack.id), quote(pack.name), quote(pack.description), true].join(', ')})`);
const cards = partyCards.map(card => `  (${[
  quote(card.slug), quote(card.family), quote(card.primaryAction), quote(card.title), quote(card.description), quote(card.intensity),
  quote(card.interactionType), json(card.actions), json(card.modifiers), json(card.config),
  card.minPlayers, card.maxPlayers ?? 'null', card.expectedDurationSeconds, card.physical, true,
].join(', ')})`);
const weights = defaultPacks.flatMap(pack => pack.entries.map(entry => `    (${quote(pack.id)}, ${quote(entry.card.slug)}, ${entry.weight})`));

const sql = `-- Generated from src/cards/seedCards.ts by npm run seed:generate.
begin;
insert into public.card_packs (slug, name, description, is_public)
values
${packs.join(',\n')}
on conflict (slug) do update set name = excluded.name, description = excluded.description;

insert into public.cards (
  slug, family, primary_action, title, description, intensity, interaction_type, actions, modifiers,
  config, min_players, max_players, expected_duration_seconds, physical, is_published
)
values
${cards.join(',\n')}
on conflict (slug) do update set family = excluded.family, primary_action = excluded.primary_action,
  title = excluded.title, description = excluded.description, intensity = excluded.intensity,
  interaction_type = excluded.interaction_type, actions = excluded.actions, modifiers = excluded.modifiers,
  config = excluded.config, min_players = excluded.min_players, max_players = excluded.max_players,
  expected_duration_seconds = excluded.expected_duration_seconds, physical = excluded.physical;

insert into public.pack_cards (pack_id, card_id, weight)
select p.id, c.id, seed.weight from (values
${weights.join(',\n')}
) as seed(pack_slug, card_slug, weight)
join public.card_packs p on p.slug = seed.pack_slug
join public.cards c on c.slug = seed.card_slug
on conflict (pack_id, card_id) do update set weight = excluded.weight;
commit;
`;
writeFileSync(new URL('../supabase/migrations/20261113000200_party_mix_seed.sql', import.meta.url), sql);
