import { createDataView } from './dataPopover.js';
import { createWranglingView } from './dataWranglingPopover.js';
import { focusDialog } from './focus.js';
import { createGuidanceCard } from './guidance.js';
import { getQuery } from '../data/queries.js';
import { isQueryRef, queryId } from '../data/sql.js';
import { TILE_TYPES } from '../tiles/registry.js';

// The Tile Inspector: one right-hand drawer for everything about one tile. Its
// views are peers, reachable from the list at the top, and switching between
// them only shows and hides: a half-built query or transform survives a look
// at another view. Views are built on first visit, so DuckDB loads only when a
// view that needs it is opened.
const VIEWS = [
  ['data', 'Data'],
  ['pivot', 'Group & summarize'],
  ['formula', 'Calculated field'],
  ['transform', 'Transform'],
  ['settings', 'Chart settings'],
  ['review', 'Review']
];
const WRANGLING = ['pivot', 'formula', 'transform'];

let open = null;

function availableViews({ type, meta, buildSettings }) {
  // A note has no data, so its settings are all there is to inspect.
  if (TILE_TYPES[type].noData) return ['settings'];
  const query = isQueryRef(meta.dataset) ? getQuery(queryId(meta.dataset)) : null;
  return VIEWS.map(([key]) => key).filter(key =>
    key === 'review' ? !!query && !query.trusted : key !== 'settings' || !!buildSettings);
}

/** A guidance card folded to its heading; "Show tips" opens it for now only. */
function foldedGuidance(surface) {
  const card = createGuidanceCard(surface);
  card.classList.add('guidance-folded');
  const heading = card.querySelector('h3');
  const rest = [...card.children].filter(node => node !== heading);
  const toggle = document.createElement('button');
  toggle.type = 'button';
  const set = expanded => {
    for (const node of rest) node.hidden = !expanded;
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.textContent = expanded ? 'Show less' : 'Show tips';
  };
  toggle.addEventListener('click', () => set(toggle.getAttribute('aria-expanded') !== 'true'));
  heading.after(toggle);
  set(false);
  return card;
}

/** Closes the drawer mid-load. The database may finish loading behind it. */
function loadingExit() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'control-button inspector-loading-exit';
  button.textContent = 'Cancel and close';
  button.addEventListener('click', closeTileInspector);
  return button;
}

function placeDrawer() {
  if (!open) return;
  const header = document.getElementById('app-header');
  // A header wrapped over many lines must not squeeze the drawer to nothing.
  const top = Math.min(Math.max(0, header?.getBoundingClientRect().bottom ?? 0), window.innerHeight * 0.4);
  open.element.style.top = `${top}px`;
}

function onPointerDown(event) {
  if (!open || open.element.contains(event.target) || open.anchor.contains(event.target)) return;
  // This tile's other ways in switch the view; their click handlers do that.
  const entry = event.target.closest?.('[data-inspector-tile]');
  if (entry && entry.dataset.inspectorTile === open.tile.meta.id) return;
  closeTileInspector();
}

function onKeyDown(event) { if (event.key === 'Escape') closeTileInspector(); }

export function closeTileInspector() {
  if (!open) return;
  const closing = open;
  // Leaving a field commits it, as clicking away from the old settings did.
  if (closing.element.contains(document.activeElement)) document.activeElement.blur();
  open = null;
  document.removeEventListener('pointerdown', onPointerDown, true);
  document.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('resize', placeDrawer);
  closing.headerSize.disconnect();
  disposeViews(closing);
  closing.releaseFocus();
  closing.element.remove();
}

/** New data redraws the chart, taking any control inside it (Review query, Repair
 * data binding) with it: hand focus to the tile's toolbar instead. */
function closeAfterApply() {
  if (open?.anchor.closest('.tile-chart')) open.anchor = open.tile.fallbackAnchor?.() ?? open.anchor;
  closeTileInspector();
}

function disposeViews(state) {
  state.data?.dispose();
  state.wrangling?.dispose();
  state.data = state.wrangling = state.settings = null;
}

