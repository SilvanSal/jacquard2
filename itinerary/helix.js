/* Pipeline geometry. Orthographic SVG camera with yaw and tilt; time grows upwards.
 * Historical turns describe recorded changes, never reconstructed stage/test results. */
(() => {
  'use strict';
  const TAU = Math.PI * 2;
  const DEFAULT_ANGLE = -0.48;
  const DEFAULT_TILT = Math.asin(95 / 560);
  const clampTilt = (v) => Math.max(-0.65, Math.min(0.75, v));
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
  // Stretch only the projected x axis: resizing does not change heights or bodies.
  function camera(x, z, time, sx, tilt, pivot = 0) {
    const elevation = clampTilt(tilt);
    return { x: (720 + x) * sx,
      y: 580 - pivot * 1100 - (time - pivot) * 1100 * Math.cos(elevation) / Math.cos(DEFAULT_TILT) + z * Math.sin(elevation) };
  }
  function project(t, pass, sx = 1, angle = DEFAULT_ANGLE, tilt = DEFAULT_TILT, pivot = 0) {
    const a = -2.28 + TAU * t + angle;
    const depth = Math.sin(a);
    return { ...camera(Math.cos(a) * 560, depth * 560, pass + t, sx, tilt, pivot),
      depth, scale: 1 + depth * 0.065 };
  }
  // Both tracks expose the existing map's arc/path/normal API. Parameter placement
  // uses the unstretched track so widening the window never moves nodes vertically.
  function track(sx = 1, options = null) {
    const L = 4000, helix = !!options;
    const raw = (t) => helix ? project(t, options.pass || 0, sx, options.angle ?? DEFAULT_ANGLE, options.tilt ?? DEFAULT_TILT, options.pivot || 0)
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
  function scene(data, sx = 1, angle = DEFAULT_ANGLE, tilt = DEFAULT_TILT) {
    const history = passes(data), current = history.length - 1;
    const pivot = current + 0.5;
    const K = track(sx, { pass: current, angle, tilt, pivot });
    const turns = [...history, { id: 'next', label: 'next change · possible', status: 'future' }].map((p, i) => {
      const points = Array.from({ length: 145 }, (_, j) => project(j / 144, i, sx, angle, tilt, pivot));
      const planeCentre = camera(0, 0, i, sx, tilt, pivot);
      const plane = Array.from({ length: 65 }, (_, j) => camera(610 * Math.cos(j / 64 * TAU), 610 * Math.sin(j / 64 * TAU), i, sx, tilt, pivot));
      const markers = Array.from({ length: 6 }, (_, j) => ({ ...project((j + 0.45) / 6, i, sx, angle, tilt, pivot), level: j }));
      return { ...p, index: i, current: i === current, d: path(points), plane: path(plane, true),
        labelX: planeCentre.x, labelY: planeCentre.y + 22, markers, points };
    });
    // One small coil for each real piece. No invented future pieces.
    const coils = (data.slices || []).map((piece, i, list) => {
      const t0 = 0.63 + i / Math.max(1, list.length) * 0.20;
      const t1 = 0.63 + (i + 1) / Math.max(1, list.length) * 0.20;
      const points = Array.from({ length: 65 }, (_, j) => {
        const f = j / 64, t = t0 + (t1 - t0) * f, a = -2.28 + TAU * t + angle;
        const coil = f * TAU, radius = 560 + Math.cos(coil) * 32;
        return camera(Math.cos(a) * radius, Math.sin(a) * radius, current + t + Math.sin(coil) * 32 / 1100, sx, tilt, pivot);
      });
      return { id: piece.id, done: !!piece.done, title: piece.title || piece.id, d: path(points) };
    });
    return { K, turns, current, coils, angle, tilt: clampTilt(tilt) };
  }
  // Relations in a projected helix have no fixed interior/exterior. Route between
  // the projected bodies, rebuilding on every camera change, instead of wrapping
  // around the flat map's stroke. End tangents also define the direction arrows.
  function connector(a, b, radiusA, radiusB, obstacles = [], labels = [], clearance = 8) {
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy) || 1;
    const nx = -dy / length, ny = dx / length;
    let best;
    const sample = (c, t) => {
      const u = 1 - t;
      return { x: u*u*u*c.start.x + 3*u*u*t*c.c1.x + 3*u*t*t*c.c2.x + t*t*t*c.end.x,
        y: u*u*u*c.start.y + 3*u*u*t*c.c1.y + 3*u*t*t*c.c2.y + t*t*t*c.end.y };
    };
    for (const bow of [0, 50, -50, 100, -100, 180, -180, 300, -300, 450, -450]) {
      const c1 = { x: a.x + dx / 3 + nx * bow, y: a.y + dy / 3 + ny * bow };
      const c2 = { x: a.x + dx * 2 / 3 + nx * bow, y: a.y + dy * 2 / 3 + ny * bow };
      const direction = (p, q) => { const l = Math.hypot(q.x-p.x, q.y-p.y) || 1; return [(q.x-p.x)/l, (q.y-p.y)/l]; };
      const from = direction(a, c1), to = direction(c2, b);
      const c = { start: {x:a.x+from[0]*radiusA, y:a.y+from[1]*radiusA},
        end: {x:b.x-to[0]*radiusB, y:b.y-to[1]*radiusB}, c1, c2, from, to };
      let cost = Math.abs(bow) * .02;
      for (let i = 1; i < 48; i++) {
        const p = sample(c, i / 48);
        for (const n of obstacles) if (n.id !== a.id && n.id !== b.id && Math.hypot(p.x-n.x,p.y-n.y) < n.radius + clearance) cost += 1000;
        for (const l of labels) if (p.x > l.x0-clearance && p.x < l.x1+clearance && p.y > l.y0-clearance && p.y < l.y1+clearance) cost += 1000;
      }
      if (!best || cost < best.cost) best = {...c, cost};
    }
    best.d = `M${pointText(best.start)} C${pointText(best.c1)} ${pointText(best.c2)} ${pointText(best.end)}`;
    return best;
  }
  const api = { DEFAULT_ANGLE, DEFAULT_TILT, clampTilt, COLOURS, path, passes, project, track, scene, connector };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.ItineraryHelix = api;
})();
