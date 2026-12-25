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

// Text size is a view preference: it must never resize or move a tile. At
// 700px a content-sized tile needs another row at Larger, and that row used to
// push its neighbours down for good.
const LAYOUT = 'dashboard-builder:layout:v1';
const block = (id, type, dataset, x, y, w, h, sizing = 'manual') =>
  ({ id, type, title: id.replace('-', ' '), dataset, binding: { mode: 'explicit', ref: dataset }, sizing, tileOptions: {}, pageId: 'page-1', x, y, w, h });
const pushBoard = {
  app: 'dashboard-builder', version: 5, rowHeight: 24, theme: 'paper',
  pages: [{ id: 'page-1', name: 'Overview' }], currentPageId: 'page-1', parameters: [], savedViews: [],
  filters: [{ id: 'filter-label', field: 'label', op: 'is', values: ['Housing'], scope: 'charts', targets: [{ tileId: 'Requests', field: 'label' }] }],
  tiles: [
    block('Requests', 'bar', 'categorical', 0, 0, 6, 16, 'auto'),
    block('Headlines', 'kpi', 'kpis', 6, 0, 6, 12),
    block('Trend', 'line', 'timeseries', 0, 18, 6, 16),
    block('Scatter', 'scatter', 'scatter', 6, 18, 6, 16),
    block('Every-request', 'table', 'stacked', 0, 34, 12, 16)
  ]
};
const live = page => page.evaluate(() => [...document.querySelectorAll('.grid-stack-item')].map(({ gridstackNode: n }) => [n.id, n.x, n.y, n.w, n.h].join()).sort());
const saved = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)).tiles.map(t => [t.id, t.x, t.y, t.w, t.h].join()).sort(), LAYOUT);
const sizing = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)).tiles.map(t => [t.id, t.sizing].join()).sort(), LAYOUT);
const settled = page => page.waitForTimeout(700); // past the refit frame and the 400ms autosave
async function openPushBoard(page) {
  await page.setViewportSize({ width: 700, height: 800 });
  await page.addInitScript(([key, layout]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, layout); }, [LAYOUT, JSON.stringify(pushBoard)]);
  await page.goto('/'); await loaded(page);
  await expect(page.locator('[gs-id="Requests"] .db-card')).toBeVisible();
  await settled(page);
}
// An edit that leaves geometry alone but goes through the real autosave.
async function autosave(page, title) {
  const field = page.locator('[gs-id="Every-request"] textarea.tile-title');
  await field.fill(title); await field.blur();
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)).tiles.find(t => t.id === 'Every-request').title, LAYOUT)).toBe(title);
}

for (const route of [['Larger', 'Standard'], ['Large', 'Larger', 'Standard']]) {
  test(`Standard to ${route.join(' to ')} leaves every tile where it was, live and saved`, async ({ page }) => {
    await openPushBoard(page);
    await autosave(page, 'Before');
    const before = await live(page), beforeSizing = await sizing(page);
    expect(await saved(page)).toEqual(before);
    await clickHeaderAction(page, '#btn-theme');
    for (const name of route) {
      await choice(page, name).click();
      await settled(page);
      expect(await live(page), `at ${name}`).toEqual(before);
    }
    await page.keyboard.press('Escape');
    await autosave(page, 'After');
    expect(await saved(page)).toEqual(before);
    expect(await sizing(page)).toEqual(beforeSizing);
    expect(await live(page)).toEqual(before);
  });
}

test('theme switching leaves the same board where it was', async ({ page }) => {
  await openPushBoard(page);
  const before = await live(page);
  for (const name of ['Slate', 'Dusk', 'Plain', 'Paper']) {
    await clickHeaderAction(page, '#btn-theme');
    await page.locator('.theme-option', { hasText: name }).click();
    await settled(page);
    expect(await live(page), name).toEqual(before);
  }
});

