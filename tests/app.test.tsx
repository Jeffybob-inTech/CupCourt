import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { App } from '../src/app/App.tsx';
import { commitGame, readGame } from '../src/lib/indexedDb.ts';

afterEach(async () => {
  cleanup();
  const { save } = await readGame();
  if (save) await commitGame(save, null, { replace: true });
  localStorage.clear();
});

it('starts, reveals without drawing, opens the menu, and resumes the same reveal', async () => {
  const user = userEvent.setup();
  const first = render(<App />);
  await user.click(await screen.findByRole('button', { name: 'Start Playing' }));
  expect(await screen.findByRole('heading', { name: 'The Chosen One' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Tap to reveal their challenge' }));
  expect(await screen.findByText(/three objects/)).toBeVisible();
  expect(screen.getByText('1 draw')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Open game menu' }));
  const dialog = screen.getByRole('dialog', { name: 'Game Menu' });
  expect(dialog).toBeVisible();
  await user.click(within(dialog).getByRole('button', { name: 'Close' }));
  expect(screen.getByText(/three objects/)).toBeVisible();
  first.unmount();
  render(<App />);
  await user.click(await screen.findByRole('button', { name: 'Resume Game' }));
  expect(await screen.findByText(/three objects/)).toBeVisible();
});

it('creates an escalation card and keeps the active card when changing packs', async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole('button', { name: 'Start Playing' }));
  await user.click(await screen.findByRole('button', { name: 'Open game menu' }));
  await user.click(screen.getByRole('button', { name: 'Create a Card' }));
  await user.type(screen.getByLabelText('Title'), 'Local challenge');
  await user.type(screen.getByLabelText('Challenge'), 'Describe a shoe.');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.selectOptions(screen.getByLabelText('Card behavior'), 'escalation');
  await user.type(screen.getByLabelText('Level 2'), 'Describe two shoes.');
  await user.click(screen.getByRole('button', { name: 'Save card' }));
  expect(await screen.findByText('Custom card added to this deck.')).toBeVisible();
  expect((await readGame()).save?.state.customCards[0].interactionType).toBe('escalation');
  await user.click(screen.getByRole('button', { name: 'Open game menu' }));
  await user.click(screen.getByRole('button', { name: 'Change Pack' }));
  await user.click(screen.getByRole('button', { name: /Classic Cup/ }));
  expect(await screen.findByRole('button', { name: /Classic Cup/, pressed: true })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.getByRole('heading', { name: 'The Chosen One' })).toBeVisible();
});
