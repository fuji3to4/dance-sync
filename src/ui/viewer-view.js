// 振り返り tab: video + skeleton overlay, synced charts, current values, summary, offset/downbeat correction.
import { loadResult, landmarkRows } from '../io/results.js';
import { recompute } from '../core/recompute.js';
import { buildMeta, saveRecompute } from './viewer-save.js';
import { DirSink } from '../io/sinks.js';
import { resultsSink } from '../io/opfs.js';
import { mountResultsList } from './results-list.js';
import { notifyStorageChanged } from './storage-panel.js';
import { createCharts } from './charts.js';
import { createScatter } from './scatter.js';
import { drawSkeleton } from './overlay.js';
import { nearestRow, nearestBeat, barBeatAt, containRect } from './viewer-helpers.js';

const log = (...a) => console.log('[viewer]', ...a);
const DASH = '—';

const TEMPLATE = `
<section class="viewer">
  <div class="bar">
    <button type="button" id="viewer-open-last" disabled>直前の結果を開く</button>
    <button type="button" id="viewer-open-folder">フォルダから開く</button>
    <span id="viewer-status"></span>
  </div>
  <div class="bar"><label>動画 <input type="file" id="viewer-video-input" accept="video/*"></label>
    <small>先に動画を選んでから、下の一覧の「開く」を押すと、動画と一緒に再生できます（動画そのものはブラウザ内に保存されません）</small></div>
  <div id="viewer-folder-ui" class="bar" hidden>
    <select id="viewer-folder-select"></select>
    <button type="button" id="viewer-open-go">開く</button>
  </div>
  <details id="viewer-saved" class="viewer-saved" open><summary>ブラウザ内に保存した結果</summary><div id="viewer-saved-root"></div></details>
  <p id="viewer-warn" class="viewer-warn" hidden></p>
  <div id="viewer-main" hidden>
    <div class="viewer-top">
      <div class="viewer-left">
        <div class="viewer-video"><video id="viewer-video" controls playsinline></video><canvas id="viewer-overlay"></canvas></div>
        <div id="viewer-charts"></div>
        <div id="viewer-scatter"></div>
      </div>
      <div class="viewer-side">
        <h3>現在値</h3><table id="viewer-current"></table>
        <h3>補正</h3>
        <div class="viewer-correct">
          <label>ずれ補正(ms) <input type="number" id="viewer-offset" step="10"></label>
          <button type="button" id="viewer-set-downbeat">再生位置に一番近い拍を1拍目にする</button>
          <span id="viewer-downbeat-label"></span>
          <button type="button" id="viewer-recompute">再計算して保存</button>
          <span id="viewer-save-status"></span>
        </div>
        <details class="viewer-summary-box"><summary>サマリー（この動画全体の指標）</summary><table id="viewer-summary"></table></details>
      </div>
    </div>
  </div>
</section>`;

const SAMPLE_NAME = 'demo_dance.mp4';

const CURRENT = [
  ['barbeat', '小節:拍'], ['motion_energy', 'motion_energy'], ['body_speed', 'body_speed'],
  ['l_wrist_speed', '左手首の速さ'], ['r_wrist_speed', '右手首の速さ'], ['extension', 'extension'],
  ['rms', 'rms'], ['onset', 'onset'], ['low_conf', 'low_conf'],
];

const fmt = (v) => {
  if (v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v))) return DASH;
  if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

function addRow(table, key, value, attrs = {}) {
  const tr = table.insertRow();
  tr.insertCell().textContent = key;
  const td = tr.insertCell();
  td.textContent = value;
  for (const [k, v] of Object.entries(attrs)) tr.dataset[k] = v;
  return td;
}

/**
 * @param {HTMLElement} root
 * @param {{getResultsDir?: () => Promise<FileSystemDirectoryHandle|null>}} [opts]
 */
