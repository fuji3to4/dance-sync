// 分析 tab: queue videos, enter metadata, analyze sequentially into browser storage (OPFS) or a picked folder.
import { analyzeVideo } from '../pipeline/analyze-video.js';
import { loadEssentia } from '../audio/essentia-loader.js';
import { DirSink, ZipSink } from '../io/sinks.js';
import { resultsSink } from '../io/opfs.js';
import { removeIncompleteResults } from '../io/store.js';
import { writeResult, hasResult, rebuildIndex } from '../io/results.js';
import { sanitizeName, uniqueName } from '../core/naming.js';
import { DEFAULTS } from '../core/config.js';
import { findPreviousResult } from './skip-match.js';
import { createRow } from './batch-row.js';

const log = (...a) => console.log('[batch]', ...a);
// ?opfs=1 / ?debug=1: keep full payloads of this session's results on window.__danceSync.lastResults.
const DEBUG = ['opfs', 'debug'].some((k) => new URLSearchParams(location.search).get(k) === '1');
const BROWSER_LABEL = 'ブラウザ内（「振り返り」タブに一覧が出ます）';

const TEMPLATE = `
<section class="batch">
  <div id="batch-banner" class="banner" hidden>このブラウザではブラウザ内に保存できないため、動画ごとに ZIP をダウンロードします</div>
  <div class="bar">
    <span>保存先:</span>
    <span id="batch-dir-label">準備中…</span>
    <button type="button" id="batch-pick-dir" hidden>保存先をフォルダにする</button>
    <button type="button" id="batch-use-browser" hidden>ブラウザ内に戻す</button>
  </div>
  <div id="batch-drop" class="drop">動画をここにドロップ、または
    <input type="file" id="batch-file-input" accept="video/*" multiple>
    <button type="button" id="batch-sample">サンプル動画で試す</button>
  </div>
  <fieldset class="settings">
    <label>モード <select id="set-mode">
      <option value="exact" selected>正確・全フレーム</option>
      <option value="preview">高速プレビュー</option></select>
      <small id="set-mode-note" hidden>結果は再現しません</small></label>
    <label>モデル <select id="set-model">
      <option value="heavy" selected>heavy</option><option value="full">full</option><option value="lite">lite</option></select></label>
    <label>計算 <select id="set-delegate">
      <option value="GPU" selected>GPU</option><option value="CPU">CPU</option></select></label>
    <label><input type="checkbox" id="set-skip" checked> 出力済みはスキップ</label>
  </fieldset>
  <div class="bar">
    <button type="button" id="batch-apply">選択行に一括適用</button>
    <button type="button" id="batch-start">開始</button>
    <button type="button" id="batch-stop" disabled>停止</button>
    <span id="batch-overall"></span>
  </div>
  <p class="note">処理中はこのタブを前面に表示したままにしてください。PC がスリープしないようにしてください</p>
  <div id="batch-rows"></div>
</section>`;

/**
 * @param {HTMLElement} root
 * @param {{onResult?: Function, getResultsDir?: () => Promise<FileSystemDirectoryHandle|null>}} [opts]
 */
