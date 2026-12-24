import { focusDialog } from "./focus.js";
import { anchorPopover } from "./anchoredPopover.js";
// Dashboard-wide default dataset popover: pick one CSV (or sample) that all
// charts follow, instead of binding data tile by tile. Tiles with an explicit
// per-tile dataset keep it; tiles on the default re-resolve on every render.
//
// Reuses the tile Data popover's CSS classes so it matches automatically.

import { DATASET_LABELS } from "../tiles/registry.js";
import { readUpload } from "../data/readUpload.js";
import { isDesktop } from "../desktop/bridge.js";
import { confirmLargeFile, pickDataFile } from "../desktop/intake.js";
import { fetchCsvText, parsePastedTable } from "../data/importSource.js";
import { parseFile } from "../data/parse.js";
import { profileRows } from "../data/profile.js";
import { listDatasets } from "../data/store.js";

let releaseFocus = null;
let releasePosition = null;
let popEl = null;
let popAnchor = null;

export function closeDashboardPopover() {
  if (popEl) {
    releaseFocus?.(); releaseFocus = null;
    releasePosition?.(); releasePosition = null;
    popEl.remove();
    popEl = null;
    popAnchor = null;
    document.removeEventListener("pointerdown", onDocPointerDown, true);
    document.removeEventListener("keydown", onDocKeyDown);
  }
}

function onDocPointerDown(e) {
  if (!popEl) return;
  if (popAnchor && popAnchor.contains(e.target)) return;
  if (!popEl.contains(e.target)) closeDashboardPopover();
}

function onDocKeyDown(e) {
  if (e.key === "Escape") closeDashboardPopover();
}

/**
 * @param current {kind:"samples"} | {kind:"dataset", ref} — the active default
 * @param currentName string — the active default's display name, whatever its source
 * @param sampleKeys string[] — sample dataset keys to offer
 * @param onSelect({kind, ref}) — user picked an existing dataset/default
 * @param onUpload({name, columns, rows, profile}) — user dropped a CSV/JSON (raw rows);
 *   the caller persists it and makes it the default
 */
