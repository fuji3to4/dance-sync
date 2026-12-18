// 振り返り tab: list of results saved in the browser (OPFS), with 開く / ZIPで書き出し / 削除 per result.
import { listResults, deleteResult, zipResults, downloadBlob } from '../io/store.js';
import { formatBytes } from '../core/storage-policy.js';
import { resultsSink } from '../io/opfs.js';
import { CHANGED_EVENT, notifyStorageChanged, recordExport } from './storage-panel.js';

const fmtDate = (ms) => {
  if (!ms) return '—';
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

function button(text, action, folder) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.dataset.action = action;
  b.dataset.folder = folder;
  return b;
}

/**
 * @param {HTMLElement} root container (gets a table and an empty-state line)
 * @param {{getResultsDir: () => Promise<FileSystemDirectoryHandle|null>, onOpen: (folder:string) => void,
 *   onDeleted?: (folder:string) => void, status: (text:string) => void}} opts
 */
export function mountResultsList(root, { getResultsDir, onOpen, onDeleted = () => {}, status }) {
  root.innerHTML = `
    <p id="viewer-saved-empty">保存した結果はまだありません。「分析」タブで動画を分析するとここに並びます</p>
    <table id="viewer-saved-list" class="saved-list" hidden>
      <thead><tr><th>フォルダ</th><th>曲名</th><th>更新日時</th><th>ファイル</th><th></th></tr></thead>
      <tbody></tbody>
    </table>`;
  const table = root.querySelector('#viewer-saved-list');
  const empty = root.querySelector('#viewer-saved-empty');

  async function refresh() {
    const dir = await getResultsDir();
    if (!dir) {
      root.hidden = true;
      return;
    }
    const list = await listResults(dir);
    const body = table.tBodies[0];
    body.textContent = '';
    for (const r of list) {
      const tr = body.insertRow();
      tr.dataset.folder = r.folder;
      tr.insertCell().textContent = r.folder;
      tr.insertCell().textContent = r.title || '—';
      tr.insertCell().textContent = fmtDate(r.modified);
      tr.insertCell().textContent = `${r.files} 件・${formatBytes(r.bytes)}`;
      tr.insertCell().append(button('開く', 'open', r.folder), button('ZIPで書き出し', 'zip', r.folder), button('削除', 'delete', r.folder));
    }
    table.hidden = !list.length;
    empty.hidden = !!list.length;
  }

  table.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-action]');
    if (!b) return;
    const { action, folder } = b.dataset;
    const dir = await getResultsDir();
    if (!dir) return;
    try {
      if (action === 'open') onOpen(folder);
      else if (action === 'zip') {
        status(`${folder} を ZIP にしています…`);
        downloadBlob(await zipResults(dir, [folder]), `${folder}.zip`);
        status(`${folder}.zip を書き出しました`);
        recordExport();
      } else if (action === 'delete') {
        if (!confirm(`「${folder}」を削除しますか？（元に戻せません）`)) return;
        await deleteResult(dir, folder, resultsSink(dir));
        status(`${folder} を削除しました`);
        onDeleted(folder);
        notifyStorageChanged();
      }
    } catch (err) { console.error('[viewer] saved', action, folder, err); status(`失敗しました: ${err.message}`); }
  });

  window.addEventListener(CHANGED_EVENT, () => { refresh().catch((e) => console.error('[viewer] list', e)); });
  refresh().catch((e) => console.error('[viewer] list', e));
  return { refresh };
}