// A SQL tile refits when its query lands, after the rest of the board.
test('a content-sized SQL tile does not move its neighbours when the text size changes', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 800 });
  await page.goto('/'); await loaded(page);
  const sql = { ...block('SQL-bars', 'bar', 'query:counts', 0, 0, 6, 16, 'auto'), source: 'SQL' };
  const board = { ...pushBoard, filters: [], tiles: [sql, block('Below', 'line', 'timeseries', 0, 40, 6, 16)],
    queries: { counts: { name: 'Counts', sql: "SELECT 'Housing' AS label, 12 AS value", columns: ['label', 'value'], fieldKeys: ['label', 'value'], mapping: { label: 'label', value: 'value' }, dependencies: [], trusted: true } } };
  await page.locator('#file-import').setInputFiles({ name: 'sql.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(board)) });
  await expect(page.locator('#status')).toContainText('Imported');
  await page.evaluate(async () => { (await import('/src/data/queries.js')).getQuery('counts').trusted = true; });
  // Any redraw runs the approved query; the tile then takes its Standard rows.
  await clickHeaderAction(page, '#btn-theme');
  await page.locator('.theme-option', { hasText: 'Paper' }).click();
  await expect(page.locator('[gs-id="SQL-bars"] .db-card svg').first()).toBeVisible({ timeout: 20000 });
  await settled(page);
  const before = await live(page);
  await clickHeaderAction(page, '#btn-theme');
  for (const name of ['Larger', 'Standard']) {
    await choice(page, name).click();
    await expect(page.locator('[gs-id="SQL-bars"] .db-card svg').first()).toBeVisible();
    await settled(page);
    expect(await live(page), `at ${name}`).toEqual(before);
  }
});

// Above Standard, redrawing the board must not write to it either. On this
// board every one of these used to add a row to Requests and push the rest down.
const drawn = page => expect(page.locator('[gs-id="Requests"] .db-card')).toBeVisible();
async function chooseSize(page, name) {
  await clickHeaderAction(page, '#btn-theme');
  await choice(page, name).click();
  await page.keyboard.press('Escape');
  await settled(page);
}
async function chooseTheme(page, name) {
  await clickHeaderAction(page, '#btn-theme');
  await page.locator('.theme-option', { hasText: name }).click();
  await settled(page);
}
const redraws = {
  'reloading': async page => { await page.reload(); await loaded(page); await drawn(page); },
  'resizing the window': async page => {
    await page.setViewportSize({ width: 701, height: 790 }); await settled(page);
    await page.setViewportSize({ width: 700, height: 800 });
  },
  'a theme round trip': async page => { await chooseTheme(page, 'Slate'); await chooseTheme(page, 'Paper'); },
  'leaving the page and returning': async page => {
    await page.locator('#page-tabs').getByRole('tab', { name: 'Detail' }).click(); await settled(page);
    await page.locator('#page-tabs').getByRole('tab', { name: 'Overview' }).click(); await drawn(page);
  }
};
const twoPages = { ...pushBoard, pages: [...pushBoard.pages, { id: 'page-2', name: 'Detail' }] };
for (const [name, redraw] of Object.entries(redraws)) {
  test(`at Larger, ${name} leaves every tile where it was, live and saved`, async ({ page }) => {
    await page.addInitScript(([key, layout]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, layout); }, [LAYOUT, JSON.stringify(twoPages)]);
    await openPushBoard(page);
    await autosave(page, 'Before');
    const before = await live(page), beforeSizing = await sizing(page);
    await chooseSize(page, 'Larger');
    await redraw(page); await settled(page);
    expect(await live(page)).toEqual(before);
    await autosave(page, 'After');
    expect(await saved(page)).toEqual(before);
    expect(await sizing(page)).toEqual(beforeSizing);
  });
}

