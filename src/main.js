import { mountBatchView } from './ui/batch-view.js';
import { mountViewerView } from './ui/viewer-view.js';
import { mountStoragePanel, notifyStorageChanged } from './ui/storage-panel.js';
import { openResultsDir, resultsSink } from './io/opfs.js';
import { removeIncompleteResults } from './io/store.js';
import { rebuildIndex } from './io/results.js';

const tabs = [...document.querySelectorAll('[data-tab]')];
function show(name) {
  for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.tab === name));
  for (const p of document.querySelectorAll('[data-panel]')) p.hidden = p.dataset.panel !== name;
}
for (const t of tabs) t.addEventListener('click', () => show(t.dataset.tab));

// Results are stored in the browser (OPFS, dance-sync-results/) by default; null when unavailable.
// Folders left by an analysis interrupted mid-write (reload, closed tab) are removed before anything lists them.
const resultsDir = openResultsDir().then(async (dir) => {
  if (!dir) return dir;
  try {
    const removed = await removeIncompleteResults(dir);
    if (removed.length) {
      console.info('[storage] removed incomplete results', removed);
      await rebuildIndex(resultsSink(dir));
    }
  } catch (e) { console.warn('[storage] cleanup failed', e); }
  return dir;
});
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
