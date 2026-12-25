import { focusDialog } from "./focus.js";
import { anchorPopover } from "./anchoredPopover.js";
// Theme picker popover: lists the available visual themes with a small
// color preview each. Appended to document.body with fixed positioning.
// One popover open at a time (same conventions as the data popovers).

import { THEMES, TEXT_SIZES } from "../themes/themes.js";

let releaseFocus = null;
let releasePosition = null;
let popEl = null;
let popAnchor = null;

export function closeThemePopover() {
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
  if (!popEl.contains(e.target)) closeThemePopover();
}

function onDocKeyDown(e) {
  if (e.key === "Escape") closeThemePopover();
}

export function toggleThemePopover({ anchor, current, onSelect, textSize, onTextSize }) {
  if (popEl && popAnchor === anchor) {
    closeThemePopover();
    return;
  }
  closeThemePopover();
  openThemePopover({ anchor, current, onSelect, textSize, onTextSize });
}

// Text size sits under the themes and keeps the popover open, so the sizes can
// be compared in place.
function textSizeControl(current, onTextSize) {
  const label = document.createElement("strong");
  label.id = "text-size-label";
  label.className = "theme-name";
  label.textContent = "Text size";
  const group = document.createElement("div");
  group.className = "data-tabs";
  group.setAttribute("role", "group");
  group.setAttribute("aria-labelledby", label.id);
  const mark = (id) => {
    for (const btn of group.children) {
      const on = btn.dataset.textSize === id;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    }
  };
  for (const size of TEXT_SIZES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "data-tab";
    btn.dataset.textSize = size.id;
    btn.textContent = size.name;
    btn.addEventListener("click", () => {
      mark(size.id);
      onTextSize(size.id);
    });
    group.appendChild(btn);
  }
  mark(current);
  return [label, group];
}

function openThemePopover({ anchor, current, onSelect, textSize, onTextSize }) {
  const pop = document.createElement("div");
  pop.className = "data-popover theme-popover";
  pop.setAttribute("aria-label","Choose theme");

  const head = document.createElement("div");
  head.className = "data-pop-head";
  const title = document.createElement("strong");
  title.textContent = "Theme";
  const closeBtn = document.createElement("button");
  closeBtn.className = "data-pop-close";
  closeBtn.type = "button";
  closeBtn.textContent = "×";
  closeBtn.setAttribute("aria-label", "Close theme picker");
  closeBtn.addEventListener("click", closeThemePopover);
  head.append(title, closeBtn);

  const body = document.createElement("div");
  body.className = "data-panel";
  for (const theme of THEMES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "theme-option" + (theme.id === current ? " current" : "");
    const swatches = theme.chart.categorical
      .slice(0, 4)
      .map(
        (c) =>
          `<span class="theme-swatch" style="background:${c}"></span>`
      )
      .join("");
    btn.innerHTML =
      `<span class="theme-preview" style="background:${theme.css["--paper"]};border-color:${theme.css["--slate-300"]}">` +
      `<span class="theme-preview-card" style="background:${theme.css["--white"]}"></span>` +
      `<span class="theme-preview-bar" style="background:${theme.chart.primary}"></span>` +
      `<span class="theme-preview-bar" style="background:${theme.chart.highlight}"></span>` +
      `</span>` +
      `<span class="theme-meta"><span class="theme-name">${theme.name}${
        theme.id === current ? " ✓" : ""
      }</span><span class="theme-blurb">${theme.blurb}</span></span>` +
      `<span class="theme-colors">${swatches}</span>`;
    btn.addEventListener("click", () => {
      onSelect(theme.id);
      closeThemePopover();
    });
    body.appendChild(btn);
  }
  body.append(...textSizeControl(textSize, onTextSize));
  const note = document.createElement("p");
  note.className = "data-sql-note";
  note.textContent = "The theme and text size apply to the composer and are baked into HTML exports.";
  body.appendChild(note);

  pop.append(head, body);
  document.body.appendChild(pop);

  releasePosition = anchorPopover(pop, anchor);

  popEl = pop;
  releaseFocus = focusDialog(pop,anchor);
  popAnchor = anchor;
  document.addEventListener("pointerdown", onDocPointerDown, true);
  document.addEventListener("keydown", onDocKeyDown);
}
