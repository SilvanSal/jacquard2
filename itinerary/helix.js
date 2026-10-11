/* Pipeline geometry. SVG projection only: time grows upwards, rotation is about time.
 * Historical turns describe recorded changes, never reconstructed stage/test results. */
(() => {
  'use strict';
  const TAU = Math.PI * 2;
  const DEFAULT_ANGLE = -0.48;
  const COLOURS = ['#8fa5bc', '#8eb4a4', '#b3a0c3', '#c7b589', '#92acbf', '#b69d9c'];
  const r = (x) => Math.round(x * 10) / 10;
  const pointText = (p) => `${r(p.x)} ${r(p.y)}`;
  function path(points, close = false) {
    return points.map((p, i) => `${i ? 'L' : 'M'}${pointText(p)}`).join(' ') + (close ? ' Z' : '');
  }
  // Stable order; one record = one pass, not one retry. Drafts have not begun a pass.
  function passes(data) {
    const records = new Map();
    for (const item of data.changes || []) {
      if (!item || item.error) continue;
      const c = item.record || item.change || item;
      if (!c.id || c.status === 'draft' || (c.status === 'abandoned' && !item.progress && !c.started)) continue;
      records.set(c.id, c);
    }
    const changes = [...records.values()].sort((a, b) => String(a.created || '').localeCompare(String(b.created || '')) || String(a.id).localeCompare(String(b.id)));
    return [{ id: 'first-build', label: 'first build', status: 'recorded' }, ...changes.map((c, i) => ({
      id: c.id, label: `change ${i + 1}`, title: c.title || c.intent || c.id, status: c.status,
    }))];
  }
  function project(t, pass, sx = 1, angle = DEFAULT_ANGLE) {
    const a = -2.28 + TAU * t + angle;
    const depth = Math.sin(a);
    return { x: 720 * sx + Math.cos(a) * 560 * sx,
      y: 580 - (pass + t) * 1100 + depth * 95,
      depth, scale: 1 + depth * 0.065 };
  }
  // Both tracks expose the existing map's arc/path/normal API. Parameter placement
  // uses the unstretched track so widening the window never moves nodes vertically.
  function track(sx = 1, options = null) {
    const L = 4000, helix = !!options;
    const raw = (t) => helix ? project(t, options.pass || 0, sx, options.angle ?? DEFAULT_ANGLE)
      : { x: 720 * sx + Math.cos(-2.28 + TAU * t) * 560 * sx,
        y: 370 + Math.sin(-2.28 + TAU * t) * 330, depth: 0, scale: 1 };
    const at = (s) => {
      const t = Math.max(0, Math.min(1, s / L)), p = raw(t), a = raw(t - 0.0001), b = raw(t + 0.0001);
      return { ...p, th: Math.atan2(b.y - a.y, b.x - a.x) };
    };
    const right = (s) => { const p = at(s); return [-Math.sin(p.th), Math.cos(p.th)]; };
    const d = (s0, s1) => {
      if (s0 > s1) [s0, s1] = [s1, s0];
      const n = Math.max(2, Math.ceil((s1 - s0) / 16));
      return path(Array.from({ length: n + 1 }, (_, i) => at(s0 + (s1 - s0) * i / n)));
    };
    return { L, sx, helix, at, right, outward: (s) => right(s).map((v) => -v),
      off: (s, dd) => { const p = at(s), q = right(s); return { x: p.x + q[0] * dd, y: p.y + q[1] * dd }; },
      fromBase: (v) => Math.max(0, Math.min(1, v)) * L, d,
      samples: (step) => Array.from({ length: Math.ceil(L / step) + 1 }, (_, i) => at(Math.min(L, i * step))) };
  }
  function scene(data, sx = 1, angle = DEFAULT_ANGLE) {
    const history = passes(data), current = history.length - 1;
    const K = track(sx, { pass: current, angle });
    const turns = [...history, { id: 'next', label: 'next change · possible', status: 'future' }].map((p, i) => {
      const points = Array.from({ length: 145 }, (_, j) => project(j / 144, i, sx, angle));
      const planeY = 580 - i * 1100;
      const plane = Array.from({ length: 65 }, (_, j) => ({ x: 720 * sx + 610 * sx * Math.cos(j / 64 * TAU), y: planeY + 105 * Math.sin(j / 64 * TAU) }));
      const markers = Array.from({ length: 6 }, (_, j) => ({ ...project((j + 0.45) / 6, i, sx, angle), level: j }));
      return { ...p, index: i, current: i === current, d: path(points), plane: path(plane, true),
        labelX: 720 * sx, labelY: planeY + 22, markers, points };
    });
    // One small coil for each real piece. No invented future pieces.
    const coils = (data.slices || []).map((piece, i, list) => {
      const t0 = 0.63 + i / Math.max(1, list.length) * 0.20;
      const t1 = 0.63 + (i + 1) / Math.max(1, list.length) * 0.20;
      const points = Array.from({ length: 65 }, (_, j) => {
        const f = j / 64, p = project(t0 + (t1 - t0) * f, current, sx, angle), a = f * TAU;
        return { x: p.x + Math.cos(a) * 32 * sx, y: p.y + Math.sin(a) * 32 };
      });
      return { id: piece.id, done: !!piece.done, title: piece.title || piece.id, d: path(points) };
    });
    return { K, turns, current, coils };
  }
  const api = { DEFAULT_ANGLE, COLOURS, path, passes, project, track, scene };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.ItineraryHelix = api;
})();
