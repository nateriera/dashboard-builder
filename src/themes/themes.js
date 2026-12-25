// Theme registry: a handful of selectable, brand-neutral visual themes.
//
// A theme has two faces:
// - `css`: custom properties applied to :root. The composer chrome
//   (src/style.css) and the chart card CSS (src/charts/charts.js) style
//   themselves exclusively through these variables, so switching themes is
//   just swapping variable values.
// - `chart`: plain JS tokens for chart internals (Plot/SVG fills, palettes),
//   which can't read CSS variables at render time.
//
// Every theme uses the same three bundled families; a theme changes only its
// palette.

const SYSTEM_BODY =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const SYSTEM_MONO =
  "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
const FONT_TOKENS = {
  "--font-display": "'Raleway', Georgia, serif",
  "--font-body": `'Inter', ${SYSTEM_BODY}`,
  "--font-mono": `'JetBrains Mono', ${SYSTEM_MONO}`
};
const CHART_FONTS = {
  display: "Raleway, Georgia, serif",
  body: `Inter, ${SYSTEM_BODY}`,
  mono: `'JetBrains Mono', ${SYSTEM_MONO}`
};

// Layout and state tokens: where Paper and the other themes differ in more than
// colour, the shared stylesheets read the difference from here, so each rule
// exists once. `--space-A-B` is A px in Paper and B px in the other themes.
const PAPER_LAYOUT = {
  "--space-4-1": "4px",
  "--space-4-2": "4px",
  "--space-4-3": "4px",
  "--space-4-5": "4px",
  "--space-4-6": "4px",
  "--space-8-7": "8px",
  "--space-8-9": "8px",
  "--space-8-10": "8px",
  "--space-12-14": "12px",
  "--space-16-18": "16px",
  "--space-16-19": "16px",
  "--space-16-20": "16px",
  "--space-24-22": "24px",
  "--space-24-28": "24px",
  "--space-32-40": "32px",
  "--radius-panel": "6px",
  "--radius-field": "6px",
  "--radius-chip": "6px",
  "--radius-sliver": "6px",
  "--radius-viewer-field": "6px",
  "--text-ui": "14px",
  "--text-icon": "19px",
  "--text-note": "12px",
  "--weight-sort-header": "600",
  "--text-dialog-title": "19px",
  "--text-card-name": "14px",
  "--text-section-title": "19px",
  "--figure-font": "var(--font-mono)",
  "--figure-variant": "tabular-nums",
  "--palette-edge": "1px solid var(--slate-200)",
  "--palette-hover-bg": "var(--paper)",
  "--palette-hover-edge": "var(--slate-200)",
  "--import-busy-opacity": ".45",
  "--import-busy-cursor": "not-allowed",
  "--option-current-ring": "none",
  "--guided-empty-edge": "none",
  "--disabled-opacity": ".45",
  "--parameter-columns": "minmax(0,1fr) minmax(0,1fr) auto",
  "--tab-hover-bg": "var(--slate)",
  "--tab-hover-ink": "var(--slate-600)",
  "--option-current-bg": "var(--slate)",
  "--focus-outline": "none",
  "--focus-outline-offset": "0px",
  "--mark-focus-outline": "3px solid var(--dusk)",
  "--mark-selected-filter": "none",
  "--viewer-tab-bg": "var(--white)",
  "--viewer-error-pad": "24px",
  "--viewer-disabled-opacity": ".45",
  "--viewer-disabled-cursor": "not-allowed",
  "--notice-pad": "0px",
  "--notice-border": "none",
  "--notice-radius": "0px",
  "--notice-bg": "transparent",
  "--notice-ink": "var(--ink)",
  "--notice-text-margin": "1em 0",
  "--notice-text-gap": "1em",
  "--notice-list-display": "block",
  "--notice-list-margin": "1em 0",
  "--notice-term-weight": "400",
  "--notice-value-margin": "0 0 0 40px",
  "--notice-value-font": "var(--font-body)"
};

