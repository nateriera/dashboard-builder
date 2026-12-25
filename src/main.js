import { validateLayout, assertNoCollisions } from "./data/layout.js";
import { decodeLayoutFile } from './data/layoutImport.js';
import { validateFilters, applyFilters, distinctValues, filterFieldType, sortAndLimitRows } from "./data/filters.js";
import { validateParameters, substituteParameters } from "./data/parameters.js";
import { bindingFilterValues, detachMissingFilterBindings, isMissingFilterBindingError, parameterFilterBinding } from "./data/parameterBindings.js";
import { datasetVersion, listDatasets, storageIssues, rollbackDatasets, subscribeDatasetChanges } from "./data/store.js";
import { querySnapshot, rollbackQueries, serializeQueries } from "./data/queries.js";
import { LIMITS } from "./data/limits.js";
import { readUpload } from "./data/readUpload.js";
import { confirmDialog, isDesktop, onDragDrop, pickFile, pickSavePath, readTextFile, statFile, writeTextFile } from "./desktop/bridge.js";
import { baseName, fileFromPath } from "./desktop/intake.js";
// Dashboard Builder — MVP composer (Shape A: standalone vanilla app).
//
// A drag-and-drop dashboard composer: the left palette lists chart types from
// the tile registry; tiles live on a 12-column GridStack grid and render
// theme-aware chart components at their tile width. Layouts persist as JSON
// (localStorage autosave + explicit export/import).

import { GridStack } from "gridstack";
import "gridstack/dist/gridstack.min.css";
import "./style.css";
import './ui/transformEditor.css';
import { chartStyles } from "./charts/charts.js";
import { applyTextSize, getTextSizeId, getTheme, getThemeId, setTextSize, setTheme, TEXT_SIZES, THEMES } from "./themes/themes.js";
import { TILE_TYPES, DATASETS, DATASET_LABELS, CORE_DATASET_KEYS, resizeTileChart } from "./tiles/registry.js";
import starterDashboard from "./data/starterDashboard.json";
import { ROW_HEIGHT } from "./tiles/geometry.js";
import { allowTileFit, fitTileToContent, holdTileRows } from "./tiles/autofit.js";
import { guessMapping, normalizeRows, projectExportRows, EXPORT_ROW_EXTRAS, projectBackupDataset } from "./tiles/normalize.js";
import {
  isUploadRef,
  uploadId,
  getDataset,
  hasDataset,
  loadPersistedDatasets,
  inlineDatasets,
  restoreDatasets,
  saveDataset,
  persistDataset
} from "./data/store.js";
import {
  isQueryRef,
  queryId,
  getQuery,
  hasQuery,
  loadPersistedQueries,
  inlineQueries,
  restoreQueries,
  pruneQueries,
  listQueries,
  detachQueryParameterConsumer
} from "./data/queries.js";
import { isMissingTableError, queryReferencedColumns, queryUploadRefs, rowColumns, sampleTableName, uploadTableName } from "./data/sql.js";
import { closeTileInspector, openTileInspector, rebuildTileInspector, refreshTileInspector } from "./ui/tileInspector.js";
import { paintQueryReview } from "./ui/queryReview.js";
import { toggleDashboardPopover, closeDashboardPopover } from "./ui/dashboardDataPopover.js";
import { toggleThemePopover, closeThemePopover } from "./ui/themePopover.js";
import { openTemplateGallery, closeTemplateGallery } from "./ui/templateGallery.js";
import { openGuidedStart, closeGuidedStart, suggestionDataset } from "./ui/guidedStart.js";
import { resolveTileTitle } from "./tiles/titles.js";
import { toggleFiltersPopover, closeFiltersPopover } from "./ui/filtersPopover.js";
import { chartData } from "./ui/chartData.js";
import { profileRows } from './data/profile.js';
import { timeBrushPoints as brushPoints, timeBrushSelection } from './charts/timeMarks.js';
import { partitionExportViews } from './export/savedViews.js';
import { referencedParameterNames } from './data/parameterSql.js';
import { blankingNotice, droppedCount, withDroppedCount, materializeExportRows } from './data/dataQuality.js';
import { retainSourceRows, sourceRowsFor } from './data/rowProvenance.js';
import { anchorPopover } from './ui/anchoredPopover.js';
import { focusDialog } from './ui/focus.js';
import { openShareModal } from './ui/shareModal.js';
import { exportMetaFacts } from './data/layoutMeta.js';
import { anyGuidanceDismissed, onGuidanceChange, restoreGuidance } from './ui/guidance.js';
import { encryptPayload } from './export/protect.js';

// The chart kit's component CSS (cards, headers, KPIs, legends), injected
// once. It styles itself through theme CSS variables (see src/themes/).
document.head.appendChild(chartStyles);

// Apply the persisted theme and text size before anything renders.
setTheme(getThemeId());
applyTextSize();

const STORAGE_KEY = "dashboard-builder:layout:v1";
const GUIDANCE_DISMISSED_KEY = "dashboard-builder:palette-guidance-dismissed:v1";
const gridEl = document.querySelector(".grid-stack");
const statusEl = document.getElementById("status");
const persistenceWarningEl = document.getElementById("persistence-warning");

const normalizationDrops = new Map();
let statusMessage = '';
let statusDroppedOverride = null;
function paintStatus() {
  const count = statusDroppedOverride ?? [...normalizationDrops.values()].reduce((sum, value) => sum + value, 0);
  statusEl.textContent = statusMessage + (count ? ` · ${blankingNotice(count)}` : '');
  showStatus();
}
// The line floats under the header and leaves after a few seconds, longer for
// a longer message. Its text stays in place, hidden, until the next one.
let statusTimer = 0;
function showStatus() {
  clearTimeout(statusTimer);
  const text = statusEl.textContent;
  statusEl.classList.toggle('status-visible', !!text);
  if (text) statusTimer = setTimeout(() => statusEl.classList.remove('status-visible'), Math.max(5000, text.length * 60));
}
// A detached-binding notice rides along on the save confirmations that its
// own change triggers ("Changes saved in this browser · …"): the autosave
// that follows it is its last carrier, and any other status clears it.
let bindingNotice = '';
function setStatus(msg, { dropped = null, keepBindingNotice = false } = {}) {
  if (!keepBindingNotice) bindingNotice = '';
  statusMessage = msg;
  statusDroppedOverride = dropped;
  paintStatus();
}
function detachedBindingsNotice(names) {
  return `Some parameter links were removed (${names.join(', ')}): the parameter values were kept.`;
}
function announceBindingNotice(notice, prefix = '') {
  bindingNotice = notice;
  setStatus([prefix, notice].filter(Boolean).join(' · '), { keepBindingNotice: true });
}
function setSavedStatus() {
  setStatus(['Changes saved in this browser', bindingNotice].filter(Boolean).join(' · '), { keepBindingNotice: true });
}
function setPersistenceWarning(message) {
  if (!persistenceWarningEl) return;
  persistenceWarningEl.querySelector("[data-warning-message]").textContent = message;
  persistenceWarningEl.hidden = false;
}
function reportUploadFailure(message) {
  const text = `Dashboard upload failed: ${message}`;
  if (/storage|persist|quota|indexeddb|local storage|save blocked/i.test(message)) setPersistenceWarning(text);
  else setStatus(text);
}
document.getElementById("dismiss-persistence-warning")?.addEventListener("click", () => {
  persistenceWarningEl.hidden = true;
});
function reportDropped(id, count) {
  if (count) normalizationDrops.set(id, count);
  else normalizationDrops.delete(id);
  statusDroppedOverride = null;
  paintStatus();
}

// ── Grid ─────────────────────────────────────────────────────────────────
const grid = GridStack.init(
  {
    column: 12,
    cellHeight: ROW_HEIGHT,
    animate: false,
    float: true,
    margin: 12,
    // Accept drops from the palette (GridStack's default is false, and
    // `true` only matches .grid-stack-item, which palette cards are not).
    acceptWidgets: ".palette-item",
    // Drag tiles by their toolbar so chart tooltips/legends stay clickable.
    draggable: { handle: ".tile-toolbar" },
    alwaysShowResizeHandle: true,
    resizable: { handles: "s,e,se,sw,w" } // none over the toolbar or title
  },
  gridEl
);

// Below 700px the composer is a viewer: a rendering mode over the same board
// (see "Small-screen viewer" below). GridStack keeps its 12-column nodes, so
// what is saved never depends on the mode.
const isViewer = () => document.body.classList.contains("viewer");
// Chrome-free modes show each chart's own title in place of its toolbar.
const hasTileToolbars = () => !isViewer() && !document.body.classList.contains("present");
const tileSizing = meta => isViewer() ? "auto" : meta?.sizing; // "auto" draws at natural height

const gridGuidance = document.getElementById('grid-guidance');
const viewerEmpty = document.getElementById('viewer-empty');
const emptyGridOverlay = document.createElement('div');
emptyGridOverlay.className = 'grid-cell-guides';
emptyGridOverlay.setAttribute('aria-hidden', 'true');
gridEl.prepend(emptyGridOverlay);
let gridGestureActive = false;
let expandedPaletteWidth = null;
const PALETTE_CLOSED_KEY = 'dashboard-builder:palette-closed:v1';
const btnPaletteToggle = document.getElementById('btn-palette-toggle');
let paletteClosed = false;
try { paletteClosed = localStorage.getItem(PALETTE_CLOSED_KEY) === '1'; } catch { /* session-only preference */ }
function applyPalettePreference() {
  document.body.classList.toggle('palette-hidden', paletteClosed);
  btnPaletteToggle.textContent = paletteClosed ? 'Show charts' : 'Hide charts';
  btnPaletteToggle.setAttribute('aria-expanded', String(!paletteClosed));
}
applyPalettePreference();
function setPaletteClosed(closed) {
  paletteClosed = closed;
  applyPalettePreference();
  try { localStorage.setItem(PALETTE_CLOSED_KEY, paletteClosed ? '1' : '0'); } catch { /* keep session state */ }
  window.dispatchEvent(new Event('resize'));
}
btnPaletteToggle.addEventListener('click', () => setPaletteClosed(!paletteClosed));

function resizeTileTitles(root = gridEl) {
  for (const title of root.querySelectorAll('textarea.tile-title:not([hidden])')) {
    if (!title.clientWidth) continue; // hidden in present mode
    title.style.height = 'auto';
    const style = getComputedStyle(title);
    title.style.height = `${title.scrollHeight + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth)}px`;
  }
}
document.fonts.ready.then(() => {
  resizeTileTitles();
  window.dispatchEvent(new Event('resize'));
});
function measureGridGuides() {
  const columns = grid.getColumn();
  const cellHeight = grid.getCellHeight(true);
  const gap = Number(grid.opts.margin) || 0;
  const columnWidth = gridEl.clientWidth / columns;
  gridEl.style.setProperty('--grid-guide-columns', columns);
  gridEl.style.setProperty('--grid-guide-column-width', `${columnWidth}px`);
  gridEl.style.setProperty('--grid-guide-row-height', `${cellHeight}px`);
  gridEl.style.setProperty('--grid-guide-gap', `${gap}px`);
  const guideRows = Math.max(16, Math.ceil(Math.max(gridEl.clientHeight, 720) / (cellHeight + gap)));
  const guideCount = columns * guideRows;
  if (emptyGridOverlay.childElementCount !== guideCount) {
    const cells = document.createDocumentFragment();
    for (let index = 0; index < guideCount; index++) cells.append(document.createElement('span'));
    emptyGridOverlay.replaceChildren(cells);
  }
  const appBody = document.getElementById('app-body');
  const palette = document.getElementById('palette');
  const visibleWidth = palette.getBoundingClientRect().width;
  if (visibleWidth > 0) expandedPaletteWidth = visibleWidth;
  // A manually closed or present-mode palette measures zero; retain its real
  // expanded width so the responsive Add chart modal keeps its own threshold.
  const collapsed = appBody.clientWidth < (expandedPaletteWidth ?? 240) + 560;
  document.body.classList.toggle('palette-collapsed', collapsed);
  btnPaletteToggle.hidden = collapsed;
  resizeTileTitles();
}
function syncGridGuidance() {
  measureGridGuides();
  const empty = grid.getGridItems().length === 0;
  gridGuidance.hidden = !empty;
  viewerEmpty.hidden = !empty; // shown by CSS in the small-screen viewer only
  gridEl.classList.toggle('show-grid-guides', empty || gridGestureActive);
}
new ResizeObserver(syncGridGuidance).observe(gridEl);
new ResizeObserver(syncGridGuidance).observe(document.getElementById('app-body'));
grid.on('added removed change', syncGridGuidance);
grid.on('dragstart resizestart', () => { gridGestureActive = true; syncGridGuidance(); });
grid.on('dragstop resizestop', () => { gridGestureActive = false; syncGridGuidance(); });

// Keyboard arrangement is temporary UI state. Geometry remains owned by
// GridStack and is persisted by the same `change` listener as pointer edits.
let arrangementSession = null;
let arrangementAnnouncementTimer = null;
let pendingArrangementAnnouncement = "";
let protectArrangementAnnouncement = false;

function flushArrangementAnnouncement() {
  clearTimeout(arrangementAnnouncementTimer);
  arrangementAnnouncementTimer = null;
  if (!pendingArrangementAnnouncement) return;
  setStatus(pendingArrangementAnnouncement);
  protectArrangementAnnouncement = true;
  pendingArrangementAnnouncement = "";
}

function queueArrangementAnnouncement(message) {
  pendingArrangementAnnouncement = message;
  clearTimeout(arrangementAnnouncementTimer);
  arrangementAnnouncementTimer = setTimeout(flushArrangementAnnouncement, 120);
}

function noteUserAction(event) {
  const arrowDuringArrangement = event.type === "keydown" && arrangementSession && /^Arrow/.test(event.key);
  if (pendingArrangementAnnouncement && !arrowDuringArrangement) flushArrangementAnnouncement();
  protectArrangementAnnouncement = false;
}

document.addEventListener("pointerdown", noteUserAction, true);
document.addEventListener("keydown", noteUserAction, true);
document.addEventListener("click", noteUserAction, true);

// Cancel restores every tile that was on the page at entry, not only the arranged
// tile: moving one tile can push neighbours, and those must return too. Tiles
// added or removed mid-session are out of scope and are skipped.
function restoreEntryLayout(session) {
  const changed = [];
  for (const [widget, geom] of session.entryLayout) {
    const node = widget.gridstackNode;
    if (!widget.isConnected || !node) continue;
    if (node.x === geom.x && node.y === geom.y && node.w === geom.w && node.h === geom.h) continue;
    changed.push([widget, geom]);
  }
  if (changed.length) {
    grid.batchUpdate(true);
    try {
      for (const [widget, geom] of changed) grid.update(widget, geom);
    } finally {
      grid.batchUpdate(false);
    }
  }
  const meta = tileMeta.get(session.id);
  if (meta) meta.sizing = session.sizing;
}

// Text size is a view preference: it redraws the tiles but must not resize or
// move them. Content-sized tiles refit on the frame after a redraw, so their
// geometry is put back on that same frame, before anything paints or saves.
// SQL tiles refit whenever their query lands, so that refit is held instead.
// The viewer never refits tiles or saves its geometry, so it needs neither.
function keepLayoutThrough(redraw) {
  if (isViewer()) { redraw(); return; }
  const entryLayout = new Map();
  const entrySizing = new Map();
  for (const widget of grid.getGridItems()) {
    const node = widget.gridstackNode;
    if (!node) continue;
    entryLayout.set(widget, { x: node.x, y: node.y, w: node.w, h: node.h });
    const meta = tileMeta.get(node.id);
    if (meta) entrySizing.set(widget, { meta, sizing: meta.sizing });
  }
  redraw();
  for (const [widget, { meta }] of entrySizing) {
    if (!isQueryRef(meta.dataset)) continue;
    const token = meta.renderToken;
    holdTileRows(widget, () => meta.renderToken === token);
  }
  requestAnimationFrame(() => {
    restoreEntryLayout({ entryLayout });
    for (const [widget, { meta, sizing }] of entrySizing) if (widget.isConnected) meta.sizing = sizing;
  });
}

function finishArrangement({ restore = false, focus = true, announce = true } = {}) {
  const session = arrangementSession;
  if (!session) return;
  arrangementSession = null;
  clearTimeout(arrangementAnnouncementTimer);
  arrangementAnnouncementTimer = null;
  pendingArrangementAnnouncement = "";
  session.widget.classList.remove("tile-arranging");
  session.button.setAttribute("aria-pressed", "false");
  if (restore) restoreEntryLayout(session);
  if (focus && session.button.isConnected) session.button.focus();
  if (announce) setStatus(restore ? `Canceled arranging ${session.title}.` : `Finished arranging ${session.title}.`);
}

function beginArrangement(widget, button, meta) {
  if (arrangementSession) finishArrangement();
  const node = widget.gridstackNode;
  if (!node) return;
  // Snapshot every tile's geometry at entry so Escape can return the whole page.
  const entryLayout = new Map();
  for (const item of grid.getGridItems()) {
    const itemNode = item.gridstackNode;
    if (itemNode) entryLayout.set(item, { x: itemNode.x, y: itemNode.y, w: itemNode.w, h: itemNode.h });
  }
  arrangementSession = {
    id: meta.id,
    title: meta.title?.trim() || meta.type,
    widget,
    button,
    entryLayout,
    sizing: meta.sizing
  };
  widget.classList.add("tile-arranging");
  button.setAttribute("aria-pressed", "true");
  button.focus();
  setStatus(`Arranging ${arrangementSession.title}. Arrow keys move, Shift + arrow keys resize, Enter finishes, Escape cancels.`);
}

