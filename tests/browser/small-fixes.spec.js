import { test, expect } from '@playwright/test';

const KEY = 'dashboard-builder:layout:v1';
const ready = async (page, width = 1280, height = 800) => {
  await page.setViewportSize({ width, height });
  await page.goto('/');
  await expect(page.locator('#status')).toContainText(/Starter dashboard loaded|Layout restored from this browser/);
  await expect.poll(() => page.locator('.tile').evaluateAll(tiles => tiles.every(t => t.querySelector('.tile-chart')?.children.length))).toBe(true);
};
const layout = (tiles, extra = {}) => ({ app: 'dashboard-builder', version: 5, rowHeight: 24, theme: 'paper', pages: [{ id: 'page-1', name: 'Overview' }], currentPageId: 'page-1', parameters: [], savedViews: [], filters: [], tiles, ...extra });
const seed = (page, value) => page.addInitScript(([key, data]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(data)); }, [KEY, value]);

test('F1: the More menu closes on every action, an outside press and Escape', async ({ page }) => {
  await ready(page);
  const menu = page.locator('.header-more'), summary = menu.locator('summary');
  const isOpen = () => menu.evaluate(node => node.open);
  page.on('dialog', dialog => dialog.dismiss());
  await page.locator('#btn-hide-guidance').click(); // so Show guidance is listed
  for (const id of ['btn-show-guidance', 'btn-save', 'btn-export', 'btn-import', 'btn-clear', 'btn-theme', 'btn-templates']) {
    await summary.click();
    await expect.poll(isOpen).toBe(true);
    await page.locator(`#${id}`).click();
    expect(await isOpen(), id).toBe(false);
    if (id === 'btn-theme') {
      // Its popover hangs from the menu's button, now that its own is hidden.
      const [popover, anchor] = await Promise.all([page.locator('.theme-popover').boundingBox(), summary.boundingBox()]);
      expect(Math.abs(popover.y - (anchor.y + anchor.height))).toBeLessThan(20);
      await page.keyboard.press('Escape');
    }
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('.tpl-modal')).toHaveCount(0);
  await summary.click();
  await page.locator('.brand h1').click();
  expect(await isOpen()).toBe(false);
  await summary.click();
  await page.keyboard.press('Escape');
  expect(await isOpen()).toBe(false);
  await expect(summary).toBeFocused();
});

test('F4: status is a passing line that never changes the header height', async ({ page }) => {
  await ready(page);
  const status = page.locator('#status'), height = () => page.locator('#app-header').evaluate(node => node.getBoundingClientRect().height);
  await expect(status).toBeVisible();
  await expect(status).toHaveAttribute('aria-live', 'polite');
  const shown = await height();
  const [bar, header] = await Promise.all([status.boundingBox(), page.locator('#app-header').boundingBox()]);
  expect(bar.y).toBeGreaterThanOrEqual(header.y + header.height);
  await expect(status).toBeHidden({ timeout: 9000 });
  expect(await height()).toBe(shown);
  await page.locator('.header-more > summary').click();
  await page.locator('#btn-save').click();
  await expect(status).toBeVisible();
  expect(await height()).toBe(shown);
});

test('F5: the palette tip is compact, opens its bullets from More, and leaves the charts in view', async ({ page }) => {
  await ready(page);
  const tip = page.locator('#palette-guidance');
  await expect(tip.locator('p')).toHaveText('Choose a chart to add it, or drag it onto the page.');
  await expect(tip.locator('li').first()).toBeHidden();
  expect((await tip.boundingBox()).height).toBeLessThanOrEqual(90); // was 228
  await tip.locator('summary').click();
  await expect(tip.locator('li')).toHaveCount(3);
  await expect(tip.locator('li').last()).toBeVisible();
});

test('F6: one underline spans the controls row, and a page is named in the tab strip', async ({ page }) => {
  await ready(page);
  const line = await page.evaluate(() => ['.canvas-controls', '#page-tabs'].map(s => getComputedStyle(document.querySelector(s)).borderBottomWidth));
  expect(line).toEqual(['1px', '0px']);
  let dialogs = 0; page.on('dialog', dialog => { dialogs++; dialog.dismiss(); });
  const add = page.getByRole('button', { name: 'Add dashboard page' }), field = page.getByLabel('New page name'), tabs = page.locator('#page-tabs').getByRole('tab');
  await add.click();
  await expect(field).toBeFocused();
  await field.fill('Not kept');
  await field.press('Escape');
  await expect(field).toHaveCount(0);
  await expect(add).toBeFocused();
  await expect(tabs).toHaveCount(1);
  await add.click();
  await field.fill('x'.repeat(81));
  await field.press('Enter');
  await expect(page.locator('#status')).toContainText('Page names are limited to 80 characters.');
  await expect(tabs).toHaveCount(1);
  await field.fill('  Detail  ');
  await field.press('Enter');
  await expect(tabs).toHaveText(['Overview', 'Detail']);
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.last()).toBeFocused();
  expect(dialogs).toBe(0);
});

test('F9: no resize handle covers a tile title or toolbar button', async ({ page }) => {
  await ready(page);
  const item = page.locator('.grid-stack-item:has(textarea.tile-title)').first();
  await item.hover();
  expect(await item.locator('.ui-resizable-handle').evaluateAll(nodes => nodes.map(n => n.className.match(/ui-resizable-(?!handle)(\w+)/)[1]).sort())).toEqual(['e', 's', 'se', 'sw', 'w']);
  const overlaps = await page.locator('.grid-stack-item').evaluateAll(items => items.flatMap(node => {
    const handles = [...node.querySelectorAll(':scope > .ui-resizable-handle')].map(h => [h.className, h.getBoundingClientRect()]);
    return [...node.querySelectorAll('.tile-title, .tile-toolbar button')].filter(c => c.getClientRects().length).flatMap(control => {
      const c = control.getBoundingClientRect();
      return handles.filter(([, h]) => h.left < c.right && h.right > c.left && h.top < c.bottom && h.bottom > c.top).map(([name]) => `${name} over ${control.className}`);
    });
  }));
  expect(overlaps).toEqual([]);
});