const COMPACT_LAYOUT = {
  "--space-4-1": "1px",
  "--space-4-2": "2px",
  "--space-4-3": "3px",
  "--space-4-5": "5px",
  "--space-4-6": "6px",
  "--space-8-7": "7px",
  "--space-8-9": "9px",
  "--space-8-10": "10px",
  "--space-12-14": "14px",
  "--space-16-18": "18px",
  "--space-16-19": "19px",
  "--space-16-20": "20px",
  "--space-24-22": "22px",
  "--space-24-28": "28px",
  "--space-32-40": "40px",
  "--radius-panel": "8px",
  "--radius-field": "4px",
  "--radius-chip": "3px",
  "--radius-sliver": "2px",
  "--radius-viewer-field": "5px",
  "--text-ui": "13px",
  "--text-icon": "18px",
  "--text-note": "11px",
  "--weight-sort-header": "650",
  "--text-dialog-title": "20px",
  "--text-card-name": "15px",
  "--text-section-title": "17px",
  "--figure-font": "var(--font-body)",
  "--figure-variant": "normal",
  "--palette-edge": "3px solid transparent",
  "--palette-hover-bg": "color-mix(in srgb, var(--ink) 5%, transparent)",
  "--palette-hover-edge": "var(--periwinkle)",
  "--import-busy-opacity": ".6",
  "--import-busy-cursor": "wait",
  "--option-current-ring": "0 0 0 1px var(--dusk)",
  "--guided-empty-edge": "3px solid var(--periwinkle)",
  "--disabled-opacity": ".5",
  "--parameter-columns": "minmax(0,1fr) minmax(100px,.55fr) auto",
  "--tab-hover-bg": "color-mix(in srgb, var(--ink) 8%, transparent)",
  "--tab-hover-ink": "var(--ink)",
  "--option-current-bg": "var(--white)",
  "--focus-outline": "3px solid var(--periwinkle)",
  "--focus-outline-offset": "3px",
  "--mark-focus-outline": "3px solid var(--periwinkle)",
  "--mark-selected-filter": "drop-shadow(0 0 3px var(--periwinkle))",
  "--viewer-tab-bg": "transparent",
  "--viewer-error-pad": "20px",
  "--viewer-disabled-opacity": "1",
  "--viewer-disabled-cursor": "pointer",
  "--notice-pad": "12px 14px",
  "--notice-border": "1px solid var(--slate-200)",
  "--notice-radius": "8px",
  "--notice-bg": "var(--white)",
  "--notice-ink": "var(--slate-600)",
  "--notice-text-margin": "0px",
  "--notice-text-gap": "6px",
  "--notice-list-display": "grid",
  "--notice-list-margin": "8px 0 0",
  "--notice-term-weight": "600",
  "--notice-value-margin": "0px",
  "--notice-value-font": "var(--font-mono)"
};

// Older names for the two surfaces. Themes define the semantic names only;
// applyTheme() writes these as var() aliases, and withLegacyNames() resolves
// them for code that reads a theme's values without applying it (the theme
// picker's previews).
const LEGACY_ALIASES = { "--paper": "--bg-canvas", "--white": "--bg-surface" };

function withLegacyNames(theme) {
  for (const [legacy, name] of Object.entries(LEGACY_ALIASES)) theme.css[legacy] = theme.css[name];
  return theme;
}

