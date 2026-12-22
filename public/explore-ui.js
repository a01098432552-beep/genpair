import { refreshSavedConditions } from './saved-conditions.js';

refreshSavedConditions();

const search = document.getElementById('area-name-search');
if (search) {
  const rows = [...document.querySelectorAll('[data-area-name]')];
  search.hidden = false;
  search.labels[0].hidden = false;
  search.addEventListener('input', () => {
    const term = search.value.normalize('NFKC').trim().replace(/\s+/gu, '');
    let found = false;
    for (const row of rows) {
      row.hidden = !row.dataset.areaName.replace(/\s+/gu, '').includes(term);
      if (!row.hidden) {
        found = true;
        if (term && row.closest('details')) row.closest('details').open = true;
      }
    }
    document.getElementById('area-no-match').hidden = found;
  });
}
