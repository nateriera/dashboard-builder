import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { clickHeaderAction } from './header-actions.js';

async function ready(page) {
  await page.goto('/');
  await expect(page.locator('#status')).toContainText(/Starter dashboard loaded|Layout restored from this browser/);
}

async function uploadMetrics(page) {
  await page.locator('#btn-data').click();
  await page.locator('.data-popover .data-drop input').setInputFiles({
    name: 'metrics.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from([
      'date,revenue,cost,units,region',
      '2026-01-01,10,7,3,North',
      '2026-01-02,14,8,4,South',
      '2026-01-03,18,9,5,West'
    ].join('\n'))
  });
  await expect(page.locator('.guided-dialog')).toBeVisible();
}

// The guided path never asks through a browser dialog.
function countNativeDialogs(page) {
  const seen = [];
  page.on('dialog', async (dialog) => { seen.push(dialog.message()); await dialog.dismiss(); });
  return seen;
}

test('guided upload profiles locally, permits field choice, and builds only after replacement confirmation', async ({ page }) => {
  const native = countNativeDialogs(page);
  await ready(page);
  const originalTiles = await page.locator('.tile').count();
  await uploadMetrics(page);

  await expect(page.locator('.guided-stats strong').nth(0)).toHaveText('3');
  await expect(page.locator('.guided-stats strong').nth(1)).toHaveText('5');
  await expect(page.locator('.guided-field')).toHaveCount(5);
  await expect(page.locator('.guided-suggestion')).toHaveCount(3);
  await page.getByLabel('Scatter plot: Y column').selectOption('units');

  const guide = page.locator('.guided-dialog');
  await guide.getByRole('button', { name: 'Build selected charts' }).click();
  await expect(guide.getByRole('heading', { name: 'Replace the current dashboard?' })).toBeVisible();
  await expect(guide).toContainText('Export JSON first if you want to keep a separate copy.');
  await expect(page.locator('.tile')).toHaveCount(originalTiles);
  // Cancel returns to the review with the chosen fields intact.
  await guide.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(guide.getByLabel('Scatter plot: Y column')).toHaveValue('units');
  await guide.getByRole('button', { name: 'Build selected charts' }).click();
  await guide.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.locator('.guided-dialog')).toBeHidden();
  await expect(page.locator('.tile')).toHaveCount(3);
  expect(originalTiles).toBeGreaterThan(0);
  expect(native).toEqual([]);
  await expect(page.locator('#status')).toContainText('Built 3 suggested charts');

  const downloadEvent = page.waitForEvent('download');
  await clickHeaderAction(page, '#btn-export');
  const download = await downloadEvent;
  const exported = JSON.parse(await fs.readFile(await download.path(), 'utf8'));
  const scatter = exported.tiles.find((tile) => tile.type === 'scatter');
  const chartData = exported.datasets[scatter.dataset.slice('upload:'.length)];
  expect(chartData.mapping).toEqual({ x: 'revenue', y: 'units' });
  expect(chartData.rows[0]).toMatchObject({ x: 10, y: 3 });
});

test('guided upload can be dismissed while preserving the active dashboard', async ({ page }) => {
  await ready(page);
  const before = await page.evaluate(() => localStorage.getItem('dashboard-builder:layout:v1'));
  const tileCount = await page.locator('.tile').count();
  await uploadMetrics(page);
  await page.getByRole('button', { name: 'Keep current dashboard' }).click();
  await expect(page.locator('.guided-dialog')).toBeHidden();
  await expect(page.locator('.tile')).toHaveCount(tileCount);
  expect(await page.evaluate(() => localStorage.getItem('dashboard-builder:layout:v1'))).toBe(before);
  await expect(page.locator('#status')).toContainText('Current dashboard kept');
});

const REGIONS = ['North', 'South', 'East', 'West'];
// The review's own file shape: 60 days, one number, four repeating regions.
const REVIEW_CSV = ['order_date,monthly_sales,region', ...Array.from({ length: 60 }, (_, i) =>
  `${new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)},${i + 1},${REGIONS[i % 4]}`)].join('\n');

async function upload(page, name, csv) {
  await page.locator('#btn-data').click();
  await page.locator('.data-popover .data-drop input').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.locator('.guided-dialog')).toBeVisible();
  return page.locator('.guided-dialog');
}

