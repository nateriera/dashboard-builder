import { getTextSizeId } from '../themes/themes.js';
import { rowsForContent } from './geometry.js';
const held = new WeakMap();
const due = new WeakSet();
/** This tile's own content changed, or it is new: its next fit may resize it at any text size. */
export function allowTileFit(el) {
  due.add(el);
}

/** Leave a tile's rows alone for as long as `isHeld()` says so. */
export function holdTileRows(el, isHeld) {
  held.set(el, isHeld);
}

// Measure intrinsic card content, not a nested scroll viewport. Gutters are
// inside GridStack's row geometry, never added to the height of every row.
// Above Standard, a fit nobody allowed comes from a redraw (loading, a theme, a
// window resize, a page switch) and must leave the saved rows alone.
export function fitTileToContent(grid, el) {
  const allowed = due.delete(el);
  if (!el?.isConnected || !el.gridstackNode || el.classList.contains('ui-resizable-resizing') || document.body.classList.contains('present')) return;
  if (held.get(el)?.()) return;
  if (!allowed && getTextSizeId() !== 'standard') return;
  const toolbar = el.querySelector('.tile-toolbar');
  const chart = el.querySelector('.tile-chart');
  if (!chart?.firstElementChild) return;
  const content = [...chart.children].reduce((sum, child) => {
    const style = getComputedStyle(child);
    return sum + child.getBoundingClientRect().height + parseFloat(style.marginTop || 0) + parseFloat(style.marginBottom || 0);
  }, 0);
  // A note's compact toolbar overlays the tile corner and takes no row height.
  const chrome = toolbar && getComputedStyle(toolbar).position !== 'absolute' ? toolbar.offsetHeight : 0;
  const rows = rowsForContent(content + chrome, grid.getCellHeight(), grid.getMargin());
  if (el.gridstackNode.h !== rows) grid.update(el, { h: rows });
}
