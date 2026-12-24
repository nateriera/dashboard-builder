import { test, expect } from '@playwright/test';
import { seedLegacyStarter } from './legacy-starter.js';
import { configureImportContext } from './accept-import.js';

// These specs drive the pre-exemplar starter (Headlines, Requests by category,
// Monthly requests, donut, scatter); seed it explicitly. Assertions unchanged.
test.beforeEach(async ({ page }) => { await seedLegacyStarter(page); });


const emptyLayout = {
  app: 'dashboard-builder', version: 5, rowHeight: 24, theme: 'paper',
  pages: [{ id: 'page-1', name: 'Page 1' }], currentPageId: 'page-1', tiles: [],
  savedViews: [{ id: 'view-slate', name: 'Slate view', theme: 'slate', currentPageId: 'page-1', filters: [], parameters: [] }]
};

async function startEmpty(page) {
  await page.addInitScript(layout => localStorage.setItem('dashboard-builder:layout:v1', JSON.stringify(layout)), emptyLayout);
  await page.goto('/');
  await expect(page.locator('#status')).toContainText('Layout restored from this browser · Stored locally');
}

test('saved views popover explains saved state, selects without applying, escapes and restores focus', async ({ page }) => {
  await startEmpty(page);
  const trigger = page.locator('#btn-saved-views');
  await trigger.click();
  const popover = page.getByRole('dialog');
  await expect(popover.getByRole('heading', { name: 'Saved views' })).toBeVisible();
  await expect(popover).toContainText('Save the current filters, parameters, and theme to return to later.');
  const apply = popover.getByRole('button', { name: 'Apply selected view' });
  await expect(apply).toBeDisabled();
  await popover.getByLabel('Choose a saved view').selectOption('view-slate');
  await expect(apply).toBeEnabled();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await trigger.click();
  await page.locator('#saved-view-picker').selectOption('view-slate');
  await page.locator('#btn-apply-view').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'slate');
});

test('empty page centres measured grid guidance, Add chart opens the chooser at desktop width, and first tile hides guidance', async ({ page }) => {
  await startEmpty(page);
  await expect(page.locator('#grid-guidance')).toBeVisible();
  const guideCount = await page.locator('.grid-cell-guides span').count();
  expect(guideCount).toBeGreaterThan(0);
  expect(guideCount % 12).toBe(0);
  const [card, board] = await Promise.all([page.locator('.grid-guidance-card').boundingBox(), page.locator('.grid-stack').boundingBox()]);
  expect(Math.abs(card.x + card.width / 2 - (board.x + board.width / 2))).toBeLessThanOrEqual(1);
  expect(Math.abs(card.y + card.height / 2 - (board.y + board.height / 2))).toBeLessThanOrEqual(1);
  await expect(page.locator('.grid-guidance-card')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('body')).not.toHaveClass(/palette-collapsed/);
  await page.locator('#btn-grid-add-chart').click();
  const chooser = page.getByRole('dialog', { name: 'Choose a chart' });
  await expect(chooser).toBeVisible();
  await expect(chooser.locator('.palette-item').first()).toBeFocused();
  await chooser.locator('.palette-item').first().click();
  await expect(chooser).toHaveCount(0);
  await expect(page.locator('.grid-stack-item')).toHaveCount(1);
  await expect(page.locator('#palette .palette-item').first()).toBeVisible();
  await expect(page.locator('#grid-guidance')).toBeHidden();
  await expect(page.locator('.grid-stack')).not.toHaveClass(/show-grid-guides/);
});

test('Present hides the empty-page guidance and grid outlines, then restores them if the page stays empty', async ({ page }) => {
  await startEmpty(page);
  const guidance = page.locator('#grid-guidance');
  const outlines = page.locator('.grid-cell-guides');
  await expect(guidance).toBeVisible();
  await expect(outlines).toBeVisible();

  await page.locator('#btn-present').click();
  await expect(page.locator('body')).toHaveClass(/present/);
  await expect(guidance).toBeHidden();
  await expect(outlines).toBeHidden();

  await page.locator('#btn-exit-present').click();
  await expect(page.locator('body')).not.toHaveClass(/present/);
  await expect(guidance).toBeVisible();
  await expect(outlines).toBeVisible();
  await expect(page.locator('.grid-stack-item')).toHaveCount(0);
});