function moveOrResizeArrangedTile(event) {
  const session = arrangementSession;
  if (!session) return;
  const target = event.target;
  if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) {
    finishArrangement({ focus: false });
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault(); event.stopPropagation();
    finishArrangement({ restore: true });
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault(); event.stopPropagation();
    flushArrangementAnnouncement();
    finishArrangement({ announce: false });
    return;
  }
  const delta = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] })[event.key];
  if (!delta) return;
  event.preventDefault(); event.stopPropagation();
  const node = session.widget.gridstackNode;
  if (!node) return;
  const next = { x: node.x, y: node.y, w: node.w, h: node.h };
  if (event.shiftKey) {
    if (event.key === "ArrowRight") next.w = Math.min(node.maxW || grid.getColumn(), grid.getColumn() - node.x, node.w + 1);
    if (event.key === "ArrowLeft") next.w = Math.max(node.minW || 1, node.w - 1);
    if (event.key === "ArrowDown") next.h = Math.min(node.maxH || Infinity, node.h + 1);
    if (event.key === "ArrowUp") next.h = Math.max(node.minH || 1, node.h - 1);
  } else {
    next.x += delta[0]; next.y += delta[1];
    if (next.x < 0 || next.x + next.w > grid.getColumn() || next.y < 0) return;
  }
  if (next.x === node.x && next.y === node.y && next.w === node.w && next.h === node.h) return;
  if (event.shiftKey && (next.w !== node.w || next.h !== node.h)) {
    const meta = tileMeta.get(session.id);
    if (meta) meta.sizing = "manual";
  }
  grid.update(session.widget, next);
  const placed = session.widget.gridstackNode;
  if (!placed) return;
  if (event.shiftKey) queueArrangementAnnouncement(`${session.title}: ${placed.w} wide, ${placed.h} tall`);
  else queueArrangementAnnouncement(`${session.title}: row ${placed.y + 1}, column ${placed.x + 1}`);
}

window.addEventListener("keydown", moveOrResizeArrangedTile, true);
document.addEventListener("focusin", event => {
  if (arrangementSession && event.target instanceof HTMLElement && event.target.matches(".tile-title")) {
    finishArrangement({ focus: false, announce: false });
  }
});

// ── Tile metadata ────────────────────────────────────────────────────────
// GridStack owns geometry (x/y/w/h); this map owns everything else per tile.
let tileSeq = 0;
const tileMeta = new Map(); // widget id -> {id, type, title, source, dataset, tileOptions}
// A tile's `dataset` is null when it follows the dashboard-wide default below;
// any explicit sample key / "upload:<id>" / "query:<id>" is a per-tile override.

// ── Dashboard-wide default dataset ───────────────────────────────────────
// {kind:"samples"} = each tile type's own sample data (the classic behavior),
// {kind:"dataset", ref} = one sample key or "upload:<id>" for every following tile.
let dashboardDefault = { kind: "samples" };
let filters = [];
let parameters = [];
let savedViews = [];
let dashboardShareNote; // Share-only cover note; never serialized with the layout.
let dashboardAttribution = true; // Share-only, like the note: exports carry the attribution line.
let dashboardMeta; // UX-7 D1: optional {title, preparedBy, dataPeriod}, collected at share time
let pages = [{ id:'page-1', name:'Page 1' }];
let currentPageId = 'page-1';
let pageTileCache = new Map([['page-1', []]]);

function dashboardDefaultName() {
  const dd = dashboardDefault;
  if (!dd || dd.kind === "samples") return "Tile samples";
  if (isUploadRef(dd.ref)) {
    const ds = getDataset(uploadId(dd.ref));
    return ds ? ds.name + (ds.persisted ? "" : " (session only)") : "Missing upload";
  }
  return DATASET_LABELS[dd.ref] || dd.ref;
}

/** SQL table name for the dashboard default, or null when it has none. */
function dashboardTableName() {
  const dd = dashboardDefault;
  if (!dd || dd.kind !== "dataset") return null;
  if (isUploadRef(dd.ref)) return uploadTableName(uploadId(dd.ref));
  return sampleTableName(dd.ref);
}

function validateDashboardDefault(dd) {
  if (!dd || dd.kind === "samples") return { kind: "samples" };
  if (dd.kind === "dataset" && typeof dd.ref === "string") {
    if (DATASETS[dd.ref]) return { kind: "dataset", ref: dd.ref };
    if (isUploadRef(dd.ref)) {
      return { kind: "dataset", ref: dd.ref };
    }
  }
  return { kind: "samples" };
}

/** Resolve the dashboard default to render-ready rows for a tile type.
 *  Uploads are normalized per tile type from their original columns
 *  (auto-guessed mapping); returns null when missing or unmappable. */
function resolveDashboardRows(entry) {
  const dd = dashboardDefault;
  if (!dd || dd.kind === "samples") return DATASETS[entry.defaultDataset] || null;
  const ref = dd.ref;
  if (!isUploadRef(ref)) return DATASETS[ref] || null;
  const ds = getDataset(uploadId(ref));
  if (!ds) return null;
  const raw = ds.raw || { columns: ds.columns, rows: ds.rows };
  const mapping = guessMapping(entry, raw.columns);
  const required = entry.fields.filter((f) => !f.optional);
  if (!required.every((f) => mapping[f.key])) return null; // can't map: caller shows a notice
  return mergeSourceColumns(normalizeRows(entry, raw.rows, mapping).rows, raw.rows);
}

function mergeSourceColumns(normalized, sourceRows) {
  if (!Array.isArray(sourceRows) || sourceRows.length !== normalized.length) return normalized;
  return retainSourceRows(withDroppedCount(normalized.map((row, index) => ({ ...sourceRows[index], ...row })), droppedCount(normalized)), sourceRows);
}

function resolveUploadRows(dataset) {
  const sourceRows = dataset.raw?.rows;
  return mergeSourceColumns(dataset.rows, sourceRows);
}

// Filter-target fields for one tile (§5.2): the source-column names of the
// filters that act on it (scope/page/targets match, mirroring
// filterAppliesToTile in src/export/viewerModel.js). Field presence in rows
// is deliberately NOT checked here — a field absent from every row is
// harmless to keep, and the backup path has no tile rows to check against.
// Dropping such a field would silently disable the filter in the viewer
// (applyFilters skips filters whose field no row has) and hide its control.
function filterFieldsForTile(tileId, pageId) {
  const fields = new Set();
  for (const filter of filters) {
    if (filter.source === 'crossfilter' && filter.sourceTile === tileId) continue;
    if (filter.scope === 'page' && filter.pageId !== pageId) continue;
    const connection = filter.targets?.find((target) => target.tileId === tileId);
    if (filter.targets && !connection) continue;
    fields.add(connection?.field || filter.field);
  }
  return [...fields];
}

// Layout tiles bound to one upload dataset: direct tile refs and tiles
// following the dashboard default. Tiles that reach it only through a saved
// query are deliberately absent — see queryConsumersForExport.
function referencingTilesForDataset(layout, ref) {
  const tiles = [];
  for (const tile of layout.tiles) {
    if (tile.dataset === ref) { tiles.push(tile); continue; }
    if (tile.dataset == null && layout.defaultDataset?.kind === 'dataset' && layout.defaultDataset.ref === ref) tiles.push(tile);
  }
  return tiles;
}

// Saved-query SQL that an export must account for: the stored SQL plus a
// transform chain's source SQL/table (the compiled SQL already embeds it).
function exportQuerySql(q) {
  const source = q.chain?.source;
  return [q.sql, source?.sql, source?.table && `"${String(source.table).replaceAll('"', '""')}"`].filter(Boolean).join('\n');
}

// Upload consumption by the layout's query tiles, derived from each query's
// SQL at export time. A stored `dependencies` list is never trusted for
// this: plain-SQL queries saved before the Mythos fix list every upload
// that existed when they were applied, referenced or not. Returns
// Map<"upload:<id>", Set<row key>> — the dataset's DuckDB table columns
// that the consuming SQL names (all of them for a star select).
function queryConsumersForExport(layout) {
  const consumed = new Map();
  const uploadIds = listDatasets().map((ds) => ds.id);
  for (const tile of layout.tiles) {
    if (!isQueryRef(tile.dataset)) continue;
    const q = getQuery(queryId(tile.dataset));
    if (!q) continue;
    const sql = exportQuerySql(q);
    for (const ref of queryUploadRefs(sql, uploadIds)) {
      const keys = consumed.get(ref) || new Set();
      const ds = getDataset(uploadId(ref));
      if (ds) for (const key of queryReferencedColumns(sql, rowColumns(ds.rows || []))) keys.add(key);
      consumed.set(ref, keys);
    }
  }
  return consumed;
}

// Resolve a tile's render-ready (normalized) rows for static export.
// Mirrors renderTile/renderQueryTile's data logic; returns {rows} or {error}
// without touching the DOM or mutating tile metadata.
async function resolveExportRows(meta, entry) {
  const withRawRows = (rows,preBinnedHistogram=false) => {
    const clean = materializeExportRows(rows, sourceRowsFor(rows));
    const prepared = prepareTileRows(meta, clean.rows);
    // Minimization (§5): project the exported rows onto the tile's
    // allowlist (field keys + type extras + this tile's filter-target
    // fields). prepareTileRows above still runs on the full rows so its
    // empty/filtered computation is unchanged; the exported rawRows are
    // the projected ones. sourceRows are omitted from the export entirely
    // (§5.4) — the viewer's only consumer is the "View data" disclosure,
    // which falls back to the projected rows.
    const extraKeys = [...(EXPORT_ROW_EXTRAS[meta.type] || []), ...filterFieldsForTile(meta.id, meta.pageId)];
    const projected = projectExportRows(entry, clean.rows, extraKeys);
    const minimized = !entry.dynamicFields && !entry.noData;
    const droppedColumns = minimized
      ? new Set(clean.rows.flatMap((row) => Object.keys(row))).size - new Set(projected.flatMap((row) => Object.keys(row))).size
      : 0;
    return { ...prepared, rawRows: projected, dropped: droppedCount(rows), blanked: clean.blanked, preBinnedHistogram, droppedColumns, minimized };
  };
  if (entry.noData) return { rows: [] };
  if (isQueryRef(meta.dataset)) {
    const qid = queryId(meta.dataset);
    const q = getQuery(qid);
    if (!q) return { error: "Saved query is missing." };
    if (!q.trusted) return { error: "This query came from an imported file and has not run yet." };
    try {
      const { getCachedRows, runTileQuery } = await import("./data/duckdb.js");
      const rows = getCachedRows(qid, q, entry, parameters) || (await runTileQuery(qid, q, entry, parameters));
      return withRawRows(rows,q.chain?.steps?.at(-1)?.op==='histogram');
    } catch (err) {
      return { error: `Query failed: ${err && err.message ? err.message : err}` };
    }
  }
  if (meta.dataset == null) {
    const rows = resolveDashboardRows(entry);
    return rows
      ? withRawRows(rows)
      : { error: `Dashboard data (“${dashboardDefaultName()}”) can't be used for this chart type.` };
  }
  if (isUploadRef(meta.dataset)) {
    const ds = getDataset(uploadId(meta.dataset));
    return ds ? withRawRows(resolveUploadRows(ds)) : { error: "Uploaded dataset is missing." };
  }
  const rows = DATASETS[meta.dataset];
  return rows ? withRawRows(rows) : { error: "Sample dataset is missing." };
}

// ── Tile DOM ─────────────────────────────────────────────────────────────
// Toolbar buttons carry three visible labels; a container query on the tile
// shows one (full words, short words, or a symbol) so narrow tiles never clip
// them. The spans are aria-hidden: the accessible name stays on aria-label.
function toolbarLabels(el, full, short, glyph) {
  el.replaceChildren(...[['tl-full', full], ['tl-short', short], ['tl-glyph', glyph]].map(([cls, text]) => {
    const span = document.createElement('span'); span.className = cls; span.textContent = text; span.setAttribute('aria-hidden', 'true');
    return span;
  }));
  el.title = full;
}

function buildTileContent(type, meta) {
  const entry = TILE_TYPES[type];

  const tile = document.createElement("div");
  // Note tiles (no data) get the compact corner toolbar of the S3 note contract.
  tile.className = entry.noData ? "tile tile-note" : "tile";

  const toolbar = document.createElement("div");
  toolbar.className = "tile-toolbar";
  const titleRow = document.createElement('div');
  titleRow.className = 'tile-title-row';
  const dataRow = document.createElement('div');
  dataRow.className = 'tile-data-row';

  const titleInput = document.createElement("textarea");
  titleInput.rows = 1;
  titleInput.wrap = 'soft';
  titleInput.className = "tile-title";
  titleInput.hidden = !!entry.noData;
  titleInput.value = meta.title;
  titleInput.title = meta.title;
  titleInput.spellcheck = false;
  titleInput.setAttribute("aria-label", "Tile title");
  titleInput.addEventListener('input', () => {
    resizeTileTitles(tile);
    const widget = tile.closest('.grid-stack-item');
    if (widget) scheduleResize(widget);
  });
  titleInput.addEventListener('pointerdown', event => event.stopPropagation());
  titleInput.addEventListener('mousedown', event => event.stopPropagation());
  // 'change' (not 'input') so re-rendering the chart below doesn't steal focus.
  titleInput.addEventListener("change", () => {
    meta.title = titleInput.value;
    titleInput.title = meta.title;
    const remove = tile.querySelector('.tile-remove');
    remove?.setAttribute('aria-label', `Remove ${meta.title?.trim() || entry.label || meta.type}`);
    arrangeBtn.setAttribute('aria-label', `Move and resize ${meta.title?.trim() || entry.label || meta.type}`);
    renderTileById(meta.id);
    scheduleAutosave();
  });

  const arrangeBtn = document.createElement("button");
  arrangeBtn.type = "button";
  arrangeBtn.className = "tile-arrange-btn";
  toolbarLabels(arrangeBtn, "Move and resize", "Move", "✥");
  arrangeBtn.setAttribute("aria-label", `Move and resize ${meta.title?.trim() || meta.type}`);
  arrangeBtn.setAttribute("aria-pressed", "false");
  arrangeBtn.addEventListener("pointerdown", event => event.stopPropagation());
  arrangeBtn.addEventListener("click", event => {
    event.stopPropagation();
    const widget = tile.closest(".grid-stack-item");
    if (arrangementSession?.id === meta.id) finishArrangement();
    else if (widget) beginArrangement(widget, arrangeBtn, meta);
  });

  // ── Data button: opens the Tile Inspector on Data ──
  const dataBtn = document.createElement("button");
  dataBtn.type = "button";
  dataBtn.className = "tile-data-btn";
  dataBtn.hidden = !!entry.noData;
  dataBtn.title = "Choose or upload data";
  const dataLabel = document.createElement("span");
  dataLabel.className = "tile-data-label";
  dataLabel.textContent = tileDataLabel(meta);
  dataBtn.append(dataLabel);
  dataBtn.dataset.inspectorTile = meta.id;
  dataBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    openInspector(meta, "data", dataBtn);
  });

  const removeBtn = document.createElement("button");
  removeBtn.className = "tile-remove";
  removeBtn.type = "button";
  toolbarLabels(removeBtn, "Remove chart", "Remove", "✕");
  removeBtn.setAttribute("aria-label", `Remove ${meta.title?.trim() || entry.label || meta.type}`);
  removeBtn.addEventListener("click", () => {
    const name = meta.title?.trim() || entry.label || meta.type;
    const actions = document.createElement("div");
    actions.className = "tile-remove-confirm";
    actions.setAttribute("role", "group");
    actions.setAttribute("aria-label", `Remove tile ${name}?`);
    const question = document.createElement("span");
    question.className = "tpl-confirm-q";
    question.textContent = `Remove tile “${name}”?`;
    const cancel = document.createElement("button");
    cancel.type = "button"; cancel.className = "tpl-confirm-no"; cancel.textContent = "Cancel";
    const confirm = document.createElement("button");
    confirm.type = "button"; confirm.className = "tpl-confirm-yes"; confirm.textContent = "Remove";
    const dismiss = () => { actions.remove(); removeBtn.focus(); };
    cancel.addEventListener("click", dismiss);
    actions.addEventListener("keydown", event => { if (event.key === "Escape") { event.stopPropagation(); dismiss(); } });
    confirm.addEventListener("click", () => {
      const widgetEl = tile.closest(".grid-stack-item");
      if (widgetEl) grid.removeWidget(widgetEl);
      if (paletteClosed) btnPaletteToggle.focus();
      else document.querySelector(".palette-item")?.focus();
    });
    actions.addEventListener("pointerdown", event => event.stopPropagation());
    actions.addEventListener("mousedown", event => event.stopPropagation());
    actions.append(question, cancel, confirm);
    toolbar.append(actions);
    cancel.focus();
  });

  const inspectSelected = document.createElement("button");
  inspectSelected.type = "button";
  inspectSelected.className = "tile-inspect-selected";
  inspectSelected.hidden = true;
  inspectSelected.addEventListener("click", (event) => {
    event.stopPropagation();
    const details = tile.querySelector(".chart-drillthrough");
    if (!details) return;
    details.open = true;
    details.scrollIntoView({ behavior: "smooth", block: "nearest" });
    details.querySelector("summary")?.focus();
  });
  titleRow.append(titleInput);
  const tileActions = document.createElement('div');
  tileActions.className = 'tile-actions';
  tileActions.append(arrangeBtn);
  const settingsBtn = document.createElement('button');
  settingsBtn.type = 'button';
  settingsBtn.className = 'tile-settings-btn';
  toolbarLabels(settingsBtn, 'Chart settings', 'Settings', '⚙');
  settingsBtn.setAttribute('aria-label', 'Chart settings');
  settingsBtn.dataset.inspectorTile = meta.id;
  settingsBtn.addEventListener('pointerdown', event => event.stopPropagation());
  settingsBtn.addEventListener('click', event => { event.stopPropagation(); openInspector(meta, 'settings', settingsBtn); });
  tileActions.append(settingsBtn, removeBtn, inspectSelected);
  const dataCaption = document.createElement('span');
  dataCaption.className = 'tile-data-caption';
  dataCaption.textContent = 'Data source';
  dataRow.append(dataCaption, dataBtn);
  // A note has no data: its row would only show a caption over a hidden button.
  dataRow.hidden = !!entry.noData;
  toolbar.append(titleRow, dataRow, tileActions);

  const chart = document.createElement("div");
  chart.className = "tile-chart";

  tile.append(toolbar, chart);
  return tile;
}

