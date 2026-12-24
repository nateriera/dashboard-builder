import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { THEMES, themeById } from '../src/themes/themes.js';

const ALIASES = { '--paper':'--bg-canvas', '--white':'--bg-surface' };

test('Paper roots agree on canonical tokens', () => {
  const expected = {
    '--bg-canvas':'#F5F1EA', '--bg-surface':'#FFFFFF', '--border-control':'#767C8B',
    '--cta-bg':'#B7BFD9', '--cta-fg':'#1E2347',
    '--paper':'#F5F1EA', '--white':'#FFFFFF', '--ink':'#1E2347',
    '--periwinkle':'#B7BFD9', '--dusk':'#4A5278', '--slate':'#E7E3D9',
    '--slate-200':'#E7E3D9', '--slate-300':'#9AA0AE', '--slate-400':'#9AA0AE',
    '--slate-500':'#5F6575', '--slate-600':'#3A4054', '--slate-700':'#3A4054',
    '--success':'#2E7B5A', '--warning':'#8A5A12', '--danger':'#C0452F',
    '--brush-fill':'rgba(183,191,217,.30)',
    '--scrim':'rgba(14,31,42,.45)',
    '--shadow-card':'0 1px 3px rgba(30,35,71,.08)',
    '--shadow-overlay':'0 8px 24px rgba(30,35,71,.10)',
    '--shadow-focus':'0 0 0 2px var(--white), 0 0 0 4px #4A5278'
  };
  for (const source of ['src/style.css', 'src/export/style.css']) {
    const block = readFileSync(source, 'utf8').match(/:root\s*\{([^}]*)\}/)[1];
    for (const [name, value] of Object.entries(expected)) {
      const read = token => block.match(new RegExp('\\s' + token + ':\\s*([^;]+);'))?.[1].trim();
      // The two older surface names must be aliases, and land on the same value.
      if (ALIASES[name]) assert.equal(read(name), `var(${ALIASES[name]})`, source + ' ' + name + ' alias');
      const actual = read(ALIASES[name] || name);
      assert.equal(actual?.toLowerCase(), value.toLowerCase(), source + ' ' + name);
    }
  }
  for (const [name, value] of Object.entries(expected))
    assert.equal(themeById('paper').css[name]?.toLowerCase(), value.toLowerCase(), 'theme ' + name);
});

test('Paper token values match in the theme and both :root copies, for every token', () => {
  const css = themeById('paper').css;
  const flat = value => value?.replace(/\s+/g, ' ').trim().toLowerCase();
  for (const source of ['src/style.css', 'src/export/style.css']) {
    const block = readFileSync(source, 'utf8').match(/:root\s*\{([^}]*)\}/)[1].replace(/\/\*[\s\S]*?\*\//g, '');
    const root = Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]));
    for (const [name, value] of Object.entries(css)) {
      if (name.startsWith('--font-')) { assert.ok(root[name], source + ' ' + name); continue; }
      assert.equal(flat(root[name]), flat(ALIASES[name] ? `var(${ALIASES[name]})` : value), source + ' ' + name);
    }
  }
});

test('all four themes define exactly the same token names', () => {
  assert.deepEqual(THEMES.map(theme => theme.id), ['paper', 'slate', 'dusk', 'plain']);
  const names = Object.keys(THEMES[0].css).sort();
  for (const theme of THEMES) assert.deepEqual(Object.keys(theme.css).sort(), names, theme.id);
});

test('every theme carries its own semantic surface, control and CTA tokens', () => {
  const expected = {
    paper: { '--bg-canvas':'#F5F1EA', '--bg-surface':'#FFFFFF', '--border-control':'#767C8B', '--cta-bg':'#B7BFD9', '--cta-fg':'#1E2347', '--slate-400':'#9AA0AE', '--brush-fill':'rgba(183,191,217,.30)' },
    slate: { '--bg-canvas':'#F2F4F7', '--bg-surface':'#FFFFFF', '--border-control':'#8792A2', '--cta-bg':'#2B6CB0', '--cta-fg':'#FFFFFF', '--slate-400':'#9099A4', '--brush-fill':'rgba(62,92,118,.14)' },
    dusk: { '--bg-canvas':'#14161D', '--bg-surface':'#1E2230', '--border-control':'#67708E', '--cta-bg':'#6CB2E8', '--cta-fg':'#1E2230', '--slate-400':'#6A7187', '--brush-fill':'rgba(108,178,232,.26)' },
    plain: { '--bg-canvas':'#F0F0F0', '--bg-surface':'#FFFFFF', '--border-control':'#595959', '--cta-bg':'#111111', '--cta-fg':'#FFFFFF', '--slate-400':'#A6A6A6', '--brush-fill':'rgba(0,114,178,.14)',
      '--ink':'#111111', '--dusk':'#333333', '--periwinkle':'#111111', '--slate':'#DEDEDE', '--slate-50':'#F7F7F7', '--slate-100':'#F0F0F0', '--slate-200':'#DEDEDE', '--slate-300':'#C8C8C8',
      '--slate-500':'#6D6D6D', '--slate-600':'#404040', '--slate-700':'#333333', '--slate-800':'#262626', '--success':'#00755A', '--warning':'#8A5A00', '--danger':'#B33A00',
      '--shadow-focus':'0 0 0 2px var(--white), 0 0 0 4px #0072B2',
      '--parameter-columns':'minmax(0,1fr) minmax(0,1fr) auto' }
  };
  for (const theme of THEMES) {
    for (const [name, value] of Object.entries(expected[theme.id]))
      assert.equal(theme.css[name]?.toLowerCase(), value.toLowerCase(), theme.id + ' ' + name);
    for (const [legacy, name] of Object.entries(ALIASES))
      assert.equal(theme.css[legacy], theme.css[name], theme.id + ' ' + legacy);
  }
});

