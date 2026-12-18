import { mountBatchView } from './ui/batch-view.js';
import { mountViewerView } from './ui/viewer-view.js';
import { mountStoragePanel, notifyStorageChanged } from './ui/storage-panel.js';
import { openResultsDir } from './io/opfs.js';

const tabs = [...document.querySelectorAll('[data-tab]')];
function show(name) {
  for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.tab === name));
  for (const p of document.querySelectorAll('[data-panel]')) p.hidden = p.dataset.panel !== name;
}
for (const t of tabs) t.addEventListener('click', () => show(t.dataset.tab));

// Results are stored in the browser (OPFS, dance-sync-results/) by default; null when unavailable.
const resultsDir = openResultsDir();
const getResultsDir = () => resultsDir;

mountStoragePanel(document.getElementById('storage-root'), { getResultsDir });
mountBatchView(document.getElementById('batch-root'), {
  getResultsDir,
  onResult: (folder, payload) => {
    window.dispatchEvent(new CustomEvent('dance-sync:result', { detail: { folder, payload } }));
    notifyStorageChanged();
  },
});
mountViewerView(document.getElementById('viewer-root'), { getResultsDir });
show('batch');
