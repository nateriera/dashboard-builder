import { test, expect } from '@playwright/test';

// Issue #69: repositioning the tile data popup used to regrow it on every
// scroll, which clamped its scroll position and kept the X / Value column
// inputs out of reach. Scroll with a real wheel here: Playwright's own
// scroll-into-view would hide the bug.

async function openMappedUpload(page) {
  await page.goto('/');
  await expect(page.locator('#status')).toContainText('Starter dashboard loaded');
  await page.locator('.palette-item[data-tile-type="line"]').click();
  const anchor = page.locator('.tile-data-btn').last();
  // Adding a tile scrolls the grid to it. Open the popup only once that has
  // settled with the button in view, as a person would.
  await anchor.scrollIntoViewIfNeeded();
  let last = null;
  await expect.poll(async () => {
    const y = (await anchor.boundingBox()).y, still = y === last;
    last = y;
    return still;
  }, { intervals: [200] }).toBe(true);
  await anchor.click();
  const pop = page.getByRole('dialog', { name: 'Tile inspector', exact: true });
  await pop.getByRole('button', { name: 'Upload', exact: true }).click();
  await pop.locator('.data-drop input').setInputFiles({
    name: 'visits.csv', mimeType: 'text/csv',
    buffer: Buffer.from('month,visits,returns\n2026-01-01,4,1\n2026-02-01,7,2\n2026-03-01,9,3')
  });
  await expect(pop.locator('.data-filename')).toContainText('3 rows, 3 columns');
  // These headers are not auto-matched, so the user has to map both columns.
  await expect(pop.getByRole('button', { name: 'Apply to tile', exact: true })).toBeDisabled();
  return { anchor, pop };
}

const distanceFromBottom = pop => pop.locator('.inspector-body').evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);

async function wheelToBottom(page, pop) {
  const box = await pop.boundingBox();
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  for (let i = 0; i < 15; i++) {
    await page.mouse.wheel(0, 100);
    await page.waitForTimeout(30);
  }
}

// Fully inside the popup's visible area, and the topmost element at its centre.
const reachable = select => select.evaluate(el => {
  const r = el.getBoundingClientRect();
  const p = el.closest('.inspector-body').getBoundingClientRect();
  return r.top >= p.top && r.bottom <= p.bottom
    && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el;
});

// The drawer is tall enough at laptop heights to need no scrolling, so these
// use short windows, where it does.
for (const viewport of [{ width: 1440, height: 480 }, { width: 1366, height: 440 }]) {
  test(`#69: X and Value column inputs can be scrolled to and used at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const { pop } = await openMappedUpload(page);
    // The route only exercises the bug when the popup really has to scroll.
    expect(await distanceFromBottom(pop)).toBeGreaterThan(100);

    const x = pop.getByLabel('X column — dates or categories', { exact: true });
    const value = pop.getByLabel('Value column', { exact: true });
    await wheelToBottom(page, pop);
    await page.waitForTimeout(200);
    expect.soft(await reachable(x), 'X column input is reachable').toBe(true);
    expect.soft(await reachable(value), 'Value column input is reachable').toBe(true);
    await expect.poll(() => distanceFromBottom(pop), { message: 'popup scrolls to its bottom' }).toBeLessThanOrEqual(1);
    // Pointer movement also repositions the popup; it must not move the scroll.
    const box = await pop.boundingBox();
    await page.mouse.move(box.x + 30, box.y + box.height / 2 + 10, { steps: 5 });
    await page.waitForTimeout(200);
    expect(await distanceFromBottom(pop), 'popup stays at its bottom').toBeLessThanOrEqual(1);

    for (const [select, column] of [[x, 'month'], [value, 'returns']]) {
      expect(await reachable(select)).toBe(true);
      const at = await select.boundingBox();
      await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
      await expect(select).toBeFocused();
      await select.selectOption(column);
      await expect(select).toHaveValue(column);
    }
    await pop.getByRole('button', { name: 'Apply to tile', exact: true }).click();
    await expect(pop).toHaveCount(0);
    await expect(page.locator('.tile-data-btn').last()).toContainText('visits.csv');
  });
}

test('#69: the drawer stays put on page scroll and stays inside a resized window', async ({ page }) => {
  const { anchor, pop } = await openMappedUpload(page);
  const box = await pop.boundingBox();
  const header = await page.locator('#app-header').boundingBox();
  expect(Math.abs(box.y - (header.y + header.height))).toBeLessThanOrEqual(1);
  const before = (await anchor.boundingBox()).y;
  await anchor.evaluate(el => {
    let node = el.parentElement;
    while (node && !(node.scrollHeight > node.clientHeight + 60 && /auto|scroll/.test(getComputedStyle(node).overflowY))) node = node.parentElement;
    const scroller = node || document.scrollingElement;
    scroller.scrollTop += scroller.scrollTop >= 60 ? -60 : 60;
  });
  await expect.poll(async () => Math.abs((await anchor.boundingBox()).y - before)).toBeGreaterThan(30);
  expect(await pop.boundingBox()).toEqual(box);
  await page.setViewportSize({ width: 1200, height: 700 });
  await expect.poll(() => pop.evaluate(el => {
    const r = el.getBoundingClientRect(), bar = document.querySelector('#app-header').getBoundingClientRect();
    return Math.abs(r.top - bar.bottom) <= 1 && r.bottom === innerHeight && r.left >= 7 && r.right === innerWidth;
  })).toBe(true);
});