const guidedDatasets = (page) => page.evaluate(async () => {
  const { getDataset } = await import('/src/data/store.js');
  const saved = JSON.parse(localStorage.getItem('dashboard-builder:layout:v1'));
  return (saved?.tiles ?? []).filter((tile) => tile.id.startsWith('guided-')).map((tile) => {
    const { rows, mapping } = getDataset(tile.dataset.slice('upload:'.length));
    return { type: tile.type, rows, mapping };
  });
});

test('G2: a 60-row file with a repeating category offers a line and a totalled bar, and builds without a browser dialog', async ({ page }) => {
  const native = countNativeDialogs(page);
  await ready(page);
  const guide = await upload(page, 'orders.csv', REVIEW_CSV);
  await expect(guide.locator('.guided-suggestion-copy strong')).toHaveText([
    'Monthly sales over order date', 'Total monthly sales by region', 'Share of monthly sales by region'
  ]);
  await expect(guide.getByLabel('Bar chart: Label column')).toHaveValue('region');
  await guide.locator('.guided-suggestion input[value="donut"]').uncheck();
  await guide.getByRole('button', { name: 'Build selected charts' }).click();
  await guide.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(guide).toHaveCount(0);
  await expect(page.locator('.tile')).toHaveCount(2);
  await expect(page.locator('.tile .tile-chart svg').first()).toBeVisible();
  await expect.poll(() => page.locator('.tile').evaluateAll((tiles) => tiles.every((tile) => tile.querySelector('.tile-chart svg')))).toBe(true);
  await expect(page.locator('.tile-error')).toHaveCount(0);
  await expect.poll(async () => (await guidedDatasets(page)).length).toBe(2);
  const bar = (await guidedDatasets(page)).find((item) => item.type === 'bar');
  expect(bar.mapping).toEqual({ label: 'region', value: 'monthly_sales' });
  // 1+5+…+57, 2+6+…+58, 3+7+…+59, 4+8+…+60
  expect(bar.rows.map(({ label, value }) => [label, value])).toEqual([['North', 435], ['South', 450], ['East', 465], ['West', 480]]);
  expect(native).toEqual([]);
});

test('guided Keep both adds the charts below the page and leaves its tiles and dashboard data alone', async ({ page }) => {
  const native = countNativeDialogs(page);
  await ready(page);
  const before = await page.locator('.grid-stack-item').evaluateAll((items) => items.map((item) => item.getAttribute('gs-id')));
  const bottom = await page.locator('.grid-stack-item').evaluateAll((items) => Math.max(...items.map((item) => Number(item.getAttribute('gs-y')) + Number(item.getAttribute('gs-h')))));
  const guide = await upload(page, 'orders.csv', REVIEW_CSV);
  await guide.getByRole('button', { name: 'Build selected charts' }).click();
  await guide.getByRole('button', { name: 'Keep both', exact: true }).click();
  await expect(guide).toHaveCount(0);
  await expect(page.locator('.tile')).toHaveCount(before.length + 3);
  for (const id of before) await expect(page.locator(`.grid-stack-item[gs-id="${id}"]`)).toHaveCount(1);
  const tops = await page.locator('.grid-stack-item[gs-id^="guided-"]').evaluateAll((items) => items.map((item) => Number(item.getAttribute('gs-y') ?? 0)));
  expect(Math.min(...tops)).toBeGreaterThanOrEqual(bottom);
  await expect(page.locator('.tile-error')).toHaveCount(0);
  await expect(page.locator('#status')).toContainText('Added 3 suggested charts from orders.csv');
  await page.locator('#btn-data').click();
  await expect(page.locator('.data-current')).not.toContainText('orders.csv');
  expect(native).toEqual([]);
});

