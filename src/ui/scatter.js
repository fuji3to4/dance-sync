// Correlation scatter (canvas): any two numeric columns at frame / beat / section level, OLS line, r and n.
import { pearson } from '../core/signal.js';
import { numericColumns, filterPairs, ols, colLabel } from './chart-columns.js';

const STORE = 'dance-sync:scatter';
const LEVELS = [['frames', 'フレーム'], ['beats', '拍'], ['sections', '区間']];
const DEFAULTS = {
  frames: { x: 'body_speed', y: 'rms' },
  beats: { x: 'motion_energy_mean', y: 'rms_mean' },
  sections: { x: 'motion_energy_mean', y: 'rms_mean' },
};
const H = 320, M = { l: 64, r: 16, t: 12, b: 48 };
const load = () => { try { return JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { return {}; } };
const save = (v) => { try { localStorage.setItem(STORE, JSON.stringify(v)); } catch { /* storage unavailable */ } };
const fmt = (v) => (Number.isFinite(v) ? Number(v.toPrecision(3)).toString() : '—');

function niceTicks(lo, hi, count = 5) {
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}
function extent(a) {
  let lo = Infinity, hi = -Infinity;
  for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (!(hi > lo)) { lo -= 1; hi += 1; }
  const p = (hi - lo) * 0.05;
  return [lo - p, hi + p];
}

export function createScatter(el, data, { onSeek = () => {} } = {}) {
  let cur = data;
  const st = { level: 'beats', drop: true, cols: {}, ...load() };
  st.cols = { ...st.cols };
  el.innerHTML = `
<h3 style="margin:12px 0 4px">相関（2つの項目の散布図）</h3>
<div class="scatter-ctrl" style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;font-size:13px">
  <label>集計単位 <select id="scatter-level">${LEVELS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
  <label>横軸 X <select id="scatter-x"></select></label>
  <label>縦軸 Y <select id="scatter-y"></select></label>
  <label><input type="checkbox" id="scatter-drop"> 除外区間を除く</label>
</div>
<div id="scatter-stats" style="margin:6px 0;font-size:13px"></div>
<div style="position:relative"><canvas id="scatter-canvas" style="display:block;width:100%;height:${H}px;cursor:crosshair"></canvas>
<div id="scatter-tip" hidden style="position:absolute;pointer-events:none;background:#fff;border:1px solid #888;border-radius:4px;padding:3px 6px;font-size:12px;white-space:nowrap"></div></div>`;
  const $ = (id) => el.querySelector(`#${id}`);
  const selL = $('scatter-level'), selX = $('scatter-x'), selY = $('scatter-y'), drop = $('scatter-drop');
  const cv = $('scatter-canvas'), tip = $('scatter-tip'), stats = $('scatter-stats');

  let pairs = { xs: [], ys: [], ts: [] }, fit = null, sx = [0, 1], sy = [0, 1], hover = -1;

  const rowsOf = () => cur[st.level] ?? [];
  function fillSelects() {
    selL.value = st.level;
    const cols = numericColumns(rowsOf());
    const pick = (axis) => (cols.includes(st.cols[st.level]?.[axis]) ? st.cols[st.level][axis]
      : cols.includes(DEFAULTS[st.level][axis]) ? DEFAULTS[st.level][axis] : cols[axis === 'x' ? 0 : Math.min(1, cols.length - 1)]);
    for (const [sel, axis] of [[selX, 'x'], [selY, 'y']]) {
      sel.textContent = '';
      for (const c of cols) {
        const o = document.createElement('option');
        o.value = c; o.textContent = c === colLabel(c) ? c : `${colLabel(c)}（${c}）`;
        sel.appendChild(o);
      }
      sel.value = pick(axis) ?? '';
    }
    drop.checked = st.drop;
  }

  const px = (v) => M.l + ((v - sx[0]) / (sx[1] - sx[0])) * (W() - M.l - M.r);
  const py = (v) => H - M.b - ((v - sy[0]) / (sy[1] - sy[0])) * (H - M.t - M.b);
  const W = () => Math.max(240, el.clientWidth || 600);

  function compute() {
    pairs = filterPairs(rowsOf(), selX.value, selY.value, { dropExcluded: st.drop });
    const n = pairs.xs.length;
    const r = pearson(pairs.xs, pairs.ys);
    fit = n >= 3 ? ols(pairs.xs, pairs.ys) : null;
    if (fit && !Number.isFinite(fit.slope)) fit = null;
    stats.textContent = Number.isFinite(r) && fit
      ? `r = ${r.toFixed(2)}（n = ${n}）　傾き = ${fmt(fit.slope)}、切片 = ${fmt(fit.intercept)}`
      : `相関を計算できません（n = ${n}）`;
    sx = extent(pairs.xs); sy = extent(pairs.ys);
    hover = -1; tip.hidden = true;
  }

  function draw() {
    const dpr = devicePixelRatio || 1, w = W();
    cv.width = Math.round(w * dpr); cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, H);
    g.font = '11px sans-serif'; g.fillStyle = '#444'; g.strokeStyle = '#ccc'; g.lineWidth = 1;
    g.textAlign = 'center'; g.textBaseline = 'top';
    for (const v of niceTicks(sx[0], sx[1])) {
      const x = Math.round(px(v)) + 0.5;
      g.beginPath(); g.moveTo(x, M.t); g.lineTo(x, H - M.b); g.stroke();
      g.fillText(fmt(v), x, H - M.b + 4);
    }
    g.textAlign = 'right'; g.textBaseline = 'middle';
    for (const v of niceTicks(sy[0], sy[1])) {
      const y = Math.round(py(v)) + 0.5;
      g.beginPath(); g.moveTo(M.l, y); g.lineTo(w - M.r, y); g.stroke();
      g.fillText(fmt(v), M.l - 6, y);
    }
    g.strokeStyle = '#888'; g.strokeRect(M.l + 0.5, M.t + 0.5, w - M.l - M.r, H - M.t - M.b);
    g.fillStyle = '#222'; g.textAlign = 'center'; g.textBaseline = 'bottom';
    g.fillText(colLabel(selX.value), M.l + (w - M.l - M.r) / 2, H - 4);
    g.save(); g.translate(14, M.t + (H - M.t - M.b) / 2); g.rotate(-Math.PI / 2);
    g.textBaseline = 'top'; g.fillText(colLabel(selY.value), 0, 0); g.restore();
    g.save(); g.beginPath(); g.rect(M.l, M.t, w - M.l - M.r, H - M.t - M.b); g.clip();
    g.fillStyle = 'rgba(37,125,224,0.55)';
    const small = pairs.xs.length > 3000;
    for (let i = 0; i < pairs.xs.length; i++) {
      const x = px(pairs.xs[i]), y = py(pairs.ys[i]);
      if (small) g.fillRect(x - 2.5, y - 2.5, 5, 5);
      else { g.beginPath(); g.arc(x, y, 2.5, 0, Math.PI * 2); g.fill(); }
    }
    if (fit) {
      g.strokeStyle = '#1f1f1f'; g.lineWidth = 2;
      g.beginPath();
      g.moveTo(px(sx[0]), py(fit.slope * sx[0] + fit.intercept));
      g.lineTo(px(sx[1]), py(fit.slope * sx[1] + fit.intercept));
      g.stroke();
    }
    if (hover >= 0) {
      g.beginPath(); g.arc(px(pairs.xs[hover]), py(pairs.ys[hover]), 5, 0, Math.PI * 2);
      g.strokeStyle = '#d02020'; g.lineWidth = 2; g.stroke();
    }
    g.restore();
  }

  const refresh = () => { compute(); draw(); };
  function onChange() {
    st.level = selL.value; st.drop = drop.checked;
    st.cols[st.level] = { x: selX.value, y: selY.value };
    save(st);
  }
  selL.addEventListener('change', () => { st.level = selL.value; fillSelects(); onChange(); refresh(); });
  for (const s of [selX, selY, drop]) s.addEventListener('change', () => { onChange(); refresh(); });

  function nearest(ev) {
    const r = cv.getBoundingClientRect();
    const mx = ev.clientX - r.left, my = ev.clientY - r.top;
    let best = -1, bd = 14 * 14;
    for (let i = 0; i < pairs.xs.length; i++) {
      const dx = px(pairs.xs[i]) - mx, dy = py(pairs.ys[i]) - my, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
    return { i: best, mx, my };
  }
  cv.addEventListener('mousemove', (ev) => {
    const { i, mx, my } = nearest(ev);
    if (i !== hover) { hover = i; draw(); }
    if (i < 0) { tip.hidden = true; return; }
    const t = pairs.ts[i];
    tip.textContent = `${colLabel(selX.value)}: ${fmt(pairs.xs[i])}　${colLabel(selY.value)}: ${fmt(pairs.ys[i])}${Number.isFinite(t) ? `　時刻: ${t.toFixed(2)} 秒` : ''}`;
    tip.hidden = false;
    tip.style.left = `${Math.min(mx + 12, W() - 200)}px`; tip.style.top = `${Math.max(0, my - 28)}px`;
  });
  cv.addEventListener('mouseleave', () => { hover = -1; tip.hidden = true; draw(); });
  cv.addEventListener('click', (ev) => {
    const { i } = nearest(ev);
    if (i >= 0 && Number.isFinite(pairs.ts[i])) onSeek(pairs.ts[i]);
  });

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => draw()) : null;
  ro?.observe(el);

  st.level = LEVELS.some(([v]) => v === st.level) ? st.level : 'beats';
  fillSelects(); refresh();

  return {
    update(d) { cur = d; fillSelects(); refresh(); },
    destroy() { ro?.disconnect(); el.textContent = ''; },
  };
}
