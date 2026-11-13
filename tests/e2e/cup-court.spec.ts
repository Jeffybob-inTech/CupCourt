import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function tap(page: Page, name: string | RegExp) {
  await page.getByRole('button', { name, exact: typeof name === 'string' }).tap();
  if (typeof name === 'string' && (name.startsWith('Tap ') || name === 'Pass')) await page.waitForTimeout(255);
}
async function menu(page: Page, item: string | RegExp) {
  await tap(page, 'Open game menu');
  await tap(page, item);
}

test('one-phone game restores the current reveal, expires rules, and undoes a loop', async ({ page }) => {
  await page.goto('/');
  await tap(page, 'Start Playing');
  await expect(page.getByRole('heading', { name: 'The Chosen One' })).toBeVisible();
  const card = await page.locator('.playing-card').boundingBox();
  expect(card!.height).toBeGreaterThan(812 * 0.75);
  expect(card!.width).toBeGreaterThan(330);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await tap(page, 'Tap to reveal their challenge');
  await expect(page.getByText(/three objects in this room/)).toBeVisible();
  await expect(page.getByText('1 draw', { exact: true })).toBeVisible();
  await page.reload();
  await tap(page, 'Resume Game');
  await expect(page.getByText(/three objects in this room/)).toBeVisible();
  await tap(page, 'Tap for next card');
  await expect(page.getByRole('heading', { name: 'The Motivational Speaker' })).toBeVisible();
  await tap(page, 'Tap for next card');
  await expect(page.getByRole('heading', { name: 'Forbidden Word' })).toBeVisible();
  await tap(page, 'Tap to start the rule');
  await tap(page, /View active challenges/);
  await expect(page.getByRole('dialog', { name: 'Active Challenges' })).toBeVisible();
  await expect(page.getByText(/Whole circle · Until the next round/)).toBeVisible();
  await tap(page, 'Close');
  await tap(page, 'End of the Loop');
  await expect(page.locator('.round-badge')).toHaveText('Round 2');
  await expect(page.getByRole('button', { name: /View active challenges/ })).toHaveCount(0);
  await tap(page, 'Undo loop');
  await expect(page.locator('.round-badge')).toHaveText('Round 1');
  await expect(page.getByRole('button', { name: /View active challenges/ })).toBeVisible();
});