function tileWidget(id) {
  return gridEl.querySelector(`.grid-stack-item[gs-id="${CSS.escape(id)}"]`);
}

/** Open the Tile Inspector for a tile, on the view its control stands for. */
function openInspector(meta, view, anchor) {
  openTileInspector({
    anchor,
    view,
    tile: {
      type: meta.type,
      meta,
      dashboard: { get name() { return dashboardDefaultName(); }, get table() { return dashboardTableName(); } },
      getParameters: () => parameters,
      buildSettings: options => buildChartSettings(meta, options),
      fallbackAnchor: () => tileWidget(meta.id)?.querySelector('.tile-data-btn:not([hidden]), .tile-settings-btn'),
      onDashboard: () => {
        meta.dataset = null;
        meta.source = "Dashboard default";
        refreshTileDataLabel(meta);
        renderTileById(meta.id);
        scheduleAutosave();
        refreshTileInspector();
      },
      onSample: (key) => {
        meta.dataset = key;
        meta.source = "Sample data";
        refreshTileDataLabel(meta);
        renderTileById(meta.id);
        scheduleAutosave();
        refreshTileInspector();
      },
      onUpload: ({ id, name, persisted }) => {
        meta.dataset = `upload:${id}`;
        meta.source = name;
        refreshTileDataLabel(meta);
        renderTileById(meta.id);
        scheduleAutosave();
        refreshTileInspector();
        setStatus(`Loaded ${name}`);
        if (!persisted) setPersistenceWarning(`Upload “${name}” is available for this session only; browser storage is unavailable.`);
      },
      onQuery: ({ id, name, persisted }) => {
        meta.dataset = `query:${id}`;
        meta.source = name;
        pruneQueries(serializeLayout().tiles.map((tile) => tile.dataset));
        refreshTileDataLabel(meta);
        renderTileById(meta.id);
        scheduleAutosave();
        refreshTileInspector();
        setStatus(`SQL query applied — ${name}`);
        if (!persisted) setPersistenceWarning(`SQL query “${name}” is available for this session only; export JSON for a backup.`);
      }
    }
  });
}

/** The controls of the inspector's Chart settings view. */
function buildChartSettings(meta, { guidance }) {
  const entry = TILE_TYPES[meta.type];
  const settingsBody = document.createElement('div');
  settingsBody.className = 'tile-settings-body';
  const fitButton = document.createElement('button'); fitButton.type = 'button'; fitButton.textContent = 'Fit content';
  fitButton.addEventListener('click', () => { meta.sizing = 'auto'; renderTileById(meta.id); scheduleAutosave(); });
  settingsBody.append(fitButton);

  const chartTypeLabel = document.createElement('label'); chartTypeLabel.className = 'tile-control'; chartTypeLabel.textContent = 'Chart type';
  chartTypeLabel.hidden = !!entry.noData;
  const chartTypeSelect = document.createElement('select'); chartTypeSelect.setAttribute('aria-label', 'Chart type');
  const populateChartTypes = (selected = meta.type) => {
    const compatible = compatibleChartTypes(meta);
    chartTypeSelect.replaceChildren();
    for (const type of compatible) {
      const option = document.createElement('option'); option.value = type; option.textContent = TILE_TYPES[type].label; chartTypeSelect.append(option);
    }
    chartTypeSelect.value = compatible.includes(selected) ? selected : meta.type;
  };
  populateChartTypes();
  chartTypeSelect.addEventListener('focus', () => populateChartTypes(chartTypeSelect.value));
  chartTypeSelect.addEventListener('change', async () => {
    const nextType = chartTypeSelect.value;
    if (!compatibleChartTypes(meta).includes(nextType)) { chartTypeSelect.value = meta.type; return; }
    const losses = chartOptionLosses(meta);
    if (losses.length && !(await confirmDialog(`Changing chart type resets: ${losses.join(", ")}. Continue?`))) {
      chartTypeSelect.value = meta.type;
      return;
    }
    const widget = tileWidget(meta.id);
    const host = widget?.querySelector('.grid-stack-item-content');
    if (!widget || !host) return;
    meta.type = nextType;
    meta.tileOptions = {};
    host.replaceChildren(buildTileContent(nextType, meta));
    if (isQueryRef(meta.dataset)) tileContentChanged(widget, meta); // other tiles have no fit here
    renderTile(widget);
    scheduleAutosave();
    rebuildTileInspector(meta);
  });
  chartTypeLabel.append(chartTypeSelect); settingsBody.append(chartTypeLabel);

  // Per-type extra controls declared by the registry (e.g. scatter trend toggle).
  for (const ctrl of entry.controls || []) {
    if (ctrl.type === "checkbox") {
      const label = document.createElement("label");
      label.className = "tile-control";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = meta.tileOptions[ctrl.key] ?? ctrl.default ?? false;
      box.addEventListener("change", () => {
        meta.tileOptions[ctrl.key] = box.checked;
        renderTileById(meta.id);
        scheduleAutosave();
      });
      label.append(box, document.createTextNode(ctrl.label));
      settingsBody.append(label);
    } else if (ctrl.type === "select") {
      const label=document.createElement('label');label.className='tile-control';label.textContent=ctrl.label;
      const select=document.createElement('select');select.setAttribute('aria-label',ctrl.label);
      for(const [value,caption] of ctrl.options){const option=document.createElement('option');option.value=value;option.textContent=caption;select.append(option);}
      select.value=meta.tileOptions[ctrl.key]??ctrl.default;
      select.addEventListener('change',()=>{meta.tileOptions[ctrl.key]=select.value;renderTileById(meta.id);scheduleAutosave();});
      label.append(select);settingsBody.append(label);
    } else if (ctrl.type === "number") {
      const label=document.createElement('label');label.className='tile-control';label.textContent=ctrl.label;
      const input=document.createElement('input');input.type='number';
      if (ctrl.min !== undefined) input.min=String(ctrl.min);
      if (ctrl.max !== undefined) input.max=String(ctrl.max);
      input.step=String(ctrl.step??1);input.value=String(meta.tileOptions[ctrl.key]??ctrl.default??'');input.setAttribute('aria-label',ctrl.label);
      input.addEventListener('change',()=>{
        if (ctrl.allowEmpty && input.value === '') delete meta.tileOptions[ctrl.key];
        else {
          const raw=Number(input.value);
          if (!Number.isFinite(raw)) { input.value=String(meta.tileOptions[ctrl.key]??ctrl.default??''); return; }
          const step=ctrl.step === 'any' ? null : Number(ctrl.step||1);
          const rounded=step ? Math.round(raw/step)*step : raw;
          const min=ctrl.min??-Infinity,max=ctrl.max??Infinity;
          meta.tileOptions[ctrl.key]=Math.min(max,Math.max(min,rounded));
        }
        input.value=String(meta.tileOptions[ctrl.key]??'');
        renderTileById(meta.id);scheduleAutosave();
      });
      label.append(input);settingsBody.append(label);
    } else if (ctrl.type === "textarea") {
      const label=document.createElement('label');label.className='tile-control tile-control-textarea';label.textContent=ctrl.label;
      const input=document.createElement('textarea');input.rows=ctrl.rows||4;input.maxLength=ctrl.maxLength||10000;input.value=meta.tileOptions[ctrl.key]??ctrl.default??'';input.setAttribute('aria-label',ctrl.label);
      input.addEventListener('input',()=>{meta.tileOptions[ctrl.key]=input.value;renderTileById(meta.id);scheduleAutosave();});
      label.append(input);settingsBody.append(label);
    }
  }
  if(entry.crossfilterField){
    settingsBody.append(guidance('interactions'));
    const label=document.createElement('label');label.className='tile-control';label.textContent='Incoming cross-filter behavior';
    const select=document.createElement('select');select.setAttribute('aria-label','Incoming cross-filter behavior');
    for(const [value,caption] of [['filter','Filter rows'],['highlight','Highlight marks'],['none','Ignore selections']]){const option=document.createElement('option');option.value=value;option.textContent=caption;select.append(option);}
    select.value=meta.tileOptions.crossfilterMode||'filter';
    select.addEventListener('change',()=>{meta.tileOptions.crossfilterMode=select.value;renderTileById(meta.id);scheduleAutosave();});
    label.append(select);settingsBody.append(label);
    const actionLabel=document.createElement('label');actionLabel.className='tile-control';actionLabel.textContent='Mark click action';
    const action=document.createElement('select');action.setAttribute('aria-label','Mark click action');
    for(const [value,caption] of [['filter-and-inspect','Filter charts and inspect records'],['filter-only','Filter charts'],['inspect-only','Inspect records']]){const option=document.createElement('option');option.value=value;option.textContent=caption;action.append(option);}
    action.value=meta.tileOptions.clickAction||'filter-and-inspect';
    action.addEventListener('change',()=>{meta.tileOptions.clickAction=action.value;meta.drillValues=null;renderTileById(meta.id);scheduleAutosave();});
    actionLabel.append(action);settingsBody.append(actionLabel);
    const destinationLabel=document.createElement('label');destinationLabel.className='tile-control';destinationLabel.textContent='Drill-through destination';
    const destination=document.createElement('select');destination.setAttribute('aria-label','Drill-through destination');
    const none=document.createElement('option');none.value='';none.textContent='Stay on this page';destination.append(none);
    for(const page of pages.filter(item=>item.id!==meta.pageId)){const option=document.createElement('option');option.value=page.id;option.textContent=`Go to ${page.name}`;destination.append(option);}
    destination.value=meta.tileOptions.clickDestinationPageId||'';
    destination.addEventListener('change',()=>{if(destination.value)meta.tileOptions.clickDestinationPageId=destination.value;else delete meta.tileOptions.clickDestinationPageId;meta.drillValues=null;scheduleAutosave();});
    destinationLabel.append(destination);settingsBody.append(destinationLabel);
    if(entry.crossfilterFields?.length){
      const sources=[...new Set(Object.values(TILE_TYPES).map(tile=>tile.crossfilterField).filter(Boolean))];
      for(const sourceField of sources){
        const mappingLabel=document.createElement('label');mappingLabel.className='tile-control';mappingLabel.textContent=`Highlight incoming “${sourceField}” by`;
        const mapping=document.createElement('select');mapping.setAttribute('aria-label',`Highlight mapping from ${sourceField}`);
        const ignore=document.createElement('option');ignore.value='';ignore.textContent='Ignore this field';mapping.append(ignore);
        for(const targetField of entry.crossfilterFields){const option=document.createElement('option');option.value=targetField;option.textContent=`${targetField} field`;mapping.append(option);}
        const mappings=meta.tileOptions.crossfilterFieldMappings||{};
        mapping.value=mappings[sourceField]??(sourceField===entry.crossfilterField?entry.crossfilterField:'');
        mapping.addEventListener('change',()=>{const next={...(meta.tileOptions.crossfilterFieldMappings||{})};if(mapping.value)next[sourceField]=mapping.value;else delete next[sourceField];if(Object.keys(next).length)meta.tileOptions.crossfilterFieldMappings=next;else delete meta.tileOptions.crossfilterFieldMappings;renderTileById(meta.id);scheduleAutosave();});
        mappingLabel.append(mapping);settingsBody.append(mappingLabel);
      }
    }
  }
  if (entry.fields.some(f => f.numeric)) {
    for (const key of ['xLabel','yLabel']) {
      const label = document.createElement('label'); label.className = 'tile-control';
      label.textContent = key === 'xLabel' ? 'X label / unit ' : 'Y label / unit ';
      const input = document.createElement('input'); input.type = 'text'; input.maxLength = 120;
      input.setAttribute('aria-label',label.textContent.trim()); input.value = meta.tileOptions[key] || '';
      input.addEventListener('change', () => { meta.tileOptions[key] = input.value; renderTileById(meta.id); scheduleAutosave(); });
      label.append(input); settingsBody.append(label);
    }
  }
  return settingsBody;
}

function chartOptionLosses(meta) {
  const entry = TILE_TYPES[meta.type];
  const defaults = new Map([
    ["crossfilterMode", "filter"], ["clickAction", "filter-and-inspect"],
    ["clickDestinationPageId", ""], ["crossfilterFieldMappings", {}],
    ["xLabel", ""], ["yLabel", ""], ["referenceValue", ""], ["referenceLabel", ""]
  ]);
  const labels = new Map([
    ["crossfilterMode", "cross-filter behavior"], ["clickAction", "click action"],
    ["clickDestinationPageId", "click destination"], ["crossfilterFieldMappings", "cross-filter field mappings"],
    ["xLabel", "horizontal axis label"], ["yLabel", "vertical axis label"],
    ["referenceValue", "reference value"], ["referenceLabel", "reference label"]
  ]);
  for (const control of entry.controls || []) {
    const fallback = control.type === "checkbox" ? false : "";
    defaults.set(control.key, control.default ?? fallback);
    labels.set(control.key, control.label);
  }
  const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  return Object.entries(meta.tileOptions || {}).filter(([key, value]) => {
    if (defaults.has(key)) return !equal(value, defaults.get(key));
    return value != null && value !== "" && value !== false && !(Array.isArray(value) && !value.length);
  }).map(([key]) => labels.get(key) || key.replace(/[A-Z]/g, letter => ` ${letter.toLowerCase()}`));
}

// Add a tile of `type` to the grid. Omit x/y for auto-placement.
function addTile(type, { id, x, y, w, h, title, source, dataset, tileOptions, drillValues = null, sizing = "manual", fit = false, pageId = currentPageId } = {}) {
  const entry = TILE_TYPES[type];
  if (!entry) return null;

  const widgetId = id || `tile-${Date.now().toString(36)}-${tileSeq++}`;
  const meta = {
    id: widgetId,
    type,
    title: resolveTileTitle(title, entry.defaultTitle, [...tileMeta.values()].map((tile) => tile.title)),
    source: source ?? "Sample data",
    // New tiles follow the dashboard-wide default (null); explicit refs are
    // per-tile overrides. Undefined (very old layouts) also follows.
    dataset: dataset === undefined ? null : dataset,
    sizing: fit ? "auto" : sizing,
    pageId,
    tileOptions: { ...(tileOptions || {}) },
    // Restored selections (UI pass 2026-10-09): validated by validateLayout;
    // renderTile re-opens the drill-through rows when present.
    drillValues: Array.isArray(drillValues) ? drillValues : null
  };
  tileMeta.set(widgetId, meta);

  const el = grid.addWidget({
    x,
    y,
    w: w ?? entry.defaultSize.w,
    h: h ?? entry.defaultSize.h,
    id: widgetId // stored as the gs-id attribute; used to rejoin geometry + metadata
  });

  let host = el.querySelector(".grid-stack-item-content");
  if (!host) {
    host = document.createElement("div");
    host.className = "grid-stack-item-content";
    el.appendChild(host);
  }
  host.appendChild(buildTileContent(type, meta));

  // Measure after layout so the chart renders at the tile's real width,
  // then frame the tile's rows to the rendered content.
  requestAnimationFrame(() => {
    resizeTileTitles(el);
    if (fit) tileContentChanged(el, meta); // new, not restored from a saved layout
    renderTile(el);
    fitTileNow(el);
  });
  return el;
}

// Resolve a tile's data: bundled sample, previously-uploaded dataset, or the
// dashboard-wide default when the tile follows it (meta.dataset == null).
function resolveTileData(meta, entry) {
  if (meta.dataset == null) return resolveDashboardRows(entry);
  if (isUploadRef(meta.dataset)) {
    const ds = getDataset(uploadId(meta.dataset));
    return ds ? resolveUploadRows(ds) : null;
  }
  return DATASETS[meta.dataset] || null;
}

function filtersForTile(meta) {
  const mode=meta.tileOptions?.crossfilterMode||'filter';
  return filters.filter(filter=>filter.source!=='crossfilter'||filter.sourceTile===meta.id||mode==='filter');
}

function prepareTileRows(meta, rows) {
  const filtered = applyFilters(rows, filtersForTile(meta), { sourceTile: meta.id, pageId:meta.pageId });
  if (filtered.applied && filtered.rows.length === 0) return { rows: [], empty: true, filtered: true };
  const sortable = ['bar','column','dot','stackedBar','stackedColumn'].includes(meta.type);
  const topN = sortable ? meta.tileOptions?.topN ?? null : null;
  const prepared = topN !== null
    ? sortAndLimitRows(meta.type, filtered.rows, { sort: meta.tileOptions?.sort ?? 'desc', topN })
    : filtered.rows;
  return { rows: prepared, empty: false, filtered: filtered.applied };
}

function datasetDisplayName(meta) {
  if (meta.dataset == null) return `Dashboard: ${dashboardDefaultName()}`;
  if (isUploadRef(meta.dataset)) {
    const ds = getDataset(uploadId(meta.dataset));
    return ds ? ds.name : "Missing upload";
  }
  if (isQueryRef(meta.dataset)) {
    const q = getQuery(queryId(meta.dataset));
    return q ? q.name : "Missing query";
  }
  return DATASET_LABELS[meta.dataset] || meta.dataset;
}

/** The one place a dataset's row count is shown: its name, then the count. */
function tileDataLabel(meta) {
  const count = Array.isArray(meta.filterRows) ? meta.filterRows.length : null;
  return `${datasetDisplayName(meta)} (${count ?? '…'} ${count === 1 ? 'row' : 'rows'})`;
}

function refreshTileDataLabel(meta) {
  const label = tileWidget(meta.id)?.querySelector('.tile-data-label');
  if (label) label.textContent = tileDataLabel(meta);
}

function paintUnavailable(el, title, message) {
  el.replaceChildren();
  const box = document.createElement("div"); box.className = "tile-error"; box.setAttribute("role","alert");
  const head = document.createElement("strong"); head.textContent = title;
  const msg = document.createElement("p"); msg.textContent = message;
  const repair = document.createElement("button"); repair.type = "button"; repair.textContent = "Repair data binding";
  const id = el.closest(".grid-stack-item")?.getAttribute("gs-id");
  repair.dataset.inspectorTile = id;
  repair.onclick = () => { const meta = tileMeta.get(id); if (meta) openInspector(meta, "data", repair); };
  box.append(head,msg,repair); el.append(box);
}

