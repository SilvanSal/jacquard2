/* Pipeline geometry. Orthographic SVG camera with yaw and tilt; time grows upwards.
 * Historical turns describe recorded changes, never reconstructed stage/test results. */
(() => {
  'use strict';
  const TAU = Math.PI * 2;
  const DEFAULT_ANGLE = -0.48;
  const DEFAULT_TILT = Math.asin(95 / 560);
  const clampTilt = (v) => Math.atan2(Math.sin(v), Math.cos(v)); // free elevation, with no pole singularity
  function gestureMode({ button = 0, shiftKey = false, altKey = false, ctrlKey = false, metaKey = false, helix = true }) {
    const ctrl = ctrlKey || metaKey;
    if (button === 2) return ctrl && shiftKey && helix ? 'orbit-object' : ctrl ? 'zoom' : shiftKey || !helix ? 'pan' : 'orbit-object-axis';
    if (button === 1) return ctrl ? 'zoom' : (shiftKey || altKey) && helix ? 'orbit' : 'pan';
    return helix && !shiftKey ? 'cylinder' : 'pan';
  }
  const anchorView = (view, before, after) => ({ k: view.k, x: before.x - after.x * view.k, y: before.y - after.y * view.k });
  // Move along the helix axis in world units, never along the camera's vertical plane.
  // No division by cos(tilt): travelling still works when looking straight down the axis.
  function cylinderTravel(axis, angle, dx, dy, width, zoom) {
    return { angle: angle + dx / Math.max(160, width) * TAU,
      world: { x: 0, z: 0, time: axis.time + dy * Math.cos(DEFAULT_TILT) / (1100 * zoom) } };
  }
  const PITCH = 1100 / Math.cos(DEFAULT_TILT);
  const direction = (angle, tilt) => ({ x: Math.sin(angle) * Math.cos(tilt), z: Math.cos(angle) * Math.cos(tilt), y: Math.sin(tilt) });
  const worldDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z, (a.time - b.time) * PITCH);
  // The camera position, the centre of its orbit and its look-at target are distinct.
  // Orthographic zoom changes the image scale; it must never change the orbit radius.
  function startObjectOrbit(pivot, target, angle, tilt, range) {
    const n = direction(angle, tilt);
    const position = { x: target.x + n.x * range, z: target.z + n.z * range, time: target.time + n.y * range / PITCH };
    const v = { x: position.x - pivot.x, z: position.z - pivot.z, y: (position.time - pivot.time) * PITCH };
    const radius = worldDistance(position, pivot);
    const inverted = Math.cos(tilt) < 0;
    return { pivot: { ...pivot }, target: { ...target }, position, radius, inverted,
      angle: Math.atan2(v.x, v.z) + (inverted ? Math.PI : 0),
      tilt: inverted ? Math.PI - Math.atan2(v.y, Math.hypot(v.x, v.z)) : Math.atan2(v.y, Math.hypot(v.x, v.z)) };
  }
  function moveObjectOrbit(orbit, yaw, elevation, previousAngle) {
    const n = direction(orbit.angle + yaw, orbit.tilt + elevation), R = orbit.radius;
    const position = { x: orbit.pivot.x + R * n.x, z: orbit.pivot.z + R * n.z, time: orbit.pivot.time + R * n.y / PITCH };
    const v = { x: position.x - orbit.target.x, z: position.z - orbit.target.z, y: (position.time - orbit.target.time) * PITCH };
    // Aim at the axis, not the orbit centre. Unwrap yaw against the last frame so the
    // representation does not jump at +/-pi. Keep the initial camera's up convention.
    const horizontal = Math.hypot(v.x, v.z), e = Math.atan2(v.y, horizontal);
    const raw = horizontal < 1e-9 ? previousAngle : Math.atan2(v.x, v.z) + (orbit.inverted ? Math.PI : 0);
    return { position, pivot: orbit.pivot, target: orbit.target, radius: R,
      range: Math.hypot(horizontal, v.y), angle: previousAngle + clampTilt(raw - previousAngle),
      tilt: orbit.inverted ? clampTilt(Math.PI - e) : e };
  }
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
  function projectWorld(p, o) {
    const c = Math.cos(o.angle), s = Math.sin(o.angle), e = o.tilt, pivot = o.pivot || 0;
    const x = p.x * c - p.z * s, z = p.x * s + p.z * c, height = (p.time - pivot) * 1100 / Math.cos(DEFAULT_TILT);
    return { ...camera(x, z, p.time, o.sx, e, pivot), depth: z * Math.cos(e) + height * Math.sin(e) };
  }
  function unprojectWorld(p, depth, o) {
    const e = o.tilt, pivot = o.pivot || 0, x = p.x / o.sx - 720;
    const y = 580 - pivot * 1100 - p.y, height = y * Math.cos(e) + depth * Math.sin(e), z = -y * Math.sin(e) + depth * Math.cos(e);
    const c = Math.cos(o.angle), s = Math.sin(o.angle);
    return { x: x * c + z * s, z: -x * s + z * c, time: pivot + height * Math.cos(DEFAULT_TILT) / 1100 };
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
    const d = (s0, s1, stops = []) => {
      if (s0 > s1) [s0, s1] = [s1, s0];
      const n = Math.max(2, Math.ceil((s1 - s0) / 16));
      const samples = Array.from({ length: n + 1 }, (_, i) => s0 + (s1 - s0) * i / n);
      samples.push(...stops.filter((s) => s >= s0 && s <= s1));
      return path([...new Set(samples)].sort((a, b) => a - b).map(at));
    };
    return { L, sx, helix, at, right, outward: (s) => right(s).map((v) => -v),
      off: (s, dd) => { const p = at(s), q = right(s); return { x: p.x + q[0] * dd, y: p.y + q[1] * dd }; },
      fromBase: (v) => Math.max(0, Math.min(1, v)) * L, d,
      samples: (step) => Array.from({ length: Math.ceil(L / step) + 1 }, (_, i) => at(Math.min(L, i * step))) };
  }
  // An unfilled reference cylinder outside the track, with only the opposed half visible. Ring count stays bounded.
  function cylinderGrid(sx, angle, tilt, pivot, start, end) {
    const radius = 610, step = Math.max(0.125, Math.ceil((end - start) * 8 / 256) / 8), ce = Math.cos(tilt);
    const at = (theta, time) => camera(radius * Math.cos(theta), radius * Math.sin(theta), time, sx, tilt, pivot);
    const times = [];
    for (let time = start; time < end; time += step) times.push(time);
    times.push(end);
    const rings = times.map((time) => {
      const theta0 = ce >= 0 ? Math.PI : 0;
      const points = Array.from({ length: 49 }, (_, i) => {
        const theta = theta0 + i / 48 * Math.PI;
        return { ...at(theta, time), facing: Math.sin(theta) * ce };
      });
      return { time, d: path(points), points };
    });
    const meridians = Array.from({ length: 48 }, (_, i) => {
      const theta = -2.28 + angle + i / 48 * TAU, depth = Math.sin(theta) * ce;
      const points = [at(theta, start), at(theta, end)];
      return { depth, d: path(points), points };
    }).filter((line) => line.depth <= 1e-10);
    return { rings, meridians };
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
    const grid = cylinderGrid(sx, angle, tilt, pivot, 0, turns.length);
    return { K, turns, current, grid, angle, tilt: clampTilt(tilt) };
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
  // a polyline with its ends' parts inside the discs cut off exactly at the discs' edges
  function clipEnds(P, discs) {
    const inside = (p) => discs.some((c) => (p.x - c.x) * (p.x - c.x) + (p.y - c.y) * (p.y - c.y) <= c.r * c.r);
    const exit = (a, b) => {      // where a → b (a inside, b outside) leaves the discs: bisection, to 1e-4 of the segment
      let lo = 0, hi = 1;
      for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; if (inside({ x: a.x + (b.x - a.x) * m, y: a.y + (b.y - a.y) * m })) lo = m; else hi = m; }
      return { x: a.x + (b.x - a.x) * hi, y: a.y + (b.y - a.y) * hi };
    };
    let i = 0, j = P.length - 1;
    while (i < j && inside(P[i])) i++;
    while (j > i && inside(P[j])) j--;
    if (i >= j && inside(P[i])) return [];
    const out = P.slice(i, j + 1);
    if (i > 0) out.unshift(exit(P[i - 1], P[i]));
    if (j < P.length - 1) out.push(exit(P[j + 1], P[j]));
    return out;
  }
  /* Do two drawn polylines meet — cross, or come within `touch` of each other — anywhere outside the `keep` discs (the
   * shared ends' neighbourhoods)? A point of either line outside the discs (and where it leaves them) may not come
   * within `touch` of any part of the other line; their parts outside the discs may not cross. */
  function curvesMeet(P0, Q0, keep, touch) {
    const P = clipEnds(P0, keep), Q = clipEnds(Q0, keep);
    if (P.length < 2 || Q.length < 2) return false;
    // runs of 6 segments with their boxes: only runs whose boxes come within `touch` are compared segment by segment
    const runs = (R) => {
      const o = [];
      for (let s = 1; s < R.length; s += 6) {
        const e = Math.min(R.length - 1, s + 5);
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let i = s - 1; i <= e; i++) { const p = R[i]; if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
        o.push({ s, e, x0, y0, x1, y1 });
      }
      return o;
    };
    const near = (A, B, cross) => {
      for (const a of runs(A)) for (const b of runs(B)) {
        if (a.x0 > b.x1 + touch || b.x0 > a.x1 + touch || a.y0 > b.y1 + touch || b.y0 > a.y1 + touch) continue;
        for (let i = a.s; i <= a.e; i++) {
          const a0 = A[i - 1], a1 = A[i];
          for (let j = b.s; j <= b.e; j++) {
            const b0 = B[j - 1], b1 = B[j];
            if (Math.max(a0.x, a1.x) + touch < Math.min(b0.x, b1.x) || Math.min(a0.x, a1.x) - touch > Math.max(b0.x, b1.x)
              || Math.max(a0.y, a1.y) + touch < Math.min(b0.y, b1.y) || Math.min(a0.y, a1.y) - touch > Math.max(b0.y, b1.y)) continue;
            if (cross && segCross(a0, a1, b0, b1)) return true;
            if (segDist(a0, b0, b1) < touch || segDist(a1, b0, b1) < touch) return true;
          }
        }
      }
      return false;
    };
    return near(P, Q, true) || near(P, Q0, false) || near(Q, P0, false);
  }
  const rot = (v, a) => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];
  function starRoutes(o) {
    if (o.projection) {
      const spec = o.projection, ends = new Map(spec.ends.map((p) => [p.id, p])), times = new Map(spec.times);
      o = Object.assign({}, o, { view: {
        project: (g) => attachEnds(liftRoute(g, times.get(g.a), times.get(g.b), spec.camera, 32), ends.get(g.a), ends.get(g.b)),
        end: (id) => ends.get(id),
      } });
    }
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
    // (denser near the ends, where the lines of a star run closest)
    const plan = (g) => Array.from({ length: 41 }, (_, i) => cubicAt(g.A.pt, g.c1, g.c2, g.B.pt, (1 - Math.cos(Math.PI * i / 40)) / 2));
    const endOf = (id) => { if (o.view) return o.view.end(id); const n = byId.get(id); return { x: n.x, y: n.y, r: n.r }; };
    rels.forEach((r) => { r.obstacles = o.nodes.filter((n) => n !== S && n !== r.T); });
    // bodies and names (second to crossings): what a line touches in the plan
    function cost(r, g) {
      let c = 0;
      // A cubic stays inside its control points' bounding box. Cull obstacles there once per candidate, rather
      // than measuring every distant body and name at every sample (especially costly in the code overview).
      const points = [g.A.pt, g.c1, g.c2, g.B.pt];
      const x0 = Math.min(...points.map((p) => p.x)), x1 = Math.max(...points.map((p) => p.x));
      const y0 = Math.min(...points.map((p) => p.y)), y1 = Math.max(...points.map((p) => p.y));
      const obs = r.obstacles.filter((n) => n.x + n.r + Z.clr >= x0 && n.x - n.r - Z.clr <= x1
        && n.y + n.r + Z.clr >= y0 && n.y - n.r - Z.clr <= y1);
      const boxes = labels.filter((b) => b.x1 >= x0 && b.x0 <= x1 && b.y1 >= y0 && b.y0 <= y1);
      for (const p of plan(g).slice(1, -1)) {
        for (const n of obs) { const d2 = (p.x - n.x) ** 2 + (p.y - n.y) ** 2; if (d2 < n.r ** 2) c += 100; else if (d2 < (n.r + Z.clr) ** 2) c += 4; }
        for (const b of boxes) if (p.x > b.x0 && p.x < b.x1 && p.y > b.y0 && p.y < b.y1) c += b.lit === false ? 3 : b.id === r.a.id || b.id === r.b.id ? 10 : 30;
      }
      return c;
    }
    /* The drawn line. In the plan (2D) it is the cubic. In a projected view (3D) it is the cubic lifted and projected;
     * where even that cannot keep two lines apart — two other ends almost in line with S on screen, which a bow in the
     * plan barely turns when the line runs across the view — the projected line may also bend on screen by w (its
     * middle moved sideways by w × its length, its ends kept), which turns its departure from S. */
    const lifted = new Map();
    const view = (g, w, key) => {
      if (!lifted.has(key)) lifted.set(key, o.view.project(g));
      const P = lifted.get(key);
      if (!w) return P;
      const A = P[0], B = P[P.length - 1], L = Math.hypot(B.x - A.x, B.y - A.y) || 1, nx = -(B.y - A.y) / L, ny = (B.x - A.x) / L, n = P.length - 1;
      return P.map((p, i) => { const t = i / n, f = 4 * t * (1 - t) * w * L; return Object.assign({}, p, { x: p.x + nx * f, y: p.y + ny * f }); });
    };
    const memo = new Map();
    const make = (r, beta, alpha, hf = 1, w = 0) => {
      const key = `${r.i}|${beta}|${alpha}|${hf}|${w}`;
      if (!memo.has(key)) {
        const g = Object.assign(geo(r, beta, alpha, hf), { w }), plain = memo.get(`${r.i}|${beta}|${alpha}|${hf}|0`);
        memo.set(key, { id: memo.size, r, g, P: o.view ? view(g, w, `${r.i}|${beta}|${alpha}|${hf}`) : plan(g), c: plain ? plain.c : cost(r, g) });
      }
      return memo.get(key);
    };
    // the neighbourhoods a pair may share: S's rim (+2 px), and the other end's when both lines go to the same step
    const px2 = Z.touch * 4 / 3;      // 2 px (touch is 1.5 px)
    const keep = (p, q) => { const s = endOf(S.id), out = [{ x: s.x, y: s.y, r: s.r + px2 }]; if (p.T === q.T) { const t = endOf(p.T.id); out.push({ x: t.x, y: t.y, r: t.r + px2 }); } return out; };
    const met = new Map();
    const meetM = (a, b) => {
      const key = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
      if (!met.has(key)) met.set(key, curvesMeet(a.P, b.P, keep(a.r, b.r), Z.touch));
      return met.get(key);
    };
    const FS = [1, 0.5, 0.25, 0, 1.6, 2.4, 3.4], AS = [0.5, -0.5, 0.9, -0.9], WS = [0.05, -0.05, 0.1, -0.1, 0.16, -0.16, 0.24, -0.24];
    /* Placed one by one, the shortest first: each line takes, of its candidates, the most preferred that meets none of
     * the lines already placed — first the bows (the common one first; any of the same sign), then with its arrival
     * moved along its rim (the case of an end in line with another), then, in a projected view, with a bend on
     * screen. Among the clear candidates of a tier the one touching the fewest bodies and names wins. */
    // the candidates, in tiers of preference: the bows; (projected) a small bend on screen; the arrival moved along
    // its rim; (projected) both
    const tiersOf = (bows, base) => {
      const t = [bows.map((b) => [b, 0, 0])];
      if (o.view) t.push([base, 0].flatMap((b) => WS.map((w) => [b, 0, w])));
      t.push(bows.flatMap((b) => AS.map((a) => [b, a, 0])));
      if (o.view) t.push(bows.flatMap((b) => [0, ...AS].flatMap((a) => WS.map((w) => [b, a, w]))));
      return t;
    };
    function solve(sg, init) {
      const base = sg * BOW * init, bows = [base, ...FS.map((f) => sg * BOW * f).filter((b) => b !== base)];
      const order = rels.slice().sort((p, q) => p.dist - q.dist || p.i - q.i), placed = [];
      let crossings = 0;
      for (const r of order) {
        const tiers = tiersOf(bows, base);
        let pick = null, least = null;
        for (const tier of tiers) {
          for (const [b, a, w] of tier) {
            const m = make(r, b, a, 1, w), n = placed.reduce((c, q) => c + (meetM(m, q) ? 1 : 0), 0);
            const score = m.c + Math.abs(b - base) * 10 + Math.abs(a) * 50 + Math.abs(w) * 400;
            if (!n && (!pick || score < pick.score)) pick = { m, score };
            if (!least || n < least.n || (n === least.n && score < least.score)) least = { m, n, score };
          }
          if (pick) break;
        }
        // none clear: one earlier line that is in the way may move to another clear candidate of its own
        if (!pick) {
          const all = tiers.flat();
          search: for (const [b, a, w] of all) {
            const m = make(r, b, a, 1, w), hit = placed.filter((q) => meetM(m, q));
            if (hit.length !== 1) continue;
            const k = placed.indexOf(hit[0]), q = hit[0].r;
            for (const [qb, qa, qw] of tiersOf(bows, base).slice(0, 3).flat()) {
              const mq = make(q, qb, qa, 1, qw);
              if (meetM(mq, m) || placed.some((z, j) => j !== k && meetM(mq, z))) continue;
              placed[k] = mq; pick = { m }; break search;
            }
          }
        }
        if (!pick) crossings += least.n;
        placed.push(pick ? pick.m : least.m);
      }
      // second: bodies and names — a longer or shorter h that clears more, kept only while nothing crosses
      if (!crossings) placed.forEach((x, i) => {
        for (const hf of [1.4, 0.7]) {
          if (!placed[i].c) return;
          const g = placed[i].g, m = make(x.r, g.beta, g.alpha, hf, g.w);
          if (m.c < placed[i].c && !placed.some((z, k) => k !== i && meetM(m, z))) placed[i] = m;
        }
      });
      const st = rels.map((r) => placed.find((m) => m.r === r));
      return { st, crossings, cost: st.reduce((a, x) => a + x.c, 0) };
    }
    // the common bow side: the one that ends with no crossings, then fewer bodies and names touched; straight chords
    // (bow 0) preferred as the start when neither side gets there from a small bow
    let win = null;
    for (const [sg, init] of [[1, 1], [-1, 1], [1, 0], [-1, 0]]) {
      const s = solve(sg, init);
      if (!win || s.crossings < win.crossings || (s.crossings === win.crossings && s.cost < win.cost)) win = s;
      if (rels.length < 2 || (!win.crossings && (!win.cost || sg === -1 || o.view))) break;   // (3D: the first crossing-free set)
    }
    // A dense star can require several earlier departures to move together. The greedy pass (and its one-line
    // repair) cannot do that. Only on failure, search the complete set with forward checking: choose the most
    // constrained remaining line and discard candidates that meet the chosen one. Keep the work bounded.
    if (win.crossings) {
      for (const sg of (o.mixedBows ? [1] : [1, -1])) {
        const base = sg * BOW, bows = o.mixedBows ? [...FS.map((f) => BOW * f), ...FS.filter(Boolean).map((f) => -BOW * f)] : FS.map((f) => sg * BOW * f);
        const domains = rels.map((r) => tiersOf(bows, base).flat().map(([b, a, w]) => make(r, b, a, 1, w))
          .sort((a, b) => (a.c + Math.abs(a.g.beta - base) * 10 + Math.abs(a.g.alpha) * 50 + Math.abs(a.g.w) * 400)
            - (b.c + Math.abs(b.g.beta - base) * 10 + Math.abs(b.g.alpha) * 50 + Math.abs(b.g.w) * 400)));
        let budget = 12000;
        const search = (pending, selected) => {
          if (!pending.length) return selected;
          if (--budget < 0) return null;
          const ordered = pending.slice().sort((a, b) => a.length - b.length || a[0].r.i - b[0].r.i);
          const [choices, ...rest] = ordered;
          for (const m of choices) {
            const next = rest.map((domain) => domain.filter((q) => !meetM(m, q)));
            if (next.some((domain) => !domain.length)) continue;
            const result = search(next, [...selected, m]);
            if (result) return result;
            if (budget < 0) return null;
          }
          return null;
        };
        const selected = search(domains, []);
        if (selected) {
          win = { st: rels.map((r) => selected.find((m) => m.r === r)), crossings: 0 };
          break;
        }
      }
    }
    // (the shared ends' discs as checked: the tests check the drawn set again, independently)
    return { crossings: win.crossings, routes: win.st.map((x) => x.g), drawn: win.st.map((x) => x.P),
      rim: (id) => endOf(id), px2 };
  }
  // the curve sampled from rim to rim, with each point's share of its length
  function routePath(route, n = 48) {
    const P = Array.from({ length: n + 1 }, (_, i) => cubicAt(route.A.pt, route.c1, route.c2, route.B.pt, (1 - Math.cos(Math.PI * i / n)) / 2));   // (denser near the ends)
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
  const liftRoute = (route, timeA, timeB, o, n = 48) => routePath(route, n).map((p) => ({ ...lift(p, timeA + (timeB - timeA) * p.t, o), t: p.t }));
  // Plan-space rims project to ellipses; the nodes are billboarded circles. Join the actual screen centres under
  // their bodies, with the old rim sample kept inside the body. Thus a relation cannot skim around its own node.
  function attachEnds(points, a, b) {
    const inside = (p, n) => {
      const dx = p.x - n.x, dy = p.y - n.y, d = Math.hypot(dx, dy), f = Math.min(1, Math.max(0, (n.body ?? n.r) - 1) / (d || 1));
      return { ...p, x: n.x + dx * f, y: n.y + dy * f };
    };
    const P = points.slice();
    P[0] = inside(P[0], a); P[P.length - 1] = inside(P[P.length - 1], b);
    return [{ ...P[0], x: a.x, y: a.y }, ...P, { ...P[P.length - 1], x: b.x, y: b.y }];
  }
  function projectRoutes(routes, spec) {
    const ends = new Map(spec.ends.map((p) => [p.id, p])), times = new Map(spec.times);
    return routes.map((g) => {
      const P = attachEnds(liftRoute(g, times.get(g.a), times.get(g.b), spec.camera, 32), ends.get(g.a), ends.get(g.b));
      if (!g.w) return P;
      const A = P[0], B = P.at(-1), L = Math.hypot(B.x - A.x, B.y - A.y) || 1, nx = -(B.y - A.y) / L, ny = (B.x - A.x) / L;
      return P.map((p, i) => { const t = i / (P.length - 1), f = 4 * t * (1 - t) * g.w * L; return { ...p, x: p.x + nx * f, y: p.y + ny * f }; });
    });
  }
  function rimArrow(points, end) {
    // Walk backwards from the centre to the first segment outside the billboard's rim, then intersect it exactly.
    for (let i = points.length - 2; i >= 0; i--) {
      const p = points[i], q = points[i + 1];
      if (Math.hypot(p.x - end.x, p.y - end.y) <= end.r) continue;
      const dx = q.x - p.x, dy = q.y - p.y, x = p.x - end.x, y = p.y - end.y;
      const A = dx * dx + dy * dy, B = 2 * (x * dx + y * dy), C = x * x + y * y - end.r * end.r;
      const t = Math.max(0, Math.min(1, (-B - Math.sqrt(Math.max(0, B * B - 4 * A * C))) / (2 * A || 1)));
      const l = Math.hypot(dx, dy) || 1;
      return { pt: { x: p.x + dx * t, y: p.y + dy * t }, u: [dx / l, dy / l] };
    }
    // An almost end-on view can put the complete connector inside the large billboard. Keep the arrow on the
    // rim in the direction of the other end rather than leaving a hidden arrow at the centre.
    const dx = points[0].x - end.x, dy = points[0].y - end.y, l = Math.hypot(dx, dy);
    const ux = l ? dx / l : 0, uy = l ? dy / l : -1;
    return { pt: { x: end.x + ux * end.r, y: end.y + uy * end.r }, u: [-ux, -uy] };
  }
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
    const rBody = o.body + 10, DOT = 11, LH = 9, GAP = 13;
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
    const placed = [], boxes = (o.obstacles || []).slice();
    const area = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    const hitsDisc = (b, cx, cy, r) => Math.hypot(Math.max(b.x0 - cx, 0, cx - b.x1), Math.max(b.y0 - cy, 0, cy - b.y1)) < r;
    const order = P.slice().sort((p, q) => q.depth - p.depth || p.i - q.i);
    for (const p of order) {
      const w = items[p.i].w || 0;
      const natural = p.x >= -4 ? 'r' : 'l';
      let best = null;
      if (o.labels !== false && w > 0) {
        const offsets = [0, -14, 14, -28, 28, -42, 42, -56, 56];
        if (o.obstacles?.length) offsets.push(-84, 84, -112, 112);
        for (const side of [natural, natural === 'r' ? 'l' : 'r']) for (const off of offsets) {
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
  const api = { DEFAULT_ANGLE, DEFAULT_TILT, clampTilt, gestureMode, anchorView, cylinderTravel, startObjectOrbit, moveObjectOrbit, worldDistance, projectWorld, unprojectWorld, COLOURS, path, passes, project, track, scene, starRoutes, curvesMeet, routePath, lift, liftRoute, attachEnds, projectRoutes, rimArrow, orbitPoint, cellOrbit };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.ItineraryHelix = api;
  else if (typeof self !== 'undefined') self.ItineraryHelix = api;
})();