// A tile's own data changing, or a tile being added, still fits it to its content.
async function uploadInto(page, id, name, rows) {
  await page.locator(`[gs-id="${id}"] .tile-data-btn`).click();
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  await page.locator('.data-popover input[type=file]').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(`label,value\n${rows}`) });
  await page.locator('.data-apply').first().click();
  await expect(page.locator(`[gs-id="${id}"] .tile-data-label`)).toContainText(name);
  await settled(page);
}
const rowsOf = (page, id) => page.locator(`[gs-id="${id}"]`).evaluate(el => el.gridstackNode.h);
for (const [size, short, tall, h] of [['standard', 8, 18, 19], ['larger', 9, 19, 21]]) {
  test(`at ${size}, new data still fits its tile, and only its growth moves the others`, async ({ page }) => {
    await store(page, size);
    await openPushBoard(page);
    // What GridStack does with Requests at a given height, everything else as saved.
    const board = h => {
      const push = Math.max(0, h - 18);
      return [`Every-request,0,${34 + push},12,16`, 'Headlines,6,0,6,12', `Requests,0,0,6,${h}`, 'Scatter,6,18,6,16', `Trend,0,${18 + push},6,16`];
    };
    await uploadInto(page, 'Requests', 'none.csv', 'Parks,3\nRoads,5'); // the tile's filter leaves nothing: a short message
    expect(await live(page)).toEqual(board(short));
    await uploadInto(page, 'Requests', 'some.csv', 'Housing,12\nRoads,5'); // a whole chart again
    expect(await live(page)).toEqual(board(tall));
    await chooseTheme(page, 'Slate');
    expect(await live(page), 'the redraw after it').toEqual(board(tall));
    expect(await saved(page)).toEqual(board(tall));
  });

  test(`at ${size}, a new tile is fitted to its content and moves nothing else`, async ({ page }) => {
    await store(page, size);
    await page.addInitScript(([key, layout]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, layout); }, [LAYOUT, JSON.stringify(pushBoard)]);
    await page.goto('/'); await loaded(page); await drawn(page); await settled(page);
    const before = await live(page);
    await page.locator('.palette-item[data-tile-type="bar"]').click();
    await settled(page);
    const after = await live(page), added = after.filter(tile => !before.includes(tile));
    expect(added.map(tile => tile.split(',').slice(1).join())).toEqual([`0,50,6,${h}`]);
    expect(after.filter(tile => !added.includes(tile))).toEqual(before);
    await chooseTheme(page, 'Slate');
    expect(await live(page), 'the redraw after it').toEqual(after);
  });
}

// A SQL tile's results land after the redraw that asked for them, so they carry
// the redraw's answer: no resize. An edit to the tile itself still fits it.
test('at Larger, a SQL tile keeps its rows when a redraw reruns it and fits when it is edited', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 800 });
  await page.goto('/'); await loaded(page);
  const sql = { ...block('SQL-bars', 'bar', 'query:counts', 0, 0, 6, 16, 'auto'), source: 'SQL' };
  const board = { ...pushBoard, filters: [], tiles: [sql, block('Below', 'line', 'timeseries', 0, 18, 6, 16)],
    queries: { counts: { name: 'Counts', sql: "SELECT 'Housing' AS label, 12 AS value", columns: ['label', 'value'], fieldKeys: ['label', 'value'], mapping: { label: 'label', value: 'value' }, dependencies: [], trusted: true } } };
  await page.locator('#file-import').setInputFiles({ name: 'sql.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(board)) });
  await expect(page.locator('#status')).toContainText('Imported');
  await settled(page);
  // Approve the query in storage, so that loading the page is what runs it.
  await page.evaluate(() => {
    const key = 'dashbuilder.queries.v1';
    localStorage.setItem(key, localStorage.getItem(key).replace('"trusted":false', '"trusted":true'));
    localStorage.setItem('dashbuilder.textSize.v1', 'larger');
  });
  const ran = async () => { await expect(page.locator('[gs-id="SQL-bars"] .db-card svg').first()).toBeVisible({ timeout: 20000 }); await settled(page); };
  const before = await live(page);
  await page.reload(); await loaded(page); await ran();
  expect(await live(page), 'reload').toEqual(before);
  await chooseTheme(page, 'Slate'); await ran();
  expect(await live(page), 'theme').toEqual(before);
  await page.locator('[gs-id="SQL-bars"] textarea.tile-title').fill('Counted');
  await page.locator('[gs-id="SQL-bars"] textarea.tile-title').blur(); await ran();
  expect(await live(page), 'edit').toEqual(['Below,0,19,6,16', 'SQL-bars,0,0,6,19']);
});
