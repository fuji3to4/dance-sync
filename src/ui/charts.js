// uPlot time-series charts synced to the playhead: body speed (with hits), and sound (rms/onset).
import uPlot from 'uplot';
import { beatLines, normalizeMax, windowRange, valueAt, offsetLabel } from './viewer-helpers.js';

const nul = (a) => Array.from(a, (v) => (Number.isFinite(v) ? v : null));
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
  let plots = [];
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

  const build = (d) => ({
    t: d.frames.map((f) => f.t),
    speed: nul(d.frames.map((f) => f.body_speed)),
    rms: nul(normalizeMax(d.frames.map((f) => f.rms))),
    onset: nul(normalizeMax(d.frames.map((f) => f.onset))),
  });
  let cols = build(cur);

  const dataRange = () => [cols.t[0] ?? 0, cols.t[cols.t.length - 1] ?? 1];
  const xRange = () => {
    const [lo, hi] = dataRange();
    return mode === 'all' ? [lo, hi] : windowRange(playT, HALF, lo, hi);
  };
  const applyRange = () => {
    const [lo, hi] = xRange();
    for (const p of plots) p.setScale('x', { min: lo, max: hi });
  };

  function overlayHook(withHits) {
    return (u) => {
      const { ctx, bbox } = u;
      const dpr = devicePixelRatio || 1;
      ctx.save();
      ctx.beginPath(); ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height); ctx.clip();
      const vline = (t, color, w) => {
        const x = Math.round(u.valToPos(t, 'x', true));
        ctx.strokeStyle = color; ctx.lineWidth = w * dpr;
        ctx.beginPath(); ctx.moveTo(x, bbox.top); ctx.lineTo(x, bbox.top + bbox.height); ctx.stroke();
      };
      for (const b of beatLines(cur.beats)) {
        vline(b.t, b.bar ? 'rgba(0,0,0,0.55)' : 'rgba(0,0,0,0.3)', b.bar ? 2 : 1);
      }
      if (withHits) {
        const span = u.scales.x.max - u.scales.x.min;
        const labels = span <= LABEL_MAX_SPAN;
        ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        ctx.font = `${11 * dpr}px sans-serif`;
        let lastLabelRight = -Infinity;
        for (const h of cur.hits) {
          const v = valueAt(cols.t, cols.speed, h.t);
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
      }
      vline(playT, '#d02020', 2);
      ctx.restore();
    };
  }

  function make(title, series, yLabel, withHits, legend, id) {
    const host = document.createElement('div');
    host.className = 'chart';
    host.id = id;
    el.appendChild(host);
    const [lo, hi] = xRange();
    const u = new uPlot({
      width: Math.max(200, el.clientWidth || 600), height: 170, title,
      scales: { x: { time: false, min: lo, max: hi } },
      series: [{ label: '時刻', value: (u, v) => (v == null ? '--' : `${v.toFixed(2)} 秒`) }, ...series],
      axes: [{ label: '時間（秒）' }, { label: yLabel, size: 60 }],
      cursor: { sync: { key: key.key }, drag: { x: false, y: false } },
      legend: { show: legend },
      hooks: { draw: [overlayHook(withHits)] },
    }, [cols.t], host);
    u.over.addEventListener('click', () => {
      const left = u.cursor.left;
      if (left == null || left < 0) return;
      onSeek(u.posToVal(left, 'x'));
    });
    return u;
  }

  function init() {
    plots = [
      make('体の動きの速さ', [{ label: '体の動きの速さ', stroke: '#257de0', width: 2 }],
        '速さ（胴の長さ/秒）', true, false, 'chart-energy'),
      make('音', [{ label: '音量', stroke: '#257de0' }, { label: '音の立ち上がり', stroke: '#f47230' }],
        '相対値（最大=1）', false, true, 'chart-audio'),
    ];
    plots[0].setData([cols.t, cols.speed], false);
    plots[1].setData([cols.t, cols.rms, cols.onset], false);
    applyRange();
  }
  init();

  for (const b of rangeBtns) {
    b.addEventListener('click', () => { mode = b.dataset.range; syncBtns(); applyRange(); });
  }

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    const w = Math.max(200, el.clientWidth);
    for (const p of plots) p.setSize({ width: w, height: 170 });
  }) : null;
  ro?.observe(el);

  return {
    setTime(t) {
      playT = t;
      const [lo, hi] = xRange();
      for (const p of plots) {
        const sx = p.scales.x;
        if (sx.min !== lo || sx.max !== hi) p.setScale('x', { min: lo, max: hi }); // redraws
        else p.redraw(false); // same range: only the playhead moved
      }
    },
    update(d) {
      cur = d; cols = build(d);
      plots[0].setData([cols.t, cols.speed], false);
      plots[1].setData([cols.t, cols.rms, cols.onset], false);
      applyRange();
    },
    destroy() { ro?.disconnect(); for (const p of plots) p.destroy(); plots = []; el.textContent = ''; },
  };
}