test('palette guidance dismissal persists and returns from More actions', async ({ page }) => {
  await startEmpty(page);
  await expect(page.locator('#palette-guidance')).toBeVisible();
  await page.locator('#btn-hide-guidance').click();
  await expect(page.locator('#palette-guidance')).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('dashboard-builder:palette-guidance-dismissed:v1'))).toBe('1');
  await page.locator('.header-more > summary').click();
  await expect(page.locator('#btn-show-guidance')).toBeVisible();
  await page.locator('#btn-show-guidance').click();
  await expect(page.locator('#palette-guidance')).toBeVisible();
  await page.reload();
  await expect(page.locator('#palette-guidance')).toBeVisible();
});

test('tile data source label keeps a long dataset name without ellipsis', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#status')).toContainText(/Starter dashboard loaded|Layout restored from this browser/);
  const label = page.locator('.tile-data-label').first();
  const longName = `${'Long dataset name '.repeat(12)} (27 rows)`;
  await label.evaluate((node, value) => { node.textContent = value; }, longName);
  await expect(label).toHaveText(longName);
  await expect(label).toHaveCSS('text-overflow', 'clip');
  await expect(label).toHaveCSS('overflow-wrap', 'anywhere');
});

test('intermediate widths move actions into More and collapse the palette into a modal', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 800 });
  await page.goto('/');
  await expect(page.locator('#status')).toContainText(/Starter dashboard loaded|Layout restored from this browser/);
  await expect(page.locator('#btn-add-chart')).toBeVisible();
  await expect(page.locator('#palette')).toBeHidden();
  const menu = page.locator('.header-more-menu');
  await page.locator('.header-more > summary').click();
  await expect(menu.locator('#btn-data')).toBeVisible();
  await expect(menu.locator('#btn-filters')).toBeVisible();
  await expect(menu.locator('#btn-present')).toBeVisible();
  const actionOrder = await menu.locator('.header-responsive-actions button').evaluateAll(nodes => nodes.map(node => node.id));
  expect(actionOrder).toEqual(['btn-data', 'btn-filters', 'btn-present']);
  await page.locator('#btn-add-chart').click();
  await expect(page.getByRole('dialog', { name: 'Choose a chart' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Choose a chart' }).locator('.palette-item').first().click();
  await expect(page.getByRole('dialog', { name: 'Choose a chart' })).toHaveCount(0);
  await expect(page.locator('.grid-stack-item')).toHaveCount(6);
  await page.setViewportSize({ width: 1440, height: 800 });
  await expect(page.locator('#palette')).toBeVisible();
  await expect(page.locator('#btn-add-chart')).toBeHidden();
  await expect(page.locator('#btn-data')).toHaveCount(1);
  await expect.poll(() => page.locator('#btn-data').evaluate(node => !!node.closest('.header-responsive-actions'))).toBe(false);
});

test('DR3: Present is a working shell: parameter, page tabs, filters, and Escape back to the editor with state intact', async ({ page, context }) => {
  await configureImportContext(context);
  await page.goto('/');
  await expect(page.locator('#status')).toContainText(/Starter dashboard loaded|Layout restored from this browser/);
  // The default starter plus a second page with a filtered chart.
  const layout = await page.evaluate(async () => structuredClone((await import('/src/data/starterDashboard.json')).default));
  layout.pages.push({ id: 'page-2', name: 'Requests' });
  layout.tiles.push({ id: 'requests', type: 'bar', title: 'Requests', dataset: 'categorical', binding: { mode: 'explicit', ref: 'categorical' }, sizing: 'manual', tileOptions: {}, pageId: 'page-2', x: 0, y: 0, w: 6, h: 16 });
  layout.filters.push({ id: 'filter-label', field: 'label', op: 'is', values: ['Housing'], scope: 'charts', targets: [{ tileId: 'requests', field: 'label' }] });
  await page.locator('#file-import').setInputFiles({ name: 'present.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(layout)) });
  await expect(page.locator('#status')).toContainText('Imported');
  await page.locator('#btn-present').click();

  const bar = page.locator('#present-bar');
  await expect(bar.getByRole('heading', { name: 'Meridian County homeless response' })).toBeVisible();
  await expect(page.locator('#app-header')).toBeHidden();
  await expect(page.locator('.tile-toolbar:visible')).toHaveCount(0);
  await expect(page.locator('.grid-stack')).toHaveClass(/grid-stack-static/);

  // The what-if parameter moves the projection's last point.
  const whatIf = page.locator('[gs-id="what-if"]');
  await whatIf.locator('.chart-data > summary').click();
  await expect(whatIf.locator('.chart-data tbody tr').last()).toContainText('1396');
  const slider = bar.getByLabel('Slider for extra_exits');
  await slider.focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  await expect(bar.getByLabel('Value for extra_exits')).toHaveValue('20');
  await expect(slider).toBeFocused();
  await whatIf.locator('.chart-data > summary').click();
  await expect(whatIf.locator('.chart-data tbody tr').last()).toContainText('1156');
  // Out-of-range entry settles on the parameter's limit.
  await bar.getByLabel('Value for extra_exits').fill('90'); await page.keyboard.press('Tab');
  await expect(bar.getByLabel('Value for extra_exits')).toHaveValue('40');
  await expect(slider).toHaveValue('40');

  await bar.getByRole('tab', { name: 'Requests' }).click();
  await expect(bar.getByRole('tab', { name: 'Requests' })).toHaveAttribute('aria-selected', 'true');
  await expect(bar.getByRole('tab', { name: 'Requests' })).toBeFocused();
  const rows = page.locator('[gs-id="requests"] .chart-data > summary');
  await expect(rows).toHaveText('View data (1 rows)');

  // Filters open over Present; Escape closes them first, then leaves Present.
  await bar.getByRole('button', { name: 'Filters & parameters' }).click();
  const popover = page.locator('.dashboard-filters-popover');
  await popover.getByRole('button', { name: 'Remove label filter' }).click();
  await expect(rows).toHaveText('View data (8 rows)');
  await popover.getByRole('tab', { name: 'Parameters' }).click();
  await popover.getByLabel('Value for extra_exits').fill('10'); await page.keyboard.press('Tab');
  await expect(bar.getByLabel('Value for extra_exits')).toHaveValue('10');
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await expect(page.locator('body')).toHaveClass(/present/);
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/present/);

  await expect(bar).toBeHidden();
  await expect(page.locator('.canvas-controls').getByRole('tab', { name: 'Requests' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[gs-id="requests"] .tile-toolbar')).toBeVisible();
  await expect(page.locator('.grid-stack')).not.toHaveClass(/grid-stack-static/);
  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('dashboard-builder:layout:v1'));
    return [saved.tiles.length, saved.currentPageId, saved.parameters[0].value, saved.filters.map(filter => [filter.id, filter.values])];
  })).toEqual([6, 'page-2', 10, [['filter-extra-exits', [10]]]]);
});

test('DR3: an untitled dashboard still names its bar, and a phone keeps Exit in it', async ({ page }) => {
  await startEmpty(page);
  await page.locator('#btn-present').click();
  await expect(page.locator('#present-bar h1')).toHaveText('Dashboard');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#btn-exit-present')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('#btn-add-chart')).toBeHidden();
  expect(await page.locator('#present-bar').evaluate(bar => bar.scrollWidth - bar.clientWidth)).toBe(0);
  await page.locator('#btn-exit-present').click();
  await expect(page.locator('#present-bar')).toBeHidden();
});
