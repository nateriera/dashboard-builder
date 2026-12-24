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
  assert.deepEqual(THEMES.map(theme => theme.id), ['paper', 'slate', 'dusk', 'mono']);
  const names = Object.keys(THEMES[0].css).sort();
  for (const theme of THEMES) assert.deepEqual(Object.keys(theme.css).sort(), names, theme.id);
});

test('every theme carries its own semantic surface, control and CTA tokens', () => {
  const expected = {
    paper: { '--bg-canvas':'#F5F1EA', '--bg-surface':'#FFFFFF', '--border-control':'#767C8B', '--cta-bg':'#B7BFD9', '--cta-fg':'#1E2347', '--slate-400':'#9AA0AE', '--brush-fill':'rgba(183,191,217,.30)' },
    slate: { '--bg-canvas':'#F2F4F7', '--bg-surface':'#FFFFFF', '--border-control':'#8792A2', '--cta-bg':'#2B6CB0', '--cta-fg':'#FFFFFF', '--slate-400':'#9099A4', '--brush-fill':'rgba(62,92,118,.14)' },
    dusk: { '--bg-canvas':'#14161D', '--bg-surface':'#1E2230', '--border-control':'#67708E', '--cta-bg':'#6CB2E8', '--cta-fg':'#1E2230', '--slate-400':'#6A7187', '--brush-fill':'rgba(108,178,232,.26)' },
    mono: { '--bg-canvas':'#FFFFFF', '--bg-surface':'#FFFFFF', '--border-control':'#595959', '--cta-bg':'#666666', '--cta-fg':'#FFFFFF', '--slate-400':'#A4A4A4', '--brush-fill':'rgba(62,92,118,.14)' }
  };
  for (const theme of THEMES) {
    for (const [name, value] of Object.entries(expected[theme.id]))
      assert.equal(theme.css[name]?.toLowerCase(), value.toLowerCase(), theme.id + ' ' + name);
    for (const [legacy, name] of Object.entries(ALIASES))
      assert.equal(theme.css[legacy], theme.css[name], theme.id + ' ' + legacy);
  }
});