function compatibleChartTypes(meta) {
  const rows = meta.filterRows || resolveTileData(meta, TILE_TYPES[meta.type]);
  if (!Array.isArray(rows) || !rows.length) return [meta.type];
  return Object.entries(TILE_TYPES).filter(([, entry]) => {
    if (entry.noData || !entry.fields?.length) return false;
    return entry.fields.filter(field => !field.optional).every(field => rows.some(row => {
      if (!Object.hasOwn(row, field.key)) return false;
      const value = row[field.key];
      return !field.numeric || typeof value === 'number' && Number.isFinite(value);
    }));
  }).map(([type]) => type);
}

function paintFilteredEmpty(el) {
  el.replaceChildren();
  const box=document.createElement('div');box.className='tile-empty';box.setAttribute('role','status');
  box.textContent='No rows match the active filters.';
  el.append(box);
}

function crossfilterValueDescription(filter) {
  if (filter.op === 'date-between') return `${filter.field} from ${filter.values[0]} to ${filter.values[1]}`;
  const values = filter.values.map(value => value === null ? 'Blank' : String(value)).join(', ');
  return `${filter.field} ${filter.op === 'is-not' ? 'is not' : 'is'} ${values}`;
}

function tileFilterFeedback(meta, entry, rows) {
  const incoming = filters.filter(filter => filter.source === 'crossfilter' && filter.sourceTile !== meta.id);
  if (!incoming.length) return null;
  const mode = meta.tileOptions?.crossfilterMode || 'filter';
  const sourceName = filter => tileMeta.get(filter.sourceTile)?.title || 'another chart';
  const feedback = document.createElement('div');
  feedback.className = 'tile-filter-status';
  feedback.setAttribute('role', 'status');
  feedback.setAttribute('aria-live', 'polite');

  if (mode === 'none') {
    feedback.dataset.state = 'ignored';
    feedback.textContent = `Incoming selection from ${[...new Set(incoming.map(sourceName))].join(', ')} is ignored for this chart.`;
    return feedback;
  }

  if (mode === 'highlight') {
    const mappings = meta.tileOptions?.crossfilterFieldMappings || {};
    const mapped = incoming.filter(filter => {
      const targetField = mappings[filter.field] ?? (filter.field === entry.crossfilterField ? entry.crossfilterField : null);
      return targetField && (targetField === entry.crossfilterField || entry.crossfilterFields?.includes(targetField));
    });
    if (mapped.length) {
      feedback.dataset.state = 'highlight';
      feedback.textContent = `Highlighting ${mapped.map(filter => `${crossfilterValueDescription(filter)} from ${sourceName(filter)}`).join('; ')}.`;
    } else {
      feedback.dataset.state = 'unmapped';
      feedback.textContent = `Selection from ${[...new Set(incoming.map(sourceName))].join(', ')} is not highlighted. Map the source field in chart Settings.`;
    }
    return feedback;
  }

  const applicable = incoming.filter(filter => rows.some(row => Object.prototype.hasOwnProperty.call(row, filter.field)));
  if (applicable.length) {
    feedback.dataset.state = 'filtered';
    feedback.textContent = `Filtered by ${applicable.map(filter => `${sourceName(filter)}: ${crossfilterValueDescription(filter)}`).join('; ')}.`;
  } else {
    feedback.dataset.state = 'unmapped';
    const sourceFields = [...new Set(incoming.map(filter => `“${filter.field}”`))].join(', ');
    feedback.textContent = `Selection from ${[...new Set(incoming.map(sourceName))].join(', ')} was not applied. No matching field ${sourceFields} exists in this chart's data.`;
  }
  return feedback;
}

// The notice sits above the chart area, not in it, and goes in before the chart
// draws: the chart then measures the height that is really left.
function clearTileFilterFeedback(chartEl) {
  chartEl.parentElement.querySelector(':scope > .tile-filter-status')?.remove();
}
function showTileFilterFeedback(chartEl, meta, entry, rows) {
  clearTileFilterFeedback(chartEl);
  const feedback = tileFilterFeedback(meta, entry, rows);
  if (feedback) chartEl.before(feedback);
}

function crossfilterValuesFromTarget(target) {
  const dataMark=target.closest?.('[data-crossfilter-values]');
  const encoded=dataMark?.getAttribute('data-crossfilter-values');
  if (encoded) {
    try { const values=JSON.parse(decodeURIComponent(encoded)); return Array.isArray(values) ? values : [values]; } catch { return null; }
  }
  const link=target.closest?.('a');
  const href=link?.getAttributeNS?.('http://www.w3.org/1999/xlink','href') || link?.getAttribute?.('href') || '';
  const prefix='#db-crossfilter:';
  if (!href.startsWith(prefix)) return null;
  try { const values=JSON.parse(decodeURIComponent(href.slice(prefix.length))); return Array.isArray(values) ? values : [values]; } catch { return null; }
}

const timeBrushStates=new WeakMap();
function brushXAtDate(points,time){
  if(!points.length)return null;
  const byTime=[...points].sort((a,b)=>a.time-b.time);
  if(time<=byTime[0].time)return byTime[0].x;
  if(time>=byTime.at(-1).time)return byTime.at(-1).x;
  const right=byTime.findIndex(point=>point.time>=time),a=byTime[right-1],b=byTime[right];
  return a.x+(b.x-a.x)*(time-a.time)/(b.time-a.time);
}
function wireTimeBrush(chartEl,meta,entry){
  const field=entry.fields?.find(item=>item.key==='date')?.key;
  if(!field||!['line','area'].includes(meta.type))return;
  let state=timeBrushStates.get(chartEl);
  if(!state){
    state={meta,entry,drag:null};timeBrushStates.set(chartEl,state);
    const plotX=(svg,clientX)=>{const bounds=svg.getBoundingClientRect(),view=svg.viewBox.baseVal;return view.x+(clientX-bounds.left)*view.width/bounds.width;};
    const rectangle=(svg)=>{let rect=svg.querySelector(':scope > rect.db-time-brush');if(!rect){rect=document.createElementNS('http://www.w3.org/2000/svg','rect');rect.setAttribute('class','db-time-brush');rect.setAttribute('aria-hidden','true');svg.append(rect);}return rect;};
    const draw=(svg,x1,x2,points)=>{const view=svg.viewBox.baseVal,left=Math.max(points[0].x,Math.min(x1,x2)),right=Math.min(points.at(-1).x,Math.max(x1,x2)),rect=rectangle(svg);rect.setAttribute('x',String(left));rect.setAttribute('y',String(view.y));rect.setAttribute('width',String(Math.max(0,right-left)));rect.setAttribute('height',String(view.height));};
    chartEl.addEventListener('pointerdown',event=>{
      const svg=event.target.closest?.('svg[role="img"]');if(event.button!==0||!svg)return;
      const points=brushPoints(svg);if(points.length<2)return;
      const x=plotX(svg,event.clientX);if(x<points[0].x||x>points.at(-1).x)return;
      state.drag={svg,points,startX:x,currentX:x,pointerId:event.pointerId};svg.setPointerCapture?.(event.pointerId);draw(svg,x,x,points);event.preventDefault();
    },true);
    chartEl.addEventListener('pointermove',event=>{const drag=state.drag;if(!drag||drag.pointerId!==event.pointerId)return;drag.currentX=plotX(drag.svg,event.clientX);draw(drag.svg,drag.startX,drag.currentX,drag.points);},true);
    chartEl.addEventListener('pointerup',event=>{
      const drag=state.drag;if(!drag||drag.pointerId!==event.pointerId)return;state.drag=null;
      if(Math.abs(drag.currentX-drag.startX)<12){drag.svg.querySelector(':scope > rect.db-time-brush')?.remove();return;}
      const selection=timeBrushSelection(drag.points,drag.startX,drag.currentX,field);
      if(!selection)return;
      const {meta,entry}=state,current=filters.find(filter=>filter.source==='crossfilter'&&filter.sourceTile===meta.id&&filter.field===field&&filter.op==='date-between');
      setFilters([...filters.filter(filter=>filter!==current),{id:current?.id||`cross-date-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,6)}`,field:entry.fields.find(item=>item.key==='date').key,op:'date-between',...selection,source:'crossfilter',sourceTile:meta.id}]);
    },true);
    chartEl.addEventListener('pointercancel',event=>{if(state.drag?.pointerId===event.pointerId){state.drag.svg.querySelector(':scope > rect.db-time-brush')?.remove();state.drag=null;}},true);
  }else{state.meta=meta;state.entry=entry;}
  const svg=chartEl.querySelector('svg[role="img"]'),active=filters.find(filter=>filter.source==='crossfilter'&&filter.sourceTile===meta.id&&filter.field===field&&filter.op==='date-between');
  if(!svg||!active){svg?.querySelector(':scope > rect.db-time-brush')?.remove();return;}
  const points=brushPoints(svg),a=brushXAtDate(points,new Date(`${active.values[0]}T00:00:00Z`).getTime()),b=brushXAtDate(points,new Date(`${active.values[1]}T23:59:59Z`).getTime());
  if(points.length>1&&Number.isFinite(a)&&Number.isFinite(b)){const view=svg.viewBox.baseVal,rect=svg.querySelector(':scope > rect.db-time-brush')||document.createElementNS('http://www.w3.org/2000/svg','rect');rect.setAttribute('class','db-time-brush');rect.setAttribute('aria-hidden','true');rect.setAttribute('x',String(Math.min(a,b)));rect.setAttribute('y',String(view.y));rect.setAttribute('width',String(Math.abs(b-a)));rect.setAttribute('height',String(view.height));if(!rect.isConnected)svg.append(rect);}
}

function wireCrossfilter(chartEl, meta, entry) {
  const refreshSelection=()=>{
    const active=filters.find(filter=>filter.source==='crossfilter'&&filter.sourceTile===meta.id&&filter.field===entry.crossfilterField);
    const mode=meta.tileOptions?.crossfilterMode||'filter';
    const mappings=meta.tileOptions?.crossfilterFieldMappings||{};
    const incoming=mode==='highlight'?filters.filter(filter=>filter.source==='crossfilter'&&filter.sourceTile!==meta.id&&(mappings[filter.field]??(filter.field===entry.crossfilterField?entry.crossfilterField:null))===entry.crossfilterField):[];
    const marks=new Set([...chartEl.querySelectorAll('[data-crossfilter-values],a')].map(mark=>mark.closest('a')||mark));
    for(const mark of marks){
      const values=crossfilterValuesFromTarget(mark);
      if(!values?.length)continue;
      const selected=(!active||values.some(value=>active.values.some(item=>Object.is(item,value))))&&incoming.every(filter=>values.some(value=>filter.values.some(item=>Object.is(item,value))));
      if(active||incoming.length)mark.setAttribute('data-crossfilter-selected',String(selected));
      else mark.removeAttribute('data-crossfilter-selected');
      mark.setAttribute('aria-description',`Activate to filter other charts. This chart will ${mode==='filter'?'filter rows':mode==='highlight'?'highlight matching marks':'ignore incoming selections'}. Hold Control or Command while selecting to add or remove values.`);
    }
  };
  chartEl.onclick=(event)=>{
    if (!entry.crossfilterField) return;
    const values=crossfilterValuesFromTarget(event.target);
    if (!values?.length) return;
    event.preventDefault();
    const current=filters.find(filter=>filter.source==='crossfilter'&&filter.sourceTile===meta.id&&filter.field===entry.crossfilterField);
    const sameSource=!!current;
    let nextValues=values;
    if((event.ctrlKey||event.metaKey)&&sameSource){
      const selected=new Map(current.values.map(value=>[JSON.stringify([typeof value,value]),value]));
      const keys=values.map(value=>JSON.stringify([typeof value,value]));
      if(keys.every(key=>selected.has(key)))for(const key of keys)selected.delete(key);
      else for(const [index,key] of keys.entries())selected.set(key,values[index]);
      nextValues=[...selected.values()];
    }else if(sameSource&&values.length===current.values.length&&values.every(value=>current.values.some(item=>Object.is(item,value)))){
      nextValues=[];
    }
    const next=filters.filter(filter=>filter!==current);
    if (nextValues.length) next.push({id:current?.id||`cross-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,8)}`,field:entry.crossfilterField,op:'is',values:nextValues,source:'crossfilter',sourceTile:meta.id});
    for(const tile of tileMeta.values()){
      tile.drillValues=null;
      const tileEl=gridEl.querySelector(`.grid-stack-item[gs-id="${CSS.escape(tile.id)}"]`);
      tileEl?.querySelector('.chart-drillthrough')?.remove();
      syncDrillthroughAction(tileEl?.querySelector('.tile-chart'),tile,[]);
    }
      const action=meta.tileOptions?.clickAction||'filter-and-inspect';
      const destination=meta.tileOptions?.clickDestinationPageId;
      if(destination&&pages.some(page=>page.id===destination)){
        meta.drillValues=null;setFilters(next);switchDashboardPage(destination);return;
      }
      meta.drillValues=action==='filter-only'?null:values;
      if(action==='inspect-only'){
        for(const tile of tileMeta.values()){
          tile.drillValues=null;
          gridEl.querySelector(`.grid-stack-item[gs-id="${CSS.escape(tile.id)}"] .chart-drillthrough`)?.remove();
        }
        meta.drillValues=values;
        renderDrillRows(chartEl,meta,entry.crossfilterField,values);
        return;
      }
    setFilters(next);
  };
  wireTimeBrush(chartEl,meta,entry);
  refreshSelection();
  if(meta.drillValues?.length)renderDrillRows(chartEl,meta,entry.crossfilterField,meta.drillValues);
}

function renderDrillRows(chartEl,meta,field,values){
  chartEl.querySelector('.chart-drillthrough')?.remove();
  if(!Array.isArray(meta.filterRows)||!field)return;
  const base=applyFilters(meta.filterRows,filtersForTile(meta),{sourceTile:meta.id,pageId:meta.pageId}).rows;
  const rows=base.filter(row=>values.some(value=>Object.is(row[field],value)));
  if(!rows.length){syncDrillthroughAction(chartEl,meta,[]);return;}
  const columns=[...new Set(rows.flatMap(row=>Object.keys(row)))].map(key=>({key}));
  const valueText=values.map(value=>value===null?'Blank':String(value)).join(', ');
  const countText=`${rows.length} ${rows.length===1?'row':'rows'}`;
  const summaryLabel=`Inspect selected records · ${meta.title} · ${field} is ${valueText} · ${countText}`;
  const details=chartData(rows,columns,`${meta.title} — selected records`,{summaryLabel});
  details.classList.add('chart-drillthrough');
  details.open=false;
  chartEl.append(details);
  syncDrillthroughAction(chartEl,meta,rows);
}

function syncDrillthroughAction(chartEl,meta,rows){
  const button=chartEl?.closest('.tile')?.querySelector('.tile-inspect-selected');
  if(!button)return;
  button.hidden=!rows.length;
  // Keep the toolbar compact: the count is the visible label, the full
  // description lives in title/aria-label so long selections never squeeze
  // the tile title or Data button (UI pass 2026-10-09).
  const full=`Inspect ${rows.length} selected ${rows.length===1?'record':'records'}`;
  button.textContent=`Inspect ${rows.length}`;
  button.title=full;
  button.setAttribute('aria-label',full);
}

function renderTile(el) {
  if (!el.isConnected) return;
  const node = el.gridstackNode;
  if (!node) return;
  const meta = tileMeta.get(node.id);
  if (!meta) return;
  const entry = TILE_TYPES[meta.type];
  const chartEl = el.querySelector(".tile-chart");
  if (!entry || !chartEl) return;
  reportDropped(meta.id, 0);
  clearTileFilterFeedback(chartEl);
  syncDrillthroughAction(chartEl,meta,[]);

  if (entry.noData) {
    entry.render(chartEl,{data:[],options:{title:meta.title,source:meta.source,tileOptions:meta.tileOptions,sizing:tileSizing(meta)}});
    return;
  }

  if (isQueryRef(meta.dataset)) {
    renderQueryTile(el, meta, entry, chartEl);
    return;
  }

  let data;
  try { data = resolveTileData(meta, entry); } catch (err) { paintUnavailable(chartEl,"Data precision error",err.message); return; }
  if (!data) {
    if (meta.dataset == null) {
      // Following the dashboard default, but it is missing or can't be
      // mapped to this chart type: say so on the tile instead of silently
      // reverting to sample data. The tile keeps following the dashboard.
      chartEl.innerHTML = "";
      const box = document.createElement("div");
      box.className = "tile-error";
      const head = document.createElement("div");
      head.className = "tile-error-title";
      head.textContent = "Dashboard data unavailable";
      const msg = document.createElement("div");
      msg.className = "tile-error-msg";
      msg.textContent =
        `Couldn't use "${dashboardDefaultName()}" for this chart type. ` +
        "Pick data for this tile, or choose a different dashboard dataset.";
      box.append(head, msg);
      chartEl.appendChild(box);
      return;
    }
    paintUnavailable(chartEl, 'Data unavailable', 'The saved reference ' + meta.dataset + ' is missing. Choose Data to repair the binding.');
    return;
  }
  reportDropped(meta.id, droppedCount(data));
  meta.filterRows = data;
  refreshTileDataLabel(meta);
  const prepared=prepareTileRows(meta,data);
  meta.renderRows=prepared.rows;
  showTileFilterFeedback(chartEl,meta,entry,data);
  if (prepared.empty) { paintFilteredEmpty(chartEl); return; }
  entry.render(chartEl, {
    data: prepared.rows,
    options: { title: meta.title, source: meta.source, tileOptions: meta.tileOptions, sizing: tileSizing(meta), hideTitle: hasTileToolbars(), crossfilterField: entry.crossfilterField }
  });
  wireCrossfilter(chartEl,meta,entry);
}

