// 振り返り tab: video + skeleton overlay, synced charts, current values, summary, offset/downbeat correction.
import { loadResult, writeResult, rebuildIndex, landmarkRows } from '../io/results.js';
import { recompute } from '../core/recompute.js';
import { DirSink } from '../io/sinks.js';
import { createCharts } from './charts.js';
import { drawSkeleton } from './overlay.js';
import { nearestRow, nearestBeat, barBeatAt, containRect } from './viewer-helpers.js';

const log = (...a) => console.log('[viewer]', ...a);
const DEBUG_OPFS = new URLSearchParams(location.search).get('opfs') === '1';
const DASH = '—';

const TEMPLATE = `
<section class="viewer">
  <div class="bar">
    <button type="button" id="viewer-open-last" disabled>直前の結果を開く</button>
    <button type="button" id="viewer-open-folder">フォルダから開く</button>
    <span id="viewer-status"></span>
  </div>
  <div id="viewer-folder-ui" class="bar" hidden>
    <select id="viewer-folder-select"></select>
    <label>動画 <input type="file" id="viewer-video-input" accept="video/*"></label>
    <button type="button" id="viewer-open-go">開く</button>
  </div>
  <p id="viewer-warn" class="viewer-warn" hidden></p>
  <div id="viewer-main" hidden>
    <div class="viewer-top">
      <div class="viewer-video"><video id="viewer-video" controls playsinline></video><canvas id="viewer-overlay"></canvas></div>
      <div class="viewer-side">
        <h3>現在値</h3><table id="viewer-current"></table>
        <h3>サマリー</h3><table id="viewer-summary"></table>
        <h3>補正</h3>
        <div class="viewer-correct">
          <label>ずれ補正(ms) <input type="number" id="viewer-offset" step="10"></label>
          <button type="button" id="viewer-set-downbeat">再生位置に一番近い拍を1拍目にする</button>
          <span id="viewer-downbeat-label"></span>
          <button type="button" id="viewer-recompute">再計算して保存</button>
          <span id="viewer-save-status"></span>
        </div>
      </div>
    </div>
    <div id="viewer-charts"></div>
  </div>
</section>`;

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

export function mountViewerView(root) {
  root.innerHTML = TEMPLATE;
  const $ = (id) => root.querySelector(`#${id}`);
  const video = $('viewer-video');
  const canvas = $('viewer-overlay');
  const ctx = canvas.getContext('2d');
  const state = { sink: null, folder: null, inputs: null, result: null, lastSummary: null, pendingDownbeat: undefined };
  let charts = null;
  let lastPayload = null;
  let rootHandle = null;
  if (DEBUG_OPFS) window.__danceSyncViewer = { state };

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
      if (DEBUG_OPFS) rootHandle = await navigator.storage.getDirectory();
      else if (window.showDirectoryPicker) rootHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
      else { status('このブラウザではフォルダを開けません'); return; }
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

  async function open({ sink, folder, videoFile, inputs }) {
    const inp = inputs ?? await loadResult(sink, folder);
    Object.assign(state, { sink, folder, inputs: inp, pendingDownbeat: undefined });
    state.result = recompute({ ...inp });
    state.lastSummary = state.result.summary;
    const warn = $('viewer-warn');
    const vname = inp.videoInfo?.file;
    warn.hidden = !(videoFile && vname && videoFile.name !== vname);
    if (!warn.hidden) warn.textContent = `選んだ動画（${videoFile.name}）は、この結果の動画（${vname}）と名前が違います`;
    if (video.dataset.url) URL.revokeObjectURL(video.dataset.url);
    if (videoFile) { video.dataset.url = URL.createObjectURL(videoFile); video.src = video.dataset.url; }
    $('viewer-main').hidden = false;
    $('viewer-offset').value = String(inp.meta?.audio_offset_ms ?? 0);
    charts?.destroy();
    charts = createCharts($('viewer-charts'), state.result, { onSeek: seek });
    renderSummary();
    renderDownbeat();
    refresh();
    status(`${folder} を開きました`);
    log('opened', folder);
  }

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
      const off = Number($('viewer-offset').value);
      const meta = {
        ...state.inputs.meta,
        audio_offset_ms: Number.isFinite(off) ? off : 0,
        downbeat_time: state.pendingDownbeat !== undefined ? state.pendingDownbeat : (state.inputs.meta?.downbeat_time ?? null),
      };
      const { dance, audio, settings, videoInfo, versions } = state.inputs;
      const result = recompute({ dance, audio, meta, settings, videoInfo, versions });
      // landmarks_raw.csv is unchanged by recompute, so it is not rewritten.
      await writeResult(state.sink, state.folder, { result, dance, audio, meta });
      if (typeof state.sink.flush === 'function') await state.sink.flush(`${state.folder}.zip`);
      else await rebuildIndex(state.sink);
      state.inputs = { ...state.inputs, meta };
      state.pendingDownbeat = undefined;
      state.result = result;
      state.lastSummary = result.summary;
      charts.update(result);
      renderSummary();
      renderDownbeat();
      refresh();
      saveStatus.textContent = '保存しました';
      log('recomputed and saved', state.folder, meta);
    } catch (err) { console.error('[viewer]', err); saveStatus.textContent = `保存できませんでした: ${err.message}`; }
  });

  return { open };
}