test('F18: the filters button carries the count, and the panel points at the parameters', async ({ page }) => {
  await ready(page);
  const button = page.locator('#btn-filters');
  await expect(button).toHaveText('Filters · 1'); // the starter's bound filter
  await button.click();
  const popover = page.locator('.dashboard-filters-popover');
  const link = popover.getByRole('button', { name: '1 parameter · extra_exits = 0 — edit in Parameters' });
  await link.click();
  await expect(popover.getByRole('tab', { name: 'Parameters' })).toHaveAttribute('aria-selected', 'true');
  await popover.getByLabel('Slider for extra_exits').fill('10');
  await popover.getByRole('tab', { name: 'Filters' }).click();
  await expect(popover.getByRole('button', { name: '1 parameter · extra_exits = 10 — edit in Parameters' })).toBeVisible();
  page.on('dialog', dialog => dialog.accept());
  await popover.getByRole('button', { name: 'Remove extra_exits filter' }).click();
  await expect(button).toHaveText('Edit filters');
});

for (const mode of ['Edit', 'Present']) {
  test(`Item 9: brushing the starter's line chart leaves no tile scrolling in ${mode}`, async ({ page }) => {
    await ready(page);
    if (mode === 'Present') await page.locator('#btn-present').click();
    await page.waitForTimeout(400);
    const svg = page.locator('.grid-stack-item').first().locator('.tile-chart svg[viewBox]:not([width="15"])').first();
    const box = await svg.boundingBox();
    await page.mouse.move(box.x + box.width * 0.758, box.y + box.height * 0.42);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.902, box.y + box.height * 0.42, { steps: 14 });
    await page.mouse.up();
    await expect(page.locator('.tile-filter-status')).toHaveCount(3);
    const over = () => page.locator('.tile-chart').evaluateAll(nodes => nodes.map(n => n.scrollHeight - n.clientHeight).filter(n => n > 1));
    await expect.poll(over).toEqual([]);
    // A redraw keeps the notice, and the fit.
    await page.setViewportSize({ width: 1300, height: 820 });
    await page.waitForTimeout(400);
    await expect(page.locator('.tile-filter-status')).toHaveCount(3);
    expect(await over()).toEqual([]);
  });
}

test('Item 12: an empty board says so in the small-screen viewer, and only there', async ({ page }) => {
  await seed(page, layout([]));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const message = page.locator('#viewer-empty');
  await expect(message).toBeVisible();
  await expect(message).toHaveText('This board has no charts yet — editing needs a wider screen.');
  await expect(page.locator('#grid-guidance')).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(message).toBeHidden();
  await expect(page.locator('#grid-guidance')).toBeVisible();
});

test('F24: Share opens with attribution and password in view, a multi-line note, and its help folded', async ({ page }) => {
  await ready(page);
  await page.locator('#btn-export-html').click();
  const panel = page.locator('.share-modal-panel');
  const actionsTop = (await panel.locator('.share-modal-actions').boundingBox()).y;
  for (const name of ['attribution', 'protect']) {
    const box = await panel.locator(`input[name="${name}"]`).boundingBox();
    expect(box.y + box.height, name).toBeLessThanOrEqual(actionsTop);
  }
  expect(await panel.evaluate(node => node.scrollTop)).toBe(0);
  const note = panel.getByLabel('Cover note');
  expect(await note.evaluate(node => [node.tagName, node.rows, node.maxLength])).toEqual(['TEXTAREA', 3, 480]);
  const help = panel.locator('details.surface-guidance');
  expect(await help.evaluate(node => node.open)).toBe(false);
  await help.locator('summary').click();
  await expect(help).toContainText('One HTML file that opens offline.');
});

test('Item 11: charts without their optional series or group column never say "undefined"', async ({ page }) => {
  await ready(page);
  // The DR2 fixture: 60 days, one number, four repeating regions, no series column.
  const csv = ['order_date,monthly_sales,region', ...Array.from({ length: 60 }, (_, i) => `${new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)},${i + 1},${['North', 'South', 'East', 'West'][i % 4]}`)].join('\n');
  await page.locator('#btn-data').click();
  await page.locator('.data-popover .data-drop input').setInputFiles({ name: 'sales.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  const guide = page.locator('.guided-dialog');
  await guide.getByRole('button', { name: 'Build selected charts' }).click();
  await guide.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.locator('.tile svg[aria-label*="over"], .tile svg').first()).toBeVisible();
  expect(await page.locator('#grid-wrap').evaluate(node => node.textContent.includes('undefined'))).toBe(false);
  // Every type with an optional column, drawn without it.
  const said = await page.evaluate(async () => {
    const { TILE_TYPES } = await import('/src/tiles/registry.js');
    const rows = Array.from({ length: 12 }, (_, i) => ({ date: `2026-${String(i + 1).padStart(2, '0')}`, value: i + 1, x: i, y: i * 2, label: `Item ${i}` }));
    const host = document.createElement('div'); host.style.cssText = 'width:600px;height:320px'; document.body.append(host);
    const found = [];
    for (const type of ['line', 'area', 'scatter', 'treemap', 'kpi']) { TILE_TYPES[type].render(host, { data: rows, options: {} }); if (/undefined/.test(host.outerHTML)) found.push(type); }
    host.remove(); return found;
  });
  expect(said).toEqual([]);
});