// Query tiles resolve asynchronously: the DuckDB module (and its .wasm) loads
// lazily on first use. Cached results render synchronously; otherwise the tile
// shows a brief loading state while the query runs.
async function renderQueryTile(el, meta, entry, chartEl) {
  const qid = queryId(meta.dataset);
  const q = getQuery(qid);
  const capturedRevision = datasetVersion();
  const renderToken = meta.renderToken = (meta.renderToken || 0) + 1;
  const capturedDataset = meta.dataset; // stale-render guard (see below)
  const capturedParameters = structuredClone(parameters);
  const options = () => ({
    title: meta.title,
    source: meta.source,
    tileOptions: meta.tileOptions, sizing: tileSizing(meta), hideTitle: hasTileToolbars(), crossfilterField: entry.crossfilterField,
    preBinnedHistogram:q?.chain?.steps?.at(-1)?.op==='histogram'
  });
  const paintRows = rows => {
    reportDropped(meta.id, droppedCount(rows));
    meta.filterRows = rows;
    refreshTileDataLabel(meta);
    const prepared=prepareTileRows(meta,rows);
    meta.renderRows=prepared.rows;
    showTileFilterFeedback(chartEl,meta,entry,rows);
    if (prepared.empty) { paintFilteredEmpty(chartEl); return; }
    entry.render(chartEl,{data:prepared.rows,options:options()});
    wireCrossfilter(chartEl,meta,entry);
  };

  if (!q) {
    paintUnavailable(chartEl, 'Saved query unavailable', 'Reference ' + meta.dataset + ' was retained. Choose Data to repair it.');
    return;
  }

  if (!q.trusted) {
    meta.filterRows = [];
    meta.renderRows = [];
    paintQueryReview(chartEl, q, button => openInspector(meta, 'review', button), meta.id);
    return;
  }

  try {
  const { getCachedRows, runTileQuery } = await import("./data/duckdb.js");
  if (!el.isConnected || tileMeta.get(meta.id) !== meta || meta.renderToken !== renderToken || meta.dataset !== capturedDataset) return;
  const cached = getCachedRows(qid, q, entry, capturedParameters);
  if (cached) {
    paintRows(cached);
    if (meta.sizing === "auto") requestAnimationFrame(() => { if (meta.sizing === "auto") fitTileRows(el); });
    return;
  }

  chartEl.innerHTML = "";
  const loading = document.createElement("div");
  loading.className = "tile-loading";
  loading.textContent = "Running query…";
  chartEl.appendChild(loading);

    const rows = await runTileQuery(qid, q, entry, capturedParameters);
    // The tile may have been removed, re-bound, or re-rendered while the
    // query was in flight — never paint a stale result.
    if (!el.isConnected || tileMeta.get(meta.id) !== meta || meta.renderToken !== renderToken || datasetVersion() !== capturedRevision || meta.dataset !== capturedDataset) return;
    paintRows(rows);
  } catch (err) {
    if (!el.isConnected || tileMeta.get(meta.id) !== meta || meta.renderToken !== renderToken || datasetVersion() !== capturedRevision || meta.dataset !== capturedDataset) return;
    paintUnavailable(chartEl, 'Query unavailable', (err?.message || String(err)) + ' Choose Data to repair or rerun this query.');
  }

  // Painted above (stale renders returned early): frame the tile, unless
  // the user sized it manually.
  if (meta.sizing === "auto") requestAnimationFrame(() => { if (meta.sizing === "auto") fitTileRows(el); });
}

subscribeDatasetChanges(() => refreshQueryTiles());

// Re-render every query tile (used after uploads/imports change the tables).
function refreshQueryTiles() {
  gridEl.querySelectorAll(".grid-stack-item").forEach((el) => {
    const node = el.gridstackNode;
    const meta = node && tileMeta.get(node.id);
    if (meta && isQueryRef(meta.dataset)) renderTile(el);
  });
}

function renderTileById(id) {
  const el = gridEl.querySelector(`[gs-id="${id}"]`);
  if (el) {
    tileContentChanged(el, tileMeta.get(id));
    renderTile(el);
    fitTileNow(el);
  }
}

// Lets this tile's next fit through above Standard text size, where redraws
// never resize tiles. A SQL tile uses it when its results land. Hand-sized
// tiles and the viewer get no fit, so marking them would leave it for a redraw.
function tileContentChanged(el, meta) {
  if (meta?.sizing === "auto" && !isViewer()) allowTileFit(el);
}

// Fitting writes rows into the layout, which the viewer never does.
function fitTileRows(el) {
  if (!isViewer()) fitTileToContent(grid, el);
}

// Size a tile's rows to frame its rendered content — unless the user sized
// it manually (resizestop), which is never overridden. Safe to call any
// time: no-ops when the tile is gone or already fits. Query tiles paint
// asynchronously, so they fit themselves when their query resolves.
function fitTileNow(el) {
  const node = el.gridstackNode;
  const meta = node && tileMeta.get(node.id);
  if (!meta || meta.sizing !== "auto" || isQueryRef(meta.dataset)) return;
  requestAnimationFrame(() => { if (meta.sizing === "auto") fitTileRows(el); });
}

// ── Layout serialization ─────────────────────────────────────────────────
function serializeLayout() {
  const liveNodes = new Map(grid.getGridItems().map(el => [el.gridstackNode?.id, el.gridstackNode]));
  const activeTiles = grid.save(false).map((n) => {
    const meta = tileMeta.get(n.id) || {};
    const node = liveNodes.get(n.id);
    return { id:n.id, type:meta.type, title:meta.title, source:meta.source, dataset:meta.dataset,
      binding:TILE_TYPES[meta.type]?.noData?{mode:'none'}:meta.dataset==null?{mode:'dashboard'}:{mode:'explicit',ref:meta.dataset},
      sizing:meta.sizing, tileOptions:meta.tileOptions, drillValues:meta.drillValues ?? null,
      pageId:currentPageId, x:n.x,y:n.y,w:n.w ?? node?.w ?? 1,h:n.h ?? node?.h ?? 1 };
  });
  const tiles = pages.flatMap(page => page.id === currentPageId ? activeTiles : pageTileCache.get(page.id) || []);
  return {
    app: "dashboard-builder",
    version: 5,
    rowHeight: ROW_HEIGHT,
    savedAt: new Date().toISOString(),
    ...(dashboardMeta ? { meta: { ...dashboardMeta } } : {}),
    defaultDataset: dashboardDefault,
    filters,
    // F2 guarantee: never emit a binding to a filter that is not emitted.
    // Silent backstop for every persistence path (autosave, desktop Save,
    // Export JSON, share backup); the point of loss does the telling.
    parameters: detachMissingFilterBindings(parameters, filters).parameters,
    savedViews,
    pages,
    currentPageId,
    theme: getThemeId(),
    tiles
  };
}

let bulkLoading = false; // suppresses autosave while a layout is being loaded

// Load-side recovery (F3): a layout that fails validation ONLY because a
// parameter is bound to a missing filter (as v0.1.0 could save) is read with
// the dead binding detached. Any other failure throws the original error,
// exactly as validateLayout would.
function readLayout(data) {
  try { return { data: validateLayout(data), detached: [] }; }
  catch (err) {
    if (!isMissingFilterBindingError(err) || data === null || typeof data !== 'object' || Array.isArray(data)) throw err;
    const { parameters: healed, detached } = detachMissingFilterBindings(data.parameters, data.filters);
    if (!detached.length) throw err;
    let valid;
    try { valid = validateLayout({ ...data, parameters: healed }); }
    catch { throw err; }
    return { data: valid, detached };
  }
}

// Returns the names of parameters whose dead bindings were detached on read.
function loadLayout(data, { fit = false } = {}) {
  const read = readLayout(data);
  data = read.data;
  bulkLoading = true;
  try {
    grid.removeAll();
    tileMeta.clear();
    pages = data.pages || [{id:'page-1',name:'Page 1'}];
    currentPageId = data.currentPageId || pages[0].id;
    pageTileCache = new Map(pages.map(page => [page.id, data.tiles.filter(tile => tile.pageId === page.id)]));
    dashboardDefault = validateDashboardDefault(data.defaultDataset);
    filters = data.filters || [];
    syncFilterCount();
    parameters = data.parameters || [];
    savedViews = data.savedViews || [];
    dashboardMeta = data.meta ? { ...data.meta } : undefined;
    dashboardShareNote = undefined;
    dashboardAttribution = true;
    refreshSavedViews();
    refreshDashboardButton();
    if (data.theme) {
      setTheme(data.theme);
      refreshThemeButton();
    }
    renderPageTabs();
    for (const t of pageTileCache.get(currentPageId) || []) {
      addTile(t.type, { ...t, fit });
    }
  } finally {
    bulkLoading = false;
  }
  return read.detached;
}

function renderPageTabs() {
  syncViewerTitle();
  const nav=document.getElementById('page-tabs'); if(!nav)return;
  nav.replaceChildren(); nav.setAttribute('role','tablist');
  for(const page of pages){
    const tab=document.createElement('button');tab.type='button';tab.setAttribute('role','tab');tab.textContent=page.name;
    tab.setAttribute('aria-selected',String(page.id===currentPageId));tab.classList.toggle('active',page.id===currentPageId);
    tab.addEventListener('click',()=>switchDashboardPage(page.id));nav.append(tab);
  }
  const add=document.createElement('button');add.type='button';add.id='btn-add-page';add.textContent='+';add.title='Add dashboard page';add.setAttribute('aria-label','Add dashboard page');
  add.addEventListener('click',()=>openPageNameField(add));nav.append(add);
}
// Naming a page happens in the tab strip: Enter adds it, Escape puts + back.
function openPageNameField(add) {
  const field=document.createElement('input');field.type='text';field.id='page-name-field';field.placeholder='Page name';field.autocomplete='off';
  field.setAttribute('aria-label','New page name');
  const cancel=focusAdd=>{if(!field.isConnected)return;field.replaceWith(add);if(focusAdd)add.focus();};
  field.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    if(event.key==='Escape'){event.preventDefault();cancel(true);return;}
    if(event.key!=='Enter')return;
    event.preventDefault();
    const name=field.value.trim();
    if(!name){cancel(true);return;}
    if(name.length>80){field.setAttribute('aria-invalid','true');setStatus('Page names are limited to 80 characters.');return;}
    const page={id:`page-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,6)}`,name};pages=[...pages,page];pageTileCache.set(page.id,[]);switchDashboardPage(page.id);scheduleAutosave();
    document.querySelector('#page-tabs [aria-selected="true"]')?.focus();
  });
  field.addEventListener('input',()=>field.removeAttribute('aria-invalid'));
  field.addEventListener('blur',()=>{if(!field.value.trim())cancel(false);});
  add.replaceWith(field);field.focus();
}
function switchDashboardPage(pageId) {
  if(pageId===currentPageId||!pages.some(page=>page.id===pageId))return;
  const activeTiles=grid.save(false).map(n=>{const meta=tileMeta.get(n.id)||{};return {id:n.id,type:meta.type,title:meta.title,source:meta.source,dataset:meta.dataset,
    binding:TILE_TYPES[meta.type]?.noData?{mode:'none'}:meta.dataset==null?{mode:'dashboard'}:{mode:'explicit',ref:meta.dataset},sizing:meta.sizing,tileOptions:meta.tileOptions,pageId:currentPageId,x:n.x,y:n.y,w:n.w,h:n.h};});
  pageTileCache.set(currentPageId,activeTiles);bulkLoading=true;
  try{grid.removeAll();tileMeta.clear();currentPageId=pageId;for(const tile of pageTileCache.get(pageId)||[])addTile(tile.type,{...tile,pageId});renderPageTabs();}
  finally{bulkLoading=false;}
  renderAllTiles();scheduleAutosave();
}

// Apply a template: like loadLayout, but the template's explicit sample
// datasets are kept as-is (no 2b-era migration) and the dashboard-wide
// default is left untouched — a template should look like its preview.
function applyTemplate(tpl) {
  try {
    const candidate = validateLayout({ app: 'dashboard-builder', version: tpl.rowHeight ? 3 : 1, rowHeight: tpl.rowHeight, theme: tpl.theme || getThemeId(), defaultDataset: dashboardDefault, filters: [], parameters: [], tiles: tpl.tiles });
    replaceLayout(candidate);
    scheduleAutosave(); setStatus('Applied template “' + tpl.name + '”.');
  } catch (err) { setStatus('Template failed: ' + err.message); }
}
function replaceLayout(candidate, { fit = false } = {}) {
  const previous = serializeLayout();
  // Construct controls/charts detached before changing the current grid.
  for (const t of candidate.tiles) {
    const host = document.createElement('div');
    buildTileContent(t.type,t);
    buildChartSettings(t, { guidance: () => document.createElement("div") });
    const entry = TILE_TYPES[t.type];
    const ds = t.dataset?.startsWith('upload:') ? candidate.datasets[uploadId(t.dataset)] || getDataset(uploadId(t.dataset)) : null;
    const rows = ds?.rows || DATASETS[t.dataset];
    if (rows) entry.render(host,{ data: rows, options: t });
  }
  try { loadLayout(candidate, { fit }); }
  catch (err) { loadLayout(previous); throw err; }
}

// ── Persistence: autosave + explicit save ────────────────────────────────
let saveTimer = null;
let protectUnreadableSave = false;
function scheduleAutosave() {
  if (bulkLoading || protectUnreadableSave) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(serializeLayout()));
      if (!protectArrangementAnnouncement) setSavedStatus();
      bindingNotice = '';
    } catch {
      setPersistenceWarning("Autosave failed: storage unavailable");
    }
  }, 400);
}

function saveNow() {
  if (protectUnreadableSave) { setPersistenceWarning("Save blocked to protect the unreadable dashboard."); return; }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serializeLayout()));
    setSavedStatus();
  } catch {
    setPersistenceWarning("Save failed: storage unavailable");
  }
}

// ── Grid events ──────────────────────────────────────────────────────────
// Coalesce pointer redraws to one frame. Rendering never runs in GridStack's
// synchronous start/stop cleanup stack and never replaces handles.
const pendingResize = new Map();
let resizeFrame = 0;
function scheduleResize(el) {
  pendingResize.set(el, true);
  if (resizeFrame) return;
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = 0;
    for (const tile of pendingResize.keys()) {
      if (!tile.isConnected) continue;
      const meta = tileMeta.get(tile.gridstackNode?.id);
      try { resizeTileChart(tile.querySelector('.tile-chart'), { sizing: tileSizing(meta), hideTitle: hasTileToolbars() });if(meta)wireCrossfilter(tile.querySelector('.tile-chart'),meta,TILE_TYPES[meta.type]); }
      catch (err) { setStatus('Resize render failed: ' + err.message); }
    }
    pendingResize.clear();
  });
}
grid.on('resizestart', (_event, el) => {
  const meta = tileMeta.get(el.gridstackNode?.id);
  if (meta) meta.sizing = 'manual';
});
grid.on("dragstart", () => {
  if (arrangementSession) finishArrangement({ focus: false, announce: false });
});
grid.on('resize', (_event, el) => scheduleResize(el));
grid.on('resizestop', (_event, el) => { scheduleResize(el); scheduleAutosave(); });
let viewportFrame = 0;
let leftViewer = false;
window.addEventListener('resize', () => {
  cancelAnimationFrame(viewportFrame);
  viewportFrame = requestAnimationFrame(() => {
    // Coming back from the viewer redraws the charts but keeps their saved rows.
    const fit = !leftViewer;
    leftViewer = false;
    gridEl.querySelectorAll('.grid-stack-item').forEach(el => { scheduleResize(el); if (fit) fitTileNow(el); });
  });
});
grid.on("change", () => scheduleAutosave());
grid.on("removed", (_event, items) => {
  for (const n of items) { tileMeta.delete(n.id); reportDropped(n.id, 0); }
  const removed=new Set(items.map(item=>item.id));
  let filtersChanged=false;
  const next=filters.flatMap(filter=>{
    if (filter.source==='crossfilter') {
      if (removed.has(filter.sourceTile)) { filtersChanged=true; return []; }
      return [filter];
    }
    if (!filter.targets) return [filter];
    const targets=filter.targets.filter(target=>!removed.has(target.tileId));
    if (targets.length===filter.targets.length) return [filter];
    filtersChanged=true;
    return targets.length ? [{...filter,targets}] : [];
  });
  if (!bulkLoading && filtersChanged) {
    setFilters(next);
    // F1: a parameter bound to a pruned filter is detached at the point of loss.
    const { parameters: kept, detached } = detachMissingFilterBindings(parameters, filters);
    if (detached.length) {
      setParameters(kept);
      announceBindingNotice(detachedBindingsNotice(detached));
    }
  }
  else scheduleAutosave();
});

// ── Palette: drag onto the grid (GridStack drag-in) or click to add ──────
const paletteEl = document.getElementById("palette-items");
const paletteItems = [];
let paletteModal = null;
let paletteFocusRelease = null;
function closePaletteModal() {
  if (!paletteModal) return;
  const modal = paletteModal;
  paletteModal = null;
  paletteEl.remove();
  document.getElementById('palette').append(paletteEl);
  modal.remove();
  paletteFocusRelease?.(); paletteFocusRelease = null;
}
function openPaletteModal(trigger) {
  if (paletteModal) return;
  const modal = document.createElement('div');
  modal.className = 'palette-modal-backdrop';
  modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-label', 'Choose a chart');
  const panel = document.createElement('section'); panel.className = 'palette-modal-panel';
  const heading = document.createElement('h2'); heading.textContent = 'Charts';
  const close = document.createElement('button'); close.type = 'button'; close.textContent = 'Close'; close.setAttribute('aria-label', 'Close chart palette');
  close.addEventListener('click', closePaletteModal);
  panel.append(heading, close, paletteEl); modal.append(panel);
  modal.addEventListener('pointerdown', event => { if (event.target === modal) closePaletteModal(); });
  modal.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); closePaletteModal(); } }, true);
  document.body.append(modal); paletteModal = modal;
  paletteFocusRelease = focusDialog(panel, trigger);
  paletteItems[0]?.focus();
}
function openPaletteForAdd(trigger) {
  if (paletteClosed) setPaletteClosed(false);
  if (document.body.classList.contains('palette-collapsed')) openPaletteModal(trigger);
  else paletteItems[0]?.focus();
}
for (const [type, entry] of Object.entries(TILE_TYPES)) {
  const item = document.createElement("button");
  item.type = "button";
  item.className = "palette-item";
  item.dataset.tileType = type;

  const label = document.createElement("div");
  label.className = "palette-item-label";
  label.textContent = entry.label;

  const desc = document.createElement("div");
  desc.className = "palette-item-desc";
  desc.textContent = entry.description;

  item.append(label, desc);
  item.addEventListener("click", () => {
    const widget = addTile(type, { fit: true });
    scheduleAutosave();
    if (widget) requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!widget.isConnected) return;
      widget.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
      const title = widget.querySelector(".tile-title:not([hidden])");
      if (title) title.focus({ preventScroll: true });
      else { widget.tabIndex = -1; widget.focus({ preventScroll: true }); }
    }));
    if (paletteModal) closePaletteModal();
  });
  paletteEl.appendChild(item);
  paletteItems.push(item);
}