/** Build the views for the tile as it is now, replacing any built before. */
function mountViews(state) {
  disposeViews(state);
  state.available = availableViews(state.tile);
  state.name.textContent = state.tile.meta.title?.trim() || TILE_TYPES[state.tile.type].label;
  state.body.replaceChildren();
  state.nav.replaceChildren(...VIEWS.filter(([key]) => state.available.includes(key)).map(([key, label]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'inspector-view';
    button.dataset.view = key;
    button.textContent = label;
    button.addEventListener('click', () => showView(key));
    return button;
  }));
}

function showView(requested) {
  const state = open;
  const view = state.available.includes(requested) ? requested : state.available[0];
  const context = { ...state.tile, close: closeAfterApply, show: showView, guidance: foldedGuidance, loadingExit };
  if (view === 'settings' && !state.settings) {
    state.settings = state.tile.buildSettings({ guidance: foldedGuidance });
    state.body.append(state.settings);
  } else if (WRANGLING.includes(view) && !state.wrangling) {
    state.wrangling = createWranglingView(context, view);
    state.body.append(state.wrangling.element);
    state.wrangling.start();
  } else if (['data', 'review'].includes(view) && !state.data) {
    state.data = createDataView(context);
    state.body.append(state.data.element);
  }
  state.view = view;
  for (const button of state.nav.children) {
    if (button.dataset.view === view) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
  if (state.settings) state.settings.hidden = view !== 'settings';
  if (state.wrangling) state.wrangling.element.hidden = !WRANGLING.includes(view);
  if (state.data) state.data.element.hidden = !['data', 'review'].includes(view);
  if (WRANGLING.includes(view)) state.wrangling.show(view);
  if (['data', 'review'].includes(view)) state.data.setReview(view === 'review');
  state.body.scrollTop = 0;
}

/**
 * Open the drawer for a tile on one view. If it is already open for that tile
 * it moves to the view, or closes when the same control is used twice.
 * `tile` carries type, meta, dashboard, getParameters, the onSample / onUpload /
 * onQuery / onDashboard callbacks, buildSettings, and fallbackAnchor().
 */
export function openTileInspector({ anchor, view = 'data', tile }) {
  if (!TILE_TYPES[tile.type]) return;
  if (open?.tile.meta === tile.meta) {
    if (open.view === view) { closeTileInspector(); return; }
    open.anchor = anchor;
    showView(view);
    return;
  }
  closeTileInspector();

  const element = document.createElement('div');
  // .data-popover carries the panel's colours, border and type.
  element.className = 'data-popover tile-inspector';
  element.setAttribute('aria-label', 'Tile inspector');
  const head = document.createElement('div');
  head.className = 'data-pop-head';
  const title = document.createElement('span');
  title.textContent = 'Tile inspector';
  const name = document.createElement('span');
  name.className = 'inspector-tile-name';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'data-pop-close';
  close.textContent = '×';
  close.setAttribute('aria-label', 'Close');
  close.addEventListener('click', closeTileInspector);
  head.append(title, name, close);
  const nav = document.createElement('nav');
  nav.className = 'inspector-views';
  nav.setAttribute('aria-label', 'Tile inspector views');
  const body = document.createElement('div');
  body.className = 'inspector-body';
  element.append(head, nav, body);
  document.body.append(element);

  const state = { element, name, nav, body, anchor, tile, view: null, data: null, wrangling: null, settings: null };
  open = state;
  // The control that opened the drawer may be redrawn while it is open (a
  // reviewed query replaces its Review button), so resolve it on the way out.
  const returnTo = () => state.anchor?.isConnected ? state.anchor : state.tile.fallbackAnchor?.();
  state.releaseFocus = focusDialog(element, { get isConnected() { return !!returnTo()?.isConnected; }, focus() { returnTo().focus(); } });
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', placeDrawer);
  state.headerSize = new ResizeObserver(placeDrawer);
  const header = document.getElementById('app-header');
  if (header) state.headerSize.observe(header);
  placeDrawer();
  mountViews(state);
  showView(view);
}

/** The tile changed chart type: rebuild its views in place, on the same view. */
export function rebuildTileInspector(meta) {
  if (open?.tile.meta !== meta) return;
  open.tile = { ...open.tile, type: meta.type };
  mountViews(open);
  showView(open.view);
  open.settings?.querySelector('select')?.focus();
}

/** The tile's source or the dashboard default changed: reload column lists. */
export function refreshTileInspector() { open?.wrangling?.refresh(); }
