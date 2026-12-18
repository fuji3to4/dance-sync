import { mountBatchView } from './ui/batch-view.js';
import { mountViewerView } from './ui/viewer-view.js';

const tabs = [...document.querySelectorAll('[data-tab]')];
function show(name) {
  for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.tab === name));
  for (const p of document.querySelectorAll('[data-panel]')) p.hidden = p.dataset.panel !== name;
}
for (const t of tabs) t.addEventListener('click', () => show(t.dataset.tab));

mountBatchView(document.getElementById('batch-root'), {
  onResult: (folder, payload) => { window.dispatchEvent(new CustomEvent('dance-sync:result', { detail: { folder, payload } })); },
});
mountViewerView(document.getElementById('viewer-root'));
show('batch');
