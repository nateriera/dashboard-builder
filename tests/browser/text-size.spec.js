import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { acceptImportConfirmation } from './accept-import.js';
import { clickHeaderAction, shareHtml } from './header-actions.js';

// The Text size setting: Standard, Large (112.5%) and Larger (125%). Chart text
// that Observable Plot sizes itself is outside it.
test.use({ viewport: { width: 1280, height: 800 } });
acceptImportConfirmation(test);

const KEY = 'dashbuilder.textSize.v1';
const store = (page, value) => page.addInitScript(([key, size]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, size); }, [KEY, value]);
const loaded = page => expect(page.locator('#status')).toContainText(/Starter dashboard loaded|Layout restored from this browser/);
const sizeOf = (page, selector) => page.locator(selector).first().evaluate(node => parseFloat(getComputedStyle(node).fontSize));
const choice = (page, name) => page.locator('.theme-popover').getByRole('group', { name: 'Text size' }).getByRole('button', { name, exact: true });

test('the Theme popover sets the text size, redraws the charts and remembers the choice', async ({ page }) => {
  await page.goto('/'); await loaded(page);
  await expect(page.locator('html')).toHaveAttribute('data-text-size', 'standard');
  // One of each form: a bare size, a token, a shorthand.
  const forms = ['.brand-sub', '.palette-item-label', '.palette-guidance h3', '.db-legend-label'];
  const before = await Promise.all(forms.map(selector => sizeOf(page, selector)));
  const plot = page.locator('[gs-id="count"] .db-chart-body figure > svg').last();
  await expect(plot).toBeVisible();
  const plotHeight = (await plot.boundingBox()).height;

  await clickHeaderAction(page, '#btn-theme');
  await expect(choice(page, 'Standard')).toHaveAttribute('aria-pressed', 'true');
  for (const [name, id, scale] of [['Large', 'large', 1.125], ['Larger', 'larger', 1.25]]) {
    await choice(page, name).click();
    await expect(choice(page, name)).toHaveAttribute('aria-pressed', 'true');
    await expect(choice(page, 'Standard')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('html')).toHaveAttribute('data-text-size', id);
    await expect(page.locator('#status')).toContainText(`Text size: ${name}`);
    for (const [i, selector] of forms.entries()) expect(await sizeOf(page, selector), selector).toBeCloseTo(before[i] * scale, 2);
  }
  await expect.poll(async () => (await plot.boundingBox()).height).toBeLessThan(plotHeight);

  await page.reload(); await loaded(page);
  await expect(page.locator('html')).toHaveAttribute('data-text-size', 'larger');
  await clickHeaderAction(page, '#btn-theme');
  await choice(page, 'Standard').click();
  expect(await Promise.all(forms.map(selector => sizeOf(page, selector)))).toEqual(before);
  await expect.poll(async () => (await plot.boundingBox()).height).toBe(plotHeight);
});

test('an unknown stored text size falls back to Standard', async ({ page }) => {
  await store(page, 'enormous');
  await page.goto('/'); await loaded(page);
  await expect(page.locator('html')).toHaveAttribute('data-text-size', 'standard');
});

test('an exported file opens at the text size it was exported with', async ({ page, browser }) => {
  await store(page, 'larger');
  await page.goto('/'); await loaded(page);
  page.on('dialog', dialog => dialog.accept());
  const pending = page.waitForEvent('download');
  await shareHtml(page);
  const html = await fs.readFile(await (await pending).path(), 'utf8');
  const context = await browser.newContext({ offline: true });
  try {
    const viewer = await context.newPage();
    await viewer.setContent(html);
    await expect(viewer.locator('.export-tile svg').first()).toBeVisible();
    await expect(viewer.locator('html')).toHaveAttribute('data-text-size', 'larger');
    expect(await sizeOf(viewer, '.export-head h1')).toBe(40); // 32px at Standard
    expect(await sizeOf(viewer, '.export-badge')).toBe(15); // 12px, set in a shorthand
  } finally { await context.close(); }
});

// At Larger the text takes more of a tile, so the shortest height that holds a
// chart rises. These are the measured floors: 16 rows here, against 14.
test('at Larger, line and bar tiles at or above their floors neither scroll nor spill, edit and present', async ({ page }) => {
  await store(page, 'larger');
  const heights = { floor: 16, starter: 18, tall: 24 };
  let y = 0;
  const tiles = Object.entries(heights).flatMap(([name, h]) => {
    const row = [
      { id: `line-${name}`, type: 'line', title: 'A long chart title that would wrap the data row if the row still repeated it', dataset: 'timeseries', tileOptions: { yLabel: 'Requests received' }, x: 0, y, w: 6, h },
      { id: `bar-${name}`, type: 'bar', title: 'Requests by category', dataset: 'categorical', x: 6, y, w: 6, h }
    ];
    y += h;
    return row;
  }).map(tile => ({ ...tile, sizing: 'manual', binding: { mode: 'explicit', ref: tile.dataset } }));
  await page.goto('/'); await loaded(page);
  await page.locator('#file-import').setInputFiles({ name: 'heights.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'dashboard-builder', version: 3, rowHeight: 24, tiles })) });
  await expect(page.locator('#status')).toContainText('Imported');
  const problems = id => page.locator(`[gs-id="${id}"] .tile-chart`).evaluate(body => {
    const box = body.getBoundingClientRect(), found = [];
    const plot = [...body.querySelectorAll('.db-chart-body svg')].sort((a, b) => b.getBoundingClientRect().height - a.getBoundingClientRect().height)[0];
    const summary = body.querySelector('details.chart-data > summary');
    if (!plot || !summary) return ['not drawn'];
    if (body.scrollHeight > body.clientHeight) found.push(`scrolls ${body.scrollHeight - body.clientHeight}px`);
    for (const el of [plot, summary, ...plot.querySelectorAll('text')]) {
      const r = el.getBoundingClientRect();
      if (r.top < box.top - 1 || r.bottom > box.bottom + 1) found.push(`${el.tagName} leaves the tile`);
    }
    if (Math.max(...[...plot.querySelectorAll('text')].map(el => el.getBoundingClientRect().bottom)) > summary.getBoundingClientRect().top) found.push('axis text runs into the data row');
    return found;
  });
  for (const mode of ['edit', 'present']) {
    if (mode === 'present') { await clickHeaderAction(page, '#btn-present'); await expect(page.locator('body')).toHaveClass(/present/); }
    for (const { id } of tiles) await expect.poll(() => problems(id), { message: `${id}, ${mode}` }).toEqual([]);
  }
});

test('at Larger, the 390px viewer has no sideways overflow and its notice can be dismissed', async ({ page }) => {
  await store(page, 'larger');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/'); await loaded(page);
  await expect(page.locator('body')).toHaveClass(/viewer/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  for (const id of ['#btn-filters', '#btn-saved-views', '#btn-present']) await expect(page.locator(id)).toBeInViewport({ ratio: 1 });
  await page.locator('#btn-dismiss-viewer-notice').click();
  await expect(page.locator('#viewer-notice')).toBeHidden();
});
