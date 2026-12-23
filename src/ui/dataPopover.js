import { toggleWranglingPopover } from "./dataWranglingPopover.js";
import { focusDialog } from "./focus.js";
import { createGuidanceCard } from "./guidance.js";
import { anchorPopover } from "./anchoredPopover.js";
import { createPreviewGate } from "../data/queryCoordinator.js";
import { datasetVersion, listDatasets, subscribeDatasetChanges } from "../data/store.js";
// Tile "Data" popover: three tabs — Samples (bundled datasets), Upload
// (CSV/JSON file with column mapping), and SQL (DuckDB-WASM queries over all
// registered tables). Appended to document.body with fixed positioning so
// tile overflow never clips it. One popover open at a time.

import {
  TILE_TYPES,
  DATASET_LABELS,
  guessMapping,
  normalizeRows
} from "../tiles/registry.js";
import { readUpload } from "../data/readUpload.js";
import { isDesktop } from "../desktop/bridge.js";
import { confirmLargeFile, pickDataFile } from "../desktop/intake.js";
import { fetchCsvText, parsePastedTable } from "../data/importSource.js";
import { parseFile } from "../data/parse.js";
import { saveDataset, persistDataset, uploadId, isUploadRef } from "../data/store.js";
import { saveQuery, getQuery } from "../data/queries.js";
import { substituteParameters } from "../data/parameters.js";
import {
  starterQuery,
  sampleTableName,
  uploadTableName,
  isQueryRef,
  queryUploadRefs
} from "../data/sql.js";

let releaseRevision = null;
let releaseFocus = null;
let releasePosition = null;
let popEl = null;
let popAnchor = null;

export function closeDataPopover() {
  if (popEl) {
    releasePosition?.(); releasePosition = null;
    releaseRevision?.(); releaseRevision = null;
    releaseFocus?.(); releaseFocus = null;
    popEl.remove();
    popEl = null;
    popAnchor = null;
    document.removeEventListener("pointerdown", onDocPointerDown, true);
    document.removeEventListener("keydown", onDocKeyDown);
  }
}

function onDocPointerDown(e) {
  if (!popEl) return;
  // Anchor clicks are handled by the toggle in the button's own handler.
  if (popAnchor && popAnchor.contains(e.target)) return;
  if (!popEl.contains(e.target)) closeDataPopover();
}

function onDocKeyDown(e) {
  if (e.key === "Escape") closeDataPopover();
}

export function toggleDataPopover({ anchor, type, meta, dashboard, onSample, onUpload, onQuery, onDashboard, getParameters = () => [] }) {
  if (popEl && popAnchor === anchor) {
    closeDataPopover();
    return;
  }
  closeDataPopover();
  openDataPopover({ anchor, type, meta, dashboard, onSample, onUpload, onQuery, onDashboard, getParameters });
}

