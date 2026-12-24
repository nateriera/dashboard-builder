// Guidance cards for the surfaces people find daunting. One card per surface,
// shown until its "Hide tips" button is pressed. Dismissal is per surface and
// lives in this browser only, never in the dashboard document.

const GUIDANCE = {
  data: {
    heading: 'Give this chart its data',
    tips: [
      'Pick a sample and the chart updates right away. For your own file, match its columns to the chart, then press Apply to tile.',
      "A chart can use the dashboard's dataset or its own file or query. The choice is per chart, and its data source control says which.",
      'If a chart plots a sample of a large dataset, a notice on the chart says so.'
    ]
  },
  sql: {
    heading: 'Query your data with SQL',
    tips: [
      'Write SQL against any table listed below, and click a name to insert it. Your uploads are listed with their file names.',
      'Run the query, then apply its result to this chart.',
      'Reference a parameter as {{name}} and the query uses its current value.',
      'Queries run in your browser. The engine cannot reach the network or the filesystem.'
    ]
  },
  parameters: {
    heading: 'Parameters are shared values',
    tips: [
      'A parameter holds one value that filters and SQL queries can read, so a single control can drive many charts.',
      'Give it a type (number, text, date, or a list of choices) and a starting value.',
      'Bind a parameter to a dashboard filter, or reference it in SQL as {{name}}.',
      "If a parameter cannot be mapped to a chart's data, the chart shows a status note rather than failing."
    ]
  },
  interactions: {
    heading: 'Decide how charts interact',
    tips: [
      'When you brush a range or select marks on a chart, each other chart can filter to the selection, highlight the matching marks, or ignore it. Each chart chooses for itself, here.',
      'A mark click can also inspect the rows behind the mark, or jump to a drill-through page.',
      'Selections appear as chips in Filters, where they can be cleared.'
    ]
  },
  transform: {
    heading: 'Reshape data in steps',
    tips: [
      "Build an ordered chain: group, bucket dates, keep values between bounds, take the top entries, average over a window, pivot, and more. Each step takes the previous step's result.",
      'Reorder or remove a step at any time. Preview the chain, then apply it to this chart.'
    ]
  },
  share: {
    heading: 'What the shared file contains',
    tips: [
      'One HTML file that opens offline. Filters, cross-filtering, and parameters keep working, except parameters used in SQL, which stay at their exported values.',
      'It carries only the datasets this dashboard uses, and only the columns its charts, filters, and queries need. Table charts keep every column.',
      'Password protection is optional. There is no recovery if the password is lost, so share it separately.'
    ]
  }
};

const storageKey = surface => `dashboard-builder:guidance-dismissed:${surface}:v1`;
const dismissed = new Set();
for (const surface of Object.keys(GUIDANCE)) {
  try { if (localStorage.getItem(storageKey(surface)) === '1') dismissed.add(surface); } catch { /* page session only */ }
}

let onChange = () => {};
/** Called after any surface's card is dismissed or restored. */
export function onGuidanceChange(callback) { onChange = callback; }
export function anyGuidanceDismissed() { return dismissed.size > 0; }

function setDismissed(surface, value) {
  if (value) dismissed.add(surface); else dismissed.delete(surface);
  try { if (value) localStorage.setItem(storageKey(surface), '1'); else localStorage.removeItem(storageKey(surface)); } catch { /* page session only */ }
  for (const card of document.querySelectorAll(`[data-guidance="${surface}"]`)) card.hidden = value;
}

/** Bring back every surface's card, on open surfaces too. */
export function restoreGuidance() {
  for (const surface of Object.keys(GUIDANCE)) setDismissed(surface, false);
  onChange();
}

let cardCount = 0;
/** The guidance card for a surface; hidden when that surface is dismissed.
 *  `collapsed` makes it a closed disclosure under its own heading. */
export function createGuidanceCard(surface, { collapsed = false } = {}) {
  const { heading, tips } = GUIDANCE[surface];
  const card = document.createElement(collapsed ? 'details' : 'section');
  card.className = 'surface-guidance';
  card.dataset.guidance = surface;
  card.hidden = dismissed.has(surface);
  const title = document.createElement(collapsed ? 'summary' : 'h3');
  title.id = `guidance-${surface}-${++cardCount}`;
  title.textContent = heading;
  if (!collapsed) card.setAttribute('aria-labelledby', title.id);
  const list = document.createElement('ul');
  for (const tip of tips) {
    const item = document.createElement('li');
    item.textContent = tip;
    list.append(item);
  }
  const hide = document.createElement('button');
  hide.type = 'button';
  hide.textContent = 'Hide tips';
  hide.addEventListener('click', () => {
    // The button is about to disappear: keep keyboard focus on the surface.
    const next = card.closest('[role="dialog"]') || card.closest('details')?.querySelector('summary');
    setDismissed(surface, true);
    next?.focus({ preventScroll: true });
    onChange();
  });
  card.append(title, list, hide);
  return card;
}
