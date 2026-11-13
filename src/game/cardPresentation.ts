import type { ActiveCard } from './types.ts';

interface Presentation {
  title: string;
  text: string;
  hint?: string;
  detail?: string;
  reveal?: boolean;
}

export function presentCard(card: ActiveCard): Presentation {
  const { template, stageIndex, runtime } = card;
  const base = { title: template.title, text: template.description, hint: 'Tap for next card' };
  switch (template.interactionType) {
    case 'simple':
      return runtime.callback ? { ...base, detail: `Calling back to ${runtime.callback}` } : base;
    case 'persistent_rule':
      return { ...base, hint: 'Tap to start the rule' };
    case 'nomination_reveal':
      return {
        ...base, text: template.config.stages[stageIndex === 0 ? 0 : 1].text,
        hint: stageIndex === 0 ? 'Tap to reveal their challenge' : 'Tap for next card',
        detail: runtime.redirected ? 'Hand the phone to the new volunteer.' : undefined,
        reveal: stageIndex > 0,
      };
    case 'team_formation':
      return stageIndex === 0 ? { ...base, hint: 'Tap to reveal the challenge' } : {
        ...base, text: template.config.reveal, reveal: true,
        hint: template.config.rule ? 'Tap to start the rule' : base.hint,
      };
    case 'escalation':
      return { ...base, text: template.config.levels[(runtime.level ?? 1) - 1]?.text ?? template.description,
        detail: `Level ${runtime.level ?? 1} of ${template.config.levels.length}`, hint: 'Tap to complete' };
    case 'duel': {
      const winners = { a: template.config.contenderA, b: template.config.contenderB, tie: '' };
      if (stageIndex === 0) return { ...base, detail: `${template.config.seconds} seconds`, hint: 'Tap to start the timer' };
      if (stageIndex === 1) return { ...base, hint: 'Tap to finish and vote' };
      if (stageIndex === 2) return { ...base, text: 'Let the circle pick the winner.', hint: undefined };
      return { ...base, title: 'The Verdict', text: !runtime.choice || runtime.choice === 'tie' ? 'The circle called it a tie.' : `${winners[runtime.choice]} wins.`, reveal: true };
    }
    case 'liar_bluff': {
      const safe = template.config.options[runtime.safe === 'b' ? 1 : 0];
      const verdict = runtime.choice === runtime.safe ? 'The opponent found the safe option.' : 'The liar fooled the opponent.';
      const stages: Presentation[] = [
        { ...base, hint: 'Tap to reveal their challenge' },
        { ...base, title: 'For the Liar Only', text: 'Memorize the safe door. Convince an opponent to pick the decoy.', hint: 'Tap to hide the doors', reveal: true },
        { ...base, title: 'Make Your Case', text: 'Pick a willing opponent. You have 15 seconds to make either door sound safe.', hint: 'Tap when the opponent is ready' },
        { ...base, title: 'Pick a Door', text: 'Opponent, which door do you trust?', hint: undefined },
        { ...base, title: 'Choice Locked', text: 'The circle can see what was really behind the door.', hint: 'Tap to show verdict' },
        { ...base, title: 'The Verdict', text: `${verdict} ${safe} was safe.`, reveal: true },
      ];
      return stages[stageIndex] ?? stages[0];
    }
    case 'delayed_audio': {
      if (stageIndex === 1 && runtime.audioStage === 'comparison') {
        const result = runtime.choice === 'tie' ? 'The circle called it a tie.' : `Meow ${runtime.choice === 'b' ? 'B' : 'A'} wins the case.`;
        return { ...base, title: 'The Verdict', text: result, reveal: true };
      }
      if (stageIndex === 1) return {
        ...base, title: 'Meow on File', text: 'Your recording is saved on this phone. The circle will hear it later.', hint: 'Tap to continue',
      };
      if (runtime.audioStage === 'challenger') return { ...base, title: 'The Challenger', text: template.config.challengerText, hint: undefined };
      if (runtime.audioStage === 'comparison') return { ...base, title: 'Meow Court', text: template.config.comparisonText, hint: undefined };
      return { ...base, hint: undefined };
    }
  }
}
