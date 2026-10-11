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
  /* ── Relation lines: a star from the pointed step, one cubic each, never crossing ──
   * Every set of relation lines drawn at once shares the pointed step (or file) S as one end. Each line is ONE cubic
   * Bézier from S's rim to the other step's rim. Its geometry is the straight chord S→T bowed by a small angle β to
   * one common side: it leaves S at the chord's direction turned by β (from the rim point in that direction) and
   * arrives at T symmetrically, controls at h = clamp(0.38·|AB|, hMin, hMax) along those directions. The order of the
   * ends at S is therefore the order of the directions to the other ends as seen from S.
   * Zero crossings is a hard invariant: after routing, every pair of drawn curves is tested (sampled finely; only the
   * shared end's neighbourhood — S's rim + 2 px — is ignored; touching counts as crossing). A crossing pair has its
   * bows changed — towards 0 first (straight chords from one point never cross but there), or apart — and, should two
   * other ends lie in line with S, the farther one's arrival moves a little along its rim; then everything is checked
   * again, until no pair crosses. Bodies and names come second: a bow or an h that clears them is taken only while
   * no pair crosses (otherwise a name keeps its white halo over the line).
   * o: { src, nodes: [{ id, x, y, r }], rels: [{ a, b, cls }], labels: [{ x0, y0, x1, y1, lit, id }],
   *      Z: { hMin, hMax, touch, clr } (drawing units), view: optional { project(route) → polyline, end(id) → { x, y, r } }
   *      — the drawn space when it is not the plan (the helix: the curves lifted and projected); the check runs there }
   * Output: { routes: [{ cls, a, b, A: { pt, u }, B: { pt, u }, c1, c2, h, beta, alpha, d }], crossings (0), drawn }. */
  const H_K = 0.38, BOW = 0.2;
  const cubicAt = (A, c1, c2, B, t) => { const v = 1 - t; return { x: v * v * v * A.x + 3 * v * v * t * c1.x + 3 * v * t * t * c2.x + t * t * t * B.x, y: v * v * v * A.y + 3 * v * v * t * c1.y + 3 * v * t * t * c2.y + t * t * t * B.y }; };
  const segCross = (p1, p2, p3, p4) => {
    const d = (p2.x - p1.x) * (p4.y - p3.y) - (p2.y - p1.y) * (p4.x - p3.x);
    if (!d) return false;
    const ua = ((p3.x - p1.x) * (p4.y - p3.y) - (p3.y - p1.y) * (p4.x - p3.x)) / d, ub = ((p3.x - p1.x) * (p2.y - p1.y) - (p3.y - p1.y) * (p2.x - p1.x)) / d;
    return ua >= 0 && ua <= 1 && ub >= 0 && ub <= 1;
  };
  const segDist = (p, a, b) => {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
  };
  /* Do two drawn polylines meet — cross, overlap or come within `touch` — anywhere outside the `keep` discs (the shared
   * ends' neighbourhoods)? Exported: the tests check every drawn set with it. */
  function curvesMeet(P, Q, keep, touch) {
    const out = (p) => keep.every((c) => Math.hypot(p.x - c.x, p.y - c.y) > c.r);
    const box = (R) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of R) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; } return { x0, y0, x1, y1 }; };
    const bp = box(P), bq = box(Q);
    if (bp.x0 > bq.x1 + touch || bq.x0 > bp.x1 + touch || bp.y0 > bq.y1 + touch || bq.y0 > bp.y1 + touch) return false;
    const oP = P.map(out), oQ = Q.map(out);
    for (let i = 1; i < P.length; i++) {
      const a0 = P[i - 1], a1 = P[i];
      if (Math.max(a0.x, a1.x) + touch < bq.x0 || Math.min(a0.x, a1.x) - touch > bq.x1 || Math.max(a0.y, a1.y) + touch < bq.y0 || Math.min(a0.y, a1.y) - touch > bq.y1) continue;
      const aIn = oP[i - 1] && oP[i];
      for (let j = 1; j < Q.length; j++) {
        const b0 = Q[j - 1], b1 = Q[j];
        if (Math.max(a0.x, a1.x) + touch < Math.min(b0.x, b1.x) || Math.min(a0.x, a1.x) - touch > Math.max(b0.x, b1.x)
          || Math.max(a0.y, a1.y) + touch < Math.min(b0.y, b1.y) || Math.min(a0.y, a1.y) - touch > Math.max(b0.y, b1.y)) continue;
        if (aIn && oQ[j - 1] && oQ[j] && segCross(a0, a1, b0, b1)) return true;
        if ((oP[i - 1] && segDist(a0, b0, b1) < touch) || (oP[i] && segDist(a1, b0, b1) < touch)) return true;
        if ((oQ[j - 1] && segDist(b0, a0, a1) < touch) || (oQ[j] && segDist(b1, a0, a1) < touch)) return true;
      }
    }
    return false;
  }
  const rot = (v, a) => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];
  function starRoutes(o) {
    const byId = new Map(o.nodes.map((n) => [n.id, n])), S = byId.get(o.src), Z = o.Z, labels = o.labels || [];
    const rels = o.rels.map((r, i) => ({ i, cls: r.cls, a: byId.get(r.a), b: byId.get(r.b) })).filter((r) => r.a && r.b && r.a !== r.b && (r.a === S || r.b === S));
    rels.forEach((r) => { r.T = r.a === S ? r.b : r.a; r.th = Math.atan2(r.T.y - S.y, r.T.x - S.x); r.dist = Math.hypot(r.T.x - S.x, r.T.y - S.y); });
    // one cubic from the chord S→T, bowed by beta, its arrival moved by alpha along T's rim; drawn from a to b
    const geo = (r, beta, alpha, hf = 1) => {
      const d = [Math.cos(r.th), Math.sin(r.th)], us = rot(d, beta), ut = rot([-d[0], -d[1]], -beta - alpha);
      const ps = { x: S.x + us[0] * S.r, y: S.y + us[1] * S.r }, pt = { x: r.T.x + ut[0] * r.T.r, y: r.T.y + ut[1] * r.T.r };
      const h = Math.max(Z.hMin, Math.min(Z.hMax, H_K * Math.hypot(pt.x - ps.x, pt.y - ps.y) * hf));
      const E = r.a === S ? [{ pt: ps, u: us }, { pt, u: ut }] : [{ pt, u: ut }, { pt: ps, u: us }];
      const A = E[0], B = E[1], c1 = { x: A.pt.x + A.u[0] * h, y: A.pt.y + A.u[1] * h }, c2 = { x: B.pt.x + B.u[0] * h, y: B.pt.y + B.u[1] * h };
      return { cls: r.cls, a: r.a.id, b: r.b.id, A, B, c1, c2, h, beta, alpha, hf,
        d: `M${pointText(A.pt)} C${pointText(c1)} ${pointText(c2)} ${pointText(B.pt)}` };
    };
    const plan = (g) => Array.from({ length: 41 }, (_, i) => cubicAt(g.A.pt, g.c1, g.c2, g.B.pt, i / 40));
    // (every candidate is made, drawn and costed once)
    const memo = new Map();
    const make = (r, beta, alpha, hf = 1) => {
      const key = `${r.i}|${beta}|${alpha}|${hf}`;
      if (!memo.has(key)) { const g = geo(r, beta, alpha, hf); memo.set(key, { id: memo.size, r, g, P: o.view ? o.view.project(g) : plan(g), c: cost(r, g) }); }
      return memo.get(key);
    };
    const endOf = (id) => { if (o.view) return o.view.end(id); const n = byId.get(id); return { x: n.x, y: n.y, r: n.r }; };
    // the neighbourhoods a pair may share: S's rim (+2 px), and the other end's when both lines go to the same step
    const keep = (p, q) => { const s = endOf(S.id), out = [{ x: s.x, y: s.y, r: s.r + 2 * Z.touch }]; if (p.T === q.T) { const t = endOf(p.T.id); out.push({ x: t.x, y: t.y, r: t.r + 2 * Z.touch }); } return out; };
    const others = (r) => o.nodes.filter((n) => n !== S && n !== r.T);
    // bodies and names (second to crossings): what a line touches in the plan
    function cost(r, g) {
      let c = 0;
      const obs = others(r);
      for (const p of plan(g).slice(1, -1)) {
        for (const n of obs) { const d = Math.hypot(p.x - n.x, p.y - n.y); if (d < n.r) c += 100; else if (d < n.r + Z.clr) c += 4; }
        for (const b of labels) if (p.x > b.x0 && p.x < b.x1 && p.y > b.y0 && p.y < b.y1) c += b.lit === false ? 3 : b.id === r.a.id || b.id === r.b.id ? 10 : 30;
      }
      return c;
    }
    const opts = (sg) => [1, 0.5, 0.25, 0, 1.6, 2.4, 3.4].map((f) => sg * BOW * f);
    function solve(sg) {
      const st = rels.map((r) => { const m = make(r, sg * BOW, 0); return { r, g: m.g, P: m.P, c: m.c, m }; });
      // (pairs of candidates are checked once: memoised by their ids)
      const met = new Map();
      const meet = (x, y) => {
        const a = x.m, b = y.m, key = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
        if (!met.has(key)) met.set(key, curvesMeet(a.P, b.P, keep(a.r, b.r), Z.touch));
        return met.get(key);
      };
      const pairs = () => { const out = []; for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) if (meet(st[i], st[j])) out.push([i, j]); return out; };
      const involving = (i, j, mi, mj) => {
        const a = { m: mi }, b = { m: mj };
        let n = meet(a, b) ? 1 : 0;
        st.forEach((x, k) => { if (k !== i && k !== j) { if (meet(a, x)) n++; if (meet(b, x)) n++; } });
        return { n, a, b };
      };
      const set = (i, m) => { st[i].g = m.g; st[i].P = m.P; st[i].c = m.c; st[i].m = m; };
      let X = pairs();
      for (let round = 0; X.length && round < 60; round++) {
        const [i, j] = X[0], far = st[i].r.dist >= st[j].r.dist ? i : j;
        let best = null;
        const tryOne = (bi, bj, ai, aj) => {
          const mi = make(st[i].r, bi, ai), mj = make(st[j].r, bj, aj), v = involving(i, j, mi, mj);
          const score = v.n * 1e6 + mi.c + mj.c + (Math.abs(bi - sg * BOW) + Math.abs(bj - sg * BOW)) * 10 + (Math.abs(ai) + Math.abs(aj)) * 50;
          if (!best || score < best.score) best = { score, n: v.n, mi, mj };
        };
        for (const bi of opts(sg)) for (const bj of opts(sg)) tryOne(bi, bj, 0, 0);
        // in line with S (or still meeting): the farther end's arrival moves a little along its rim
        if (best.n) for (const al of [0.5, -0.5, 0.9, -0.9]) for (const bf of opts(sg)) for (const bn of opts(sg)) tryOne(far === i ? bf : bn, far === j ? bf : bn, far === i ? al : 0, far === j ? al : 0);
        set(i, best.mi); set(j, best.mj);
        const before = X.length;
        X = pairs();
        if (X.length >= before && round > 12) break;      // no progress: stop (the other bow side may do better)
      }
      // second: bodies and names — a bow or a longer / shorter h that clears more, kept only while nothing crosses
      if (!X.length) st.forEach((x, i) => {
        for (const b of opts(sg)) for (const hf of [1, 1.4, 0.7]) {
          if (!x.c) return;
          const m = make(x.r, b, x.g.alpha, hf);
          if (m.c >= x.c || st.some((z, k) => k !== i && meet({ m }, z))) continue;
          set(i, m);
        }
      });
      return { st, crossings: X.length, cost: st.reduce((a, x) => a + x.c, 0) };
    }
    // the common bow side: the one that ends with fewer crossings, then fewer bodies and names touched
    const pos = solve(1), neg = rels.length > 1 ? solve(-1) : null;
    const win = !neg || pos.crossings < neg.crossings || (pos.crossings === neg.crossings && pos.cost <= neg.cost) ? pos : neg;
    return { crossings: win.crossings, routes: win.st.map((x) => x.g), drawn: win.st.map((x) => x.P) };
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
  const api = { DEFAULT_ANGLE, DEFAULT_TILT, clampTilt, COLOURS, path, passes, project, track, scene, starRoutes, curvesMeet, routePath, lift, liftRoute, orbitPoint, cellOrbit };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.ItineraryHelix = api;
})();