export function mountBatchView(root, { onResult = () => {}, getResultsDir = async () => null } = {}) {
  root.innerHTML = TEMPLATE;
  const $ = (id) => root.querySelector(`#${id}`);
  const rows = [];
  let nextIndex = 0;
  let sink = null;
  let controller = null;
  const lastResults = [];
  let browserSink = null; // DirSink over the OPFS results dir, or null when OPFS is unavailable
  window.__danceSync = { get sink() { return sink; }, lastResults };

  function setSink(s, label) {
    sink = s;
    $('batch-dir-label').textContent = label;
    $('batch-use-browser').hidden = !browserSink || s === browserSink;
    log('output', label);
  }

  $('batch-pick-dir').hidden = !window.showDirectoryPicker;
  const ready = getResultsDir().then((dir) => {
    if (dir) {
      browserSink = resultsSink(dir);
      if (!sink) setSink(browserSink, BROWSER_LABEL);
    } else if (!sink) {
      $('batch-banner').hidden = false;
      setSink(new ZipSink(), 'ZIP ダウンロード');
    }
  }).catch((e) => console.error('[batch] storage', e));

  $('batch-pick-dir').addEventListener('click', async () => {
    try {
      const h = await window.showDirectoryPicker({ mode: 'readwrite' });
      setSink(new DirSink(h), `フォルダ「${h.name}」`);
    } catch (e) { if (e.name !== 'AbortError') console.error('[batch]', e); }
  });
  $('batch-use-browser').addEventListener('click', () => { if (browserSink) setSink(browserSink, BROWSER_LABEL); });

  $('set-mode').addEventListener('change', () => { $('set-mode-note').hidden = $('set-mode').value !== 'preview'; });

  function addFiles(files) {
    for (const f of files) {
      const row = createRow(f, nextIndex++, (r) => {
        if (controller) return;
        rows.splice(rows.indexOf(r), 1);
        r.el.remove();
      });
      rows.push(row);
      $('batch-rows').append(row.el);
    }
    log('queued', rows.length);
  }
  $('batch-file-input').addEventListener('change', (e) => { addFiles([...e.target.files]); e.target.value = ''; });
  const bannerText = $('batch-banner').textContent;
  const bannerHidden = $('batch-banner').hidden;
  $('batch-sample').addEventListener('click', async () => {
    try {
      const res = await fetch(new URL('../../examples/demo_dance.mp4', import.meta.url));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const file = new File([await res.blob()], 'demo_dance.mp4', { type: 'video/mp4' });
      $('batch-banner').textContent = bannerText; $('batch-banner').hidden = bannerHidden;
      const before = rows.length;
      addFiles([file]);
      if (rows.length > before) rows[rows.length - 1].setValue('title', 'サンプル（AI生成）');
    } catch (e) {
      console.error('[batch] sample', e);
      $('batch-banner').textContent = `サンプル動画を読み込めませんでした: ${e && e.message ? e.message : e}`;
      $('batch-banner').hidden = false;
    }
  });
  const drop = $('batch-drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault(); drop.classList.remove('over');
    addFiles([...e.dataTransfer.files]);
  });

  $('batch-apply').addEventListener('click', () => {
    const src = rows.find((r) => r.isSelected());
    if (!src) return;
    for (const r of rows) {
      if (r === src || !r.isChecked()) continue;
      for (const f of ['title', 'genre', 'dancer', 'self', 'source']) r.setValue(f, src.getValue(f));
    }
  });

  /** Case-insensitive folder allocation (Windows folders collide on Take/take). */
  function makeAllocator(existingDirs) {
    const byLower = new Map(existingDirs.map((n) => [n.toLowerCase(), n]));
    return {
      existing: (base) => byLower.get(base.toLowerCase()) ?? null,
      create(base) {
        const lower = uniqueName(base.toLowerCase(), new Set(byLower.keys()));
        const name = base + lower.slice(base.length);
        byLower.set(lower, name);
        return name;
      },
    };
  }

  async function run() {
    await ready;
    if (controller) return;
    if (!sink) { alert('保存先を準備できませんでした'); return; }
    const queue = rows.filter((r) => !r.done);
    if (!queue.length) return;
    controller = new AbortController();
    const { signal } = controller;
    $('batch-start').disabled = true;
    $('batch-stop').disabled = false;
    $('batch-pick-dir').disabled = true; // the sink must not change mid-run
    $('batch-use-browser').disabled = true;
    try {
      await runQueue(queue, signal);
    } catch (e) {
      console.error('[batch] fatal', e);
      $('batch-overall').textContent = `エラー: ${e && e.message ? e.message : e}`;
    } finally {
      controller = null;
      $('batch-start').disabled = false;
      $('batch-stop').disabled = true;
      $('batch-pick-dir').disabled = false;
      $('batch-use-browser').disabled = false;
      log('finished');
    }
  }

  async function runQueue(queue, signal) {
    const settings = {
      ...DEFAULTS, mode: $('set-mode').value, model: $('set-model').value, delegate: $('set-delegate').value,
    };
    const skip = $('set-skip').checked;
    // Browser storage is app-owned: clear folders of earlier interrupted runs so names are not taken by empty leftovers.
    if (sink === browserSink) {
      try { await removeIncompleteResults(await getResultsDir()); } catch (e) { console.warn('[batch] cleanup failed', e); }
    }
    const preDirs = sink instanceof DirSink ? await sink.listDirs() : [];
    const alloc = makeAllocator(preDirs);
    const readMeta = async (f) => {
      const t = await sink.readText(`${f}/meta.json`);
      try { return t === null ? null : JSON.parse(t); } catch { return null; }
    };
    let essentia = null;
    let n = 0;
    for (const row of queue) {
      if (signal.aborted) break;
      n++;
      $('batch-overall').textContent = `${n}/${queue.length}`;
      let written = null;
      try {
        const base = sanitizeName(row.file.name);
        if (skip) {
          const prev = await findPreviousResult(preDirs, base, row.file, readMeta);
          if (prev !== null && await hasResult(sink, prev)) {
            row.setStatus('スキップ', 'skipped'); row.clearProgress(); log('skip', prev); continue;
          }
        }
        row.setStatus('処理中', 'running');
        essentia ??= await loadEssentia();
        const meta = {
          ...row.getMeta(), source_file_name: row.file.name, source_file_size: row.file.size,
        };
        log('start', row.file.name, meta);
        const out = await analyzeVideo({
          file: row.file, musicFile: row.getMusicFile(), meta, settings, essentia, signal,
          onProgress: ({ stage, ratio }) => row.setProgress(stage, ratio),
        });
        const folder = alloc.create(base);
        await writeResult(sink, folder, { ...out, meta });
        written = { folder, payload: { ...out, sink, folder, file: row.file } };
      } catch (e) {
        row.clearProgress();
        if (e && e.name === 'AbortError') { row.setStatus('中止', 'aborted'); log('aborted', row.file.name); break; }
        console.error('[batch] error', row.file.name, e);
        row.setStatus(`エラー: ${e && e.message ? e.message : e}`, 'error');
        row.done = true;
        continue;
      }
      row.done = true;
      row.clearProgress();
      let note = '';
      try {
        if (sink instanceof ZipSink) await sink.flush(`${written.folder}.zip`);
        else await rebuildIndex(sink);
      } catch (e) {
        console.error('[batch] post-write', e);
        note = `（一覧の更新に失敗: ${e && e.message ? e.message : e}）`;
      }
      row.setStatus(`完了${note}`, 'done');
      if (DEBUG) lastResults.push({ folder: written.folder, payload: written.payload });
      log('done', written.folder);
      try { onResult(written.folder, written.payload); } catch (e) { console.error('[batch] onResult', e); }
    }
    $('batch-overall').textContent += ' 終了';
  }
  $('batch-start').addEventListener('click', run);
  $('batch-stop').addEventListener('click', () => controller?.abort());
}