test('keyboard controls, overlay focus, reduced motion, and 320px viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Start Playing' }).press('Enter');
  await page.getByRole('button', { name: 'Tap to reveal their challenge' }).press('Space');
  await expect(page.getByText(/three objects/)).toBeVisible();
  const duration = await page.locator('.card-copy').evaluate(element => Number.parseFloat(getComputedStyle(element).animationDuration));
  expect(duration).toBeLessThan(0.001);
  await page.getByRole('button', { name: 'Open game menu' }).press('Enter');
  await expect(page.getByRole('dialog', { name: 'Game Menu' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open game menu' })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('cached PWA resumes and plays after losing the network', async ({ page, context }) => {
  await page.goto('/');
  await tap(page, 'Start Playing');
  await expect(page.getByRole('heading', { name: 'The Chosen One' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await tap(page, 'Resume Game');
  await tap(page, 'Tap to reveal their challenge');
  await expect(page.getByText(/three objects/)).toBeVisible();
  await tap(page, 'End of the Loop');
  await expect(page.locator('.round-badge')).toHaveText('Round 2');
});

test('two phones submit and approve a guest card through the database-backed endpoint', async ({ page, browser }) => {
  await page.goto('/');
  await tap(page, 'Start Playing');
  await menu(page, 'Guest Submissions');
  await tap(page, 'Open guest submissions');
  await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible();
  const guestPath = await page.getByRole('link', { name: 'Open guest form' }).getAttribute('href');
  expect(guestPath).toMatch(/\/submit\/[a-f0-9]{20}$/);
  const guest = await browser.newPage({ viewport: { width: 375, height: 812 } });
  await guest.goto(guestPath!);
  await guest.getByLabel('Title').fill('Guest challenge');
  await guest.getByLabel('Challenge').fill('Pitch a musical about a broken umbrella.');
  await guest.getByRole('button', { name: 'Submit card' }).click();
  await expect(guest.getByRole('heading', { name: 'Card submitted' })).toBeVisible();
  await tap(page, 'Refresh suggestions');
  await expect(page.getByText('Guest challenge')).toBeVisible();
  await tap(page, 'Approve');
  await expect(page.getByText('approved', { exact: true })).toBeVisible();
  await tap(page, 'Close');
  await menu(page, 'Session');
  await expect(page.getByText('1 custom card in this game.')).toBeVisible();
  await guest.close();
});

async function reachCard(page: Page, title: string, maxDraws = 48) {
  const heading = page.locator('.playing-card h1');
  await expect(heading).toBeVisible();
  for (let index = 0; index < maxDraws; index++) {
    const current = await heading.innerText();
    if (current === title) return;
    const pass = page.getByRole('button', { name: 'Pass', exact: true });
    const ordinary = page.getByRole('button', { name: /Tap for next card|Tap to continue/ });
    await (await pass.isVisible() ? pass : ordinary).tap();
    await expect(heading).not.toHaveText(current);
    await page.waitForTimeout(255);
  }
  await expect(heading).toHaveText(title);
}

test('records two meows, restores the first recording after reload, compares, and clears clips', async ({ page, context }) => {
  await context.grantPermissions(['microphone']);
  await page.goto('/');
  await tap(page, 'Start Playing');
  await menu(page, 'Challenge Settings');
  for (const family of ['Group', 'Team', 'Mini-Game']) {
    const checkbox = page.getByRole('checkbox', { name: family, exact: true });
    await checkbox.tap();
    await expect(checkbox).not.toBeChecked();
  }
  await tap(page, 'Close');
  await reachCard(page, 'The First Meow');
  await tap(page, 'Record meow');
  await expect(page.getByRole('button', { name: /Stop recording/ })).toBeVisible();
  await page.waitForTimeout(450);
  await tap(page, /Stop recording/);
  await expect(page.getByRole('heading', { name: 'Meow on File' })).toBeVisible();
  await page.reload();
  await tap(page, 'Resume Game');
  await expect(page.getByRole('heading', { name: 'Meow on File' })).toBeVisible();
  await reachCard(page, 'The Challenger');
  await tap(page, 'Record meow');
  await expect(page.getByRole('button', { name: /Stop recording/ })).toBeVisible();
  await page.waitForTimeout(450);
  await tap(page, /Stop recording/);
  await expect(page.getByRole('heading', { name: 'Meow on File' })).toBeVisible();
  await reachCard(page, 'Meow Court');
  await tap(page, 'Play meow A');
  await expect.poll(() => page.locator('audio').first().evaluate(audio => (audio as HTMLAudioElement).readyState)).toBeGreaterThan(0);
  await tap(page, 'Play meow B');
  await tap(page, 'B wins');
  await expect(page.getByText('Meow B wins the case.')).toBeVisible();
  await tap(page, 'Tap for next card');
  const count = await page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('cup-court', 2);
    open.onerror = reject;
    open.onsuccess = () => {
      const count = open.result.transaction('recordings').objectStore('recordings').count();
      count.onsuccess = () => { open.result.close(); resolve(count.result); };
      count.onerror = reject;
    };
  }));
  expect(count).toBe(0);
});

test('Best Liar hides the private answer and selecting a door never advances the card twice', async ({ page }) => {
  await page.goto('/');
  await tap(page, 'Customize Deck');
  await tap(page, 'Challenge Settings');
  for (const family of ['Personal', 'Group', 'Team', 'Court']) {
    const checkbox = page.getByRole('checkbox', { name: family, exact: true });
    await checkbox.tap();
    await expect(checkbox).not.toBeChecked();
  }
  await tap(page, 'Close');
  await tap(page, 'Start Playing');
  await reachCard(page, 'The Best Liar', 8);
  const count = await page.locator('.round-progress > span').innerText();
  await tap(page, 'Tap to reveal their challenge');
  await expect(page.getByText('Safe', { exact: true })).toBeVisible();
  await tap(page, 'Tap to hide the doors');
  await expect(page.getByText('Safe', { exact: true })).toHaveCount(0);
  await tap(page, 'Tap when the opponent is ready');
  await tap(page, 'The Velvet Door');
  await expect(page.getByRole('heading', { name: 'Choice Locked' })).toBeVisible();
  await tap(page, 'Tap to show verdict');
  await expect(page.getByRole('heading', { name: 'The Verdict' })).toBeVisible();
  await expect(page.locator('.round-progress > span')).toHaveText(count);
});
