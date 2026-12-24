import { TILE_TYPES } from "../tiles/registry.js";
import { LIMITS } from "../data/limits.js";
import { droppedCount, withDroppedCount } from "../data/dataQuality.js";
import { normalizeRows } from "../tiles/normalize.js";
import { focusDialog } from "./focus.js";

let activeDialog = null;
let releaseFocus = null;

function formatDistinct(field) {
  return field.distinctCount == null ? "more than 100" : field.distinctCount.toLocaleString();
}

// A category column with this many values is worth totalling into bars; a donut
// stays readable only up to its six slices.
const GROUP_VALUES = Object.freeze({ min: 2, bar: 12, donut: 6 });

/** Column name as words: "monthly_sales" and "monthlySales" → "monthly sales".
 *  Acronyms keep their capitals. For titles only; mappings keep the raw name. */
export function humanizeColumn(name) {
  const words = String(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-.\s]+/g, " ")
    .trim()
    .split(" ")
    .map((word) => (word.length > 1 && word === word.toUpperCase() ? word : word.toLowerCase()));
  return words.join(" ") || String(name);
}

const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);

function suggestionTitle(type, mapping, profile) {
  const word = (key) => humanizeColumn(mapping[key]);
  if (type === "line") return sentence(`${word("value")} over ${word("date")}`);
  if (type === "scatter") return sentence(`${word("x")} vs. ${word("y")}`);
  if (type === "donut") return sentence(`share of ${word("value")} by ${word("label")}`);
  if (type === "kpi") return sentence(`rows and total ${word("value")}`);
  const field = profile.fields.find((item) => item.name === mapping.label);
  const oneRowEach = field?.distinctCount === profile.rowCount;
  return sentence(`${oneRowEach ? "" : "total "}${word("value")} by ${word("label")}`);
}

// Group rows by the mapped category and sum the mapped value, in first-seen
// order. Blank categories keep their own "(blank)" group so no row disappears
// from the total. The category also stays under its own column name, so a
// dashboard filter on that column still reaches the chart.
function sumByCategory(rows, category) {
  const totals = new Map();
  for (const row of rows) {
    const label = row.label == null || row.label.trim() === "" ? "(blank)" : row.label;
    const total = totals.get(label) ?? null;
    totals.set(label, row.value == null ? total : (total ?? 0) + row.value);
  }
  return [...totals].map(([label, value]) => ({ [category]: label, label, value }));
}

/** Chart rows for one suggestion, with the dataset record fields that describe
 *  them. Bars and donuts total repeated categories; a file that already has one
 *  row per category is charted as it is. The KPI counts rows and totals the value. */
export function suggestionDataset({ type, mapping }, raw) {
  const entry = TILE_TYPES[type];
  const fieldKeys = entry.fields.map((field) => field.key);
  if (type === "kpi") {
    const values = normalizeRows(TILE_TYPES.bar, raw.rows, { value: mapping.value }).rows;
    const total = values.reduce((sum, row) => sum + (row.value ?? 0), 0);
    const show = (number) => number.toLocaleString(undefined, { maximumFractionDigits: 2 });
    // No raw file here: two cards beside a two-row file would be read as that
    // file's rows when a card's records are inspected.
    return {
      columns: ["label", "value"],
      rows: withDroppedCount([
        { label: "Rows", value: show(raw.rows.length) },
        { label: sentence(`total ${humanizeColumn(mapping.value)}`), value: show(total) }
      ], droppedCount(values)),
      fieldKeys,
      mapping: { label: "label", value: "value" },
      raw: null
    };
  }
  let { rows } = normalizeRows(entry, raw.rows, mapping);
  if (type === "bar" || type === "donut") {
    const grouped = sumByCategory(rows, mapping.label);
    if (grouped.length < rows.length) rows = withDroppedCount(grouped, droppedCount(rows));
  }
  return { columns: raw.columns, rows, fieldKeys, mapping: { ...mapping }, raw };
}