// Plain replaced Mono: saved boards, preferences and exports still say "mono".
test('a saved board and saved view carrying theme "mono" validate and apply as Plain', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost' });
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  for (const key of ['Node', 'Element', 'HTMLElement', 'SVGElement', 'NodeList', 'HTMLCollection', 'CustomEvent', 'getComputedStyle']) globalThis[key] = dom.window[key];
  const { validateLayout } = await import('../src/data/layout.js');
  const { setTheme, getThemeId } = await import('../src/themes/themes.js');
  const board = theme => ({
    app: 'dashboard-builder', version: 5, rowHeight: 24, theme,
    pages: [{ id: 'page-1', name: 'Overview' }],
    tiles: [{ id: 'a', type: 'bar', dataset: 'categorical', binding: { mode: 'explicit', ref: 'categorical' }, x: 0, y: 0, w: 6, h: 14 }],
    savedViews: [{ id: 'view-1', name: 'Old view', theme, currentPageId: 'page-1', filters: [], parameters: [] }]
  });
  const loaded = validateLayout(board('mono'));
  assert.equal(loaded.theme, 'plain');
  assert.equal(loaded.savedViews[0].theme, 'plain');
  setTheme(loaded.theme);
  assert.equal(getThemeId(), 'plain');
  assert.equal(document.documentElement.getAttribute('data-theme'), 'plain');
  setTheme('paper');
  for (const id of ['paper', 'slate', 'dusk', 'plain']) assert.equal(validateLayout(board(id)).theme, id);
  assert.throws(() => validateLayout(board('press')), /Unknown theme/);
  assert.throws(() => validateLayout({ ...board('paper'), savedViews: [{ ...board('press').savedViews[0] }] }), /Unknown saved view theme/);
});

test('themeById("mono") and a stored "mono" preference resolve to Plain', async () => {
  assert.equal(themeById('mono').id, 'plain');
  assert.equal(themeById('nonsense').id, 'paper');
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    for (const key of ['dashbuilder.theme.v1', 'klaroDash.theme.v1']) {
      for (const [stored, id] of [['mono', 'plain'], ['dusk', 'dusk'], ['nonsense', 'paper']]) {
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: name => (name === key ? stored : null) } });
        // A fresh copy of the module, so it reads the stored preference again.
        const fresh = await import(`../src/themes/themes.js?stored=${key}-${stored}`);
        assert.equal(fresh.getThemeId(), id, `${key} ${stored}`);
      }
    }
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before); else delete globalThis.localStorage;
  }
});

test('Plain: transform-warning text meets 4.5:1 on its 12% tint', () => {
  const rule = readFileSync('src/ui/transformEditor.css', 'utf8').match(/\.transform-warning \{([^}]*)\}/)[1];
  assert.match(rule, /color: var\(--warning\); background: color-mix\(in srgb, var\(--warning\) 12%, var\(--white\)\)/);
  const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const luminance = rgb => rgb.map(c => c / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const { css } = themeById('plain');
  const text = channels(css['--warning']), card = channels(css['--white']);
  const ratio = (luminance(text.map((c, i) => c * 0.12 + card[i] * 0.88)) + 0.05) / (luminance(text) + 0.05);
  assert.ok(ratio >= 4.5, `${ratio.toFixed(2)}:1`);
});

test('Plain: series colours keep their fixed order, with sky and yellow last', () => {
  assert.deepEqual(themeById('plain').chart.categorical,
    ['#0072B2', '#E69F00', '#009E73', '#D55E00', '#CC79A7', '#000000', '#56B4E9', '#F0E442']);
});
