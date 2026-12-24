/** Imported SQL stays visible as text until it is run and applied in Review. */
export function paintQueryReview(container, query, onReview, tileId) {
  const box = document.createElement('div');
  box.className = 'tile-error tile-query-review';
  const name = document.createElement('div');
  name.className = 'tile-error-title';
  name.textContent = query.name;
  const explanation = document.createElement('div');
  explanation.className = 'tile-error-msg';
  explanation.textContent = 'This query came from an imported file and has not run yet.';
  const sql = document.createElement('pre');
  sql.className = 'tile-query-sql';
  sql.tabIndex = 0;
  sql.setAttribute('aria-label', 'Imported SQL query');
  sql.textContent = query.sql;
  const review = document.createElement('button');
  review.type = 'button';
  review.className = 'control-button';
  review.textContent = 'Review query';
  review.dataset.inspectorTile = tileId;
  review.addEventListener('click', () => onReview(review));
  box.append(name, explanation, sql, review);
  container.replaceChildren(box);
  // In a short tile the SQL starts below the fold: open on it, not the preamble.
  requestAnimationFrame(() => {
    if (sql.getBoundingClientRect().bottom <= container.getBoundingClientRect().bottom) return;
    for (const scroller of [box, container]) {
      scroller.scrollTop += sql.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
    }
  });
}