document.getElementById('btn-add-chart').addEventListener('click', event => openPaletteForAdd(event.currentTarget));
// The empty page's own button opens the chart chooser at every width.
document.getElementById('btn-grid-add-chart').addEventListener('click', event => openPaletteModal(event.currentTarget));
const guidanceCard = document.getElementById('palette-guidance');
const btnShowGuidance = document.getElementById('btn-show-guidance');
// One control restores every card, so it shows while any of them is dismissed.
function syncShowGuidance() { btnShowGuidance.hidden = !guidanceCard.hidden && !anyGuidanceDismissed(); }
onGuidanceChange(syncShowGuidance);
function setGuidanceDismissed(dismissed) {
  guidanceCard.hidden = dismissed;
  syncShowGuidance();
  try { if (dismissed) localStorage.setItem(GUIDANCE_DISMISSED_KEY, '1'); else localStorage.removeItem(GUIDANCE_DISMISSED_KEY); } catch { /* page session only */ }
}
try { setGuidanceDismissed(localStorage.getItem(GUIDANCE_DISMISSED_KEY) === '1'); } catch { setGuidanceDismissed(false); }
document.getElementById('btn-hide-guidance').addEventListener('click', () => setGuidanceDismissed(true));
btnShowGuidance.addEventListener('click', () => { setGuidanceDismissed(false); restoreGuidance(); document.getElementById('palette-guidance-title').focus(); });

const headerActions = document.querySelector('.header-actions');
const moreMenu = document.querySelector('.header-more-menu');
const moreDetails = document.querySelector('.header-more');
const moreSummary = moreDetails.querySelector('summary');
// Any action closes the menu, before its own handler runs. What it opens is
// then anchored to, and hands focus back to, the menu's button (menuTrigger).
moreMenu.addEventListener('click', event => {
  if (!event.target.closest('button')) return;
  moreDetails.open = false;
  moreSummary.focus({ preventScroll: true });
}, true);
document.addEventListener('pointerdown', event => { if (moreDetails.open && !moreDetails.contains(event.target)) moreDetails.open = false; }, true);
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !moreDetails.open) return;
  event.preventDefault(); event.stopPropagation();
  moreDetails.open = false; moreSummary.focus();
}, true);
const menuTrigger = button => moreMenu.contains(button) ? moreSummary : button;
const responsiveActions = document.createElement('div'); responsiveActions.className = 'header-responsive-actions';
moreMenu.prepend(responsiveActions);
const responsiveIds = ['btn-data', 'btn-filters', 'btn-present', 'btn-saved-views'];
const responsiveOrigins = responsiveIds.map(id => {
  const button = document.getElementById(id);
  const marker = document.createComment(`origin:${id}`);
  button.before(marker);
  return { button, marker };
});
function fitHeaderActions() {
  for (const { button, marker } of responsiveOrigins) if (button.parentElement === responsiveActions) marker.replaceWith(button);
  if (isViewer()) return; // its few actions wrap instead
  const overflows = () => {
    const gap = parseFloat(getComputedStyle(headerActions).columnGap) || 0;
    const children = [...headerActions.children].filter(child => child !== document.getElementById('file-import'));
    const required = children.reduce((sum, child) => sum + child.getBoundingClientRect().width, 0) + gap * Math.max(0, children.length - 1);
    return required > headerActions.clientWidth + 1;
  };
  if (overflows()) {
    for (const { button, marker } of responsiveOrigins) {
      if (!overflows()) break;
      if (!marker.parentNode) button.before(marker);
      responsiveActions.append(button);
    }
  }
}
new ResizeObserver(fitHeaderActions).observe(document.getElementById('app-header'));
window.addEventListener('resize', () => { fitHeaderActions(); requestAnimationFrame(fitHeaderActions); });
new ResizeObserver(fitHeaderActions).observe(headerActions);
fitHeaderActions();

const savedViewPicker = document.getElementById('saved-view-picker');
const savedViewsTrigger = document.getElementById('btn-saved-views');
const savedViewControls = document.getElementById('saved-view-controls');
let savedViewsPopover = null;
let savedViewsAnchorStop = null;
let savedViewsFocusRelease = null;
function closeSavedViews() {
  if (!savedViewsPopover) return;
  savedViewsAnchorStop?.(); savedViewsAnchorStop = null;
  savedViewsFocusRelease?.(); savedViewsFocusRelease = null;
  savedViewControls.hidden = true;
  document.body.append(savedViewControls);
  savedViewsPopover.remove(); savedViewsPopover = null;
  savedViewsTrigger.setAttribute('aria-expanded', 'false');
}
function openSavedViews() {
  if (savedViewsPopover) { closeSavedViews(); return; }
  const popover = document.createElement('section'); popover.className = 'saved-views-popover';
  const heading = document.createElement('h2'); heading.textContent = 'Saved views';
  const explanation = document.createElement('p'); explanation.textContent = 'Save the current filters, parameters, and theme to return to later.';
  popover.append(heading, explanation);
  savedViewControls.hidden = false; popover.append(savedViewControls);
  popover.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); closeSavedViews(); } }, true);
  document.body.append(popover); savedViewsPopover = popover;
  savedViewsAnchorStop = anchorPopover(popover, menuTrigger(savedViewsTrigger));
  savedViewsFocusRelease = focusDialog(popover, menuTrigger(savedViewsTrigger));
  savedViewsTrigger.setAttribute('aria-expanded', 'true');
  savedViewPicker.focus();
}
savedViewsTrigger.addEventListener('click', openSavedViews);
document.addEventListener('pointerdown', event => { if (savedViewsPopover && !savedViewsPopover.contains(event.target) && !savedViewsTrigger.contains(event.target)) closeSavedViews(); });
savedViewPicker.addEventListener('change', () => { document.getElementById('btn-apply-view').disabled = !savedViewPicker.value; });

// Associate each palette item with its default widget size so drops land
// at a sensible size. helper:'clone' keeps the palette item in place.
GridStack.setupDragIn(
  ".palette-item",
  { helper: "clone", appendTo: "body" },
  paletteItems.map((el) => {
    const s = TILE_TYPES[el.dataset.tileType].defaultSize;
    return { w: s.w, h: s.h };
  })
);

grid.on("dropped", (_event, _prevNode, newNode) => {
  // GridStack created a raw widget from the dragged palette clone.
  // Swap it for a fully-wired tile of the same type at the drop position.
  const el = newNode.el;
  // The dropped node is a clone of the palette item, which carries
  // data-tile-type on its root (querySelector only matches descendants,
  // so check the root first).
  const src = el.querySelector("[data-tile-type]");
  const type = el.dataset.tileType || (src && src.dataset.tileType);
  const { x, y } = newNode;
  grid.removeWidget(el, true, false);
  if (type && TILE_TYPES[type]) {
    addTile(type, { x, y, fit: true });
    scheduleAutosave();
  }
});

// ── Header actions ───────────────────────────────────────────────────────
const btnData = document.getElementById("btn-data");
const btnFilters = document.getElementById("btn-filters");
const btnTemplates = document.getElementById("btn-templates");
const btnTheme = document.getElementById("btn-theme");
function refreshSavedViews() {
  if (!savedViewPicker) return;
  const selected = savedViewPicker.value;
  savedViewPicker.replaceChildren(new Option('Current view', ''));
  for (const view of savedViews) savedViewPicker.append(new Option(view.brokenParameters?.length ? `${view.name} — Missing parameter: ${view.brokenParameters.join(', ')}` : view.name, view.id));
  if (savedViews.some(view => view.id === selected)) savedViewPicker.value = selected;
  document.getElementById('btn-apply-view').disabled = !savedViewPicker.value;
}
document.getElementById('btn-save-view')?.addEventListener('click', async () => {
  const name = window.prompt('Name this saved view:')?.trim();
  if (!name) return;
  if (name.length > 80) { setStatus('Saved view names are limited to 80 characters.'); return; }
  const existing = savedViews.find(view => view.name.toLocaleLowerCase() === name.toLocaleLowerCase());
  if (existing && !(await confirmDialog(`Replace saved view “${existing.name}”?`))) return;
  const view = { id: existing?.id || `view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,7)}`, name,
    theme: getThemeId(), currentPageId, filters: structuredClone(filters), parameters: structuredClone(parameters.map(({bindings,...parameter})=>parameter)) };
  savedViews = [...savedViews.filter(item => item.id !== view.id), view];
  refreshSavedViews(); savedViewPicker.value = view.id; document.getElementById('btn-apply-view').disabled = false; scheduleAutosave();
  setStatus(`Saved view “${name}”.`);
});
document.getElementById('btn-apply-view')?.addEventListener('click', () => {
  const view = savedViews.find(item => item.id === savedViewPicker?.value);
  if (!view) { setStatus('Choose a saved view first.'); return; }
  switchDashboardPage(view.currentPageId);
  filters = validateFilters(structuredClone(view.filters));
  syncFilterCount();
  const dashboardParameters=new Map(parameters.map(parameter=>[parameter.name,parameter]));
  // F1 (saved views): the view's filter snapshot may lack a filter a
  // dashboard parameter is bound to; that binding detaches here.
  const viewBindings = detachMissingFilterBindings((view.parameters||[]).map(parameter=>{
    const definition=dashboardParameters.get(parameter.name);
    return definition?{...definition,value:structuredClone(parameter.value)}:parameter;
  }), filters);
  parameters = validateParameters(viewBindings.parameters);
  setTheme(view.theme); refreshThemeButton();
  renderAllTiles(); refreshQueryTiles(); scheduleAutosave();
  const appliedView = `Applied saved view “${view.name}”.` + (view.brokenParameters?.length ? ` Detached parameter bindings: ${view.brokenParameters.join(', ')}.` : '');
  if (viewBindings.detached.length) announceBindingNotice(detachedBindingsNotice(viewBindings.detached), appliedView);
  else setStatus(appliedView);
});
function dashboardFilterTiles() {
  const pageNames=new Map(pages.map(page=>[page.id,page.name]));
  return serializeLayout().tiles.flatMap(tile => {
    const meta=tileMeta.get(tile.id)||tile;
    const entry=TILE_TYPES[meta.type];
    if (!entry || entry.noData) return [];
    let rows=meta.filterRows;
    if (!rows) {
      try { rows=resolveTileData(meta,entry); } catch { rows=null; }
    }
    if (!Array.isArray(rows) || !rows.length) return [];
    const fields=[...new Set(rows.flatMap(row=>Object.keys(row)))].map(field=>{
      const type=filterFieldType(rows,field);
      const values=rows.map(row=>row[field]).filter(value=>value!==null&&value!=='');
      return {field,type,checkable:true,valueTypes:[...new Set(values.map(value=>typeof value))],numericCompatible:values.every(value=>typeof value==='number'&&Number.isFinite(value)||typeof value==='string'&&value.trim()!==''&&Number.isFinite(Number(value))),dateCompatible:values.every(value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)),...(type==='category' ? distinctValues(rows,field) : {})};
    });
    return [{id:meta.id,title:meta.title,pageId:meta.pageId,pageName:pageNames.get(meta.pageId),fields}];
  });
}
function syncFilterCount() {
  const label = filters.length ? `Filters · ${filters.length}` : 'Edit filters';
  if (btnFilters.textContent === label) return;
  btnFilters.textContent = label;
  fitHeaderActions(); // the button's width changed
}
function setFilters(next) {
  filters=validateFilters(next);
  syncFilterCount();
  renderAllTiles();
  scheduleAutosave();
}
function setParameters(next) {
  parameters=validateParameters(next);
  syncPresentParameters();
  refreshQueryTiles();
  scheduleAutosave();
}
function openFilters(e,anchor) {
    e.stopPropagation();
    toggleFiltersPopover({
      anchor,
      filters,
      parameters,
      defaultDataset:dashboardDefault,
      tiles:dashboardFilterTiles(),
      pages,
      queries:listQueries(),
      savedViews,
      tileTitle:id=>tileMeta.get(id)?.title || id,
      onFiltersChange:setFilters,
      onParametersChange:setParameters,
      onDetachParameterConsumers:(name,kind,consumers)=>{
        let ok=true;
        for(const consumer of consumers){
          if(kind==='savedView'){
            savedViews=savedViews.map(view=>view.id!==consumer.id?view:{...view,parameters:view.parameters.filter(item=>item.name!==name),brokenParameters:[...new Set([...(view.brokenParameters||[]),name])]});
          }else ok=detachQueryParameterConsumer(consumer.id,kind,name)&&ok;
        }
        if(kind==='savedView')refreshSavedViews();
        refreshQueryTiles();scheduleAutosave();
        if(!ok)setStatus('The detached query binding could not be saved durably; the current session is marked broken.');
        return {queries:listQueries(),savedViews};
      }
    });
}
btnFilters?.addEventListener('click',e=>openFilters(e,menuTrigger(btnFilters)));
function refreshThemeButton() {
  if (btnTheme) btnTheme.textContent = `Theme: ${getTheme().name}`;
}
if (btnTheme) {
  refreshThemeButton();
  btnTheme.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleThemePopover({
      anchor: menuTrigger(btnTheme),
      current: getThemeId(),
      onSelect: (id) => {
        setTheme(id);
        refreshThemeButton();
        resizeTileTitles(); // themes set titles in different faces and sizes
        renderAllTiles();
        scheduleAutosave();
        setStatus(`Theme: ${getTheme().name}`);
      },
      textSize: getTextSizeId(),
      onTextSize: (id) => {
        keepLayoutThrough(() => {
          setTextSize(id);
          fitHeaderActions();
          resizeTileTitles();
          renderAllTiles(); // plot heights are worked out from the text around them
        });
        setStatus(`Text size: ${TEXT_SIZES.find((size) => size.id === id).name}`);
      }
    });
  });
}
if (btnTemplates) {
  btnTemplates.addEventListener("click", (e) => {
    e.stopPropagation();
    openTemplateGallery({
      trigger: document.querySelector('.header-more > summary'),
      applyTemplate,
      getCurrentTiles: () => serializeLayout().tiles.map(({ id, ...rest }) => rest),
      getCurrentTheme: getThemeId,
      notify: setStatus
    });
  });
}
function refreshDashboardButton() {
  if (btnData) btnData.textContent = 'Manage data';
}
function refreshAllDataLabels() {
  gridEl.querySelectorAll(".grid-stack-item").forEach((el) => {
    const node = el.gridstackNode;
    const meta = node && tileMeta.get(node.id);
    const lab = el.querySelector(".tile-data-label");
    if (meta && lab) refreshTileDataLabel(meta);
  });
}
function renderAllTiles() {
  gridEl.querySelectorAll(".grid-stack-item").forEach((el) => {
    renderTile(el);
    fitTileNow(el);
  });
}
function applyDashboardDefault(dd, statusMsg) {
  dashboardDefault = dd;
  refreshDashboardButton();
  refreshAllDataLabels();
  renderAllTiles();
  refreshTileInspector();
  scheduleAutosave();
  if (statusMsg) setStatus(statusMsg);
}
// `mode` comes from the guided dialog: "replace" swaps the whole dashboard,
// "keep" adds the charts below the current page's tiles and changes nothing else.
async function applyGuidedDashboard({ id, name, suggestions, persisted, mode = "replace" }) {
  const keepBoard = mode === "keep";
  let step = "Preparing uploaded data";
  try {
    const original = getDataset(id);
    const raw = original?.raw || (original ? { columns: original.columns, rows: original.rows } : null);
    if (!raw) throw new Error("The uploaded file is no longer available.");
    const multi = suggestions.length > 1;
    step = "Normalizing suggested chart fields";
    const prepared = suggestions.map((suggestion) => ({
      suggestion,
      dataset: suggestionDataset(suggestion, raw)
    }));
    const chartDatasets = [];
    for (const [index, { dataset: record }] of prepared.entries()) {
      step = `Saving chart dataset ${index + 1} of ${prepared.length}`;
      const dataset = saveDataset({ name, ...record });
      step = `Persisting chart dataset ${index + 1} of ${prepared.length}`;
      const durable = await persistDataset(dataset.id);
      chartDatasets.push({ id: dataset.id, durable });
    }
    step = keepBoard ? "Validating the added charts" : "Validating the replacement dashboard";
    const current = serializeLayout().tiles;
    if (keepBoard && current.length + suggestions.length > LIMITS.tiles) throw new Error(`A dashboard holds up to ${LIMITS.tiles} tiles.`);
    const candidate = validateLayout({
      app: "dashboard-builder",
      version: 3,
      rowHeight: ROW_HEIGHT,
      theme: getThemeId(),
      defaultDataset: { kind: "dataset", ref: `upload:${id}` },
      tiles: suggestions.map((suggestion, index) => {
        const entry = TILE_TYPES[suggestion.type];
        return {
          id: `guided-${Date.now().toString(36)}-${index}`,
          type: suggestion.type,
          title: suggestion.title,
          source: name,
          dataset: `upload:${chartDatasets[index].id}`,
          binding: { mode: "explicit", ref: `upload:${chartDatasets[index].id}` },
          sizing: "auto",
          tileOptions: {},
          x: multi ? (index % 2) * 6 : 0,
          y: multi ? Math.floor(index / 2) * Math.max(15, entry.defaultSize.h) : 0,
          w: multi ? 6 : 12,
          h: Math.max(6, entry.defaultSize.h)
        };
      })
    });
    step = keepBoard ? "Adding to the current dashboard" : "Replacing the current dashboard";
    if (keepBoard) addGuidedTiles(candidate.tiles);
    else replaceLayout(candidate, { fit: true });
    scheduleAutosave();
    const allDurable = persisted && chartDatasets.every((dataset) => dataset.durable);
    setStatus(`${keepBoard ? "Added" : "Built"} ${suggestions.length} suggested chart${suggestions.length === 1 ? "" : "s"} from ${name}.`);
    if (!allDurable) setPersistenceWarning("Some guided-build upload data is available for this session only; export JSON for a backup.");
    return true;
  } catch (error) {
    const message = `Guided build failed during ${step}: ${error.message}`;
    setStatus(message);
    return { error: message };
  }
}
function addGuidedTiles(tiles) {
  // Draw each chart detached first: a chart that cannot draw leaves the board as it was.
  for (const tile of tiles) {
    TILE_TYPES[tile.type].render(document.createElement("div"), { data: getDataset(uploadId(tile.dataset)).rows, options: tile });
  }
  const bottom = Math.max(0, ...grid.save(false).map((node) => (node.y || 0) + (node.h || 1)));
  const added = tiles.map((tile) => addTile(tile.type, { ...tile, y: bottom + tile.y, pageId: currentPageId, fit: true }));
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (added[0]?.isConnected) added[0].scrollIntoView({ behavior: "smooth", block: "nearest" });
  }));
}
// Dashboard-wide upload intake, shared by the Data popover's onUpload and
// the desktop window-drop path (handleDashboardFile below).
async function handleDashboardUpload({ name, columns, rows, profile }) {
  try {
    profile ??= profileRows(columns, rows);
    const { id } = saveDataset({
      name,
      columns,
      rows,
      fieldKeys: [],
      mapping: {},
      raw: { columns, rows }
    });
    const persisted = await persistDataset(id);
    openGuidedStart({
      id,
      name,
      profile,
      rows,
      boardHasTiles: () => serializeLayout().tiles.length > 0,
      onUseData: () => {
        applyDashboardDefault({ kind: "dataset", ref: `upload:${id}` }, `Dashboard data: ${name}`);
        if (!persisted) setPersistenceWarning(`Upload “${name}” is available for this session only; browser storage is unavailable.`);
      },
      onApply: (selection) => applyGuidedDashboard({ ...selection, persisted }),
      onKeep: () => {
        setStatus(persisted ? `Upload saved: ${name}. Current dashboard kept.` : `Upload available for this session only: ${name}. Current dashboard kept.`);
        if (!persisted) setPersistenceWarning(`Upload “${name}” is available for this session only; browser storage is unavailable.`);
      }
    });
  } catch (error) {
    reportUploadFailure(error.message || String(error));
    throw error;
  }
}