// A donut needs nonnegative parts and a positive total, which the profile does
// not record, so check the totals themselves.
function donutFits(mapping, rows) {
  if (!rows) return true;
  try {
    const parts = suggestionDataset({ type: "donut", mapping }, { columns: [], rows }).rows.map((row) => row.value ?? 0);
    return parts.every((value) => value >= 0) && parts.some((value) => value > 0);
  } catch { return false; }
}

export function buildSuggestions(profile, rows = null) {
  const suggestions = [];
  const numeric = profile.fields.filter((field) => field.kind === "number");
  const categories = profile.fields.filter((field) => field.kind === "category");
  const dates = profile.fields.filter((field) => field.kind === "date" && field.uniqueDates);
  const valueField = numeric[0];

  function add(type, mapping, reason) {
    suggestions.push({ type, mapping, title: suggestionTitle(type, mapping, profile), reason, label: TILE_TYPES[type].label });
  }

  const dateField = dates.find((field) => field.distinctCount !== 1);
  if (dateField && valueField && profile.rowCount > 1) {
    add("line", { date: dateField.name, value: valueField.name }, `Uses ${dateField.name} and the detected numeric measure. Each date occurs once.`);
  }

  const groupable = (max) => categories.find((field) => field.distinctCount >= GROUP_VALUES.min && field.distinctCount <= max);
  const oneRowEach = profile.rowCount <= LIMITS.categories
    ? categories.find((field) => field.distinctCount === profile.rowCount)
    : null;
  const barField = oneRowEach || groupable(GROUP_VALUES.bar);
  if (barField && valueField) {
    add("bar", { label: barField.name, value: valueField.name }, barField === oneRowEach
      ? `Compares ${barField.name} across ${formatDistinct(barField)} distinct rows.`
      : `Adds up ${valueField.name} for each of the ${formatDistinct(barField)} values in ${barField.name}.`);
  }

  if (numeric.length >= 2 && profile.rowCount >= 3) {
    const [x, y] = numeric;
    add("scatter", { x: x.name, y: y.name }, "Compares two detected numeric fields; plotted marks follow the app's visible sampling notice.");
  }

  const donutField = groupable(GROUP_VALUES.donut);
  if (donutField && valueField) {
    const mapping = { label: donutField.name, value: valueField.name };
    if (donutFits(mapping, rows)) add("donut", mapping, `Shows how the ${valueField.name} total divides among the ${formatDistinct(donutField)} values in ${donutField.name}.`);
  }

  if (valueField) {
    add("kpi", { value: valueField.name }, `Counts the rows and adds up ${valueField.name}.`);
  }

  return suggestions.slice(0, 3);
}