function openDataPopover({ anchor, type, meta, dashboard, onSample, onUpload, onQuery, onDashboard, getParameters }) {
  const entry = TILE_TYPES[type];
  if (!entry) return;

  const pop = document.createElement("div");
  pop.className = "data-popover";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Tile data");

  // ── Header ──
  const head = document.createElement("div");
  head.className = "data-pop-head";
  const title = document.createElement("span");
  title.textContent = "Tile data";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "data-pop-close";
  closeBtn.textContent = "×";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.addEventListener("click", closeDataPopover);
  head.append(title, closeBtn);

  // ── Tabs ──
  const tabs = document.createElement("div");
  tabs.className = "data-tabs";
  const tabSamples = document.createElement("button");
  tabSamples.type = "button";
  tabSamples.className = "data-tab active";
  tabSamples.textContent = "Samples";
  const tabUpload = document.createElement("button");
  tabUpload.type = "button";
  tabUpload.className = "data-tab";
  tabUpload.textContent = "Upload";
  const tabSql = document.createElement("button");
  tabSql.type = "button";
  tabSql.className = "data-tab";
  tabSql.textContent = "SQL";
  const tabPivot = document.createElement("button");
  tabPivot.type = "button";
  tabPivot.className = "data-tab";
  tabPivot.textContent = "Group & summarize";
  const tabFormula = document.createElement("button");
  tabFormula.type = "button";
  tabFormula.className = "data-tab";
  tabFormula.textContent = "Calculated field";
  tabPivot.addEventListener("click", () => { closeDataPopover(); toggleWranglingPopover({ anchor, type, meta, dashboard, initialTab: "pivot", getParameters, onQuery }); });
  tabFormula.addEventListener("click", () => { closeDataPopover(); toggleWranglingPopover({ anchor, type, meta, dashboard, initialTab: "formula", getParameters, onQuery }); });
  tabs.append(tabSamples, tabUpload, tabSql, tabPivot, tabFormula);
  const tabTransform=document.createElement('button');tabTransform.type='button';tabTransform.className='data-tab';tabTransform.textContent='Transform';
  tabTransform.addEventListener('click',()=>{closeDataPopover();toggleWranglingPopover({anchor,type,meta,dashboard,initialTab:'transform',getParameters,onQuery});});tabs.append(tabTransform);

  const panelSamples = document.createElement("div");
  panelSamples.className = "data-panel";
  const panelUpload = document.createElement("div");
  panelUpload.className = "data-panel";
  panelUpload.hidden = true;
  const panelSql = document.createElement("div");
  panelSql.className = "data-panel";
  panelSql.hidden = true;
  panelSql.append(createGuidanceCard("sql"));

  const tabDefs = [
    ["samples", tabSamples, panelSamples],
    ["upload", tabUpload, panelUpload],
    ["sql", tabSql, panelSql]
  ];
  // The SQL tab has its own card, so this one steps aside there.
  const dataGuidance = document.createElement("div");
  dataGuidance.append(createGuidanceCard("data"));
  function showTab(which) {
    dataGuidance.hidden = which === "sql";
    for (const [key, tab, panel] of tabDefs) {
      const active = key === which;
      tab.classList.toggle("active", active);
      panel.hidden = !active;
    }
    if (which === "sql") ensureSqlReady();
  }
  tabSamples.addEventListener("click", () => showTab("samples"));
  tabUpload.addEventListener("click", () => showTab("upload"));
  tabSql.addEventListener("click", () => showTab("sql"));

  // ── Samples panel: the bundled datasets this tile type can render ──
  // First option: follow the dashboard-wide default dataset (may be a CSV
  // dropped for all charts). Picking anything below overrides per tile.
  if (dashboard && typeof onDashboard === "function") {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "data-sample-btn" + (meta.dataset == null ? " current" : "");
    btn.textContent = `Dashboard default (${dashboard.name})`;
    btn.addEventListener("click", () => {
      onDashboard();
      closeDataPopover();
    });
    panelSamples.appendChild(btn);
  }
  for (const key of entry.datasets) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "data-sample-btn" + (meta.dataset === key ? " current" : "");
    btn.textContent = DATASET_LABELS[key] || key;
    btn.addEventListener("click", () => {
      onSample(key);
      closeDataPopover();
    });
    panelSamples.appendChild(btn);
  }

  // ── Upload panel ──
  const state = {
    fileName: null,
    columns: null,
    rawRows: null,
    mapping: {}
  };

  const dropLabel = document.createElement("label");
  dropLabel.className = "data-drop";
  const dropText = document.createElement("span");
  dropText.textContent = "Choose a CSV or JSON file";
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = ".csv,.json,text/csv,application/json";
  fileInput.hidden = true;
  dropLabel.append(dropText, fileInput);

  const fileNameEl = document.createElement("div");
  fileNameEl.className = "data-filename";
  fileNameEl.hidden = true;

  const errorEl = document.createElement("div");
  errorEl.className = "data-error";
  errorEl.setAttribute("role", "alert");
  errorEl.hidden = true;

  const mapWrap = document.createElement("div");
  mapWrap.className = "data-mapping";
  mapWrap.hidden = true;

  const previewWrap = document.createElement("div");
  previewWrap.className = "data-preview-wrap";
  previewWrap.hidden = true;
  const previewNote = document.createElement("div");
  previewNote.className = "data-preview-note";
  const previewTable = document.createElement("table");
  previewTable.className = "data-preview";
  previewWrap.append(previewNote, previewTable);

  const actions = document.createElement("div");
  actions.className = "data-actions";
  const applyBtn = document.createElement("button");
  applyBtn.type = "button";
  applyBtn.className = "data-apply";
  applyBtn.textContent = "Apply to tile";
  applyBtn.disabled = true;
  actions.appendChild(applyBtn);

  const sourceUrl = document.createElement("input");
  sourceUrl.type = "url";
  sourceUrl.placeholder = "https://example.com/data.csv";
  sourceUrl.setAttribute("aria-label", "Public CSV URL");
  const urlButton = document.createElement("button");
  urlButton.type = "button";
  urlButton.className = "data-import-source-button";
  urlButton.textContent = "Load CSV URL";
  const pasteArea = document.createElement("textarea");
  pasteArea.placeholder = "Paste spreadsheet cells here (tab-separated)";
  pasteArea.setAttribute("aria-label", "Paste tabular data");
  const pasteButton = document.createElement("button");
  pasteButton.type = "button";
  pasteButton.className = "data-import-source-button";
  pasteButton.textContent = "Preview pasted data";
  const sourceStatus = document.createElement("div");
  sourceStatus.className = "data-import-status";
  sourceStatus.setAttribute("role", "status");
  panelUpload.append(dropLabel, sourceUrl, urlButton, pasteArea, pasteButton, sourceStatus, fileNameEl, errorEl, mapWrap, previewWrap, actions);

  let uploadBusy = false;
  function setUploadBusy(busy, message = "") {
    uploadBusy = busy;
    panelUpload.querySelectorAll("input, textarea, select, button").forEach(control => { control.disabled = busy; });
    applyBtn.disabled = busy || !state.normalized || !state.fileName;
    sourceStatus.textContent = message;
  }

  function showError(msg) {
    state.normalized = null;
    errorEl.textContent = msg;
    errorEl.hidden = false;
    mapWrap.hidden = !state.columns;
    previewWrap.hidden = true;
    applyBtn.disabled = true;
  }

  function normalizationErrorMessage(error, mapping) {
    const message = error?.message || String(error);
    const column = message.match(/\bin\s+[“"]?([^:”",]+)[”"]?:/i)?.[1]?.trim();
    const field = column && entry.fields.find(item => mapping[item.key] === column);
    return field
      ? `Could not normalize ${field.label} from source column “${column}”: ${message}`
      : `Could not normalize the mapped fields: ${message}`;
  }

  function buildMappingUI() {
    mapWrap.innerHTML = "";
    if (entry.dynamicFields) {
      const note=document.createElement('p');note.textContent='All source columns are kept in their original order and cell types.';mapWrap.append(note);mapWrap.hidden=false;return;
    }
    for (const f of entry.fields) {
      const row = document.createElement("div");
      row.className = "data-field-row";
      const lab = document.createElement("span");
      lab.className = "data-field-label";
      lab.textContent = f.label;
      if (f.numeric) {
        const tag = document.createElement("em");
        tag.textContent = "numbers";
        lab.append(" ", tag);
      }
      if (f.optional) {
        const tag = document.createElement("em");
        tag.textContent = "optional";
        lab.append(" ", tag);
      }
      const sel = document.createElement("select");
      sel.setAttribute("aria-label",f.label);
      sel.dataset.fieldKey = f.key;
      const none = document.createElement("option");
      none.value = "";
      none.textContent = f.optional ? "— not mapped —" : "— choose —";
      sel.appendChild(none);
      for (const c of state.columns) {
        const opt = document.createElement("option");
        opt.value = c;
        opt.textContent = c;
        sel.appendChild(opt);
      }
      sel.value = state.mapping[f.key] || "";
      sel.addEventListener("change", () => {
        if (sel.value) state.mapping[f.key] = sel.value;
        else delete state.mapping[f.key];
        updatePreview();
      });
      row.append(lab, sel);
      mapWrap.appendChild(row);
    }
    mapWrap.hidden = false;
  }

  function updatePreview() {
    errorEl.hidden = true;
    const required = entry.fields.filter((f) => !f.optional);
    const missing = required.filter((f) => !state.mapping[f.key]);
    if (missing.length) {
      state.normalized = null;
      previewWrap.hidden = true;
      applyBtn.disabled = true;
      return;
    }
    let rows, dropped;
    try { ({ rows, dropped } = normalizeRows(entry, state.rawRows, state.mapping)); }
    catch (err) { showError(normalizationErrorMessage(err, state.mapping)); state.normalized = null; return; }
    state.normalized = rows;

    previewTable.innerHTML = "";
    const mappedKeys = entry.dynamicFields ? state.columns : entry.fields.filter((f) => state.mapping[f.key]).map((f) => f.key);
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    for (const k of mappedKeys) {
      const th = document.createElement("th");
      th.textContent = k;
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    const tbody = document.createElement("tbody");
    for (const r of rows.slice(0, 3)) {
      const tr = document.createElement("tr");
      for (const k of mappedKeys) {
        const td = document.createElement("td");
        let v = r[k];
        if (v instanceof Date) v = v.toISOString().slice(0, 10);
        td.textContent = v == null ? "—" : String(v);
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    previewTable.append(thead, tbody);

    previewNote.textContent =
      `${rows.length.toLocaleString()} rows` +
      (dropped ? ` · ${dropped.toLocaleString()} non-numeric value${dropped === 1 ? "" : "s"} blanked` : "") +
      " · showing first 3";
    previewWrap.hidden = false;
    applyBtn.disabled = uploadBusy;
  }

  function acceptParsed(name, { columns, rows }) {
    state.fileName = name;
    state.columns = columns;
    state.rawRows = rows;
    state.mapping = guessMapping(entry, columns);
    fileNameEl.textContent = `${name} — ${rows.length.toLocaleString()} rows, ${columns.length} columns`;
    fileNameEl.hidden = false;
    errorEl.hidden = true;
    buildMappingUI();
    updatePreview();
  }

  urlButton.addEventListener("click", async () => {
    if (uploadBusy) return;
    setUploadBusy(true, "Loading public CSV…");
    errorEl.hidden = true;
    try {
      const text = await fetchCsvText(sourceUrl.value);
      if (!pop.isConnected) return;
      acceptParsed("URL CSV", parseFile("data.csv", text));
      sourceStatus.textContent = "CSV loaded. Review the preview, then apply it to this tile.";
    } catch (err) {
      sourceStatus.textContent = "";
      showError(err.message);
    } finally { if (pop.isConnected) setUploadBusy(false, sourceStatus.textContent); }
  });

  pasteButton.addEventListener("click", async () => {
    if (uploadBusy) return;
    setUploadBusy(true, "Loading pasted table…");
    errorEl.hidden = true;
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
      if (!pop.isConnected) return;
      acceptParsed("Pasted table", parsePastedTable(pasteArea.value));
      sourceStatus.textContent = "Pasted table ready. Review the preview, then apply it to this tile.";
    } catch (err) {
      sourceStatus.textContent = "";
      showError(err.message);
    } finally { if (pop.isConnected) setUploadBusy(false, sourceStatus.textContent); }
  });

  async function handleChosenFile(file) {
    if (!file || uploadBusy) return;
    if (!(await confirmLargeFile(file.name, file.size))) { fileInput.value = ""; return; }
    setUploadBusy(true, `Reading ${file.name}…`);
    errorEl.hidden = true;
    try {
      const { columns, rows } = await readUpload(file,pop);
      if (!pop.isConnected) return;
      acceptParsed(file.name, { columns, rows });
    } catch (err) {
      state.fileName = null;
      state.columns = null;
      state.rawRows = null;
      state.normalized = null;
      fileNameEl.hidden = true;
      if (pop.isConnected) showError(err.message);
    } finally {
      fileInput.value = "";
      if (pop.isConnected) setUploadBusy(false);
    }
  }

  fileInput.addEventListener("change", () => handleChosenFile(fileInput.files[0]));

  // Desktop shell: clicking the label opens the native file dialog instead
  // of the hidden input; the picked file re-enters through handleChosenFile.
  if (isDesktop) {
    dropLabel.addEventListener("click", async (e) => {
      e.preventDefault();
      if (uploadBusy) return;
      const file = await pickDataFile();
      if (file) handleChosenFile(file);
    });
  }

  applyBtn.addEventListener("click", async () => {
    if (uploadBusy || !state.normalized || !state.fileName) return;
    const captured = structuredClone(state);
    setUploadBusy(true, "Applying upload…");
    applyBtn.textContent = "Applying…";
    try {
      const { id } = saveDataset({
        name: captured.fileName,
        columns: captured.columns,
        rows: captured.normalized,
        fieldKeys: entry.dynamicFields ? [...captured.columns] : entry.fields.map((f) => f.key),
        mapping: captured.mapping,
        raw: { columns: captured.columns, rows: captured.rawRows }
      });
      const persisted = await persistDataset(id);
      if (!pop.isConnected) return;
      onUpload({ id, name: captured.fileName, persisted });
      closeDataPopover();
    } catch (error) {
      if (pop.isConnected) showError(error.message);
    } finally {
      if (pop.isConnected) { applyBtn.textContent = "Apply to tile"; setUploadBusy(false); }
    }
  });

  // ── SQL panel: DuckDB-WASM queries over every registered table ──
  // The duckdb module (and its .wasm) loads lazily on first use — the SQL
  // tab triggers it, as does the first query tile render.
  const qstate = { sql: null, columns: null, rows: null, mapping: {}, normalized: null, chain: null };
  let sqlModule = null;
  let sqlReady = false;
  let sqlReadyPromise = null;
  let sqlRunning = false;

  const sqlTableWrap = document.createElement("div");
  sqlTableWrap.className = "data-sql-tables";
  const sqlTableNote = document.createElement("div");
  sqlTableNote.className = "data-sql-note";
  sqlTableNote.textContent = "Tables — click a name to insert it into the query:";
  const sqlTableList = document.createElement("div");
  sqlTableList.className = "data-sql-tablelist";
  sqlTableWrap.append(sqlTableNote, sqlTableList);

  const sqlInput = document.createElement("textarea");
  sqlInput.className = "data-sql-input";
  sqlInput.rows = 5;
  sqlInput.spellcheck = false;
  sqlInput.setAttribute("aria-label", "SQL query");
  // Seed the editor from the tile's CURRENT dataset, not the sample default:
  // a tile already bound to an upload queries its own table, and a query
  // tile reloads its saved SQL for editing. (Seeding always from the first
  // sample table made uploads feel ignored by the SQL tab.)
  function seedSqlInput() {
    if (isQueryRef(meta.dataset)) {
      const q = getQuery(meta.dataset.slice("query:".length));
      if (q && q.sql) {
        sqlInput.value = q.sql;
        if(q.chain) {qstate.chain=structuredClone(q.chain);sqlInput.readOnly=true;}
        return;
      }
    }
    if (isUploadRef(meta.dataset)) {
      sqlInput.value = starterQuery(uploadTableName(uploadId(meta.dataset)));
      return;
    }
    // A tile following the dashboard default queries the dashboard's table
    // when it has one (e.g. a dashboard-wide CSV); otherwise its sample.
    if (meta.dataset == null && dashboard && dashboard.table) {
      sqlInput.value = starterQuery(dashboard.table);
      return;
    }
    const key =
      meta.dataset && sampleTableName(meta.dataset) ? meta.dataset : entry.datasets[0];
    sqlInput.value = starterQuery(sampleTableName(key));
  }
  seedSqlInput();
  if(qstate.chain) {
    const note=document.createElement('p');note.className='data-sql-note';
    note.textContent='This SQL is compiled from a transform chain. Edit its steps in Transform. Run here to review and approve the query.';
    panelSql.append(note);
  }

  const sqlRunRow = document.createElement("div");
  sqlRunRow.className = "data-sql-runrow";
  const runBtn = document.createElement("button");
  runBtn.type = "button";
  runBtn.className = "data-sql-run";
  runBtn.textContent = "Run";
  runBtn.disabled = true;
  const sqlStatus = document.createElement("span");
  sqlStatus.className = "data-sql-status";
  sqlStatus.textContent = "Loading DuckDB…";
  const sqlRetryBtn = document.createElement("button");
  sqlRetryBtn.type = "button";
  sqlRetryBtn.className = "data-sql-retry";
  sqlRetryBtn.textContent = "Retry load";
  sqlRetryBtn.setAttribute("aria-label", "Retry loading the in-browser database");
  sqlRetryBtn.hidden = true;
  const cancelRun = document.createElement("button"); cancelRun.type = "button"; cancelRun.className = "control-button"; cancelRun.textContent = "Discard running result";
  cancelRun.onclick = () => { previewGate.invalidate(); qApplyBtn.disabled = true; sqlStatus.textContent = "Result discarded; wait for execution to finish before running again."; };
  sqlRunRow.append(runBtn, cancelRun, sqlStatus, sqlRetryBtn);

  const sqlError = document.createElement("div");
  sqlError.className = "data-error";
  sqlError.setAttribute("role", "alert");
  sqlError.hidden = true;

  const qMapWrap = document.createElement("div");
  qMapWrap.className = "data-mapping";
  qMapWrap.hidden = true;

  const qPreviewWrap = document.createElement("div");
  qPreviewWrap.className = "data-preview-wrap";
  qPreviewWrap.hidden = true;
  const qPreviewNote = document.createElement("div");
  qPreviewNote.className = "data-preview-note";
  const qPreviewTable = document.createElement("table");
  qPreviewTable.className = "data-preview";
  qPreviewWrap.append(qPreviewNote, qPreviewTable);

  const qActions = document.createElement("div");
  qActions.className = "data-actions";
  const qApplyBtn = document.createElement("button");
  qApplyBtn.type = "button";
  qApplyBtn.className = "data-apply";
  qApplyBtn.textContent = "Apply to tile";
  qApplyBtn.disabled = true;
  qActions.appendChild(qApplyBtn);

  panelSql.append(sqlTableWrap, sqlInput, sqlRunRow, sqlError, qMapWrap, qPreviewWrap, qActions);

  function showSqlError(msg) {
    sqlError.textContent = msg;
    sqlError.hidden = false;
    qMapWrap.hidden = !qstate.columns;
    qPreviewWrap.hidden = true;
    qApplyBtn.disabled = true;
  }

  function sqlNormalizationErrorMessage(error) {
    const message = error?.message || String(error);
    const column = message.match(/\bin\s+[“"]?([^:”",]+)[”"]?:/i)?.[1]?.trim();
    const field = column && entry.fields.find(item => qstate.mapping[item.key] === column);
    return field
      ? `Could not normalize ${field.label} from SQL result column “${column}”: ${message}`
      : `Could not normalize the SQL result fields: ${message}`;
  }

  function buildTableList() {
    sqlTableList.innerHTML = "";
    for (const t of sqlModule.listTables()) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "data-sql-table";
      chip.title = `${t.label} — click to insert into the query`;
      const code = document.createElement("code");
      code.textContent = t.name;
      const lab = document.createElement("span");
      lab.textContent = t.label;
      chip.append(code, document.createTextNode(" "), lab);
      chip.addEventListener("click", () => {
        if(sqlInput.readOnly)return;
        const s = sqlInput.selectionStart ?? sqlInput.value.length;
        const e = sqlInput.selectionEnd ?? s;
        sqlInput.value = sqlInput.value.slice(0, s) + t.name + sqlInput.value.slice(e);
        sqlInput.focus();
        markSqlDirty();
      });
      sqlTableList.appendChild(chip);
    }
  }

  async function ensureSqlReady() {
    if (sqlReadyPromise) return sqlReadyPromise;

    const initialLoad = !sqlReady;
    sqlRetryBtn.hidden = true;
    sqlError.hidden = true;
    sqlError.textContent = "";
    if (initialLoad) {
      runBtn.disabled = true;
      sqlStatus.textContent = "Loading DuckDB…";
    }

    const slowTimer = initialLoad
      ? window.setTimeout(() => {
          sqlStatus.textContent = "Still loading the in-browser database (one-time ~39 MB download)…";
        }, 5000)
      : null;

    sqlReadyPromise = (async () => {
    try {
      if (!sqlModule) sqlModule = await import("../data/duckdb.js");
      await sqlModule.ensureTables();
      buildTableList(); // rebuild every time: uploads may have added tables
      sqlReady = true;
      runBtn.disabled = false;
      if (!sqlRunning) sqlStatus.textContent = "DuckDB ready";
      return true;
    } catch (err) {
      sqlReady = false;
      runBtn.disabled = true;
      sqlStatus.textContent = "DuckDB failed to load";
      sqlRetryBtn.hidden = false;
      showSqlError(err && err.message ? err.message : String(err));
      return false;
    } finally {
      if (slowTimer != null) window.clearTimeout(slowTimer);
      sqlReadyPromise = null;
    }
    })();
    return sqlReadyPromise;
  }

  sqlRetryBtn.addEventListener("click", () => { ensureSqlReady(); });

  const previewGate = createPreviewGate(datasetVersion);
  releaseRevision = subscribeDatasetChanges(() => { previewGate.invalidate(); qApplyBtn.disabled = true; sqlStatus.textContent = "Data changed — Run again"; });
  function markSqlDirty() {
    previewGate.invalidate();
    qApplyBtn.disabled = true;
    // The SQL changed after the last Run: Apply must not save stale results.
    if (qstate.sql != null && sqlInput.value !== qstate.sql) {
      qApplyBtn.disabled = true;
      if (!sqlRunning) sqlStatus.textContent = "Edited — Run again to apply";
    }
  }
  sqlInput.addEventListener("input", markSqlDirty);

  function buildQueryMappingUI() {
    qMapWrap.innerHTML = "";
    if (entry.dynamicFields) {
      const note=document.createElement('p');note.textContent='All query result columns are kept in their original order and cell types.';qMapWrap.append(note);qMapWrap.hidden=false;return;
    }
    for (const f of entry.fields) {
      const row = document.createElement("div");
      row.className = "data-field-row";
      const lab = document.createElement("span");
      lab.className = "data-field-label";
      lab.textContent = f.label;
      if (f.numeric) {
        const tag = document.createElement("em");
        tag.textContent = "numbers";
        lab.append(" ", tag);
      }
      if (f.optional) {
        const tag = document.createElement("em");
        tag.textContent = "optional";
        lab.append(" ", tag);
      }
      const sel = document.createElement("select");
      sel.dataset.fieldKey = f.key;
      sel.setAttribute("aria-label", `Map SQL result column to ${f.label}`);
      const none = document.createElement("option");
      none.value = "";
      none.textContent = f.optional ? "— not mapped —" : "— choose —";
      sel.appendChild(none);
      for (const c of qstate.columns) {
        const opt = document.createElement("option");
        opt.value = c;
        opt.textContent = c;
        sel.appendChild(opt);
      }
      sel.value = qstate.mapping[f.key] || "";
      sel.addEventListener("change", () => {
        if (sel.value) qstate.mapping[f.key] = sel.value;
        else delete qstate.mapping[f.key];
        updateQueryPreview();
      });
      row.append(lab, sel);
      qMapWrap.appendChild(row);
    }
    qMapWrap.hidden = false;
  }

  function updateQueryPreview() {
    sqlError.hidden = true;
    if (!previewGate.eligible(sqlInput.value) || sqlRunning) { qApplyBtn.disabled = true; return; }
    const required = entry.fields.filter((f) => !f.optional);
    const missing = required.filter((f) => !qstate.mapping[f.key]);
    if (missing.length) {
      qPreviewWrap.hidden = true;
      qApplyBtn.disabled = true;
      return;
    }
    let rows, dropped;
    try { ({ rows, dropped } = normalizeRows(entry, qstate.rows, qstate.mapping)); }
    catch (err) { showSqlError(sqlNormalizationErrorMessage(err)); previewGate.invalidate(); qstate.normalized = null; return; }
    qstate.normalized = rows;

    qPreviewTable.innerHTML = "";
    const mappedKeys = entry.dynamicFields ? qstate.columns : entry.fields.filter((f) => qstate.mapping[f.key]).map((f) => f.key);
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    for (const k of mappedKeys) {
      const th = document.createElement("th");
      th.textContent = k;
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    const tbody = document.createElement("tbody");
    for (const r of rows.slice(0, 5)) {
      const tr = document.createElement("tr");
      for (const k of mappedKeys) {
        const td = document.createElement("td");
        let v = r[k];
        if (v instanceof Date) v = v.toISOString().slice(0, 10);
        td.textContent = v == null ? "—" : String(v);
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    qPreviewTable.append(thead, tbody);

    qPreviewNote.textContent =
      `${rows.length.toLocaleString()} rows` +
      (dropped ? ` · ${dropped.toLocaleString()} non-numeric value${dropped === 1 ? "" : "s"} blanked` : "") +
      " · showing first 5";
    qPreviewWrap.hidden = false;
    qApplyBtn.disabled = false;
  }

  runBtn.addEventListener("click", async () => {
    if (sqlRunning) return;
    const request = previewGate.begin(sqlInput.value);
    qApplyBtn.disabled = true;
    qstate.normalized = null;
    sqlRunning = true;
    runBtn.disabled = true;
    sqlError.hidden = true;
    sqlStatus.textContent = "Running…";
    try {
      const parameters=structuredClone(getParameters());
      const parameterToken=JSON.stringify(parameters);
      const result=qstate.chain
        ? await sqlModule.previewTransformChain(qstate.chain,parameters,{sampleOnly:false})
        : await sqlModule.runQuery(substituteParameters(request.sql,parameters));
      if(result.errors?.length)throw new Error(result.errors.join(' '));
      const {columns,rows}=result;
      if (!pop.isConnected || !previewGate.accept(request, sqlInput.value)) { sqlStatus.textContent = "Edited or data changed — Run again"; return; }
      if(parameterToken!==JSON.stringify(getParameters())) {previewGate.invalidate();sqlStatus.textContent='Parameters changed — Run again';return;}
      if(qstate.chain) {
        qstate.chain=result.chain;sqlInput.value=result.sql;
        // Only a successfully reviewed result may refresh the compiled artifact.
        previewGate.accept(previewGate.begin(result.sql),result.sql);
      }
      qstate.sql = qstate.chain?result.sql:request.sql;
      qstate.columns = columns;
      qstate.rows = rows;
      qstate.mapping = qstate.chain?{...qstate.chain.outputMapping}:guessMapping(entry, columns);
      sqlStatus.textContent = `${rows.length.toLocaleString()} row${rows.length === 1 ? "" : "s"}`;
      buildQueryMappingUI();
      sqlRunning = false;
      updateQueryPreview();
    } catch (err) {
      previewGate.invalidate();
      qstate.normalized = null;
      qApplyBtn.disabled = true;
      qstate.sql = null;
      qstate.columns = null;
      qstate.rows = null;
      showSqlError(err && err.message ? err.message : String(err));
      sqlStatus.textContent = "Error";
    } finally {
      sqlRunning = false;
      runBtn.disabled = false;
    }
  });

  qApplyBtn.addEventListener("click", () => {
    if (!previewGate.eligible(sqlInput.value) || sqlRunning || !qstate.normalized || qstate.sql == null) { qApplyBtn.disabled = true; return; }
    const { id, name, persisted } = saveQuery({
      ...(qstate.chain?{chain:{...qstate.chain,outputMapping:{...qstate.mapping}}}:{}),
      sql: qstate.sql,
      // Plain SQL records the uploads its SQL reads, not every upload in the
      // store (Mythos F1). The HTML export re-derives this from the SQL anyway.
      dependencies: qstate.chain?qstate.chain.source.dependencies:queryUploadRefs(qstate.sql, listDatasets().map(ds => ds.id)),
      columns: qstate.columns,
      fieldKeys: entry.dynamicFields ? [...qstate.columns] : entry.fields.map((f) => f.key),
      mapping: { ...qstate.mapping }
    });
    onQuery({ id, name, persisted });
    closeDataPopover();
  });

  // If this tile already runs a query, land on the SQL tab.
  if (isQueryRef(meta.dataset)) showTab("sql");

  pop.append(head, dataGuidance, tabs, panelSamples, panelUpload, panelSql);
  document.body.appendChild(pop);

  // Position under the anchor, clamped to the viewport.
  popEl = pop;
  releaseFocus = focusDialog(pop,anchor);
  popAnchor = anchor;
  document.addEventListener("pointerdown", onDocPointerDown, true);
  document.addEventListener("keydown", onDocKeyDown);
  releasePosition = anchorPopover(pop, anchor);
}