// A whole File (e.g. dropped on the desktop window) enters through the
// same readUpload → handleDashboardUpload funnel as the popover's uploads.
async function handleDashboardFile(file) {
  let parsed;
  try {
    parsed = await readUpload(file, document.getElementById("app-header"));
  } catch (error) {
    reportUploadFailure(error.message || String(error));
    return;
  }
  // handleDashboardUpload reports its own failures; the rethrow is for the
  // popover's inline error display, which a drop does not have.
  await handleDashboardUpload({ name: file.name, ...parsed }).catch(() => {});
}

if (btnData) {
  btnData.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleDashboardPopover({
      anchor: menuTrigger(btnData),
      current: dashboardDefault,
      currentName: dashboardDefaultName(),
      sampleKeys: CORE_DATASET_KEYS,
      bindingCounts: (() => {
        const tiles = serializeLayout().tiles.filter(tile => !TILE_TYPES[tile.type]?.noData);
        return { following: tiles.filter(tile => tile.dataset == null).length, ownData: tiles.filter(tile => tile.dataset != null).length };
      })(),
      onSelect: ({ kind, ref }) => {
        const dd = kind === "samples" ? { kind: "samples" } : { kind: "dataset", ref };
        applyDashboardDefault(dd);
        setStatus(`Dashboard data: ${dashboardDefaultName()}`);
      },
      onUpload: handleDashboardUpload,
      onFailure: reportUploadFailure
    });
  });
}

document.getElementById("btn-save").addEventListener("click", saveNow);

// Download a text file. On the desktop shell this routes through the
// native save dialog instead of a browser download. Resolves true when
// the file was written (or the browser download started), false when the
// user cancelled the save dialog.
async function download(filename, text) {
  if (isDesktop) {
    const path = await pickSavePath(filename);
    if (!path) return false;
    await writeTextFile(path, text);
    return true;
  }
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return true;
}

function inlineLayoutBackup(layout) {
  // Inline small uploaded datasets so the exported file is self-contained.
  // Includes the dashboard-wide default dataset, not just per-tile uploads.
  const refs = layout.tiles.map((t) => t.dataset).filter(isUploadRef);
  if (layout.defaultDataset?.kind === "dataset" && isUploadRef(layout.defaultDataset.ref)) {
    refs.push(layout.defaultDataset.ref);
  }
  const queryRefs = layout.tiles.map(t => t.dataset).filter(isQueryRef);
  // Every export format derives query consumption from the SQL at export
  // time (I1): query tiles pull in only the uploads their SQL actually
  // reads. A stored `dependencies` list is never trusted for inclusion —
  // the JSON backup used to inline by it, which carried uploads no tile
  // or query reads into the exported file (the loose-threads leak).
  const consumed = queryConsumersForExport(layout);
  refs.push(...consumed.keys());
  // Project each inlined dataset onto the union allowlist of the tiles
  // bound to it plus the columns consuming query SQL names (I2), for
  // `rows` and `raw` alike, in both export formats. The table-tile
  // exemption applies only to direct bindings (I3).
  const projectDataset = (record, ds) => {
    const ref = `upload:${ds.id}`;
    const queryKeys = consumed.get(ref);
    return projectBackupDataset(record, referencingTilesForDataset(layout, ref), (type) => TILE_TYPES[type], filterFieldsForTile, true, queryKeys ? { queryKeys: [...queryKeys] } : {});
  };
  const { inlined, skipped } = inlineDatasets([...new Set(refs)], projectDataset);
  let blanked = 0;
  for (const dataset of Object.values(inlined)) {
    const clean = materializeExportRows(dataset.rows, dataset.raw?.rows || dataset.rows);
    dataset.rows = clean.rows;
    if (dataset.raw) dataset.raw = { ...dataset.raw, rows: clean.sourceRows };
    blanked += clean.blanked;
  }
  for (const qref of queryRefs) if (!getQuery(queryId(qref))) skipped.push(qref + ' (missing query)');
  const backup={...layout,omittedDependencies:skipped};
  if (Object.keys(inlined).length) backup.datasets=inlined;
  const queries=inlineQueries(queryRefs);
  if (Object.keys(queries).length) backup.queries=queries;
  return {backup,skipped,blanked};
}

function visibleErroredTiles() {
  return [...gridEl.querySelectorAll(".grid-stack-item")].filter(widget => widget.querySelector(".tile-error")).map(widget => {
    const id = widget.getAttribute("gs-id") || widget.gridstackNode?.id;
    const meta = tileMeta.get(id);
    return { id, title: meta?.title || "Untitled tile" };
  });
}

document.getElementById("btn-export").addEventListener("click", async () => {
  const {backup:layout,skipped,blanked}=inlineLayoutBackup(serializeLayout());
  const exportDrops = new Map(normalizationDrops);
  const erroredTiles = new Map(visibleErroredTiles().map(tile => [tile.id, tile.title]));
  for (const t of layout.tiles.filter(t => isQueryRef(t.dataset))) {
    const resolved = await resolveExportRows(t,TILE_TYPES[t.type]);
    exportDrops.set(t.id, resolved.dropped || 0);
    if (resolved.error) {
      erroredTiles.set(t.id, t.title || "Untitled tile");
      if (!skipped.some(s => s.startsWith(t.dataset))) skipped.push(t.dataset + ": " + resolved.error);
    }
  }
  const erroredNames = [...erroredTiles.values()];
  if (erroredNames.length && !(await confirmDialog(`These tiles are in an error state and will export without their data:\n${erroredNames.map(name => `- ${name}`).join("\n")}\nContinue exporting?`))) { setStatus("JSON export cancelled."); return; }
  layout.omittedDependencies = skipped;
  if (skipped.length && !(await confirmDialog('This JSON will omit these dependencies:\n' + skipped.join('\n') + '\nExport with unavailable-data references retained?'))) { setStatus('JSON export cancelled.'); return; }
  const saved = await download(
    `dashboard-layout-${new Date().toISOString().slice(0, 10)}.json`,
    JSON.stringify(layout, null, 2)
  ).catch((err) => { setStatus(`JSON export failed: ${err.message}`); return null; });
  if (saved === false) { setStatus("JSON export cancelled."); return; }
  if (saved === null) return;
  setStatus(
    (skipped.length
      ? `Exported layout JSON (not inlined, over size limit: ${skipped.join(", ")})`
      : "Exported layout JSON") + (erroredNames.length ? ` · errored tile data omitted: ${erroredNames.join(", ")}` : '') + (blanked ? ` · ${blankingNotice(blanked, 'non-finite')}` : ''),
    { dropped: [...exportDrops.values()].reduce((sum, count) => sum + count, 0) }
  );
});