export function closeGuidedStart() {
  if (!activeDialog) return;
  const dialog = activeDialog;
  activeDialog = null;
  dialog.remove();
  releaseFocus?.();
  releaseFocus = null;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function profileSummary(profile) {
  const wrap = element("div", "guided-summary");
  const stats = element("div", "guided-stats");
  stats.append(
    element("strong", "", profile.rowCount.toLocaleString()),
    element("span", "", "rows"),
    element("strong", "", profile.fields.length.toLocaleString()),
    element("span", "", "columns")
  );
  wrap.append(stats);

  const note = element("p", "guided-note", `Column types were inferred from ${profile.sampledRows.toLocaleString()} evenly spaced rows; missing-value counts cover the full file.`);
  wrap.append(note);

  const list = element("div", "guided-fields");
  list.setAttribute("role", "list");
  for (const field of profile.fields) {
    const row = element("div", "guided-field");
    row.setAttribute("role", "listitem");
    row.append(
      element("span", "guided-field-name", field.name),
      element("span", "guided-field-kind", field.kind.replaceAll("-", " ")),
      element("span", "guided-field-meta", `${field.missingCount.toLocaleString()} missing · ${formatDistinct(field)} distinct`)
    );
    list.append(row);
  }
  wrap.append(list);
  return wrap;
}

function mappingControls(suggestion, profile) {
  const fields = profile.fields;
  const row = element("div", "guided-mapping");
  const requirements = TILE_TYPES[suggestion.type].fields.filter((field) => !field.optional && Object.hasOwn(suggestion.mapping, field.key));
  for (const requirement of requirements) {
    const expected = requirement.numeric || suggestion.type === "kpi" ? "number" : requirement.key === "date" ? "date" : requirement.key === "label" ? "category" : null;
    let candidates = fields.filter((field) => expected ? field.kind === expected : ["category", "identifier"].includes(field.kind));
    if (suggestion.type === "scatter") {
      const otherKey = requirement.key === "x" ? "y" : "x";
      candidates = candidates.filter((field) => field.name !== suggestion.mapping[otherKey] || field.name === suggestion.mapping[requirement.key]);
    }
    const label = element("label", "guided-map-label", requirement.label);
    const select = document.createElement("select");
    select.setAttribute("aria-label", `${suggestion.label}: ${requirement.label}`);
    for (const field of candidates) {
      if (requirement.key === "date" && !field.uniqueDates) continue;
      const option = document.createElement("option");
      option.value = field.name;
      option.textContent = field.name;
      option.selected = field.name === suggestion.mapping[requirement.key];
      select.append(option);
    }
    if (!select.value && select.options.length) select.selectedIndex = 0;
    if (select.value) suggestion.mapping[requirement.key] = select.value;
    select.addEventListener("change", () => {
      suggestion.mapping[requirement.key] = select.value;
      suggestion.title = suggestionTitle(suggestion.type, suggestion.mapping, profile);
      label.closest(".guided-suggestion")?.querySelector(".guided-suggestion-copy strong")?.replaceChildren(document.createTextNode(suggestion.title));
    });
    label.append(select);
    row.append(label);
  }
  return row;
}

function button(className, text, onClick) {
  const node = element("button", className, text);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

/** @param boardHasTiles () => boolean — building then asks, in this dialog,
 *    whether to replace the dashboard; onApply receives mode "replace" or "keep".
 *  @param rows the uploaded rows, used to check that a suggested donut can draw */
export function openGuidedStart({ name, id, profile, rows = null, boardHasTiles = () => false, onUseData, onApply, onKeep }) {
  closeGuidedStart();
  let applying = false;
  let usedData = false;
  const suggestions = buildSuggestions(profile, rows);
  // Leaving keeps the dashboard, unless the data was already made its default.
  const leave = () => {
    if (applying) return;
    if (!usedData) onKeep();
    closeGuidedStart();
  };
  const backdrop = element("div", "guided-backdrop");
  const dialog = element("section", "guided-dialog");
  dialog.setAttribute("aria-label", "Review uploaded data and dashboard suggestions");
  dialog.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || applying) return;
    if (view === "confirm") showView(confirmReturn);
    else leave();
  });
  backdrop.addEventListener("pointerdown", (event) => {
    if (event.target === backdrop) leave();
  });

  const head = element("header", "guided-head");
  const headingGroup = element("div", "");
  headingGroup.append(element("h2", "", "Your data is ready"), element("p", "", name));
  const close = button("guided-close", "×", leave);
  close.setAttribute("aria-label", "Close upload summary");
  head.append(headingGroup, close);

  const content = element("div", "guided-content");
  content.append(profileSummary(profile));
  content.append(element("h3", "guided-section-title", "Suggested charts"));
  content.append(element("p", "guided-note", "Suggestions are based on column names and sampled values. Review the fields before building; the uploaded file is unchanged."));

  const choices = [];
  if (suggestions.length) {
    const cards = element("div", "guided-suggestions");
    for (const suggestion of suggestions) {
      const label = element("label", "guided-suggestion");
      const check = document.createElement("input");
      check.type = "checkbox";
      check.checked = true;
      check.value = suggestion.type;
      const copy = element("span", "guided-suggestion-copy");
      copy.append(
        element("strong", "", suggestion.title),
        element("span", "guided-suggestion-type", suggestion.label),
        element("span", "guided-suggestion-reason", suggestion.reason)
      );
      copy.append(mappingControls(suggestion, profile));
      label.append(check, copy);
      cards.append(label);
      choices.push({ check, suggestion });
    }
    content.append(cards);
  } else {
    content.append(element("p", "guided-empty", "No chart suggestion met the conservative mapping rules. You can still use this file with the existing chart tools, templates, or SQL."));
  }
  const buildError = element("p", "guided-build-error");
  buildError.setAttribute("role", "alert");
  buildError.tabIndex = -1;
  buildError.hidden = true;
  content.append(buildError);

  const keep = button("guided-secondary", "Keep current dashboard", leave);
  const use = button("guided-secondary", "Set as dashboard data", () => {
    if (applying) return;
    onUseData();
    usedData = true;
    showView("used");
  });
  const apply = button("guided-primary", "Build selected charts", requestBuild);
  apply.disabled = choices.length === 0;

  // The dialog's three states. Each has its own body and actions; the review
  // stays in the page while hidden, so the chosen charts and fields survive.
  const usedBody = element("div", "guided-content guided-message");
  usedBody.append(
    element("h3", "", `Dashboard data is now ${name}.`),
    element("p", "", "Tiles that follow the dashboard default will use it.")
  );
  const usedBuild = button("guided-primary", "Build selected charts", requestBuild);
  usedBuild.hidden = choices.length === 0;

  const confirmBody = element("div", "guided-content guided-message");
  confirmBody.append(
    element("h3", "", "Replace the current dashboard?"),
    element("p", "", "Replace removes every tile on every page. Keep both adds the new charts below the tiles on this page."),
    element("p", "guided-note", "Export JSON first if you want to keep a separate copy.")
  );

  const footers = {
    review: [keep, use, apply],
    used: [button("guided-secondary", "Done", leave), usedBuild],
    confirm: [
      button("guided-secondary", "Cancel", () => showView(confirmReturn)),
      button("guided-secondary", "Keep both", () => build("keep")),
      button("guided-primary", "Replace", () => build("replace"))
    ]
  };
  const bodies = { review: content, used: usedBody, confirm: confirmBody };
  const footer = element("footer", "guided-actions");
  let view = "review";
  let confirmReturn = "review";

  function showView(next, { focus = true } = {}) {
    view = next;
    for (const [key, body] of Object.entries(bodies)) body.hidden = key !== next;
    footer.replaceChildren(...footers[next]);
    if (!focus) return;
    // Read the new state out before its buttons are reached.
    const target = next === "review" ? apply : bodies[next].querySelector("h3");
    if (next !== "review") target.tabIndex = -1;
    target.focus();
  }

  const selected = () => choices.filter((choice) => choice.check.checked).map((choice) => choice.suggestion);
  for (const { check } of choices) check.addEventListener("change", () => {
    apply.disabled = usedBuild.disabled = !selected().length;
  });

  function requestBuild() {
    if (applying || !selected().length) return;
    if (!boardHasTiles()) { build("replace"); return; }
    confirmReturn = view;
    showView("confirm");
  }

  function build(mode) {
    if (applying) return;
    applying = true;
    showView("review", { focus: false });
    buildError.hidden = true;
    buildError.textContent = "";
    const controls = [...dialog.querySelectorAll("input, select, textarea, button")];
    const initiallyDisabled = new Map(controls.map((control) => [control, control.disabled]));
    for (const control of controls) control.disabled = true;
    apply.textContent = "Building…";
    const fail = (message) => {
      applying = false;
      for (const control of controls) control.disabled = initiallyDisabled.get(control);
      apply.textContent = "Build selected charts";
      buildError.textContent = message;
      buildError.hidden = false;
      buildError.focus();
    };
    Promise.resolve(onApply({ id, name, suggestions: selected(), mode })).then((result) => {
      if (result?.error) fail(result.error);
      else closeGuidedStart();
    }).catch((error) => fail(`Build step failed: ${error?.message || String(error)}`));
  }

  showView("review", { focus: false });
  dialog.append(head, content, usedBody, confirmBody, footer);
  backdrop.append(dialog);
  document.body.append(backdrop);
  activeDialog = backdrop;
  releaseFocus = focusDialog(dialog, document.activeElement);
}
