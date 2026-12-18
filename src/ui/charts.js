// uPlot time-series charts synced to the playhead: motion energy, and rms/onset.
import uPlot from 'uplot';
import { beatLines, normalizeMax } from './viewer-helpers.js';

const nul = (a) => Array.from(a, (v) => (Number.isFinite(v) ? v : null));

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
  const key = uPlot.sync('dance-sync');

  const build = (d) => {
    const t = d.frames.map((f) => f.t);
    return {
      t,
      energy: nul(d.frames.map((f) => f.motion_energy)),
      rms: nul(normalizeMax(d.frames.map((f) => f.rms))),
      onset: nul(normalizeMax(d.frames.map((f) => f.onset))),
    };
  };
  let cols = build(cur);

  function overlayHook(getYs) {
    return (u) => {
      const { ctx, bbox } = u;
      ctx.save();
      ctx.beginPath(); ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height); ctx.clip();
      for (const b of beatLines(cur.beats)) {
        const x = Math.round(u.valToPos(b.t, 'x', true));
        ctx.strokeStyle = b.bar ? 'rgba(200,60,60,0.8)' : 'rgba(120,120,120,0.45)';
        ctx.lineWidth = (b.bar ? 3 : 1) * devicePixelRatio;
        ctx.beginPath(); ctx.moveTo(x, bbox.top); ctx.lineTo(x, bbox.top + bbox.height); ctx.stroke();
      }
      ctx.fillStyle = '#e8a000';
      const ys = getYs();
      for (const h of cur.hits) {
        const i = Math.round((h.t - cols.t[0]) * (cols.t.length > 1 ? (cols.t.length - 1) / (cols.t[cols.t.length - 1] - cols.t[0]) : 0));
        const v = ys[Math.max(0, Math.min(ys.length - 1, i))];
        if (v == null) continue;
        ctx.beginPath();
        ctx.arc(u.valToPos(h.t, 'x', true), u.valToPos(v, 'y', true), 4 * devicePixelRatio, 0, Math.PI * 2);
        ctx.fill();
      }
      const px = u.valToPos(playT, 'x', true);
      ctx.strokeStyle = '#1060e0';
      ctx.lineWidth = 2 * devicePixelRatio;
      ctx.beginPath(); ctx.moveTo(px, bbox.top); ctx.lineTo(px, bbox.top + bbox.height); ctx.stroke();
      ctx.restore();
    };
  }

  function make(title, series, getYs, id) {
    const host = document.createElement('div');
    host.className = 'chart';
    host.id = id;
    el.appendChild(host);
    const u = new uPlot({
      width: Math.max(200, el.clientWidth || 600), height: 150, title,
      scales: { x: { time: false } },
      series: [{}, ...series],
      axes: [{ label: '秒' }, {}],
      cursor: { sync: { key: key.key }, drag: { x: false, y: false } },
      legend: { show: true },
      hooks: { draw: [overlayHook(getYs)] },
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
      make('モーションエネルギー', [{ label: 'motion_energy', stroke: '#2a7ab8' }], () => cols.energy, 'chart-energy'),
      make('RMS / オンセット（最大=1に正規化）', [
        { label: 'rms', stroke: '#2a9d5c' }, { label: 'onset', stroke: '#b84a9a' }], () => cols.rms, 'chart-audio'),
    ];
    plots[0].setData([cols.t, cols.energy]);
    plots[1].setData([cols.t, cols.rms, cols.onset]);
  }
  init();

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    const w = Math.max(200, el.clientWidth);
    for (const p of plots) p.setSize({ width: w, height: 150 });
  }) : null;
  ro?.observe(el);

  return {
    setTime(t) { playT = t; for (const p of plots) p.redraw(false); },
    update(d) {
      cur = d; cols = build(d);
      plots[0].setData([cols.t, cols.energy]);
      plots[1].setData([cols.t, cols.rms, cols.onset]);
    },
    destroy() { ro?.disconnect(); for (const p of plots) p.destroy(); plots = []; el.textContent = ''; },
  };
}
