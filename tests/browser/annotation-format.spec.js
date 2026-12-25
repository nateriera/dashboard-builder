import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { acceptImportConfirmation } from './accept-import.js';
import { clickHeaderAction, shareHtml } from './header-actions.js';

// The Text / annotation tile's Size, Emphasis and Alignment, and its paragraphs.
test.use({ viewport: { width: 1280, height: 800 } });
acceptImportConfirmation(test);

const LAYOUT = 'dashboard-builder:layout:v1';
const BODY = 'First line\nsecond line\n\nNext paragraph';
const note = (id, tileOptions, y = 0) => ({ id, type: 'text', title: id, dataset: null, binding: { mode: 'none' }, sizing: 'manual', tileOptions: { body: BODY, ...tileOptions }, pageId: 'page-1', x: 0, y, w: 12, h: 10 });
const board = tiles => ({ app: 'dashboard-builder', version: 5, rowHeight: 24, theme: 'paper', pages: [{ id: 'page-1', name: 'Overview' }], currentPageId: 'page-1', parameters: [], savedViews: [], filters: [], tiles });
const VARIANTS = [
  note('plain', {}, 0),
  note('large', { size: 'large', emphasis: 'muted' }, 10),
  note('heading', { size: 'heading', emphasis: 'strong', align: 'center' }, 20),
  note('display', { size: 'display', emphasis: 'normal', align: 'left' }, 30)
];
const loaded = page => expect(page.locator('#status')).toContainText(/Starter dashboard loaded|Layout restored from this browser/);
const importBoard = (page, data) => page.locator('#file-import').setInputFiles({ name: 'board.json', mimeType: 'application/json', buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)) });
async function openVariants(page) {
  await page.goto('/'); await loaded(page);
  await importBoard(page, board(VARIANTS));
  await expect(page.locator('#status')).toContainText('Imported');
}
const annotation = (page, id) => page.locator(`[gs-id="${id}"] .db-annotation, [data-tile-id="${id}"] .db-annotation`);
// Computed style, with the line height as a multiple of the size and the theme's tokens resolved in place.
const look = locator => locator.evaluate(node => {
  const css = getComputedStyle(node), probe = document.createElement('span');
  const token = name => { probe.style.color = `var(${name})`; node.append(probe); const value = getComputedStyle(probe).color; probe.remove(); return value; };
  const size = parseFloat(css.fontSize);
  return { size, line: +(parseFloat(css.lineHeight) / size).toFixed(2), weight: css.fontWeight, align: css.textAlign,
    color: css.color === token('--ink') ? 'ink' : css.color === token('--slate-500') ? 'slate-500' : css.color };
});
const LOOKS = body => ({
  plain: { ...body, weight: '400', align: 'start', color: 'ink' },
  large: { size: 20, line: 1.35, weight: '400', align: 'start', color: 'slate-500' },
  heading: { size: 24, line: 1.25, weight: '600', align: 'center', color: 'ink' },
  display: { size: 32, line: 1.15, weight: '400', align: 'start', color: 'ink' }
});
async function expectLooks(page, body) {
  for (const [id, expected] of Object.entries(LOOKS(body))) await expect.poll(() => look(annotation(page, id)), { message: id }).toEqual(expected);
}

