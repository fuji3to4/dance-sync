// uPlot time-series charts synced to the playhead: body speed (with hits), and sound (rms/onset).
import uPlot from 'uplot';
import { beatLines, normalizeMax, windowRange, valueAt, offsetLabel } from './viewer-helpers.js';
import { danceVsAudioColumns, groupDanceColumns, colLabel, colUnit, assignColours, MAX_SERIES } from './chart-columns.js';

const nul = (a) => Array.from(a, (v) => (Number.isFinite(v) ? v : null));
const SEL_KEY = 'dance-sync:chart-sel';
const DEFAULT_SEL = { motion: ['body_speed'], music: ['rms', 'onset'] };
const loadSel = () => { try { return JSON.parse(localStorage.getItem(SEL_KEY)) ?? {}; } catch { return {}; } };
const saveSel = (v) => { try { localStorage.setItem(SEL_KEY, JSON.stringify(v)); } catch { /* storage unavailable */ } };
const HALF = 5; // seconds either side of the playhead in 前後5秒 mode
const LABEL_MAX_SPAN = 20; // draw hit offset text only when the visible window is this short (s)

const KEY_HTML = `
<div class="chart-key" style="font-size:12px;color:#444;margin:4px 0">
  <div class="chart-key-row" style="display:flex;flex-wrap:wrap;gap:16px;align-items:center">
    <span><i style="display:inline-block;width:0;height:14px;border-left:1px solid rgba(0,0,0,0.3);vertical-align:middle;margin-right:6px"></i>拍</span>
    <span><i style="display:inline-block;width:0;height:14px;border-left:2px solid rgba(0,0,0,0.55);vertical-align:middle;margin-right:6px"></i>小節の1拍目</span>
    <span><i style="display:inline-block;width:9px;height:9px;border-radius:50%;background:#1f1f1f;border:2px solid #fff;box-shadow:0 0 0 1px #888;vertical-align:middle;margin-right:6px"></i>キメ（動きが止まった瞬間）</span>
    <span><i style="display:inline-block;width:0;height:14px;border-left:2px solid #d02020;vertical-align:middle;margin-right:6px"></i>再生位置</span>
  </div>
  <div class="chart-key-note" style="margin-top:2px">● が縦線の近くにあるほど、キメが拍に合っています。数字は拍からのずれ（＋は遅れ）。グラフをクリックするとその時刻へ移動します。</div>
</div>
<div class="chart-range" style="margin:4px 0;font-size:12px;color:#444">表示範囲:
  <button type="button" data-range="win" aria-pressed="true">前後5秒</button>
  <button type="button" data-range="all" aria-pressed="false">全体</button>
</div>`;

/**
 * @param el container element
 * @param data {frames, beats, hits} row arrays from recompute()
 * @param opts {onSeek(t)}
 * @returns {{setTime(t), update(data), destroy()}}
 */