test('G3: Manage data shows the starter default, and an upload set as dashboard data is named and followed by new tiles', async ({ page }) => {
  await ready(page);
  await page.locator('#btn-data').click();
  const pop = page.getByRole('dialog', { name: 'Dashboard data' });
  const label = await page.evaluate(async () => (await import('/src/tiles/registry.js')).DATASET_LABELS.flowEntriesByGroup);
  await expect(pop.locator('.data-current')).toHaveText(label);
  await expect(pop.locator('.data-section-title')).toHaveText(['Current', 'Add or replace', 'Samples (choosing one replaces the dashboard data)']);
  await page.keyboard.press('Escape');

  const guide = await upload(page, 'regions.csv', 'label,value\nWest,12\nEast,20\nWest,5');
  await guide.getByRole('button', { name: 'Set as dashboard data' }).click();
  await expect(guide).toContainText('Dashboard data is now regions.csv.');
  await expect(guide).toContainText('Tiles that follow the dashboard default will use it.');
  await expect(guide.getByRole('button', { name: 'Build selected charts' })).toBeVisible();
  await guide.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(guide).toHaveCount(0);
  await expect(page.locator('#status')).toContainText('Dashboard data: regions.csv');

  await page.locator('.palette-item[data-tile-type="table"]').click();
  const added = page.locator('.grid-stack-item').last();
  await expect(added.locator('.db-data-table')).toContainText('West');
  await expect(added.locator('.tile-error')).toHaveCount(0);
  await page.locator('#btn-data').click();
  await expect(pop.locator('.data-current')).toHaveText('regions.csv');
  await expect(pop.locator('.data-sample-btn.current')).toHaveText('regions.csv — 3 rows');
});

test('guided suggestions: group sizes, order, blanks, signed totals and title words', async ({ page }) => {
  await ready(page);
  const result = await page.evaluate(async () => {
    const { buildSuggestions, suggestionDataset, humanizeColumn } = await import('/src/ui/guidedStart.js');
    const { profileRows } = await import('/src/data/profile.js');
    const file = (count, groups, value = (i) => i + 1) => {
      const rows = Array.from({ length: count }, (_, i) => ({ dept: `d${i % groups}`, netPay: String(value(i)) }));
      return { rows, profile: profileRows(['dept', 'netPay'], rows) };
    };
    const types = ({ profile, rows }) => buildSuggestions(profile, rows).map((item) => item.type);
    const raw = { columns: ['dept', 'netPay'], rows: [{ dept: 'A', netPay: '1' }, { dept: '', netPay: '2' }, { dept: 'A', netPay: '3' }, { dept: 'B', netPay: '' }] };
    const pick = (type, mapping) => suggestionDataset({ type, mapping }, raw);
    return {
      six: types(file(300, 6)), seven: types(file(300, 7)), twelve: types(file(300, 12)), thirteen: types(file(300, 13)), one: types(file(300, 1)),
      negative: types(file(300, 4, (i) => -i)),
      preAggregated: buildSuggestions(file(20, 20).profile).map((item) => [item.type, item.title]),
      bar: pick('bar', { label: 'dept', value: 'netPay' }).rows.map((row) => [row.label, row.value]),
      kpi: pick('kpi', { value: 'netPay' }),
      words: ['monthly_sales', 'netPay', 'FY2026 total', 'region'].map(humanizeColumn)
    };
  });
  expect(result.six).toEqual(['bar', 'donut', 'kpi']);
  expect(result.seven).toEqual(['bar', 'kpi']);
  expect(result.twelve).toEqual(['bar', 'kpi']);
  expect(result.thirteen).toEqual(['kpi']);
  expect(result.one).toEqual(['kpi']);
  expect(result.negative).toEqual(['bar', 'kpi']); // a donut cannot draw negative totals
  expect(result.preAggregated).toEqual([['bar', 'Net pay by dept'], ['kpi', 'Rows and total net pay']]);
  expect(result.bar).toEqual([['A', 4], ['(blank)', 2], ['B', null]]);
  expect(result.kpi).toMatchObject({ rows: [{ label: 'Rows', value: '4' }, { label: 'Total net pay', value: '6' }], raw: null });
  expect(result.words).toEqual(['monthly sales', 'net pay', 'FY2026 total', 'region']);
});

test('the template gallery keeps its save row in view without scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await ready(page);
  await clickHeaderAction(page, '#btn-templates');
  await expect(page.locator('.tpl-group')).toHaveText(['Homelessness & housing', 'Health & behavioral health', 'Community & place', 'General']);
  expect(await page.locator('.tpl-body').evaluate((body) => body.scrollTop)).toBe(0);
  await expect(page.locator('.tpl-save-btn')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.tpl-name-input')).toBeInViewport({ ratio: 1 });
});