test('every value of every control, set in the Inspector, changes the note', async ({ page }) => {
  await page.goto('/'); await loaded(page);
  await importBoard(page, board([]));
  await expect(page.locator('#status')).toContainText('Imported');
  await page.locator('.palette-item[data-tile-type="text"]').click();
  const text = page.locator('.tile-note .db-annotation');
  await expect(text).toHaveClass('db-annotation size-body emphasis-normal align-left');
  await page.locator('.tile-note .tile-settings-btn').click();
  await page.locator('textarea[aria-label="Text"]').fill(BODY);
  const start = { size: 13, line: 1.35, weight: '400', align: 'start', color: 'ink' };
  expect(await look(text)).toEqual(start);
  const controls = {
    Size: ['size', { large: { size: 20, line: 1.35 }, heading: { size: 24, line: 1.25 }, display: { size: 32, line: 1.15 }, body: {} }],
    Emphasis: ['emphasis', { muted: { color: 'slate-500' }, strong: { weight: '600' }, normal: {} }],
    Alignment: ['align', { center: { align: 'center' }, left: {} }]
  };
  for (const [label, [key, values]] of Object.entries(controls)) {
    const select = page.getByRole('combobox', { name: label, exact: true });
    expect((await select.locator('option').evaluateAll(options => options.map(option => option.value))).sort()).toEqual(Object.keys(values).sort());
    await expect(select).toHaveValue(Object.keys(values).at(-1)); // the default
    for (const [value, change] of Object.entries(values)) {
      await select.selectOption(value);
      await expect(text).toHaveClass(new RegExp(`(^| )${key}-${value}( |$)`));
      expect(await look(text), `${label}: ${value}`).toEqual({ ...start, ...change });
    }
  }
});

test('blank lines separate paragraphs and a single newline stays a line break', async ({ page }) => {
  await openVariants(page);
  for (const { id } of VARIANTS) {
    const paragraphs = annotation(page, id).locator('> p');
    await expect(paragraphs).toHaveCount(2);
    expect(await paragraphs.allTextContents()).toEqual(['First line\nsecond line', 'Next paragraph']);
    const { size, line } = await look(annotation(page, id));
    const [first, second] = await paragraphs.evaluateAll(nodes => nodes.map(node => { const box = node.getBoundingClientRect(); return { top: box.top, bottom: box.bottom, height: box.height }; }));
    expect(Math.abs(first.height - 2 * size * line), `${id}: two lines`).toBeLessThan(1);
    expect(Math.abs(second.top - first.bottom - 0.75 * size), `${id}: gap`).toBeLessThan(0.1);
  }
});

test('every line of a centred note shares one centre, in Edit and Present', async ({ page }) => {
  await openVariants(page);
  const offCentre = () => annotation(page, 'heading').evaluate(node => {
    const box = node.getBoundingClientRect(), range = document.createRange();
    return [...node.querySelectorAll('p')].flatMap(p => { range.selectNodeContents(p); return [...range.getClientRects()].filter(r => r.width > 1); })
      .map(r => Math.round(Math.abs((r.left + r.right) / 2 - (box.left + box.right) / 2)));
  });
  expect(await offCentre()).toEqual([0, 0, 0]);
  await clickHeaderAction(page, '#btn-present');
  await expect(page.locator('body')).toHaveClass(/present/);
  await expect.poll(offCentre).toEqual([0, 0, 0]);
});

test('Edit, Present, the small-screen viewer and the exported file show the same formatting', async ({ page, browser }) => {
  await openVariants(page);
  await expectLooks(page, { size: 13, line: 1.35 });
  page.on('dialog', dialog => dialog.accept());
  const pending = page.waitForEvent('download');
  await shareHtml(page);
  const html = await fs.readFile(await (await pending).path(), 'utf8');
  await clickHeaderAction(page, '#btn-present');
  await expect(page.locator('body')).toHaveClass(/present/);
  await expectLooks(page, { size: 14, line: 1.45 });
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/present/);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('body')).toHaveClass(/viewer/);
  await expectLooks(page, { size: 14, line: 1.45 });
  const context = await browser.newContext({ offline: true });
  try {
    const viewer = await context.newPage();
    await viewer.setContent(html);
    await expect(annotation(viewer, 'heading')).toBeVisible();
    await expectLooks(viewer, await look(annotation(viewer, 'plain')).then(({ size, line }) => ({ size, line })));
    await expect(annotation(viewer, 'heading').locator('> p')).toHaveCount(2);
  } finally { await context.close(); }
});

