import { useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { createCustomCard } from '../game/cardCreator.ts';
import type { CardDraft } from '../game/cardCreator.ts';
import { actions, families, familyName, intensities } from '../game/types.ts';
import type { CardDefinition } from '../game/types.ts';
import { randomId } from '../lib/random.ts';
import { familyIcons } from './CardView.tsx';

const initial: CardDraft = {
  family: 'personal', action: 'perform', title: '', description: '', intensity: 'party', template: 'simple',
  expiry: { type: 'next_round' }, redirect: false, reveal: '', levelTwo: '', levelThree: '', spacing: 4,
};

export function CardCreator({ save, busy }: { save: (card: CardDefinition) => Promise<boolean>; busy: boolean }) {
  const [draft, setDraft] = useState(initial);
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  function edit<K extends keyof CardDraft>(key: K, value: CardDraft[K]) {
    setDraft(previous => ({ ...previous, [key]: value }));
    setError('');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (step === 0) {
      if (draft.title.trim().length < 2 || !draft.description.trim()) {
        setError('Write a title and challenge first.');
        return;
      }
      setStep(1);
      return;
    }
    const result = createCustomCard(draft, `custom-${randomId()}`);
    if (!result.success) {
      const issue = result.error.issues[0];
      if (draft.template === 'nomination_reveal' && !draft.reveal.trim()) setError('Write the private reveal.');
      else if (draft.template === 'escalation' && !draft.levelTwo.trim()) setError('Write the second level.');
      else setError(issue.message);
      return;
    }
    if (!await save(result.data)) setError('The card could not be saved. Try again.');
  }

  return (
    <form className="form-stack" onSubmit={event => void submit(event)}>
      {step === 0 ? <>
        <fieldset>
          <legend>Family</legend>
          <div className="family-picker">
            {families.map(family => {
              const Icon = familyIcons[family];
              return <label className={`family-choice family-${family}`} key={family}>
                <input type="radio" name="family" checked={draft.family === family} onChange={() => edit('family', family)} />
                <Icon size={17} /> {familyName(family)}
              </label>;
            })}
          </div>
        </fieldset>
        <label>Action
          <select value={draft.action} onChange={event => edit('action', event.target.value as CardDraft['action'])}>
            {actions.map(action => <option key={action} value={action} disabled={action === 'record'}>{action === 'record' ? 'Record (built-in cards)' : action[0].toUpperCase() + action.slice(1)}</option>)}
          </select>
        </label>
        <label>Title<input required minLength={2} maxLength={64} value={draft.title} onChange={event => edit('title', event.target.value)} placeholder="The Worst Lawyer" /></label>
        <label>Challenge<textarea required maxLength={260} rows={3} value={draft.description} onChange={event => edit('description', event.target.value)} placeholder="What should the players do?" /></label>
      </> : <>
        <label>Card behavior
          <select value={draft.template} onChange={event => edit('template', event.target.value as CardDraft['template'])}>
            <option value="simple">Single challenge</option>
            <option value="persistent_rule">Ongoing rule</option>
            <option value="nomination_reveal">Nomination and reveal</option>
            <option value="escalation">Escalation</option>
          </select>
        </label>
        <label>Intensity<select value={draft.intensity} onChange={event => edit('intensity', event.target.value as CardDraft['intensity'])}>
          {intensities.map(item => <option key={item} value={item}>{item[0].toUpperCase() + item.slice(1)}</option>)}
        </select></label>
        {draft.template === 'persistent_rule' && <>
          <label>Rule ends<select value={draft.expiry.type} onChange={event => {
            const type = event.target.value;
            if (type === 'draws') edit('expiry', { type, count: 3 });
            else if (type === 'rounds') edit('expiry', { type, count: 2 });
            else edit('expiry', { type: type === 'manual' ? 'manual' : 'next_round' });
          }}>
            <option value="next_round">Next round</option><option value="draws">After a number of draws</option>
            <option value="rounds">After several rounds</option><option value="manual">When dismissed</option>
          </select></label>
          {(draft.expiry.type === 'draws' || draft.expiry.type === 'rounds') && <label>
            {draft.expiry.type === 'draws' ? 'Number of draws' : 'Number of rounds'}
            <input type="number" min={draft.expiry.type === 'draws' ? 1 : 2} max={draft.expiry.type === 'draws' ? 12 : 4}
              required value={draft.expiry.count || ''} onChange={event => {
                const type = draft.expiry.type === 'draws' ? 'draws' : 'rounds';
                edit('expiry', { type, count: Number(event.target.value) });
              }} />
          </label>}
        </>}
        {draft.template === 'nomination_reveal' && <>
          <label>Revealed challenge<textarea required maxLength={260} rows={3} value={draft.reveal} onChange={event => edit('reveal', event.target.value)} /></label>
          <label className="check-row">Allow redirect <input type="checkbox" checked={draft.redirect} onChange={event => edit('redirect', event.target.checked)} /></label>
        </>}
        {draft.template === 'escalation' && <>
          <label>Level 2<textarea required maxLength={260} rows={2} value={draft.levelTwo} onChange={event => edit('levelTwo', event.target.value)} /></label>
          <label>Level 3 (optional)<textarea maxLength={260} rows={2} value={draft.levelThree} onChange={event => edit('levelThree', event.target.value)} /></label>
          <label>Draws before the card can return<input type="number" required min={2} max={12} value={draft.spacing || ''} onChange={event => edit('spacing', Number(event.target.value))} /></label>
        </>}
      </>}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="form-actions">
        {step === 1 && <button type="button" className="secondary-button" onClick={() => setStep(0)}><ChevronLeft size={18} /> Back</button>}
        <button className="primary-button" type="submit" disabled={busy}>{step === 0 ? <>Continue <ChevronRight size={18} /></> : <><Plus size={18} /> Save card</>}</button>
      </div>
    </form>
  );
}
