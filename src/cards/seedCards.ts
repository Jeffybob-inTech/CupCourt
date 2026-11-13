import { cardSchema } from '../../supabase/functions/_shared/card-schema.ts';
import type { CardDefinition, Family, Action, Intensity, Interaction } from '../../supabase/functions/_shared/card-schema.ts';
import type { Pack } from '../game/types.ts';

type SeedExtras = Partial<Pick<CardDefinition, 'intensity' | 'expectedDurationSeconds' | 'minPlayers' | 'modifiers' | 'actions' | 'physical'>>;
type Rule = Extract<CardDefinition, { interactionType: 'persistent_rule' }>['config'];
type Formation = Extract<CardDefinition, { interactionType: 'team_formation' }>['config'];

function seed(
  family: Family, primaryAction: Action, slug: string, title: string, description: string,
  interactionType: Interaction = 'simple', config: Record<string, unknown> = { version: 1 }, extra: SeedExtras = {},
) {
  return cardSchema.parse({
    id: slug, slug, family, primaryAction, title, description, intensity: 'party',
    interactionType, config, actions: [primaryAction], modifiers: [],
    minPlayers: 1, maxPlayers: null, expectedDurationSeconds: 20, physical: false, ...extra,
  });
}

const personal = (slug: string, title: string, text: string, intensity: Intensity = 'party') =>
  seed('personal', 'perform', slug, title, text, 'simple', { version: 1 }, { intensity });
const group = (slug: string, title: string, text: string, intensity: Intensity = 'party') =>
  seed('group', 'perform', slug, title, text, 'simple', { version: 1 }, { minPlayers: 2, intensity });
const nomination = (slug: string, title: string, text: string, reveal: string, intensity: Intensity = 'party', redirect = false) =>
  seed('court', 'judge', slug, title, text, 'nomination_reveal', {
    version: 1, stages: [{ type: 'nomination', text }, { type: 'reveal', text: reveal }], redirect,
  }, { actions: ['judge', 'perform'], minPlayers: 2, intensity, modifiers: redirect ? ['redirection'] : [] });
const persistent = (slug: string, title: string, text: string, scope: Rule['scope'], expires: Rule['expires'], replacesKey?: string) =>
  seed('group', 'avoid', slug, title, text, 'persistent_rule', {
    version: 1, ruleText: text, scope, expires, ...(replacesKey ? { replacesKey } : {}),
  }, { modifiers: ['persistence'], minPlayers: 2 });
const escalation = (family: Family, slug: string, title: string, levels: string[]) =>
  seed(family, 'perform', slug, title, levels[0], 'escalation', {
    version: 1, levels: levels.map((text, index) => ({ text, level: index + 1 })), minDrawSpacing: 4,
  }, { modifiers: ['escalation'] });
const team = (slug: string, title: string, text: string, role: Formation['role'], reveal: string, rule?: Formation['rule']) =>
  seed('team', 'compete', slug, title, text, 'team_formation', {
    version: 1, role, reveal, ...(rule ? { rule } : {}),
  }, { minPlayers: 2, modifiers: rule ? ['formation', 'persistence'] : ['formation'] });
const duel = (family: 'team' | 'mini_game', slug: string, title: string, text: string, seconds: number, contenderA: string, contenderB: string) =>
  seed(family, 'compete', slug, title, text, 'duel', {
    version: 1, seconds, contenderA, contenderB,
  }, { minPlayers: 2, expectedDurationSeconds: seconds + 10, actions: ['compete', 'judge'] });

