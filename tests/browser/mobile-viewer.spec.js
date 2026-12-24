import { test, expect } from '@playwright/test';

// DR5: below 700px the composer is a viewer. The board stacks in one column,
// cannot be edited, and its saved layout never changes because of the mode.
const KEY = 'dashboard-builder:layout:v1';
const tile = (id, type, title, dataset, x, y, w, h, pageId = 'page-1', sizing = 'manual') =>
  ({ id, type, title, dataset, binding: { mode: 'explicit', ref: dataset }, sizing, tileOptions: {}, pageId, x, y, w, h });
// Tiles are listed out of reading order on purpose; one sizes itself to content.
const board = {
  app: 'dashboard-builder', version: 5, rowHeight: 24, theme: 'paper', meta: { title: 'Meridian requests' },
  pages: [{ id: 'page-1', name: 'Overview' }, ...Array.from({ length: 7 }, (_, i) => ({ id: `page-${i + 2}`, name: `Detail page ${i + 2}` }))],
  currentPageId: 'page-1', parameters: [], savedViews: [],
  filters: [{ id: 'filter-label', field: 'label', op: 'is', values: ['Housing'], scope: 'charts', targets: [{ tileId: 'bars', field: 'label' }] }],
  tiles: [
    tile('table', 'table', 'Every request', 'stacked', 0, 34, 12, 16),
    tile('scatter', 'scatter', 'Scatter', 'scatter', 6, 18, 6, 16),
    tile('kpis', 'kpi', 'Headlines', 'kpis', 6, 0, 6, 12),
    tile('trend', 'line', 'Trend', 'timeseries', 0, 18, 6, 16),
    tile('bars', 'bar', 'Requests', 'categorical', 0, 0, 6, 16, 'page-1', 'auto'),
    tile('second', 'column', 'Second page', 'categorical', 0, 14, 6, 14, 'page-2'),
    tile('first', 'donut', 'First on page two', 'categorical', 0, 0, 6, 14, 'page-2')
  ]
};
const READING_ORDER = ['bars', 'kpis', 'trend', 'scatter', 'table'];

async function open(page, width, height = 800) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(([key, layout]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(layout)); }, [KEY, board]);
  await page.goto('/');
  await expect(page.locator('#status')).toContainText('Layout restored from this browser');
  await expect.poll(() => page.locator('.tile').evaluateAll(tiles => tiles.every(t => t.querySelector('.tile-chart')?.children.length))).toBe(true);
}
const order = page => page.locator('.grid-stack-item').evaluateAll(items => items.map(item => item.getAttribute('gs-id')));
const overflow = page => page.evaluate(() => [document.documentElement, document.body, ...document.querySelectorAll('#app-header, #present-bar, #grid-wrap, .grid-stack, .grid-stack-item-content')]
  .filter(node => node.getClientRects().length && node.scrollWidth > node.clientWidth + 1).map(node => node.id || node.className || node.tagName));
async function expectStacked(page, ids) {
  await expect.poll(() => order(page)).toEqual(ids);
  await expect.poll(async () => {
    const boxes = await page.locator('.grid-stack-item').evaluateAll(items => items.map(item => { const r = item.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, bottom: r.bottom, h: r.height }; }));
    const grid = await page.locator('.grid-stack').evaluate(node => { const r = node.getBoundingClientRect(); return { x: r.x, w: r.width }; });
    return boxes.every((box, i) => Math.abs(box.x - grid.x) <= 1 && Math.abs(box.w - grid.w) <= 1 && box.h > 60 && (i === 0 || box.y >= boxes[i - 1].bottom));
  }).toBe(true);
  expect(await overflow(page)).toEqual([]);
}

for (const [width, height] of [[390, 844], [699, 800]]) {
  test(`G2: viewer mode at ${width}x${height}`, async ({ page }) => {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await open(page, width, height);
    await expect(page.locator('body')).toHaveClass(/viewer/);
    await expectStacked(page, READING_ORDER);
    await expect(page.locator('.grid-stack')).toHaveClass(/grid-stack-static/);
    for (const hidden of ['#palette', '#btn-add-chart', '#btn-palette-toggle', '#btn-add-page', '#btn-data']) await expect(page.locator(hidden)).toBeHidden();
    await expect(page.locator('.tile-toolbar:visible, .ui-resizable-handle:visible')).toHaveCount(0);
    // Each chart shows its own title, since its toolbar is gone.
    await expect(page.locator('[gs-id="trend"] .db-chart-title')).toHaveText('Trend');

    // The header names the board and keeps the reading actions out of the menu.
    await expect(page.locator('.brand h1')).toHaveText('Meridian requests');
    for (const kept of ['#btn-filters', '#btn-saved-views', '#btn-present']) await expect(page.locator(kept)).toBeInViewport({ ratio: 1 });
    await page.locator('.header-more > summary').click();
    await expect(page.locator('#btn-theme')).toBeVisible();
    for (const hidden of ['#btn-templates', '#btn-save', '#btn-import', '#btn-clear']) await expect(page.locator(hidden)).toBeHidden();
    await page.locator('.header-more > summary').click();

    const notice = page.locator('#viewer-notice');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('Viewing on a small screen — editing needs a wider screen.');

    // Filters: the same popover and the same state.
    const rows = page.locator('[gs-id="bars"] .chart-data > summary');
    await expect(rows).toHaveText('View data (1 rows)');
    await page.locator('#btn-filters').click();
    const popover = page.locator('.dashboard-filters-popover');
    await expect(popover).toBeInViewport({ ratio: 1 });
    await popover.getByRole('button', { name: 'Remove label filter' }).click();
    await expect(rows).toHaveText('View data (8 rows)');
    await page.keyboard.press('Escape');
    await expect(popover).toHaveCount(0);

    // Saved views open too.
    await page.locator('#btn-saved-views').click();
    await expect(page.locator('.saved-views-popover')).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');

    // Page tabs stay on one scrolling row and switch pages.
    const tabs = page.locator('#page-tabs');
    expect(new Set(await tabs.getByRole('tab').evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().y)))).size).toBe(1);
    expect(await tabs.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
    await tabs.getByRole('tab', { name: 'Detail page 2' }).click();
    await expectStacked(page, ['first', 'second']);

    // Present keeps its own bar, over the same column.
    await page.locator('#btn-present').click();
    await expect(page.locator('#present-bar')).toBeVisible();
    await expect(page.locator('#app-header')).toBeHidden();
    await expect(notice).toBeHidden();
    await expectStacked(page, ['first', 'second']);
    await page.locator('#btn-exit-present').click();
    await expect(page.locator('#app-header')).toBeVisible();
    await expect(page.locator('.grid-stack')).toHaveClass(/grid-stack-static/);

    // Dismissed for the session, reload included.
    await notice.getByRole('button', { name: 'Dismiss small-screen notice' }).click();
    await expect(notice).toBeHidden();
    await page.reload();
    await expect(page.locator('body')).toHaveClass(/viewer/);
    await expect(notice).toBeHidden();
    expect(errors).toEqual([]);
  });
}