// Phase 4: static HTML export. Fetches the prebuilt single-file viewer
// template (public/export-template.html — served by `vite dev`, copied to
// dist/ by `vite build`), injects the dashboard payload with resolved
// per-tile rows, and downloads the result. The exported file renders the
// same themed charts with no network dependencies and no editor chrome.
async function exportHtml(password = null, note, attribution = true) {
  const exportRevision = datasetVersion();
  const snapshotSignature = () => { const { savedAt, ...layout } = serializeLayout(); return JSON.stringify(layout); };
  const exportLayout = snapshotSignature();
  setStatus("Preparing HTML export…");
  try {
    const res = await fetch(new URL("export-template.html", window.location.href));
    if (!res.ok) {
      throw new Error(`export template not found (HTTP ${res.status}) — run “npm run build” once`);
    }
    const template = await res.text();
    if (!template.includes("__DASHBOARD_PAYLOAD__")) {
      throw new Error("export template is stale (payload placeholder missing) — run “npm run build” once");
    }

    const layout=serializeLayout();
    const exportViews=partitionExportViews(layout.savedViews,layout.parameters);
    const parameterNames = new Set();
    for (const savedTile of layout.tiles) {
      if (!isQueryRef(savedTile.dataset)) continue;
      const query = getQuery(queryId(savedTile.dataset));
      if (!query) continue;
      const names = query.chain
        ? (query.parameterDependencies || [])
        : referencedParameterNames(query.sql || '');
      for (const name of names) parameterNames.add(name);
    }
    const frozenParameters = layout.parameters
      .filter(parameter => parameterNames.has(parameter.name))
      .map(parameter => ({ name: parameter.name, value: parameter.value }));
    const frozenNames=new Set(frozenParameters.map(parameter=>parameter.name));
    const liveParameterCount=layout.parameters.filter(parameter=>!frozenNames.has(parameter.name)&&parameter.bindings?.some(binding=>binding.kind==='filter')).length;
    const viewerViews = exportViews.viewerViews;
    const exportedAt = new Date().toISOString();
    const confirmations = [];
    if (frozenParameters.length) {
      confirmations.push('This export is a data snapshot. SQL-referencing parameters are frozen at their current values:\n' + frozenParameters.map(parameter => `- ${parameter.name}: ${JSON.stringify(parameter.value)}`).join('\n'));
    }
    if (exportViews.excluded.length) {
      confirmations.push('These saved views will be disabled in the HTML export because their parameters differ from the materialized values:\n' + exportViews.excluded.map(view=>`- ${view.name}: ${view.reason}`).join('\n'));
    }
    if(liveParameterCount)confirmations.push(`${liveParameterCount} bound parameters will be live controls in the viewer`);
    if (confirmations.length && !(await confirmDialog(confirmations.join('\n\n') + '\n\nContinue exporting?'))) {
      setStatus('HTML export cancelled.');
      return;
    }
    const tiles = [];
    const erroredTiles = new Map(visibleErroredTiles().map(tile => [tile.id, tile.title]));
    let blanked = 0, dropped = 0, minimizedTiles = 0, minimizedColumns = 0, hasTableTile = false;
    for (const savedTile of layout.tiles) {
      const meta = tileMeta.get(savedTile.id) || savedTile;
      const entry = TILE_TYPES[meta.type];
      if (!meta || !entry) continue;
      const resolved = await resolveExportRows(meta, entry);
      if (resolved.error) erroredTiles.set(meta.id, meta.title || "Untitled tile");
      blanked += resolved.blanked || 0;
      dropped += resolved.dropped || 0;
      if (resolved.minimized) { minimizedTiles++; minimizedColumns += resolved.droppedColumns || 0; }
      if (entry.dynamicFields) hasTableTile = true;
      tiles.push({
        id: meta.id,
        type: meta.type,
        pageId:meta.pageId,
        crossfilterField: entry.crossfilterField || null,
        title: meta.title,
        source: meta.source,
        x: savedTile.x,
        y: savedTile.y,
        w: savedTile.w,
        h: savedTile.h,
        tileOptions: meta.tileOptions || {},
        preBinnedHistogram:resolved.preBinnedHistogram===true,
        rows: resolved.error ? null : resolved.rawRows || resolved.rows || null,
        error: resolved.error || null,
        emptyMessage: null
      });
    }
    const erroredNames = [...erroredTiles.values()];
    if (erroredNames.length && !(await confirmDialog(`These tiles are in an error state and will export without their data:\n${erroredNames.map(name => `- ${name}`).join("\n")}\nContinue exporting?`))) {
      setStatus('HTML export cancelled.');
      return;
    }

    const {backup,skipped}=inlineLayoutBackup(layout);
    const payload = {
      app: "dashboard-builder",
      version: 5,
    rowHeight: ROW_HEIGHT,
      pages:layout.pages,
      currentPageId:layout.currentPageId,
      savedViews:viewerViews,
      kind: "dashboard-export",
      layout: backup,
      ...(layout.meta || note ? { meta: { ...layout.meta, ...(note ? { note } : {}) } } : {}),
      title: exportMetaFacts(layout.meta).title,
      ...(attribution ? {} : { attribution: false }),
      exportedAt,
      exportedAtOffset: -new Date(exportedAt).getTimezoneOffset(),
      frozenParameters,
      parameters: structuredClone(layout.parameters),
      theme: getThemeId(),
      filters: filters.map(filter => ({ ...filter, values: [...filter.values], targets: filter.targets?.map(target => ({ ...target })) })),
      tiles
    };
    // Escape < so a data value can never break out of the JSON script tag.
    const plaintext = JSON.stringify(payload).replace(/</g, "\\u003c");
    // Password protection (§6): encrypt the whole minimized payload. The
    // size check runs on the final injected string — base64 inflates it
    // by about a third — and the same < escaping applies to the envelope.
    const json = password
      ? JSON.stringify(await encryptPayload(plaintext, password)).replace(/</g, "\\u003c")
      : plaintext;
    if (json.length > 20 * 1024 * 1024) {
      const mb = (json.length / (1024 * 1024)).toFixed(1);
      if (!(await confirmDialog(`This export is about ${mb} MB (large datasets are inlined). Continue?`))) {
        setStatus("HTML export cancelled.");
        return;
      }
    }
    if (exportRevision !== datasetVersion() || exportLayout !== snapshotSignature()) throw new Error("Dashboard changed during export. Export again.");
    // The text size goes on the template's <html>, ahead of the payload, so the
    // file opens at that size (an unlock screen included) with no script needed.
    const html = template
      .replace(/<html\b/, (tag) => `${tag} data-text-size="${getTextSizeId()}"`)
      .replace("__DASHBOARD_PAYLOAD__", () => json);
    let exportedName = "dashboard.html";
    if (isDesktop) {
      // Desktop: the native save dialog replaces the browser download.
      const path = await pickSavePath("dashboard.html", [{ name: "HTML dashboard", extensions: ["html"] }]);
      if (!path) { setStatus("HTML export cancelled."); return; }
      await writeTextFile(path, html);
      exportedName = baseName(path);
    } else {
      const blob = new Blob([html], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "dashboard.html";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
    setStatus(`Exported ${exportedName} (${(html.length / 1024).toFixed(0)} KB, ${tiles.length} tiles).` + (password ? ' Password-protected.' : '') + (minimizedTiles ? ` Minimized: ${minimizedColumns} column${minimizedColumns === 1 ? '' : 's'} dropped from ${minimizedTiles} tile${minimizedTiles === 1 ? '' : 's'}.` : '') + (hasTableTile ? ' Table tiles keep all columns — password-protect to share them safely.' : '') + (skipped.length ? ` Editable backup has unavailable dependencies: ${skipped.join(', ')}.` : '') + (erroredNames.length ? ` · errored tile data omitted: ${erroredNames.join(", ")}` : '') + (blanked ? ` · ${blankingNotice(blanked, 'non-finite')}` : ''), { dropped });
  } catch (err) {
    setStatus(`HTML export failed: ${err && err.message ? err.message : err}`);
  }
}

// UX-7 V1: Share as HTML first collects the title block metadata. The values
// persist with the layout (D1) and prefill the modal next time; the existing
// export confirmations stay inside exportHtml, after Download.
document.getElementById("btn-export-html").addEventListener("click", event => {
  openShareModal({
    meta: dashboardMeta,
    note: dashboardShareNote,
    attribution: dashboardAttribution,
    trigger: event.currentTarget,
    onDownload: (meta, password, note, attribution) => {
      dashboardShareNote = note;
      dashboardAttribution = attribution;
      if (JSON.stringify(meta) !== JSON.stringify(dashboardMeta)) { dashboardMeta = meta; syncViewerTitle(); scheduleAutosave(); }
      exportHtml(password || null, note, attribution);
    }
  });
});

const fileInput = document.getElementById("file-import");
document.getElementById("btn-import").addEventListener("click", () => fileInput.click());

// The layout import path, shared by the web file input below and desktop
// Open: decode + validate, confirm the replacement, retain a recovery
// copy, roll back on failure. Resolves true when the layout was replaced.
async function importLayoutText(name, text) {
  const rollbackErrors = [];
  const attemptRollback = async step => {
    try { await step(); }
    catch (rollbackError) { rollbackErrors.push(rollbackError); }
  };
  try {
    const { data, detached } = readLayout(decodeLayoutFile(name, text));
    assertNoCollisions(data,getDataset,getQuery,listDatasets().map(dataset => dataset.id));
    if (!(await confirmDialog("Importing replaces the current dashboard (all pages). A recovery copy of the current state will be kept. Continue?"))) return false;
    const previous = serializeLayout();
    const queriesBefore = querySnapshot();
    const layoutRaw = localStorage.getItem(STORAGE_KEY);
    const queryRaw = localStorage.getItem('dashbuilder.queries.v1');
    const newIds = Object.keys(data.datasets).filter(id => !hasDataset(id));
    // Retain a durable recovery copy before the first replacement mutation.
    localStorage.setItem(STORAGE_KEY + ':recovery',JSON.stringify({ layout: previous, queries: queriesBefore }));
    let restored = 0, restoredQueries = 0;
    clearTimeout(saveTimer);
    bulkLoading = true;
    try {
      // Detached construction checks run before any durable dataset write.
      for (const t of data.tiles) { buildTileContent(t.type,t); buildChartSettings(t, { guidance: () => document.createElement("div") }); }
      restored = await restoreDatasets(data.datasets);
      restoredQueries = restoreQueries(data.queries);
      replaceLayout(data);
      localStorage.setItem('dashbuilder.queries.v1',serializeQueries());
      localStorage.setItem(STORAGE_KEY,JSON.stringify(serializeLayout()));
    } catch (err) {
      await attemptRollback(() => rollbackQueries(queriesBefore));
      await attemptRollback(() => {
        try { loadLayout(previous); }
        // loadLayout clears its own bulk flag; the import still owns this rollback.
        finally { bulkLoading = true; }
      });
      if (restored) await attemptRollback(() => rollbackDatasets(newIds));
      await attemptRollback(() => {
        if (queryRaw === null) localStorage.removeItem('dashbuilder.queries.v1'); else localStorage.setItem('dashbuilder.queries.v1',queryRaw);
      });
      await attemptRollback(() => {
        if (layoutRaw === null) localStorage.removeItem(STORAGE_KEY); else localStorage.setItem(STORAGE_KEY,layoutRaw);
      });
      throw err;
    } finally { bulkLoading = false; }
    refreshQueryTiles();
    const bits = [];
    if (restored) bits.push(`${restored} dataset${restored === 1 ? "" : "s"}`);
    if (restoredQueries) bits.push(`${restoredQueries} quer${restoredQueries === 1 ? "y" : "ies"}`);
    const imported = `Imported ${name}` + (bits.length ? ` (${bits.join(", ")} restored)` : "");
    if (detached.length) announceBindingNotice(detachedBindingsNotice(detached), imported);
    else setStatus(imported);
    return true;
  } catch (err) {
    setStatus(`Import failed: ${err.message}` + (rollbackErrors.length ? ' Rollback incomplete; the pre-import recovery copy was retained.' : ''));
    return false;
  }
}

fileInput.addEventListener("change", () => {
  const file = fileInput.files[0];
  if (!file) return;
  if (file.size > LIMITS.layoutBytes) { setStatus("Import limit is 32 MiB."); fileInput.value = ""; return; }
  const reader = new FileReader();
  reader.onload = async () => {
    try { await importLayoutText(file.name, reader.result); }
    finally { fileInput.value = ""; }
  };
  reader.readAsText(file);
});

// ── Desktop shell: project files + window drag-drop ─────────────────────
// Inert in a browser (every branch is behind isDesktop). The current
// project path lives only in this module variable — it is not persisted
// into the layout, the meta, or localStorage in slice 1.
let currentProjectPath = null;

if (isDesktop) {
  const menu = document.querySelector(".header-more-menu");
  const exportBtn = document.getElementById("btn-export");
  const makeMenuButton = (id, label, title) => {
    const btn = document.createElement("button");
    btn.id = id;
    btn.type = "button";
    btn.textContent = label;
    btn.title = title;
    menu.insertBefore(btn, exportBtn);
    return btn;
  };
  const openBtn = makeMenuButton("btn-open-project", "Open…", "Open a dashboard layout file");
  const saveBtn = makeMenuButton("btn-save-project", "Save", "Save the dashboard layout to its file");
  const saveAsBtn = makeMenuButton("btn-save-project-as", "Save As…", "Save the dashboard layout to a new file");

  openBtn.addEventListener("click", async () => {
    try {
      const path = await pickFile([{ name: "Dashboard layout", extensions: ["json", "html", "htm"] }]);
      if (!path) return;
      if (await statFile(path) > LIMITS.layoutBytes) { setStatus("Import limit is 32 MiB."); return; }
      const text = await readTextFile(path);
      if (await importLayoutText(baseName(path), text)) currentProjectPath = path;
    } catch (err) {
      setStatus(`Open failed: ${err.message}`);
    }
  });

  const saveProject = async (forceDialog) => {
    try {
      let path = currentProjectPath;
      if (forceDialog || !path) {
        path = await pickSavePath("dashboard.json", [{ name: "Dashboard layout", extensions: ["json"] }]);
        if (!path) { setStatus("Save cancelled."); return; }
      }
      const { backup, skipped } = inlineLayoutBackup(serializeLayout());
      backup.omittedDependencies = skipped;
      await writeTextFile(path, JSON.stringify(backup, null, 2));
      currentProjectPath = path;
      setStatus(`Saved ${path}`);
    } catch (err) {
      setStatus(`Save failed: ${err.message}`);
    }
  };
  saveBtn.addEventListener("click", () => saveProject(false));
  saveAsBtn.addEventListener("click", () => saveProject(true));

  // Files dropped on the window load as the dashboard dataset, through
  // the same intake as the Data popover (first CSV/JSON wins).
  onDragDrop(async (payload) => {
    if (!payload || payload.type !== "drop") return;
    const paths = payload.paths || [];
    const dataPath = paths.find((p) => /\.(csv|json)$/i.test(p));
    if (!dataPath) {
      if (paths.length) setStatus("Drop a CSV or JSON file to load it as the dashboard dataset.");
      return;
    }
    if (paths.length > 1) setStatus(`Loading ${baseName(dataPath)} — dropped files beyond the first were ignored.`);
    try {
      const file = await fileFromPath(dataPath);
      if (file) await handleDashboardFile(file);
    } catch (err) {
      reportUploadFailure(err.message || String(err));
    }
  }).catch(() => {});
}

document.getElementById("btn-clear").addEventListener("click", async () => {
  if (!grid.save(false).length) return;
  const name = pages.find(page => page.id === currentPageId)?.name || "current page";
  if (!(await confirmDialog(`Clear current page “${name}”? This removes its tiles.`))) return;
  grid.removeAll();
  tileMeta.clear();
  saveNow();
});

// ── Present mode ─────────────────────────────────────────────────────────
const btnPresent = document.getElementById("btn-present");
const btnExitPresent = document.getElementById("btn-exit-present");
// Present's one piece of chrome: title, page tabs, number parameters, filters
// and the way out. The tabs are the editor's own, moved here while presenting.
const pageTabs = document.getElementById("page-tabs");
const pageTabsHome = pageTabs.parentElement;
const presentBar = document.createElement("header");
presentBar.id = "present-bar";
presentBar.hidden = true;
const presentTitle = document.createElement("h1");
const presentParameters = document.createElement("div");
presentParameters.className = "present-parameters";
const presentFilters = document.createElement("button");
presentFilters.type = "button";
presentFilters.id = "btn-present-filters";
presentFilters.textContent = "Filters & parameters";
presentFilters.addEventListener("click", event => openFilters(event, presentFilters));
btnExitPresent.textContent = "Exit";
btnExitPresent.title = "Exit present mode (Escape)";
btnExitPresent.setAttribute("aria-label", "Exit present mode");
presentBar.append(presentTitle, presentParameters, presentFilters, btnExitPresent);
document.getElementById("app-body").before(presentBar);

function presentName() {
  return dashboardMeta?.title?.trim() || (currentProjectPath && baseName(currentProjectPath).replace(/\.[^.]+$/, "")) || "Dashboard";
}

// The same two steps as the filters popover: the value, then its bound filter.
function setPresentParameter(name, value) {
  const parameter = parameters.find(item => item.name === name);
  if (!parameter || !Number.isFinite(value)) { syncPresentParameters(); return; }
  let next = parameter.integer ? Math.round(value) : value;
  next = Math.min(parameter.max ?? Infinity, Math.max(parameter.min ?? -Infinity, next));
  if (next === parameter.value) { syncPresentParameters(); return; }
  setParameters(parameters.map(item => item === parameter ? { ...item, value: next } : item));
  const filterId = parameterFilterBinding(parameter)?.filterId;
  if (filters.some(filter => filter.id === filterId)) {
    setFilters(filters.map(filter => filter.id === filterId ? { ...filter, values: bindingFilterValues({ ...parameter, value: next }) } : filter));
  }
}

function syncPresentParameters() {
  if (!document.body.classList.contains("present")) return;
  const numbers = parameters.filter(parameter => parameter.type === "number");
  const shape = JSON.stringify(numbers.map(({ name, min, max, step, integer }) => [name, min, max, step, integer]));
  // Keep the controls while only values change, so a slider keeps its focus.
  if (presentParameters.dataset.shape !== shape) {
    presentParameters.dataset.shape = shape;
    presentParameters.replaceChildren(...numbers.map(parameter => {
      const group = document.createElement("div");
      group.className = "present-parameter";
      group.dataset.parameter = parameter.name;
      const name = document.createElement("span");
      name.textContent = parameter.name;
      group.append(name);
      const input = (type, label) => {
        const control = document.createElement("input");
        control.type = type;
        for (const key of ["min", "max"]) if (parameter[key] !== undefined) control[key] = String(parameter[key]);
        control.step = String(parameter.step ?? (parameter.integer ? 1 : "any"));
        control.setAttribute("aria-label", `${label} for ${parameter.name}`);
        control.addEventListener("change", () => setPresentParameter(parameter.name, control.value === "" ? NaN : Number(control.value)));
        group.append(control);
        return control;
      };
      const slider = parameter.min !== undefined && parameter.max !== undefined ? input("range", "Slider") : null;
      const number = input("number", "Value");
      slider?.addEventListener("input", () => { number.value = slider.value; });
      return group;
    }));
  }
  for (const [index, group] of [...presentParameters.children].entries()) {
    for (const control of group.querySelectorAll("input")) control.value = String(numbers[index].value);
  }
}

// Switching pages rebuilds the tabs; keep keyboard focus on the chosen one.
pageTabs.addEventListener("click", () => {
  if (document.body.classList.contains("present")) pageTabs.querySelector('[aria-selected="true"]')?.focus();
});

document.addEventListener("keydown", event => {
  if (event.key !== "Escape" || event.defaultPrevented || !document.body.classList.contains("present")) return;
  // Escape closes an open dialog first (its own handler does that).
  if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
  setPresent(false);
});

function setPresent(on) {
  document.body.classList.toggle("present", on);
  btnExitPresent.hidden = !on;
  presentBar.hidden = !on;
  presentTitle.textContent = presentName();
  if (on) { presentTitle.after(pageTabs); syncPresentParameters(); } else pageTabsHome.append(pageTabs);
  resizeTileTitles();
  grid.setStatic(on || isViewer()); // locks drag + resize
  closeFiltersPopover();
  if (on) {
    closeTileInspector();
    closeDashboardPopover();
    closeThemePopover();
    closeTemplateGallery();
    closeGuidedStart();
    gridEl.tabIndex = -1;
    gridEl.focus({ preventScroll: true });
  } else {
    const focusTarget = btnPresent.closest('.header-more')?.querySelector('summary') || btnPresent;
    focusTarget.focus();
  }
  // Charts keep their rendered size; redraw them now, before the first paint
  // without (or with) the tile toolbars.
  gridEl.querySelectorAll(".grid-stack-item").forEach(renderTile);
}

btnPresent.addEventListener("click", () => setPresent(true));
btnExitPresent.addEventListener("click", () => setPresent(false));

// ── Small-screen viewer ──────────────────────────────────────────────────
// Under 700px, the export viewer's own threshold, the board reads as one
// column and cannot be edited. CSS does the stacking, in page order, which
// GridStack keeps as reading order; the grid's nodes, and so the saved layout,
// stay as they were composed.
const viewerQuery = matchMedia("(max-width: 699.98px)");
const appTitle = document.querySelector(".brand h1");
const appName = appTitle.textContent;
const VIEWER_NOTICE_KEY = "dashboard-builder:viewer-notice-dismissed:v1";
const viewerNotice = document.getElementById("viewer-notice");
try { viewerNotice.hidden = sessionStorage.getItem(VIEWER_NOTICE_KEY) === "1"; } catch { /* shown on every load */ }
document.getElementById("btn-dismiss-viewer-notice").addEventListener("click", () => {
  viewerNotice.hidden = true;
  try { sessionStorage.setItem(VIEWER_NOTICE_KEY, "1"); } catch { /* until reload */ }
  gridEl.tabIndex = -1;
  gridEl.focus({ preventScroll: true });
});

function syncViewerTitle() {
  appTitle.textContent = isViewer() ? presentName() : appName;
}

function setViewer(on) {
  if (on === isViewer()) return;
  if (on) {
    if (arrangementSession) finishArrangement({ focus: false, announce: false });
    closePaletteModal();
    closeTileInspector();
    closeDashboardPopover();
    closeTemplateGallery();
    closeGuidedStart();
  } else leftViewer = true; // the resize that got here must not refit tiles
  document.body.classList.toggle("viewer", on);
  grid.setStatic(on || document.body.classList.contains("present"));
  syncViewerTitle();
  fitHeaderActions();
  gridEl.querySelectorAll(".grid-stack-item").forEach(scheduleResize);
}
viewerQuery.addEventListener("change", event => setViewer(event.matches));
setViewer(viewerQuery.matches);

// ── Startup: restore autosaved layout, else a starter dashboard ──────────
function starterLayout() {
  // The first screen of a fresh profile: the Meridian County homeless-response
  // dashboard (five tiles, the extra_exits what-if parameter and its filter),
  // on built-in synthetic samples. Every data tile carries `date`, so a brush
  // on one filters the others. The same composition, with share metadata, is
  // docs/examples/meridian-homeless-response.json; tests/starter-dashboard.test.mjs
  // keeps the two in step. Only this empty-state default lives here: a profile
  // with a saved layout never reaches this function.
  return structuredClone(starterDashboard);
}

(async function init() {
  await loadPersistedDatasets(); // IndexedDB, before any tile renders
  let queryLoadIssue='';
  try {loadPersistedQueries();} // validate before any query tile renders
  catch(error) {queryLoadIssue=`Saved queries could not be loaded: ${error.message} Stored data retained; import a valid backup to recover.`;}
  let restored = false;
  let raw = null;
  let corruptMessage = "";
  let recoveredBindings = [];
  try {
    raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      recoveredBindings = loadLayout(JSON.parse(raw));
      restored = true;
      setStatus("Layout restored from this browser · Stored locally");
    }
  } catch {
    restored = false;
    let retained = false;
    if (raw !== null) {
      try {
        const key = STORAGE_KEY + ":corrupt:" + Date.now() + ":" + Math.random().toString(36).slice(2);
        localStorage.setItem(key, raw);
        if (localStorage.getItem(key) !== raw) throw new Error("Recovery verification failed");
        retained = true;
      } catch { /* Do not overwrite the only available copy. */ }
    }
    protectUnreadableSave = !retained;
    corruptMessage = retained
      ? "Your saved dashboard could not be read. A copy was kept; the starter is being shown."
      : "Your saved dashboard could not be read. Its original is protected; the starter is being shown. Saving is disabled.";
    const notice = document.createElement("div");
    notice.dataset.corruptNotice = "";
    notice.setAttribute("role", "alert");
    notice.append(document.createTextNode(corruptMessage + " "));
    if (raw !== null) {
      const getCopy = document.createElement("button");
      getCopy.type = "button"; getCopy.textContent = "Download retained copy";
      getCopy.onclick = () => { download("unreadable-dashboard.json", raw).catch(() => {}); };
      notice.append(getCopy);
    }
    const dismiss = document.createElement("button");
    dismiss.type = "button"; dismiss.textContent = "Dismiss";
    dismiss.onclick = () => notice.remove();
    notice.append(dismiss); statusEl.after(notice);
  }
  if (!restored) {
    loadLayout(starterLayout());
    setStatus(corruptMessage || "Starter dashboard loaded · Stored locally");
  } else if (recoveredBindings.length) {
    // F3: the stored layout was readable once its dead binding was detached.
    // Write the healed layout back so the next launch reads it directly.
    announceBindingNotice(detachedBindingsNotice(recoveredBindings), 'Layout restored from this browser · Stored locally');
    scheduleAutosave();
  } else {
    setStatus('Layout restored from this browser · Stored locally');
  }
  const issues = storageIssues();
  if (issues.length) {
    setPersistenceWarning(issues.join("; ") + ". Export JSON for backup or retry migration.");
    const retry = document.createElement("button"); retry.type = "button"; retry.textContent = "Retry data migration";
    retry.onclick = async () => {
      await loadPersistedDatasets();
      const remaining = storageIssues();
      if (remaining.length) setPersistenceWarning(remaining.join("; ") + ". Export JSON for backup or retry migration.");
      else setStatus("Migration verified.");
    };
    statusEl.after(retry);
  }
  if (corruptMessage || queryLoadIssue) setStatus([statusEl.textContent, corruptMessage, queryLoadIssue].filter((message, index, all) => message && !all.slice(0, index).includes(message)).join(' · '));
  if (protectUnreadableSave) setPersistenceWarning(corruptMessage);
  syncGridGuidance();
})();
