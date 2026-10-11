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
  /* ── Relations on the oval: one cubic each, drawn flat in 2D and lifted into the helix in 3D ──
   * A relation is ONE cubic Bézier from its source step's rim to its target step's rim — no stubs, no dots, no
   * corners. At each end it leaves (or arrives) along that step's assigned direction: the steps' ends fan out over the
   * inward half-plane (towards the oval's interior, never along the track), ordered by where their other ends lie
   * round the oval (just ahead first, just behind last — so lines from one step do not cross there), evenly spaced at
   * least `gap` apart, avoiding directions that run straight into the step's own name or a neighbour. Controls:
   * P1 = A + dirA·h, P2 = B + dirB·h with h = clamp(0.38·|AB|, hMin, hMax). Should a curve pass through another body
   * or a name, a longer h (up to hMax) or end angles turned within their fan slots are tried — never a waypoint.
   * Input (plan coordinates, i.e. the flat oval):
   *   K: the oval track (track()) · centre: its centre · nodes: [{ id, x, y, s, idx, r (body + ornaments) }]
   *   rels: [{ a, b, cls }] (node ids) · labels: [{ x0, y0, x1, y1, lit, id }] (id: its step; lit: false = a name receded while
   *   pointing — avoided too, but less dearly than a lit name or a body) · Z: { gap, clr, hMin, hMax } (world units)
   *   naive: true orders each step's ends by relation order instead (for comparison only)
   * Output: { routes: [{ cls, a, b, A: { pt, u }, B: { pt, u }, c1, c2, d, pts }], crossings }. Deterministic. */
  const PHI = Math.PI * 0.4;         // an end turns at most 72° from straight in: never along the track
  const H_K = 0.38;
  const cubicAt = (A, c1, c2, B, t) => { const v = 1 - t; return { x: v * v * v * A.x + 3 * v * v * t * c1.x + 3 * v * t * t * c2.x + t * t * t * B.x, y: v * v * v * A.y + 3 * v * v * t * c1.y + 3 * v * t * t * c2.y + t * t * t * B.y }; };
  const segCross = (p1, p2, p3, p4) => {
    const d = (p2.x - p1.x) * (p4.y - p3.y) - (p2.y - p1.y) * (p4.x - p3.x);
    if (!d) return false;
    const ua = ((p3.x - p1.x) * (p4.y - p3.y) - (p3.y - p1.y) * (p4.x - p3.x)) / d, ub = ((p3.x - p1.x) * (p2.y - p1.y) - (p3.y - p1.y) * (p2.x - p1.x)) / d;
    return ua > 0 && ua < 1 && ub > 0 && ub < 1;
  };
  // polylines that cross (properly, away from shared ends)
  function crossCount(P, Q) {
    let c = 0;
    for (let i = 1; i < P.length; i++) for (let j = 1; j < Q.length; j++) if (segCross(P[i - 1], P[i], Q[j - 1], Q[j])) c++;
    return c;
  }
  // a fan: positions in order (ascending), at least `gap` apart, as close as possible to the wanted ones (least
  // squares), within [0, max] — isotonic regression of want[i] - i·gap (pool adjacent violators), clamped, shifted back;
  // with too little room, evenly spread over it
  function spread(want, gap, max) {
    const k = want.length;
    if (k < 2) return want.map((v) => Math.max(0, Math.min(max, v)));
    if ((k - 1) * gap >= max) return want.map((_, i) => max * i / (k - 1));
    const blocks = [];
    want.forEach((v, i) => {
      blocks.push({ sum: v - i * gap, n: 1 });
      while (blocks.length > 1 && blocks[blocks.length - 2].sum / blocks[blocks.length - 2].n > blocks[blocks.length - 1].sum / blocks[blocks.length - 1].n) {
        const b = blocks.pop(); blocks[blocks.length - 1].sum += b.sum; blocks[blocks.length - 1].n += b.n;
      }
    });
    const top = max - (k - 1) * gap, out = [];
    blocks.forEach((b) => { const z = Math.max(0, Math.min(top, b.sum / b.n)); for (let j = 0; j < b.n; j++) out.push(z + out.length * gap); });
    return out;
  }
  const STEP = Math.PI / 180;
  function ovalRoutes(o) {
    const { K, centre: C, Z } = o, L = K.L, byId = new Map(o.nodes.map((n) => [n.id, n]));
    const clr = Z.clr ?? 6, labels = o.labels || [];
    const frame = (q) => {
      const p = K.at(q.s), f = [Math.cos(p.th), Math.sin(p.th)];
      let n = [-f[1], f[0]];
      if (n[0] * (C.x - q.x) + n[1] * (C.y - q.y) < 0) n = [-n[0], -n[1]];
      return { f, n };
    };
    const rels = o.rels.map((r, i) => ({ i, cls: r.cls, a: byId.get(r.a), b: byId.get(r.b) })).filter((r) => r.a && r.b && r.a !== r.b);
    // the ends at each step, ordered by where their other ends lie round the oval (just ahead first, just behind last)
    const ends = new Map();
    rels.forEach((r) => [['A', r.a, r.b], ['B', r.b, r.a]].forEach(([k, q, p]) => {
      if (!ends.has(q.id)) ends.set(q.id, []);
      ends.get(q.id).push({ r, k, q, p, ahead: (((p.s - q.s) % L) + L) % L / L });
    }));
    ends.forEach((list, id) => {
      const q = byId.get(id), F = frame(q);
      const dirOf = (a) => [Math.cos(a) * F.n[0] + Math.sin(a) * F.f[0], Math.cos(a) * F.n[1] + Math.sin(a) * F.f[1]];
      // free directions: the first stretch of a curve leaving that way (to hMin past the rim) touches no name and no
      // other body; if too few are free for the fan, all inward directions are used
      const reach = q.r + Z.hMin;
      let run = 2 * Z.hMin, margin = clr;
      const blocked = (a) => {
        const u = dirOf(a);
        for (let j = 1; j <= 12; j++) {
          const l = q.r + run * j / 12, x = q.x + u[0] * l, y = q.y + u[1] * l;
          if (labels.some((b) => b.lit !== false && x > b.x0 - margin && x < b.x1 + margin && y > b.y0 - margin && y < b.y1 + margin)) return true;
          if (o.nodes.some((n) => n !== q && Math.hypot(x - n.x, y - n.y) < n.r + margin)) return true;
        }
        return false;
      };
      const all = Array.from({ length: Math.round(2 * PHI / STEP) + 1 }, (_, k) => PHI - k * STEP);
      const gap = Math.ceil(2 * Math.asin(Math.min(1, (Z.gap || 10) / (2 * reach))) / STEP);
      // (the clearest test first; a crowded step relaxes it before its fan would get too tight)
      let free = [];
      for (const [rn, mg] of [[2 * Z.hMin, clr], [Z.hMin, clr * 0.5], [Z.hMin * 0.5, 2]]) {
        run = rn; margin = mg;
        free = all.filter((a) => !blocked(a));
        if ((list.length - 1) * gap <= free.length - 1) break;
      }
      if ((list.length - 1) * gap > free.length - 1) free = all;
      list.sort(o.naive ? (x, y) => x.r.i - y.r.i || x.k.localeCompare(y.k) : (x, y) => x.ahead - y.ahead || x.r.i - y.r.i || x.k.localeCompare(y.k));
      // wanted: straight at the other end (its direction in the step's own frame), as the nearest free direction
      const want = list.map((e) => {
        const dx = e.p.x - q.x, dy = e.p.y - q.y, a = Math.atan2(dx * F.f[0] + dy * F.f[1], dx * F.n[0] + dy * F.n[1]);
        let best = 0;
        free.forEach((v, k) => { if (Math.abs(v - a) < Math.abs(free[best] - a)) best = k; });
        return best;
      });
      const idx = spread(o.naive ? want.slice().sort((a, b) => a - b) : want, gap, free.length - 1);
      list.forEach((e, i) => {
        const at = (v) => free[Math.max(0, Math.min(free.length - 1, Math.round(v)))];
        // its slot: the angles it may turn within to get round something
        // (half the slack to each neighbour, so that two ends turning towards each other still keep `gap`; the
        // outermost ends of a fan may turn as far as the free directions go on their side)
        const lo = i ? idx[i] - Math.max(0, (idx[i] - idx[i - 1] - gap) / 2) : 0, hi = i < list.length - 1 ? idx[i] + Math.max(0, (idx[i + 1] - idx[i] - gap) / 2) : free.length - 1;
        const angles = [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9].map((f) => at(f >= 0 ? idx[i] + (hi - idx[i]) * f : idx[i] + (idx[i] - lo) * f));
        e.r[e.k] = { q, angles, dirOf };
      });
    });
    const others = (r) => o.nodes.filter((n) => n !== r.a && n !== r.b);
    function hits(r, pts) {
      let c = 0;
      const obs = others(r);
      for (let i = 1; i < pts.length - 1; i++) {
        const p = pts[i];
        // no corner: a sharp turn between neighbouring samples (a cusp-like bend) is as bad as a clip
        const t0 = Math.atan2(p.y - pts[i - 1].y, p.x - pts[i - 1].x), t1 = Math.atan2(pts[i + 1].y - p.y, pts[i + 1].x - p.x);
        const turn = Math.abs(((t1 - t0 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
        if (turn > 0.3) c += 4e3 * (turn - 0.3) + 500;
        for (const n of obs) { const d = Math.hypot(p.x - n.x, p.y - n.y); if (d < n.r) c += 1e5; else if (d < n.r + clr) c += 2e3; }
        // a lit name (a step this hover shows) never; a receded one (dimmed while pointing) only when nothing is clear
        // (a line's own two names, right at its ends, rather than another step's)
        for (const b of labels) if (p.x > b.x0 - clr && p.x < b.x1 + clr && p.y > b.y0 - clr && p.y < b.y1 + clr) {
          const inside = p.x > b.x0 && p.x < b.x1 && p.y > b.y0 && p.y < b.y1, own = b.id != null && (b.id === r.a.id || b.id === r.b.id);
          c += b.lit === false ? (inside ? 3e3 : 200) : inside ? (own ? 2e4 : 1e5) : 2e3;
        }
      }
      return c;
    }
    const curve = (A, uA, B, uB, h) => {
      const c1 = { x: A.x + uA[0] * h, y: A.y + uA[1] * h }, c2 = { x: B.x + uB[0] * h, y: B.y + uB[1] * h };
      return { A, B, c1, c2, uA, uB, h, pts: Array.from({ length: 41 }, (_, i) => cubicAt(A, c1, c2, B, i / 40)) };
    };
    // shortest first; a curve also pays a little for crossing the ones already placed
    const placed = [];
    const byLength = rels.slice().sort((p, q) => Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y) - Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y) || p.i - q.i);
    byLength.forEach((r) => {
      let best = null;
      const ea = r.A, eb = r.B;
      search: for (let ia = 0; ia < ea.angles.length; ia++) for (let ib = 0; ib < eb.angles.length; ib++) {
        const uA = ea.dirOf(ea.angles[ia]), uB = eb.dirOf(eb.angles[ib]);
        const A = { x: r.a.x + uA[0] * r.a.r, y: r.a.y + uA[1] * r.a.r }, B = { x: r.b.x + uB[0] * r.b.r, y: r.b.y + uB[1] * r.b.r };
        const h0 = Math.max(Z.hMin, Math.min(Z.hMax, H_K * Math.hypot(B.x - A.x, B.y - A.y)));
        for (const f of [1, 0.7, 1.35, 1.8, 2.4, 3.2]) {
          const h = Math.max(Z.hMin, Math.min(Z.hMax, h0 * f));
          if (f > 1 && h0 * f / Z.hMax > 1.34) break;      // past the cap
          const c = curve(A, uA, B, uB, h);
          const hit = hits(r, c.pts), cross = placed.reduce((s, q) => s + crossCount(c.pts, q), 0);
          const cost = hit + (ia ? 30 + ia * 5 : 0) + (ib ? 30 + ib * 5 : 0) + Math.abs(f - 1) * 120 + cross * 60;
          if (!best || cost < best.cost) best = Object.assign(c, { cost, clear: hit === 0 && cross === 0 });
          if (best.clear) break;                // the first clear curve, in order of preference, is taken as it is
        }
        if (best && best.clear) break search;
      }
      Object.assign(r, { route: best });
      placed.push(best.pts);
    });
    let crossings = 0;
    for (let i = 0; i < rels.length; i++) for (let j = i + 1; j < rels.length; j++) crossings += crossCount(rels[i].route.pts, rels[j].route.pts);
    return { crossings, routes: rels.map((r) => {
      const c = r.route;
      return { cls: r.cls, a: r.a.id, b: r.b.id, A: { pt: c.A, u: c.uA }, B: { pt: c.B, u: c.uB }, c1: c.c1, c2: c.c2, h: c.h, cost: c.cost, pts: c.pts,
        d: `M${pointText(c.A)} C${pointText(c.c1)} ${pointText(c.c2)} ${pointText(c.B)}` };
    }) };
  }
  // the curve sampled from rim to rim, with each point's share of its length
  function routePath(route, n = 48) {
    const P = Array.from({ length: n + 1 }, (_, i) => cubicAt(route.A.pt, route.c1, route.c2, route.B.pt, i / n));
    let acc = 0;
    const t = P.map((p, i) => (i ? (acc += Math.hypot(p.x - P[i - 1].x, p.y - P[i - 1].y)) : 0));
    return P.map((p, i) => ({ x: p.x, y: p.y, t: acc ? t[i] / acc : 0 }));
  }
  /* Lifting a flat-oval point into the helix: the oval is the helix seen from above (x ← cos, y ← sin of the same angle),
   * so the plan point keeps its place, turned by the camera's yaw; its height (time) is given; then the camera. */
  function lift(p, time, o) {
    const sx = o.sx || 1, xp = (p.x - 720 * sx) / sx, zp = (p.y - 370) * 560 / 330;
    const ca = Math.cos(o.angle), sa = Math.sin(o.angle);
    const X = xp * ca - zp * sa, Zw = xp * sa + zp * ca;
    return { ...camera(X, Zw, time, sx, o.tilt, o.pivot || 0), depth: Zw / 560 };
  }
  // a route lifted: height runs linearly (monotonic) from its origin step's time to its target step's time
  const liftRoute = (route, timeA, timeB, o) => routePath(route).map((p) => ({ ...lift(p, timeA + (timeB - timeA) * p.t, o), t: p.t }));
  /* A step's detail (the cell) in 3D: its files and folders sit on a small sphere round the step, in the helix's own
   * space — the same yaw and tilt as the camera (turning the helix turns them), orthographic like the track. Screen
   * px relative to the step's centre; y grows downwards; depth > 0 is towards the viewer. Then, on screen: dots keep
   * clear of the body and of each other, and each name (billboarded: always upright, facing the viewer) takes the
   * cheapest of a few places beside its dot — the front ones choose first — clear of the body, the other dots and the
   * names already placed. Deterministic for the same items, sizes and camera.
   *   items: [{ w }] the names' widths (px) · o: { radius, body, angle, tilt, labels (false: names on demand only) } */
  const GOLDEN = Math.PI * (3 - Math.sqrt(5));
  function orbitPoint(i, m, yaw, elevation) {
    const v = m === 1 ? 0.3 : 0.8 * (1 - 2 * (i + 0.5) / m);          // from the top down, in chain order
    const h = Math.sqrt(1 - v * v), phi = Math.PI + i * GOLDEN + yaw;     // the first one on the left, as in 2D
    const X = h * Math.cos(phi), Z = h * Math.sin(phi), ce = Math.cos(elevation), se = Math.sin(elevation);
    return { x: X, y: -v * ce + Z * se, depth: Z * ce + v * se };
  }
  function cellOrbit(items, o) {
    const m = items.length, R = o.radius, yaw = (o.angle ?? DEFAULT_ANGLE) - DEFAULT_ANGLE, e = clampTilt(o.tilt ?? DEFAULT_TILT);
    const rBody = o.body + 10, DOT = 7, LH = 9, GAP = 9;
    const P = items.map((it, i) => {
      const q = orbitPoint(i, m, yaw, e);
      return { i, x: q.x * R, y: q.y * R, depth: q.depth, ux: q.x, uy: -0.8 * (1 - 2 * (i + 0.5) / Math.max(1, m)) || -1 };
    });
    // dots: out of the body (along their own direction on screen), then apart from each other
    const outOfBody = (p) => {
      let d = Math.hypot(p.x, p.y);
      if (d >= rBody) return;
      let ux = p.x, uy = p.y;
      if (d < 1e-6) { ux = p.ux; uy = p.uy; d = Math.hypot(ux, uy) || 1; ux /= d; uy /= d; } else { ux /= d; uy /= d; }
      p.x = ux * rBody; p.y = uy * rBody;
    };
    P.forEach(outOfBody);
    for (let round = 0; round < 40; round++) {
      let moved = false;
      for (let a = 0; a < m; a++) for (let b = a + 1; b < m; b++) {
        const p = P[a], q = P[b], dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy), need = 2 * DOT + 4 - d;
        if (need <= 0.01) continue;
        const ux = d > 1e-6 ? dx / d : 0, uy = d > 1e-6 ? dy / d : 1;
        p.x -= ux * need / 2; p.y -= uy * need / 2; q.x += ux * need / 2; q.y += uy * need / 2; moved = true;
      }
      P.forEach(outOfBody);
      if (!moved) break;
    }
    const placed = [], boxes = [];
    const area = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    const hitsDisc = (b, cx, cy, r) => Math.hypot(Math.max(b.x0 - cx, 0, cx - b.x1), Math.max(b.y0 - cy, 0, cy - b.y1)) < r;
    const order = P.slice().sort((p, q) => q.depth - p.depth || p.i - q.i);
    for (const p of order) {
      const w = items[p.i].w || 0;
      const natural = p.x >= -4 ? 'r' : 'l';
      let best = null;
      if (o.labels !== false && w > 0) {
        for (const side of [natural, natural === 'r' ? 'l' : 'r']) for (const off of [0, -14, 14, -28, 28, -42, 42, -56, 56]) {
          const x0 = side === 'r' ? p.x + GAP : p.x - GAP - w;
          const b = { x0, x1: x0 + w, y0: p.y + off - LH, y1: p.y + off + LH };
          let cost = Math.abs(off) * 2 + (side === natural ? 0 : 40);
          if (hitsDisc(b, 0, 0, rBody - 4)) cost += 1e6;
          for (const q of P) if (q !== p && hitsDisc(b, q.x, q.y, DOT)) cost += 1e4;
          for (const c of boxes) { const a = area(b, c); if (a > 0) cost += 1e6 + a; }
          if (!best || cost < best.cost) best = { side, off, box: b, cost };
        }
        boxes.push(best.box);
      }
      placed[p.i] = { x: p.x, y: p.y, depth: p.depth, side: best ? best.side : natural, ly: best ? best.off : 0, box: best ? best.box : null,
        scale: 1 + 0.16 * p.depth, opacity: 0.52 + 0.48 * (p.depth + 1) / 2, z: Math.round(50 + p.depth * 40) };
    }
    return placed;
  }
  const api = { DEFAULT_ANGLE, DEFAULT_TILT, clampTilt, COLOURS, path, passes, project, track, scene, ovalRoutes, routePath, lift, liftRoute, crossCount, orbitPoint, cellOrbit };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.ItineraryHelix = api;
})();
