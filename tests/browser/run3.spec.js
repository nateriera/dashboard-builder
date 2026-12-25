import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { acceptImportConfirmation } from './accept-import.js';
import { clickHeaderAction, shareHtml } from './header-actions.js';

// Run 3: chart heights measured per tile, chart text that follows the text
// size, and the residuals logged while those settings were built.
test.use({ viewport: { width: 1280, height: 800 } });
acceptImportConfirmation(test);

const store = (page, size) => page.addInitScript(value => localStorage.setItem('dashbuilder.textSize.v1', value), size);
const loaded = page => expect(page.locator('#status')).toContainText(/Starter dashboard loaded|Layout restored from this browser/);
const present = async page => { await clickHeaderAction(page, '#btn-present'); await expect(page.locator('body')).toHaveClass(/present/); };
async function openBoard(page, tiles) {
  await page.goto('/'); await loaded(page);
  await page.locator('#file-import').setInputFiles({ name: 'board.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'dashboard-builder', version: 3, rowHeight: 24, tiles })) });
  await expect(page.locator('#status')).toContainText('Imported');
  await expect(page.locator('.grid-stack-item .tile-chart .db-card')).toHaveCount(tiles.length);
}
const tile = (type, dataset, h, y, more = {}) => ({ id: `${type}-${h}`, type, title: 'Requests by category', dataset, binding: { mode: 'explicit', ref: dataset }, sizing: 'manual', x: 0, y, w: 6, h, ...more });
const column = (type, dataset, heights) => { let y = 0; return heights.map(h => { const next = tile(type, dataset, h, y); y += h; return next; }); };
// Tiles whose content scrolls, or has anything drawn past an edge.
const overflowing = page => page.evaluate(() => [...document.querySelectorAll('.grid-stack-item')].filter(item => {
  const body = item.querySelector('.tile-chart'), box = body.getBoundingClientRect();
  return body.scrollHeight > body.clientHeight || [...body.querySelectorAll('svg, svg text, .db-legend, details.chart-data > summary')].some(node => {
    const r = node.getBoundingClientRect(); return r.height && (r.top < box.top - 1 || r.bottom > box.bottom + 1);
  });
}).map(item => item.getAttribute('gs-id')));
const rows = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

// Floors measured on 6-column tiles: [type, dataset, Edit rows, Present rows].
for (const [size, floors] of [
  ['standard', [['donut', 'categorical', 17, 14], ['treemap', 'treemap', 13, 11]]],
  ['larger', [['donut', 'categorical', 18, 16], ['treemap', 'treemap', 14, 11]]]
]) for (const [type, dataset, edit, shown] of floors) {
  test(`at ${size}, a ${type} fits at every height from its floor to 40 rows, edit and present`, async ({ page }) => {
    await store(page, size);
    await openBoard(page, column(type, dataset, rows(Math.min(edit, shown), 40)));
    await expect.poll(async () => (await overflowing(page)).filter(id => +id.split('-')[1] >= edit)).toEqual([]);
    await present(page);
    await expect.poll(() => overflowing(page)).toEqual([]);
  });
}

// Every drawn text by role, smallest to largest size.
const chartText = page => page.evaluate(() => {
  const sizes = {};
  const add = (role, node) => { (sizes[role] ||= new Set()).add(+parseFloat(getComputedStyle(node).fontSize).toFixed(2)); };
  for (const item of document.querySelectorAll('.grid-stack-item')) {
    const id = item.getAttribute('gs-id');
    if (id === 'entries') continue; // the donut's centre figure follows the size of its ring
    for (const node of item.querySelectorAll('.db-chart-body svg text')) {
      const group = node.closest('[aria-label]')?.getAttribute('aria-label') || 'text';
      if (node.textContent) add(`${id} ${/tick label|axis label/.test(group) ? group : 'label'}`, node);
    }
    for (const node of item.querySelectorAll('[class*="-swatches"] > [class*="-swatch"]')) add(`${id} legend`, node);
  }
  return Object.fromEntries(Object.entries(sizes).map(([role, set]) => [role, [...set].sort((a, b) => a - b)]));
});
const TYPES = [
  tile('bar', 'categorical', 20, 0, { tileOptions: { xLabel: 'Requests' } }), tile('column', 'categorical', 20, 0, { x: 6, tileOptions: { yLabel: 'Requests' } }),
  tile('line', 'timeseries', 20, 20, { tileOptions: { yLabel: 'Requests', referenceValue: 900, referenceLabel: 'Goal' } }), tile('area', 'timeseries', 20, 20, { x: 6 }),
  tile('stackedBar', 'stacked', 20, 40), tile('stackedColumn', 'stacked', 20, 40, { x: 6 }),
  tile('scatter', 'scatter', 20, 60), tile('dot', 'categorical', 20, 60, { x: 6 }),
  tile('histogram', 'scatter', 20, 80), tile('boxplot', 'boxdata', 20, 80, { x: 6 }),
  tile('heatmap', 'heatmap', 20, 100), tile('treemap', 'treemap', 20, 100, { x: 6 })
];
for (const board of ['starter', 'multi-type']) {
  test(`chart text on the ${board} board follows the text size`, async ({ page }) => {
    if (board === 'starter') { await page.goto('/'); await loaded(page); } else await openBoard(page, TYPES);
    await expect(page.locator('.grid-stack-item .db-chart-body svg').first()).toBeVisible();
    await page.waitForTimeout(300);
    const standard = await chartText(page);
    expect(Object.keys(standard).filter(role => role.endsWith('tick label')).length).toBeGreaterThan(3);
    expect(Object.keys(standard).filter(role => role.endsWith('legend')).length).toBeGreaterThan(1);
    await clickHeaderAction(page, '#btn-theme');
    for (const [name, scale] of [['Large', 1.125], ['Larger', 1.25], ['Standard', 1]]) {
      await page.locator('.theme-popover').getByRole('button', { name, exact: true }).click();
      await page.waitForTimeout(300);
      const now = await chartText(page);
      for (const [role, sizes] of Object.entries(standard)) {
        expect(now[role]?.length, `${name}: ${role}`).toBe(sizes.length);
        sizes.forEach((size, i) => expect(Math.abs(now[role][i] - size * scale), `${name}: ${role} ${size} -> ${now[role][i]}`).toBeLessThan(0.5));
      }
      test.info().annotations.push({ type: `${board} ${name}`, description: JSON.stringify(now) });
    }
  });
}

for (const size of ['standard', 'large', 'larger']) {
  test(`at ${size}, the starter's About note fits its tile, edit and present`, async ({ page }) => {
    await store(page, size);
    await page.goto('/'); await loaded(page);
    const over = () => page.locator('[gs-id="about"] .tile-chart').evaluate(body => {
      const text = body.querySelector('.db-annotation > p').getBoundingClientRect();
      return { scrolls: body.scrollHeight > body.clientHeight, past: text.bottom > body.getBoundingClientRect().bottom };
    });
    await expect.poll(over).toEqual({ scrolls: false, past: false });
    await present(page);
    await expect.poll(over).toEqual({ scrolls: false, past: false });
  });
}

test('after a theme switch, tile titles are as tall as on a fresh load', async ({ page }) => {
  // Paper pads titles less than the other themes do. Titles growing by one thin
  // letter include some that wrap in one theme and not in the next.
  await openBoard(page, rows(120, 133).map((length, i) => tile('bar', 'categorical', 14, 14 * Math.floor(i / 2), { id: `t-${length}`, x: 6 * (i % 2), title: 'i'.repeat(length) })));
  const heights = () => page.locator('textarea.tile-title:not([hidden])').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height));
  const seen = new Set();
  for (const name of ['Slate', 'Paper']) {
    await clickHeaderAction(page, '#btn-theme');
    await page.locator('.theme-option', { hasText: name }).click();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700); // the autosave carries the theme to the reload
    const switched = await heights();
    await page.reload(); await loaded(page); await page.waitForTimeout(500);
    const fresh = await heights();
    expect(new Set(fresh).size, `${name}: some titles wrap and some do not`).toBe(2);
    expect(switched, name).toEqual(fresh);
    seen.add(fresh.join());
  }
  expect(seen.size, 'the themes wrap these titles differently').toBeGreaterThan(1);
});