export const THEMES = [
  {
    id: "paper",
    name: "Paper",
    blurb: "Warm light, editorial",
    css: {
      "--bg-canvas": "#F5F1EA",
      "--bg-surface": "#FFFFFF",
      "--border-control": "#767C8B",
      "--ink": "#1E2347",
      "--dusk": "#4A5278",
      "--periwinkle": "#B7BFD9",
      "--accent-text": "var(--ink)",
      "--cta-bg": "#B7BFD9",
      "--cta-fg": "#1E2347",
      "--brush-fill": "rgba(183,191,217,.30)",
      "--scrim": "rgba(14,31,42,.45)",
      "--slate": "#E7E3D9",
      "--slate-50": "#F8F6F2",
      "--slate-100": "#F1EEE7",
      "--slate-200": "#E7E3D9",
      "--slate-300": "#9AA0AE",
      "--slate-400": "#9AA0AE",
      "--slate-500": "#5F6575",
      "--slate-600": "#3A4054",
      "--slate-700": "#3A4054",
      "--slate-800": "#2A2F40",
      "--danger": "#C0452F",
      "--success": "#2E7B5A",
      "--warning": "#8A5A12",
      "--shadow-card": "0 1px 3px rgba(30,35,71,.08)",
      "--shadow-overlay": "0 8px 24px rgba(30,35,71,.10)",
      "--shadow-focus": "0 0 0 2px var(--white), 0 0 0 4px #4A5278",
      "--card-shadow": "0 1px 3px rgba(30,35,71,.08)",
      ...FONT_TOKENS,
      ...PAPER_LAYOUT
    },
    chart: {
      ink: "#232839",
      card: "#ffffff",
      primary: "#3e5c76",
      highlight: "#c9803a",
      muted: "#6e6a5e",
      mutedStrong: "#4a463c",
      onDark: "#ffffff",
      mutedLight: "#d8d2c2",
      border: "#b3ac99",
      grid: "#e7e1d2",
      categorical: ["#3e5c76", "#c9803a", "#6a8b6f", "#b0413e", "#7a6c9b", "#8a8d93"],
      sequential: [
        "#f4f6f8", "#e6ebf1", "#d3dce8", "#bcc9dc", "#a3b4cc",
        "#8a9dbd", "#6f87ad", "#546d99", "#3e5c76"
      ],
      divNeg: "#3e5c76",
      divMid: "#f6f3ea",
      divPos: "#b0413e",
      unknown: "#e9e4d4",
      semantic: { success: "#4c6c55", warning: "#8a5a12", danger: "#b0413e", info: "#3e5c76" },
      fonts: CHART_FONTS
    }
  },
  {
    id: "slate",
    name: "Slate",
    blurb: "Cool light, corporate",
    css: {
      "--bg-canvas": "#f2f4f7",
      "--bg-surface": "#ffffff",
      "--border-control": "#8792A2",
      "--ink": "#1e2732",
      "--dusk": "#2b6cb0",
      "--periwinkle": "#d97706",
      "--accent-text": "var(--ink)",
      "--cta-bg": "#2b6cb0",
      "--cta-fg": "#FFFFFF",
      "--slate-50": "#f5f6f8",
      "--slate-100": "#ebeef1",
      "--slate-200": "#dfe3e8",
      "--slate": "#dfe3e8",
      "--slate-300": "#b9c1cb",
      "--slate-400": "#9099a4",
      "--slate-500": "#67707c",
      "--slate-600": "#434a54",
      "--slate-700": "#363d47",
      "--slate-800": "#2a3039",
      "--danger": "#c0392b",
      "--success": "#0b7a55",
      "--warning": "#a35603",
      "--brush-fill": "rgba(62,92,118,.14)",
      "--scrim": "rgba(30,39,50,.45)",
      "--shadow-card": "0 1px 3px rgba(30,39,50,.10)",
      "--shadow-overlay": "0 8px 24px rgba(30,39,50,.16)",
      "--shadow-focus": "0 0 0 2px var(--white), 0 0 0 4px #2b6cb0",
      "--card-shadow":
        "0 1px 2px rgba(30, 39, 50, 0.08), 0 1px 1px rgba(30, 39, 50, 0.05)",
      ...FONT_TOKENS,
      ...COMPACT_LAYOUT
    },
    chart: {
      ink: "#1e2732",
      card: "#ffffff",
      primary: "#2b6cb0",
      highlight: "#d97706",
      muted: "#67707c",
      mutedStrong: "#434a54",
      onDark: "#ffffff",
      mutedLight: "#dfe3e8",
      border: "#b9c1cb",
      grid: "#e8ecf1",
      categorical: ["#2b6cb0", "#d97706", "#0e9f6e", "#e02424", "#7c3aed", "#6b7280"],
      sequential: [
        "#f0f6fd", "#dcebfb", "#c2dbf7", "#a3c8f2", "#7faded",
        "#5b92e3", "#3b78d8", "#2b6cb0", "#1e4e8c"
      ],
      divNeg: "#2b6cb0",
      divMid: "#f2f4f7",
      divPos: "#e02424",
      unknown: "#e8ecf1",
      semantic: { success: "#0b7a55", warning: "#a35603", danger: "#d92323", info: "#2b6cb0" },
      fonts: CHART_FONTS
    }
  },
  {
    id: "dusk",
    name: "Dusk",
    blurb: "Dark mode",
    css: {
      "--bg-canvas": "#14161d",
      "--bg-surface": "#1e2230",
      "--border-control": "#67708E",
      "--ink": "#e9ebf2",
      "--dusk": "#e8a33d",
      "--periwinkle": "#6cb2e8",
      "--accent-text": "var(--white)",
      "--cta-bg": "#6cb2e8",
      "--cta-fg": "#1e2230",
      "--slate-50": "#22273a",
      "--slate-100": "#262b3e",
      "--slate-200": "#2c3145",
      "--slate": "#2c3145",
      "--slate-300": "#3a415a",
      "--slate-400": "#6a7187",
      "--slate-500": "#9aa0b4",
      "--slate-600": "#c3c8d8",
      "--slate-700": "#c3c8d8",
      "--slate-800": "#d6dae5",
      "--danger": "#e87a7a",
      "--success": "#7bc79a",
      "--warning": "#f0dc6e",
      "--brush-fill": "rgba(108,178,232,.26)",
      "--scrim": "rgba(0,0,0,.60)",
      "--shadow-card": "0 1px 3px rgba(0,0,0,.40)",
      "--shadow-overlay": "0 8px 24px rgba(0,0,0,.50)",
      "--shadow-focus": "0 0 0 2px var(--white), 0 0 0 4px #6cb2e8",
      "--card-shadow":
        "0 1px 2px rgba(0, 0, 0, 0.4), 0 1px 1px rgba(0, 0, 0, 0.3)",
      ...FONT_TOKENS,
      ...COMPACT_LAYOUT
    },
    chart: {
      ink: "#e9ebf2",
      card: "#1e2230",
      primary: "#e8a33d",
      highlight: "#6cb2e8",
      muted: "#9aa0b4",
      mutedStrong: "#c3c8d8",
      onDark: "#e9ebf2",
      mutedLight: "#2c3145",
      border: "#3a415a",
      grid: "#262b3d",
      categorical: ["#e8a33d", "#6cb2e8", "#7bc79a", "#e87a7a", "#b79ced", "#9aa0b4"],
      sequential: [
        "#232838", "#2e3a4e", "#3a4a63", "#4a5c7d", "#5d7194",
        "#7186a8", "#8ba0bd", "#a9bcd4", "#c9d6e8"
      ],
      divNeg: "#6cb2e8",
      divMid: "#1e2230",
      divPos: "#e87a7a",
      unknown: "#262b3d",
      semantic: { success: "#7bc79a", warning: "#f0dc6e", danger: "#e87a7a", info: "#6cb2e8" },
      fonts: CHART_FONTS
    }
  },
  {
    id: "plain",
    name: "Plain",
    blurb: "High-contrast, colour-blind-safe",
    css: {
      "--bg-canvas": "#F0F0F0",
      "--bg-surface": "#FFFFFF",
      "--border-control": "#595959",
      "--ink": "#111111",
      "--dusk": "#333333",
      "--periwinkle": "#111111",
      "--accent-text": "var(--white)",
      "--cta-bg": "#111111",
      "--cta-fg": "#FFFFFF",
      "--slate-50": "#F7F7F7",
      "--slate-100": "#F0F0F0",
      "--slate-200": "#DEDEDE",
      "--slate": "#DEDEDE",
      "--slate-300": "#C8C8C8",
      "--slate-400": "#A6A6A6",
      // The lightest grey that keeps 4.5:1 on the grey canvas (4.54:1).
      "--slate-500": "#6D6D6D",
      "--slate-600": "#404040",
      "--slate-700": "#333333",
      "--slate-800": "#262626",
      "--danger": "#B33A00",
      "--success": "#00755A",
      "--warning": "#8A5A00",
      "--brush-fill": "rgba(0,114,178,.14)",
      "--scrim": "rgba(0,0,0,.45)",
      "--shadow-card": "0 1px 3px rgba(0,0,0,.12)",
      "--shadow-overlay": "0 8px 24px rgba(0,0,0,.16)",
      "--shadow-focus": "0 0 0 2px var(--white), 0 0 0 4px #0072B2",
      "--card-shadow":
        "0 1px 2px rgba(0, 0, 0, 0.1), 0 1px 1px rgba(0, 0, 0, 0.06)",
      ...FONT_TOKENS,
      ...COMPACT_LAYOUT,
      // One track per control: no empty fourth column.
      "--parameter-columns": "minmax(0,1fr) minmax(0,1fr) auto"
    },
    chart: {
      ink: "#111111",
      card: "#FFFFFF",
      primary: "#0072B2",
      highlight: "#E69F00",
      muted: "#737373",
      mutedStrong: "#404040",
      onDark: "#FFFFFF",
      mutedLight: "#DEDEDE",
      border: "#C8C8C8",
      grid: "#E8E8E8",
      // Okabe-Ito, in fixed order. Sky and yellow come last: they are too light
      // on white for lines or text, so they suit fills only.
      categorical: [
        "#0072B2", "#E69F00", "#009E73", "#D55E00",
        "#CC79A7", "#000000", "#56B4E9", "#F0E442"
      ],
      sequential: [
        "#FFFFFF", "#D6E8F3", "#ADD2E6", "#85BBDA", "#61A8CF",
        "#4095C5", "#2486BD", "#0F7AB7", "#005A8C"
      ],
      divNeg: "#D55E00",
      divMid: "#F0F0F0",
      divPos: "#0072B2",
      unknown: "#F0F0F0",
      semantic: { success: "#009E73", warning: "#E69F00", danger: "#D55E00", info: "#0072B2" },
      fonts: CHART_FONTS
    }
  }
].map(withLegacyNames);

