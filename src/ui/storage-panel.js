// 「保存データ」 line under the tabs: OPFS status/usage, export buttons, and the stale-export warning.
import { ensurePersisted, storageStatus } from '../io/opfs.js';
import { listResults, readIndexBytes, zipResults, downloadBlob, INDEX_FILE } from '../io/store.js';
import { needsExportWarning, formatBytes } from '../core/storage-policy.js';

export const CHANGED_EVENT = 'dance-sync:storage-changed';
const LAST_EXPORT_KEY = 'dance-sync:last-export';

/** Tell every storage view (this panel, the 振り返り list) to refresh. */
export function notifyStorageChanged() { window.dispatchEvent(new CustomEvent(CHANGED_EVENT)); }

/** Remember a successful export (used for the 7-day warning). */
export function recordExport() {
  try { localStorage.setItem(LAST_EXPORT_KEY, String(Date.now())); } catch { /* private mode */ }
  notifyStorageChanged();
}

function lastExport() {
  try { return localStorage.getItem(LAST_EXPORT_KEY); } catch { return null; }
}

const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
};

const TEMPLATE = `
<section class="storage" aria-label="保存データ">
  <div class="storage-line">
    <strong>保存データ</strong>
    <span id="storage-status">保存状況: 確認中…</span>
    <span id="storage-actions" hidden>
      <button type="button" id="storage-export-csv">一覧CSVを書き出し</button>
      <button type="button" id="storage-export-zip">全結果をZIPで書き出し</button>
    </span>
    <span id="storage-export-status"></span>
  </div>
  <div id="storage-warn" class="banner storage-warn" hidden>
    ブラウザ内の保存は消えることがあります（特に iPhone/iPad）。定期的に書き出してください
    <button type="button" id="storage-warn-export">全結果をZIPで書き出し</button>
  </div>
</section>`;

/**
 * @param {HTMLElement} root
 * @param {{getResultsDir: () => Promise<FileSystemDirectoryHandle|null>}} opts
 */
export function mountStoragePanel(root, { getResultsDir }) {
  root.innerHTML = TEMPLATE;
  const $ = (id) => root.querySelector(`#${id}`);
  let persisted = null;
  const say = (t) => { $('storage-export-status').textContent = t; };

  async function refresh() {
    const dir = await getResultsDir();
    if (!dir) {
      $('storage-status').textContent = '保存状況: このブラウザではブラウザ内に保存できません（結果は ZIP でダウンロードされます）';
      $('storage-actions').hidden = true;
      $('storage-warn').hidden = true;
      return;
    }
    const [st, list] = await Promise.all([storageStatus(), listResults(dir)]);
    const p = (persisted ?? st.persisted) === true ? '永続化: 有効' : (persisted ?? st.persisted) === false ? '永続化: 未許可' : '永続化: 不明';
    const usage = st.usage == null ? '' : ` ・ 使用量 ${formatBytes(st.usage)}${st.quota ? ` / ${formatBytes(st.quota)}` : ''}`;
    $('storage-status').textContent = `保存状況: ブラウザ内に ${list.length} 件 ・ ${p}${usage}`;
    $('storage-actions').hidden = false;
    $('storage-warn').hidden = !needsExportWarning({ resultCount: list.length, lastExport: lastExport(), now: Date.now() });
  }

  async function exportZip() {
    const dir = await getResultsDir();
    if (!dir) return;
    say('ZIP を作成中…');
    try {
      downloadBlob(await zipResults(dir), `dance-sync_results_${stamp()}.zip`);
      say('ZIP を書き出しました');
      recordExport();
    } catch (e) { console.error('[storage] zip', e); say(`書き出せませんでした: ${e.message}`); }
  }

  $('storage-export-zip').addEventListener('click', exportZip);
  $('storage-warn-export').addEventListener('click', exportZip);
  $('storage-export-csv').addEventListener('click', async () => {
    const dir = await getResultsDir();
    if (!dir) return;
    try {
      const bytes = await readIndexBytes(dir);
      if (!bytes) { say('まだ結果がありません'); return; }
      downloadBlob(new Blob([bytes], { type: 'text/csv' }), INDEX_FILE.replace('.csv', `_${stamp()}.csv`));
      say('一覧CSVを書き出しました');
      recordExport();
    } catch (e) { console.error('[storage] csv', e); say(`書き出せませんでした: ${e.message}`); }
  });

  window.addEventListener(CHANGED_EVENT, () => { refresh().catch((e) => console.error('[storage]', e)); });
  (async () => {
    if (await getResultsDir()) persisted = await ensurePersisted();
    console.log('[storage] persisted', persisted);
    await refresh();
  })().catch((e) => console.error('[storage]', e));
  return { refresh };
}