export const partyCards: CardDefinition[] = [
  personal('motivational-speaker', 'The Motivational Speaker', 'Give a 15-second speech about why everyone needs a traffic cone.', 'chill'),
  personal('midnight-infomercial', 'Midnight Infomercial', 'Sell the nearest object as a luxury product. Invent one feature and an absurd price.', 'chill'),
  personal('weather-report', 'Bad Weather', 'Report on the weather inside this room as if a storm just hit.', 'chill'),
  personal('the-alibi', 'The Alibi', 'Explain why you were spotted at an aquarium at 3 a.m. holding a briefcase. You have ten seconds.'),
  personal('wrong-subtitles', 'Wrong Subtitles', 'Describe how to make toast in the voice of a wildlife documentary narrator.'),
  personal('three-star-review', 'Three-Star Review', 'Review the nearest chair like a disappointed travel influencer. Give it one oddly specific compliment.'),
  personal('final-boss', 'Final Boss', 'Introduce yourself as the final boss of a mundane place, like the grocery store checkout.'),
  personal('emergency-announcer', 'Breaking News', 'Announce a completely ordinary event in the room like it just interrupted live television.'),
  personal('sound-effects', 'Foley Artist', 'Make three sounds with your voice for a horror film about an office printer.', 'wild'),
  personal('silent-trailer', 'Silent Trailer', 'Mime a trailer for a film about a missing sock. Let the group supply the title.', 'wild'),
  escalation('personal', 'impression-ladder', 'Impression Ladder', [
    'Do one impression of a fictional character, animal, or appliance.',
    'Do two different impressions. The room can guess between them.',
    'Do three impressions in 20 seconds. The final one must be an appliance.',
  ]),
  escalation('personal', 'the-rebrand', 'The Rebrand', [
    'Rename a banana so it sounds like a luxury brand.',
    'Rename a banana and a stapler. Give one of them a slogan.',
    'Pitch a banana, a stapler, and a shoelace as a luxury collection in 20 seconds.',
  ]),
  personal('bad-expert', 'The Bad Expert', 'Explain how an elevator works without using the words up, down, button, or floor.'),

  persistent('forbidden-word', 'Forbidden Word', 'Until the next round, nobody may say “literally.” The circle calls out the first slip.', 'group', { type: 'next_round' }, 'word-ban'),
  persistent('no-letter-e', 'The Letter E', 'For the next three draws, you may talk only in words that don’t contain the letter E.', 'group', { type: 'draws', count: 3 }, 'word-ban'),
  persistent('titles-only', 'Titles Only', 'Until the next round, address each other by invented job titles.', 'group', { type: 'next_round' }),
  persistent('no-questions', 'No Questions Asked', 'For the next four draws, nobody can ask a question. The room decides what counts.', 'group', { type: 'draws', count: 4 }),
  persistent('applause-tax', 'Applause Tax', 'Until the next round, give one quiet clap whenever somebody says “okay.”', 'group', { type: 'next_round' }),
  group('jury-of-one', 'Jury of One', 'On three, point to an object that would make the best mayor. Give the winning object a campaign slogan.', 'chill'),
  group('three-word-movie', 'Three-Word Movie', 'Make up a movie plot around the circle, three words at a time. Start with “The moon disappeared.”'),
  group('wrong-answers-only', 'Wrong Answers Only', 'Ask the room what a microwave is for. Everyone gets one wrong answer.', 'chill'),
  group('red-carpet', 'Red Carpet', 'Choose an object in the room. Everyone makes up one question a reporter would ask it on the red carpet.'),
  escalation('group', 'plot-twist', 'Plot Twist', [
    'Go around the circle. Each person adds one sentence to a story about a missing sandwich.',
    'Tell the story again in one lap, but every sentence has to start with “Unfortunately.”',
    'Tell the story in one lap. Each sentence contradicts the sentence immediately before it.',
  ]),
  seed('group', 'judge', 'the-sequel', 'The Sequel', 'Give a previous Court challenge a sequel title. The circle picks the one it would watch.', 'simple', {
    version: 1, callbackFamily: 'court',
  }, { minPlayers: 2, modifiers: ['callback'] }),

  team('shared-fate', 'Shared Fate', 'Choose a willing partner. Tap when you’ve picked someone.', 'partners',
    'Try to make each other smile with a straight face. From now until the next round, if either of you laughs, both of you lose the challenge.',
    { ruleText: 'If either of the Shared Fate partners laughs, both lose their challenge.', scope: 'team', expires: { type: 'next_round' } }),
  team('twin-telepathy', 'Twin Telepathy', 'Pick a willing partner to share the next challenge.', 'partners',
    'Count down from three and name a breakfast cereal at the same time. You have three tries to match.'),
  team('rival-directors', 'Rival Directors', 'Pick two willing captains, one for each side of the circle.', 'captains',
    'Each captain has ten seconds to pitch the better disaster movie about a dishwasher. The room picks.'),
  team('backup-plan', 'Backup Plan', 'Pick two willing players who will improvise together.', 'teammates',
    'Pitch a new holiday together. Switch speakers after every sentence until you name its official snack.'),
  team('impossible-debate', 'Impossible Debate', 'Pick a willing opponent for a tiny debate.', 'opponents',
    'One of you defends putting ice in cereal. The other defends putting cereal in ice. Each gets one sentence.'),
  duel('team', 'country-race', 'Passport Race', 'Pick two willing players. Alternate naming countries. No repeats. The last valid answer wins.', 15, 'First traveler', 'Second traveler'),
  duel('team', 'same-letter', 'Same Letter', 'Pick two willing players. Alternate naming things that start with S and fit in a backpack.', 15, 'First player', 'Second player'),
  seed('team', 'compete', 'mirror-match', 'Mirror Match', 'Choose a willing partner. While seated, one of you makes slow hand shapes for five seconds. The other mirrors them.', 'simple', { version: 1 }, { physical: true, minPlayers: 2 }),

  nomination('worst-lawyer', 'The Worst Lawyer', 'Pass the phone to the person you’d least want as your lawyer.', 'You have 15 seconds to defend your client for stealing the moon.', 'chill'),
  nomination('chosen-one', 'The Chosen One', 'Pass the phone to the person most likely to survive in the wilderness.', 'Explain how you’d survive using only three objects in this room.', 'chill'),
  nomination('suspiciously-calm', 'Suspiciously Calm', 'Pass the phone to the person who stays calm when plans fall apart.', 'Explain to the room why the floor being lava is a minor scheduling issue.'),
  nomination('secret-villain', 'The Secret Villain', 'Nominate the person you’d cast as the secret villain in a movie about this group.', 'Reveal your master plan to steal all the teaspoons in town.', 'party', true),
  nomination('alien-contact', 'First Contact', 'Pass the phone to your choice for Earth’s first ambassador to aliens.', 'Explain birthday parties to aliens who have never heard of time, candles, or cake.'),
  nomination('the-hype-person', 'The Hype Person', 'Pass the phone to the person you’d choose to introduce you at a big event.', 'Give the next willing player a ten-second entrance announcement for their world championship in folding laundry.'),
  nomination('impossible-heist', 'The Impossible Heist', 'Pick the person you’d trust to plan a ridiculous heist.', 'Recruit two willing accomplices. Give them code names and explain how you’ll steal the letter Q.', 'wild', true),
  seed('court', 'record', 'first-meow', 'The First Meow', 'Record your best cat meow. The circle will hear it later.', 'delayed_audio', {
    version: 1, recordingSeconds: 5, minDrawSpacing: 3,
    challengerText: 'A meow is already on file. Find a different willing player to record the challenger.',
    comparisonText: 'Two meows are in. Listen to both and let the circle pick its winner.',
  }, { actions: ['record', 'judge'], modifiers: ['delayed_payoff'], minPlayers: 2 }),

  seed('mini_game', 'judge', 'best-liar', 'The Best Liar', 'Pass the phone to the best liar in the circle.', 'liar_bluff', {
    version: 1, options: ['The Velvet Door', 'The Glass Door'],
  }, { actions: ['judge', 'compete'], modifiers: ['hidden_information'], minPlayers: 2, expectedDurationSeconds: 35 }),
  duel('mini_game', 'reverse-auction', 'Reverse Auction', 'Pick two willing bidders. Take turns giving reasons the circle should pay you to take an invisible piano.', 20, 'First bidder', 'Second bidder'),
  duel('mini_game', 'odd-one-out', 'Odd One Out', 'Pick two willing players. Alternate naming things that shouldn’t be found in a bathtub. The room can veto repeats or ordinary answers.', 15, 'First player', 'Second player'),
  duel('mini_game', 'one-word-trial', 'One-Word Trial', 'Pick two willing advocates. Argue whether a hot dog is a sandwich using one word per turn. The room chooses who made the better case.', 15, 'Sandwich', 'Separate category'),
  duel('mini_game', 'laundry-list', 'Laundry List', 'Pick two willing players. One says an object. The other repeats it and adds one. Keep trading until someone misses the order.', 25, 'First player', 'Second player'),
];

const weights: Record<string, number> = { 'first-meow': 4, 'best-liar': 3, 'shared-fate': 3, 'forbidden-word': 3 };
const entries = (cards: CardDefinition[]) => cards.map(card => ({ card, weight: weights[card.slug] ?? 2 }));
const classic = partyCards.filter(card => ['personal', 'group', 'team'].includes(card.family) && card.interactionType !== 'duel');

export const defaultPacks: Pack[] = [
  { id: 'party-mix', name: 'Party Mix', description: 'The full deck, from quick dares to a proper Court verdict.', entries: entries(partyCards) },
  { id: 'classic-cup', name: 'Classic Cup', description: 'Quick dares, house rules, and shared challenges.', entries: entries(classic) },
];