export function createCharts(el, data, { onSeek = () => {} } = {}) {
  let cur = data;
  let playT = 0;
  let mode = 'win';
  const key = uPlot.sync('dance-sync');

  const head = document.createElement('div');
  head.innerHTML = KEY_HTML;
  el.appendChild(head);
  const rangeBtns = [...head.querySelectorAll('[data-range]')];
  const syncBtns = () => {
    for (const b of rangeBtns) {
      const on = b.dataset.range === mode;
      b.setAttribute('aria-pressed', String(on));
      b.style.fontWeight = on ? '700' : '400';
    }
  };
  syncBtns();

  let t = cur.frames.map((f) => f.t);
  const dataRange = () => [t[0] ?? 0, t[t.length - 1] ?? 1];
  const xRange = () => {
    const [lo, hi] = dataRange();
    return mode === 'all' ? [lo, hi] : windowRange(playT, HALF, lo, hi);
  };

  // ---- per-chart selection state (persisted) ----
  const saved = loadSel();
  const charts = {
    motion: { id: 'chart-energy', title: '動き', sel: saved.motion ?? DEFAULT_SEL.motion, norm: saved.normMotion ?? null, colours: {}, hits: true },
    music: { id: 'chart-audio', title: '音楽', sel: saved.music ?? DEFAULT_SEL.music, norm: saved.normMusic ?? null, colours: {}, hits: false },
  };
  const persist = () => saveSel({ motion: charts.motion.sel, music: charts.music.sel, normMotion: charts.motion.norm, normMusic: charts.music.norm });
  const isNorm = (c) => (c.norm == null ? c.sel.length > 1 : c.norm);

  function columnsOf(name) {
    const { dance, audio } = danceVsAudioColumns(cur.frames);
    return name === 'motion' ? dance : audio;
  }

  function overlayHook(c) {
    return (u) => {
      const { ctx, bbox } = u;
      const dpr = devicePixelRatio || 1;
      ctx.save();
      ctx.beginPath(); ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height); ctx.clip();
      const vline = (tt, color, w, h = bbox.height) => {
        const x = Math.round(u.valToPos(tt, 'x', true));
        ctx.strokeStyle = color; ctx.lineWidth = w * dpr;
        ctx.beginPath(); ctx.moveTo(x, bbox.top + bbox.height - h); ctx.lineTo(x, bbox.top + bbox.height); ctx.stroke();
      };
      for (const b of beatLines(cur.beats)) {
        vline(b.t, b.bar ? 'rgba(0,0,0,0.55)' : 'rgba(0,0,0,0.3)', b.bar ? 2 : 1);
      }
      if (c.hits) {
        const speed = c.speedData; // plotted body_speed values (null when not selected)
        if (speed) {
          const span = u.scales.x.max - u.scales.x.min;
          const labels = span <= LABEL_MAX_SPAN;
          ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
          ctx.font = `${11 * dpr}px sans-serif`;
          let lastLabelRight = -Infinity;
          for (const h of cur.hits) {
            const v = valueAt(t, speed, h.t);
            if (v == null) continue;
            const x = u.valToPos(h.t, 'x', true), y = u.valToPos(v, 'y', true);
            ctx.beginPath(); ctx.arc(x, y, 5.5 * dpr, 0, Math.PI * 2);
            ctx.fillStyle = '#fff'; ctx.fill();
            ctx.beginPath(); ctx.arc(x, y, 3.5 * dpr, 0, Math.PI * 2);
            ctx.fillStyle = '#1f1f1f'; ctx.fill();
            if (labels) {
              const s = offsetLabel(h.offset_ms);
              if (s) {
                // Skip a label that would collide with the previous one (dense hits); the dot stays.
                const w = ctx.measureText(s).width;
                if (x - w / 2 >= lastLabelRight + 4 * dpr) {
                  ctx.fillStyle = '#444'; ctx.fillText(s, x, y - 8 * dpr);
                  lastLabelRight = x + w / 2;
                }
              }
            }
          }
        } else {
          for (const h of cur.hits) vline(h.t, '#1f1f1f', 2, 10 * dpr); // body_speed hidden: small ticks at the bottom
        }
      }
      vline(playT, '#d02020', 2);
      ctx.restore();
    };
  }

  function yLabel(c) {
    if (isNorm(c)) return '相対値（最大=1）';
    const units = [...new Set(c.sel.map(colUnit))];
    return units.length === 1 && units[0] ? `${colLabel(c.sel[0])}（${units[0]}）` : '値';
  }

  function buildPlot(name) {
    const c = charts[name];
    c.u?.destroy();
    c.u = null;
    const cols = columnsOf(name);
    c.sel = c.sel.filter((x) => cols.includes(x)).slice(0, MAX_SERIES);
    c.colours = assignColours(c.colours, c.sel);
    const norm = isNorm(c);
    const arrays = c.sel.map((col) => {
      const a = nul(cur.frames.map((f) => f[col]));
      return norm ? nul(normalizeMax(a.map((v) => (v == null ? NaN : v)))) : a;
    });
    c.speedData = c.hits ? arrays[c.sel.indexOf('body_speed')] ?? null : null;
    const [lo, hi] = xRange();
    const u = new uPlot({
      width: Math.max(200, el.clientWidth || 600), height: 170, title: c.title,
      scales: { x: { time: false, min: lo, max: hi } },
      series: [{ label: '時刻', value: (_u, v) => (v == null ? '--' : `${v.toFixed(2)} 秒`) },
        ...c.sel.map((col) => ({ label: colLabel(col), stroke: c.colours[col], width: 2 }))],
      axes: [{ label: '時間（秒）' }, { label: yLabel(c), size: 60 }],
      cursor: { sync: { key: key.key }, drag: { x: false, y: false } },
      legend: { show: true },
      hooks: { draw: [overlayHook(c)] },
    }, [t, ...arrays], c.plotHost);
    u.over.addEventListener('click', () => {
      const left = u.cursor.left;
      if (left == null || left < 0) return;
      onSeek(u.posToVal(left, 'x'));
    });
    c.u = u;
  }

  function renderControls(name) {
    const c = charts[name];
    const box = c.ctrl;
    const cols = columnsOf(name);
    const groups = name === 'motion' ? groupDanceColumns(cols) : [{ label: '音', cols }];
    const full = c.sel.length >= MAX_SERIES;
    box.textContent = '';
    const det = document.createElement('details');
    det.id = `chart-sel-${name}`;
    const sum = document.createElement('summary');
    sum.textContent = `${c.title}: 表示する項目（${c.sel.length}）`;
    det.appendChild(sum);
    for (const g of groups) {
      const row = document.createElement('div');
      row.style.cssText = 'margin:4px 0;font-size:12px';
      const lab = document.createElement('b'); lab.textContent = `${g.label}: `; row.appendChild(lab);
      for (const col of g.cols) {
        const on = c.sel.includes(col);
        const l = document.createElement('label');
        l.style.cssText = 'display:inline-block;margin-right:10px;white-space:nowrap';
        const cb = document.createElement('input');
        cb.type = 'checkbox'; cb.checked = on; cb.disabled = !on && full;
        cb.dataset.col = col; cb.id = `sel-${name}-${col}`;
        cb.addEventListener('change', () => {
          c.sel = cb.checked ? [...c.sel, col] : c.sel.filter((x) => x !== col);
          persist(); renderControls(name); buildPlot(name);
        });
        l.appendChild(cb);
        if (on) {
          const dot = document.createElement('i');
          dot.style.cssText = `display:inline-block;width:10px;height:3px;background:${c.colours[col]};margin:0 3px 0 4px;vertical-align:middle`;
          l.appendChild(dot);
        }
        l.appendChild(document.createTextNode(` ${colLabel(col)}`));
        row.appendChild(l);
      }
      det.appendChild(row);
    }
    det.appendChild(Object.assign(document.createElement('div'), { className: 'chart-max-note', style: 'font-size:12px;color:#666', textContent: `最大${MAX_SERIES}つ${full ? '（上限）' : ''}` }));
    det.open = c.open ?? false;
    det.addEventListener('toggle', () => { c.open = det.open; });
    const nl = document.createElement('label');
    nl.style.cssText = 'margin-left:12px;font-size:12px';
    const ncb = document.createElement('input');
    ncb.type = 'checkbox'; ncb.id = `chart-norm-${name}`; ncb.checked = isNorm(c);
    ncb.addEventListener('change', () => { c.norm = ncb.checked; persist(); buildPlot(name); });
    nl.append(ncb, ' 最大=1にそろえる');
    box.append(det, nl);
    box.style.cssText = 'display:flex;flex-wrap:wrap;align-items:flex-start';
    det.style.flex = '1 1 300px';
  }

  for (const name of ['motion', 'music']) {
    const c = charts[name];
    const panel = document.createElement('div');
    panel.className = 'chart-panel';
    c.ctrl = document.createElement('div');
    c.ctrl.className = 'chart-ctrl';
    c.plotHost = document.createElement('div');
    c.plotHost.className = 'chart';
    c.plotHost.id = c.id;
    panel.append(c.ctrl, c.plotHost);
    el.appendChild(panel);
    renderControls(name);
    buildPlot(name);
  }
  const plots = () => Object.values(charts).map((c) => c.u).filter(Boolean);
  const applyRange = () => {
    const [lo, hi] = xRange();
    for (const p of plots()) p.setScale('x', { min: lo, max: hi });
  };
  applyRange();

  for (const b of rangeBtns) {
    b.addEventListener('click', () => { mode = b.dataset.range; syncBtns(); applyRange(); });
  }

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    const w = Math.max(200, el.clientWidth);
    for (const p of plots()) p.setSize({ width: w, height: 170 });
  }) : null;
  ro?.observe(el);

  return {
    setTime(tt) {
      playT = tt;
      const [lo, hi] = xRange();
      for (const p of plots()) {
        const sx = p.scales.x;
        if (sx.min !== lo || sx.max !== hi) p.setScale('x', { min: lo, max: hi }); // redraws
        else p.redraw(false); // same range: only the playhead moved
      }
    },
    update(d) {
      cur = d; t = d.frames.map((f) => f.t);
      for (const name of ['motion', 'music']) { renderControls(name); buildPlot(name); }
      applyRange();
    },
    destroy() { ro?.disconnect(); for (const p of plots()) p.destroy(); for (const c of Object.values(charts)) c.u = null; el.textContent = ''; },
  };
}