test('the exported print summary is off screen and lists a bound parameter once', async ({ page, browser }) => {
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
    const summary = viewer.locator('.export-print-filters');
    await expect(summary).toHaveCount(1);
    await expect(summary).toBeHidden();
    await viewer.emulateMedia({ media: 'print' });
    await expect(summary).toBeVisible();
    await expect(summary).toHaveText('Filters at print time: extra_exits: 0');
  } finally { await context.close(); }
});

for (const size of ['standard', 'larger']) {
  test(`at ${size}, 390x844, the status line never covers the notice's Dismiss button`, async ({ page }) => {
    await store(page, size);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.locator('#viewer-notice')).toBeVisible();
    const sample = () => page.evaluate(() => {
      const status = document.getElementById('status'), range = document.createRange();
      range.selectNodeContents(document.getElementById('btn-dismiss-viewer-notice'));
      const s = status.getBoundingClientRect(), d = range.getBoundingClientRect();
      const shown = getComputedStyle(status).visibility === 'visible';
      return { shown, covered: shown && s.left < d.right && s.right > d.left && s.top < d.bottom && s.bottom > d.top, onScreen: s.top >= 0 && s.bottom <= innerHeight };
    });
    await expect.poll(async () => (await sample()).shown).toBe(true);
    const start = Date.now();
    let last = 0;
    while (Date.now() - start < 5500) {
      const now = await sample();
      expect(now.covered, `${Date.now() - start}ms`).toBe(false);
      if (now.shown) { expect(now.onScreen).toBe(true); last = Date.now() - start; }
      await page.waitForTimeout(100);
    }
    expect(last).toBeGreaterThan(4000); // the message still has its five seconds
    await expect.poll(async () => (await sample()).shown).toBe(false);
  });
}