test('G2: 700px is the composer: 12 columns, editable, and tiles drag', async ({ page }) => {
  await open(page, 700);
  await expect(page.locator('body')).not.toHaveClass(/viewer/);
  await expect(page.locator('#viewer-notice')).toBeHidden();
  await expect(page.locator('.brand h1')).toHaveText('Dashboard Builder');
  await expect(page.locator('.grid-stack')).toHaveClass(/grid-stack-12|gs-12/);
  await expect(page.locator('.grid-stack')).not.toHaveClass(/grid-stack-static/);
  await expect(page.locator('#btn-add-chart')).toBeVisible();
  const [left, right, grid] = await Promise.all(['[gs-id="trend"]', '[gs-id="scatter"]', '.grid-stack'].map(selector => page.locator(selector).boundingBox()));
  expect(Math.abs(left.y - right.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(left.width - grid.width / 2)).toBeLessThanOrEqual(1);

  const item = page.locator('[gs-id="table"]');
  const before = Number(await item.getAttribute('gs-y'));
  const caption = item.locator('.tile-data-caption');
  await caption.scrollIntoViewIfNeeded();
  const box = await caption.boundingBox();
  await page.mouse.move(box.x + 4, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 8, box.y + 40, { steps: 5 });
  await page.mouse.move(box.x + 8, box.y + 160, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => Number(await item.getAttribute('gs-y'))).toBeGreaterThan(before);
});

test('G3: a viewer session keeps its filter change and leaves the saved layout byte-identical', async ({ page }) => {
  await open(page, 1440, 900);
  const domOrder = await order(page);
  const save = async () => {
    await page.locator('.header-more > summary').click();
    await page.locator('#btn-save').click();
    await page.locator('.header-more > summary').click();
    const { savedAt, filters, ...layout } = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), KEY);
    return { filters, layout: JSON.stringify(layout) };
  };
  await page.waitForTimeout(400); // let the content-sized tile settle first
  const before = await save();
  expect(before.filters).toHaveLength(1);

  await page.setViewportSize({ width: 390, height: 844 });
  await expectStacked(page, READING_ORDER);
  await page.locator('#btn-filters').click();
  // Eight bars instead of one: the content-sized tile would refit if it were allowed to.
  await page.locator('.dashboard-filters-popover').getByRole('button', { name: 'Remove label filter' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('[gs-id="bars"] .chart-data > summary')).toHaveText('View data (8 rows)');
  // The viewer's own autosave carries the untouched layout.
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)).filters.length, KEY)).toBe(0);
  const during = await page.evaluate(key => { const { savedAt, filters, ...layout } = JSON.parse(localStorage.getItem(key)); return JSON.stringify(layout); }, KEY);
  expect(during).toBe(before.layout);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('body')).not.toHaveClass(/viewer/);
  await expect(page.locator('[gs-id="trend"] .tile-toolbar')).toBeVisible();
  await expect(page.locator('[gs-id="trend"] .db-chart-title')).toHaveCount(0);
  await expect(page.locator('.grid-stack')).not.toHaveClass(/grid-stack-static/);
  await page.waitForTimeout(400);
  const after = await save();
  expect(after.filters).toEqual([]);
  expect(after.layout).toBe(before.layout);
  expect(await order(page)).toEqual(domOrder);
});

test('entering viewer mode closes the editing surfaces that were open', async ({ page }) => {
  await open(page, 1024);
  await page.locator('[gs-id="trend"] .tile-settings-btn').click();
  await expect(page.locator('.tile-settings-body')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.tile-settings-body')).toHaveCount(0);
  await expectStacked(page, READING_ORDER);
});

test('F2: Saved views is the last header action to move into the menu', async ({ page }) => {
  await open(page, 720);
  const moved = () => page.locator('.header-responsive-actions button').evaluateAll(nodes => nodes.map(node => node.id));
  await expect.poll(moved).toEqual(['btn-data', 'btn-filters', 'btn-present']);
  await page.locator('#btn-export-html').evaluate(button => { button.style.minWidth = '300px'; window.dispatchEvent(new Event('resize')); });
  await expect.poll(moved).toEqual(['btn-data', 'btn-filters', 'btn-present', 'btn-saved-views']);
  await page.locator('.header-more > summary').click();
  await page.locator('#btn-saved-views').click();
  await expect(page.locator('.saved-views-popover')).toBeVisible();
});