test('the choices survive save and reload, and a JSON export and import', async ({ page }) => {
  await openVariants(page);
  await page.locator('[gs-id="plain"] .tile-settings-btn').click();
  for (const [label, value] of [['Size', 'display'], ['Emphasis', 'muted'], ['Alignment', 'center']]) await page.getByRole('combobox', { name: label, exact: true }).selectOption(value);
  await page.keyboard.press('Escape');
  const chosen = { size: 32, line: 1.15, weight: '400', align: 'center', color: 'slate-500' };
  await clickHeaderAction(page, '#btn-save');
  await expect(page.locator('#status')).toContainText('Changes saved in this browser');
  await page.reload();
  await expect(page.locator('#status')).toContainText('Layout restored from this browser');
  await expect.poll(() => look(annotation(page, 'plain'))).toEqual(chosen);
  expect(await look(annotation(page, 'heading'))).toEqual(LOOKS({}).heading);

  const pending = page.waitForEvent('download');
  await clickHeaderAction(page, '#btn-export');
  const file = await fs.readFile(await (await pending).path(), 'utf8');
  expect(JSON.parse(file).tiles.find(tile => tile.id === 'plain').tileOptions).toEqual({ body: BODY, size: 'display', emphasis: 'muted', align: 'center' });
  await importBoard(page, board([]));
  await expect(page.locator('.grid-stack-item')).toHaveCount(0);
  await importBoard(page, file);
  await expect.poll(() => look(annotation(page, 'plain'))).toEqual(chosen);
  expect(await look(annotation(page, 'heading'))).toEqual(LOOKS({}).heading);
});

test('unknown values, and these options on other tiles, are still refused', async ({ page }) => {
  await openVariants(page);
  const bar = tileOptions => ({ ...note('bar', {}), type: 'bar', dataset: 'categorical', binding: { mode: 'explicit', ref: 'categorical' }, tileOptions });
  const refused = [
    ...[['size', 'huge'], ['size', '40px'], ['size', 24], ['emphasis', 'red'], ['align', 'right'], ['colour', 'muted']].map(([key, value]) => [key, note('bad', { [key]: value })]),
    ...[['size', 'large'], ['emphasis', 'muted'], ['align', 'center']].map(([key, value]) => [key, bar({ [key]: value })])
  ];
  for (const [key, tile] of refused) {
    await importBoard(page, board([note('fine', {}, 20), tile]));
    await expect(page.locator('#status'), JSON.stringify(tile.tileOptions)).toContainText(`Import failed: Unsupported chart option: ${key}`);
    await expect(annotation(page, 'heading')).toBeVisible(); // the open board is untouched
    await importBoard(page, board(VARIANTS)); // clears the message for the next case
    await expect(page.locator('#status')).toContainText('Imported');
  }
  // The same board, already saved, is not opened either.
  await page.evaluate(([key, saved]) => localStorage.setItem(key, saved), [LAYOUT, JSON.stringify(board([note('bad', { size: 'huge' })]))]);
  await page.reload();
  await expect(page.locator('#status')).toContainText('Your saved dashboard could not be read');
});

test('muted body text keeps 4.5:1 on its tile in every theme', async ({ page }) => {
  await page.goto('/'); await loaded(page);
  await importBoard(page, board([note('quiet', { emphasis: 'muted' })]));
  await expect(page.locator('#status')).toContainText('Imported');
  const ratios = {};
  for (const name of ['Paper', 'Slate', 'Dusk', 'Plain']) {
    await clickHeaderAction(page, '#btn-theme');
    await page.locator('.theme-option', { hasText: name }).click();
    await expect(page.locator('#status')).toContainText(`Theme: ${name}`);
    await page.keyboard.press('Escape');
    ratios[name] = await annotation(page, 'quiet').locator('> p').first().evaluate(node => {
      const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const luminance = color => {
        context.fillStyle = color; context.fillRect(0, 0, 1, 1);
        const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      let ground = node;
      while (getComputedStyle(ground).backgroundColor === 'rgba(0, 0, 0, 0)') ground = ground.parentElement;
      const [light, dark] = [getComputedStyle(node).color, getComputedStyle(ground).backgroundColor].map(luminance).sort((a, b) => b - a);
      return +((light + 0.05) / (dark + 0.05)).toFixed(2);
    });
  }
  test.info().annotations.push({ type: 'contrast', description: JSON.stringify(ratios) });
  for (const [name, ratio] of Object.entries(ratios)) expect(ratio, name).toBeGreaterThanOrEqual(4.5);
});