export function mountViewerView(root, { getResultsDir = async () => null } = {}) {
  root.innerHTML = TEMPLATE;
  const $ = (id) => root.querySelector(`#${id}`);
  const video = $('viewer-video');
  const canvas = $('viewer-overlay');
  const ctx = canvas.getContext('2d');
  const state = { sink: null, folder: null, inputs: null, result: null, lastSummary: null, pendingDownbeat: undefined };
  let charts = null;
  let scatter = null;
  let lastPayload = null;
  let rootHandle = null;
  window.__danceSyncViewer = { state };

  const status = (t) => { $('viewer-status').textContent = t; };

  window.addEventListener('dance-sync:result', (e) => {
    lastPayload = e.detail;
    $('viewer-open-last').disabled = false;
    log('latest result', e.detail.folder);
  });

  $('viewer-open-last').addEventListener('click', async () => {
    const { folder, payload } = lastPayload;
    try {
      const summary = payload.result.summary;
      await open({
        sink: payload.sink, folder, videoFile: payload.file,
        inputs: {
          dance: payload.dance, audio: payload.audio, meta: summary.meta, landmarks: landmarkRows(payload.landmarks),
          settings: summary.settings, videoInfo: summary.video, versions: summary.versions,
        },
      });
    } catch (err) { console.error('[viewer]', err); status(`開けませんでした: ${err.message}`); }
  });

  $('viewer-open-folder').addEventListener('click', async () => {
    try {
      if (window.showDirectoryPicker) rootHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
      else { status('このブラウザではフォルダを開けません（ブラウザ内に保存した結果は下の一覧から開けます）'); return; }
      const sink = new DirSink(rootHandle);
      const sel = $('viewer-folder-select');
      sel.textContent = '';
      for (const d of await sink.listDirs()) {
        if ((await sink.readText(`${d}/summary.json`)) === null) continue;
        sel.add(new Option(d, d));
      }
      $('viewer-folder-ui').hidden = false;
      status(sel.options.length ? '結果フォルダと動画を選んでください' : '結果フォルダが見つかりません');
    } catch (err) { if (err.name !== 'AbortError') console.error('[viewer]', err); }
  });

  $('viewer-open-go').addEventListener('click', async () => {
    const folder = $('viewer-folder-select').value;
    const file = $('viewer-video-input').files[0];
    if (!folder) { status('結果フォルダを選んでください'); return; }
    try { await open({ sink: new DirSink(rootHandle), folder, videoFile: file }); } catch (err) {
      console.error('[viewer]', err); status(`開けませんでした: ${err.message}`);
    }
  });

  let savedSink = null;
  const saved = mountResultsList($('viewer-saved-root'), {
    getResultsDir, status,
    onOpen: async (folder) => {
      try {
        const dir = await getResultsDir();
        savedSink ??= resultsSink(dir);
        await open({ sink: savedSink, folder, videoFile: $('viewer-video-input').files[0] });
      } catch (err) { console.error('[viewer]', err); status(`開けませんでした: ${err.message}`); }
    },
    onDeleted: async (folder) => {
      const dir = await getResultsDir();
      const sameRoot = (s) => s instanceof DirSink && s.root === dir;
      if (state.folder === folder && sameRoot(state.sink)) {
        Object.assign(state, { sink: null, folder: null, inputs: null, result: null });
        video.pause();
        $('viewer-main').hidden = true;
      }
      if (lastPayload && lastPayload.folder === folder && sameRoot(lastPayload.payload.sink)) {
        lastPayload = null;
        $('viewer-open-last').disabled = true;
      }
    },
  });
  getResultsDir().then((d) => { if (!d) $('viewer-saved').hidden = true; });

  async function open({ sink, folder, videoFile, inputs }) {
    const inp = inputs ?? await loadResult(sink, folder);
    Object.assign(state, { sink, folder, inputs: inp, pendingDownbeat: undefined });
    state.result = recompute({ ...inp });
    state.lastSummary = state.result.summary;
    $('viewer-save-status').textContent = '';
    // The bundled sample's video ships with the app, so it opens without picking a file.
    if (!videoFile && inp.meta?.source_file_name === SAMPLE_NAME) videoFile = await fetchSample();
    attachVideo(videoFile, inp.meta);
    $('viewer-main').hidden = false;
    $('viewer-offset').value = String(inp.meta?.audio_offset_ms ?? 0);
    charts?.destroy();
    scatter?.destroy();
    charts = createCharts($('viewer-charts'), state.result, { onSeek: seek });
    scatter = createScatter($('viewer-scatter'), state.result, { onSeek: seek });
    renderSummary();
    renderDownbeat();
    refresh();
    status(videoFile ? `${folder} を開きました` : `${folder} を開きました。上の「動画」で元の動画ファイルを選ぶと再生できます`);
    log('opened', folder);
  }

  /** Show `videoFile` (or nothing) in the player; warn when its name differs from the analysed video's. */
  function attachVideo(videoFile, meta) {
    const warn = $('viewer-warn');
    const vname = meta?.source_file_name;
    warn.hidden = !(videoFile && vname && videoFile.name !== vname);
    if (!warn.hidden) warn.textContent = `選んだ動画（${videoFile.name}）は、この結果の動画（${vname}）と名前が違います`;
    if (video.dataset.url) URL.revokeObjectURL(video.dataset.url);
    delete video.dataset.url;
    if (videoFile) { video.dataset.url = URL.createObjectURL(videoFile); video.src = video.dataset.url; }
    else { video.pause(); video.removeAttribute('src'); video.load(); }
  }

  async function fetchSample() {
    try {
      const res = await fetch(new URL('../../examples/demo_dance.mp4', import.meta.url));
      if (!res.ok) return null;
      return new File([await res.blob()], SAMPLE_NAME, { type: 'video/mp4' });
    } catch { return null; }
  }

  // Picking a video after a result is already open attaches it to that result.
  $('viewer-video-input').addEventListener('change', () => {
    const file = $('viewer-video-input').files[0];
    if (!file || !state.folder) return;
    attachVideo(file, state.inputs?.meta);
    refresh();
    status(`${state.folder} に動画（${file.name}）を読み込みました`);
  });

  function seek(t) { video.currentTime = Math.max(0, t); refresh(); }

  function renderSummary() {
    const table = $('viewer-summary');
    table.textContent = '';
    const s = state.result.summary;
    for (const grp of ['sync', 'audio', 'dance']) {
      for (const [k, v] of Object.entries(s[grp] ?? {})) {
        const td = addRow(table, `${grp}.${k}`, fmt(v), { key: `${grp}.${k}` });
        if (k === 'align_warning' && v) { td.style.color = '#c00'; td.style.fontWeight = 'bold'; }
      }
    }
  }

  function renderDownbeat() {
    const t = state.pendingDownbeat !== undefined ? state.pendingDownbeat : state.inputs.meta?.downbeat_time;
    $('viewer-downbeat-label').textContent = `1拍目: ${t == null ? DASH : `${t.toFixed(3)} s`}`;
  }

  function refresh() {
    if (!state.result) return;
    const t = video.currentTime || 0;
    charts?.setTime(t);
    const i = nearestRow(state.result.frames, t);
    const f = state.result.frames[i] ?? {};
    const vals = {
      barbeat: barBeatAt(state.result.beats, t) ?? DASH,
      motion_energy: fmt(f.motion_energy), body_speed: fmt(f.body_speed),
      l_wrist_speed: fmt(f.l_wrist_speed), r_wrist_speed: fmt(f.r_wrist_speed), extension: fmt(f.extension),
      rms: fmt(f.rms), onset: fmt(f.onset), low_conf: f.low_conf ? '低信頼度' : (f.low_conf === 0 ? 'OK' : DASH),
    };
    const table = $('viewer-current');
    if (!table.rows.length) for (const [k, label] of CURRENT) addRow(table, label, '', { field: k });
    for (const tr of table.rows) tr.cells[1].textContent = vals[tr.dataset.field];
    drawOverlay(t, f);
  }

  function drawOverlay(t, f) {
    const w = video.clientWidth, h = video.clientHeight;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const lm = state.inputs.landmarks;
    const row = lm[nearestRow(lm, t)];
    const vi = state.inputs.videoInfo;
    const rect = containRect(w, h, video.videoWidth || vi?.width, video.videoHeight || vi?.height);
    drawSkeleton(ctx, row, vi, rect, { grey: !!f.low_conf });
  }

  // Drive from video frames; timeupdate / seeked as fallback and for paused seeks.
  if (typeof video.requestVideoFrameCallback === 'function') {
    const tick = () => { refresh(); video.requestVideoFrameCallback(tick); };
    video.requestVideoFrameCallback(tick);
  }
  for (const ev of ['timeupdate', 'seeked', 'loadedmetadata']) video.addEventListener(ev, refresh);
  window.addEventListener('resize', refresh);

  $('viewer-set-downbeat').addEventListener('click', () => {
    if (!state.result) return;
    const times = state.result.beats.map((b) => b.t);
    const k = nearestBeat(times, video.currentTime || 0);
    if (k < 0) return;
    state.pendingDownbeat = times[k];
    renderDownbeat();
    log('downbeat staged', times[k]);
  });

  $('viewer-recompute').addEventListener('click', async () => {
    if (!state.inputs) return;
    const saveStatus = $('viewer-save-status');
    try {
      const meta = buildMeta(state.inputs.meta, { offsetMs: $('viewer-offset').value, stagedDownbeat: state.pendingDownbeat });
      const { result, inputs } = await saveRecompute(state.sink, state.folder, state.inputs, meta);
      $('viewer-offset').value = String(meta.audio_offset_ms);
      state.inputs = inputs;
      state.pendingDownbeat = undefined;
      state.result = result;
      state.lastSummary = result.summary;
      charts.update(result);
      scatter?.update(result);
      renderSummary();
      renderDownbeat();
      refresh();
      saveStatus.textContent = '保存しました';
      notifyStorageChanged();
      log('recomputed and saved', state.folder, meta);
    } catch (err) { console.error('[viewer]', err); saveStatus.textContent = `保存できませんでした: ${err.message}`; }
  });

  return { open, refreshSaved: saved.refresh };
}