/**
 * Current id for a theme id that may come from storage, a saved board or an
 * exported file. Plain replaced Mono, and those still carry "mono".
 */
export function currentThemeId(id) {
  return id === "mono" ? "plain" : id;
}

const THEME_KEY = "dashbuilder.theme.v1";
const LEGACY_THEME_KEY = "klaroDash.theme.v1";

function storedThemeId() {
  try {
    if (typeof localStorage === "undefined") return null;
    return currentThemeId(
      localStorage.getItem(THEME_KEY) || localStorage.getItem(LEGACY_THEME_KEY)
    );
  } catch {
    return null;
  }
}

export function themeById(id) {
  const current = currentThemeId(id);
  return THEMES.find((t) => t.id === current) || THEMES[0];
}

let currentId = storedThemeId() || "paper";
if (!THEMES.some((t) => t.id === currentId)) currentId = "paper";

export function getTheme() {
  return themeById(currentId);
}

export function getThemeId() {
  return currentId;
}

/** Apply a theme's CSS variables to a document (defaults to the page). */
export function applyTheme(theme, doc) {
  const root = (doc || document).documentElement;
  root.setAttribute("data-theme", theme.id);
  for (const [prop, value] of Object.entries(theme.css)) {
    root.style.setProperty(prop, prop in LEGACY_ALIASES ? `var(${LEGACY_ALIASES[prop]})` : value);
  }
}