export function toggleDashboardPopover({ anchor, current, currentName, sampleKeys, bindingCounts = { following: 0, ownData: 0 }, onSelect, onUpload, onFailure }) {
  if (popEl && popAnchor === anchor) {
    closeDashboardPopover();
    return;
  }
  closeDashboardPopover();

  const pop = document.createElement("div");
  pop.className = "data-popover";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Dashboard data");

  const head = document.createElement("div");
  head.className = "data-pop-head";
  const title = document.createElement("span");
  title.textContent = "Dashboard data";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "data-pop-close";
  closeBtn.textContent = "×";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.addEventListener("click", closeDashboardPopover);
  head.append(title, closeBtn);

  const body = document.createElement("div");
  body.className = "data-panel";

  function heading(text) {
    const node = document.createElement("h3");
    node.className = "data-section-title";
    node.textContent = text;
    body.appendChild(node);
  }

  // What the dashboard uses now, even when it is not one of the options below.
  heading("Current");
  const active = document.createElement("div");
  active.className = "data-current";
  active.setAttribute("aria-current", "true");
  active.textContent = currentName;
  const note = document.createElement("div");
  note.className = "data-sql-note";
  const following = bindingCounts.following || 0;
  const ownData = bindingCounts.ownData || 0;
  note.textContent = `${following} ${following === 1 ? "tile follows" : "tiles follow"} dashboard data and ${ownData} ${ownData === 1 ? "uses its" : "use their"} own data.`;
  body.append(active, note);

  const isCurrent = (kind, ref) =>
    current.kind === kind && (kind === "samples" || current.ref === ref);

  function optionBtn(label, selected, onClick) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "data-sample-btn" + (selected ? " current" : "");
    btn.textContent = label;
    btn.addEventListener("click", () => {
      onClick();
      closeDashboardPopover();
    });
    body.appendChild(btn);
    return btn;
  }

  heading("Add or replace");

  // ── Upload a new CSV/JSON as the dashboard dataset ──
  const dropLabel = document.createElement("label");
  dropLabel.className = "data-drop";
  const dropText = document.createElement("span");
  dropText.textContent = "Drop a CSV here, or click to choose a file";
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = ".csv,.json,text/csv,application/json";
  fileInput.hidden = true;
  dropLabel.append(dropText, fileInput);
  body.appendChild(dropLabel);

  const err = document.createElement("div");
  err.className = "data-error";
  err.hidden = true;
  body.appendChild(err);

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
  pasteButton.textContent = "Import pasted data";
  const sourceStatus = document.createElement("div");
  sourceStatus.className = "data-import-status";
  sourceStatus.setAttribute("role", "status");
  body.append(sourceUrl, urlButton, pasteArea, pasteButton, sourceStatus);

  const uploads = listDatasets();
  if (uploads.length) {
    heading("Your uploads");
    for (const ds of uploads) {
      optionBtn(
        `${ds.name} — ${ds.rows.length.toLocaleString()} rows`,
        isCurrent("dataset", `upload:${ds.id}`),
        () => onSelect({ kind: "dataset", ref: `upload:${ds.id}` })
      );
    }
  }

  heading("Samples (choosing one replaces the dashboard data)");
  optionBtn("Tile samples (each chart's own sample data)", isCurrent("samples"), () =>
    onSelect({ kind: "samples" })
  );

  for (const key of sampleKeys) {
    optionBtn(DATASET_LABELS[key] || key, isCurrent("dataset", key), () =>
      onSelect({ kind: "dataset", ref: key })
    );
  }

  async function handleFile(file) {
    if (!(await confirmLargeFile(file.name, file.size))) { fileInput.value = ""; return; }
    err.hidden = true;
    dropText.textContent = `Reading ${file.name}…`;
    try {
      const { columns, rows, profile } = await readUpload(file,pop);
      if (!pop.isConnected) return;
      await onUpload({ name: file.name, columns, rows, profile });
      closeDashboardPopover();
    } catch (e) {
      const message = e && e.message ? e.message : String(e);
      err.textContent = message;
      onFailure?.(message);
      err.hidden = false;
      dropText.textContent = "Drop a CSV here, or click to choose a file";
    }
    fileInput.value = "";
  }

  fileInput.addEventListener("change", () => {
    if (fileInput.files[0]) handleFile(fileInput.files[0]);
  });

  // Desktop shell: clicking the label opens the native file dialog instead
  // of the hidden input; the picked file re-enters through handleFile.
  if (isDesktop) {
    dropLabel.addEventListener("click", async (e) => {
      e.preventDefault();
      const file = await pickDataFile();
      if (file) handleFile(file);
    });
  }

  urlButton.addEventListener("click", async () => {
    urlButton.disabled = true;
    err.hidden = true;
    sourceStatus.textContent = "Fetching public CSV…";
    try {
      const text = await fetchCsvText(sourceUrl.value);
      if (!pop.isConnected) return;
      const { columns, rows } = parseFile("data.csv", text);
      const profile = profileRows(columns, rows);
      await onUpload({ name: "URL CSV", columns, rows, profile });
      closeDashboardPopover();
    } catch (e) {
      const message = e?.message || String(e);
      err.textContent = message;
      onFailure?.(message);
      err.hidden = false;
      sourceStatus.textContent = "";
    } finally { urlButton.disabled = false; }
  });

  pasteButton.addEventListener("click", async () => {
    err.hidden = true;
    sourceStatus.textContent = "Validating pasted table…";
    try {
      const { columns, rows } = parsePastedTable(pasteArea.value);
      const profile = profileRows(columns, rows);
      await onUpload({ name: "Pasted table", columns, rows, profile });
      closeDashboardPopover();
    } catch (e) {
      const message = e?.message || String(e);
      err.textContent = message;
      onFailure?.(message);
      err.hidden = false;
      sourceStatus.textContent = "";
    }
  });
  dropLabel.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropLabel.classList.add("dragging");
  });
  dropLabel.addEventListener("dragleave", () => dropLabel.classList.remove("dragging"));
  dropLabel.addEventListener("drop", (e) => {
    e.preventDefault();
    dropLabel.classList.remove("dragging");
    if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
  });

  pop.append(head, body);
  document.body.appendChild(pop);

  releasePosition = anchorPopover(pop, anchor);

  popEl = pop;
  releaseFocus = focusDialog(pop,anchor);
  popAnchor = anchor;
  document.addEventListener("pointerdown", onDocPointerDown, true);
  document.addEventListener("keydown", onDocKeyDown);
}