/** Switch the active theme: persists the choice and applies it to the page. */
export function setTheme(id) {
  activate(id);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(THEME_KEY, currentId);
      localStorage.removeItem(LEGACY_THEME_KEY);
    }
  } catch {
    /* storage unavailable: theme still applies for this session */
  }
}

/**
 * Activate a theme for rendering without persisting it. Used by the static
 * export viewer: an exported file renders in its own theme without
 * overwriting the viewer's stored composer preference.
 */
export function previewTheme(id) {
  activate(id);
}

function activate(id) {
  currentId = themeById(id).id;
  applyTheme(themeById(currentId));
}

/**
 * Text size: a second display preference, stored apart from the theme and
 * never part of a layout. The scales live in the stylesheets, selected by
 * data-text-size on the root.
 */
export const TEXT_SIZES = [
  { id: "standard", name: "Standard" },
  { id: "large", name: "Large" },
  { id: "larger", name: "Larger" }
];

const TEXT_SIZE_KEY = "dashbuilder.textSize.v1";

function storedTextSizeId() {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(TEXT_SIZE_KEY);
  } catch {
    return null;
  }
}

const knownTextSize = (id) => (TEXT_SIZES.some((size) => size.id === id) ? id : "standard");

let currentTextSizeId = knownTextSize(storedTextSizeId());

export function getTextSizeId() {
  return currentTextSizeId;
}

/** Put the current text size on the page, without persisting it. */
export function applyTextSize() {
  document.documentElement.setAttribute("data-text-size", currentTextSizeId);
}

/** Switch the text size: persists the choice and applies it to the page. */
export function setTextSize(id) {
  currentTextSizeId = knownTextSize(id);
  applyTextSize();
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(TEXT_SIZE_KEY, currentTextSizeId);
  } catch {
    /* storage unavailable: the size still applies for this session */
  }
}
