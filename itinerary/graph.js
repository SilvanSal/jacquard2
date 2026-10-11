/* Itinerary — graph view: the pipeline as a quiet map (steps and the files and folders they make). Drawn
 * from stages.json + state.json at runtime, like the list; app.js hands it the data and the actions (open a
 * step, show a folder) through a small api object.
 *
 * Visual language: a step is a circle on the owner's hand-drawn stroke (a little larger when the step weighs
 * more). A finished step is "hard baked" (a crisp disc and ring, nothing soft); a step still relevant carries an
 * organic halo — grown in proportion to the work done (e.g. 1 of 3 pieces), slowly alive where the project is
 * now, warm when it waits for you, an orbit when it is up next; a step not started is a small grey circle.
 * Pointing at a step lights up what it is related to (rings), with short lift-off stubs and direct chords (never a
 * copy of the stroke; a neighbour's relation re-inks that stretch of the stroke). Files and folders are small
 * dots in a tree beside their step, shown only when zoomed in or while their step is pointed at / focused.
 *
 * Layout is computed, never stored, and never moves (no physics): the stroke laid on its side, read left → right.
 * Every shape is seeded by the step's id, so nothing changes between polls / redraws.
 * Pan / zoom is an SVG transform (wheel or pinch zooms at the pointer, drag pans, keyboard + − 0 and arrows). */
(() => {
  'use strict';

  // ───────── geometry (world units = CSS px at zoom 1) ─────────
  const P = 156;            // the cell's zoom reference (a step and its neighbours)
  const LABW = 104;         // step label width (two lines at most), beside the circle
  const ALW = 118;          // file / folder label width
  const AP = 17;            // file tree pitch
  const K_MAX = 2.6, LOD_REL = 1.35, LOD_MIN = 0.5;   // file pebbles show above fitScale × LOD_REL (never below LOD_MIN, where collisions are still guaranteed: PS_MAX)
  const LS_MAX = 1.5, PS_MAX = 1.7;   // names grow up to this much when zoomed out (see apply); collisions use it

  /* The flow line is the owner's hand-drawn stroke (itinerary/owner-spline.json, traced from the drawing): 48
   * arc-length-equidistant points from the start (the soft arc at the top) to the end (the small tight curl),
   * normalised by the taller side (portrait, as drawn). Screens are landscape, so the drawing is laid on its side:
   * turned 90° counter-clockwise (x, y) → (y, −x) — a pure rotation, uniform scale, never mirrored, stretched or
   * varied — so its start is on the LEFT and it reads left → right: the soft arc becomes a low hill, the long
   * diagonal a long descent to the bottom, the big belly a round loop on the right (travelled counter-clockwise),
   * the small curl a hook that turns back into the middle. It is drawn exactly (a centripetal Catmull-Rom curve
   * through the points) and the steps sit along it by arc length: the hill and the descent carry the early
   * phases, the belly the per-piece build loop, the curl the last phase and the iteration loop ("then the next
   * change"). Keep in sync with owner-spline.json (build-state.py --check compares the points). */
  const OWNER = [[0.20273,0.0],[0.24516,0.01698],[0.28435,0.04057],[0.31977,0.06947],[0.35217,0.10179],[0.37792,0.13948],[0.38705,0.18381],[0.37554,0.22772],[0.35056,0.26595],[0.31811,0.2982],[0.28351,0.32817],[0.24871,0.35789],[0.21399,0.38771],[0.18028,0.41866],[0.14827,0.45134],[0.11825,0.48589],[0.09032,0.52216],[0.06481,0.56015],[0.0427,0.60019],[0.02505,0.6424],[0.01225,0.68633],[0.00368,0.73127],[0.0,0.77686],[0.00457,0.82233],[0.01736,0.8662],[0.03785,0.90706],[0.06648,0.94265],[0.10246,0.97078],[0.14433,0.98892],[0.18915,0.99798],[0.23482,1.0],[0.28032,0.99544],[0.32436,0.98316],[0.36672,0.96587],[0.40639,0.94308],[0.44225,0.9147],[0.47507,0.8828],[0.50477,0.84803],[0.5256,0.8075],[0.52887,0.76237],[0.50758,0.72227],[0.47906,0.68647],[0.44805,0.65284],[0.41822,0.61812],[0.39068,0.5818],[0.38916,0.53696],[0.41502,0.50008],[0.45851,0.48992]];
  const SC = 1250;          // the stroke's length across (the drawing's former height) in world px (uniform scale)
  const OX = 0.52887;       // the drawing's width (as drawn): turned on its side this becomes its height
  /* where the steps sit, as shares of the stroke's length: the phases before the per-piece loop on the hill and
   * the descent, the loop in the belly, the phases after it from the belly's top into the curl */
  const RANGE = { pre: [0.022, 0.455], loop: [0.505, 0.795], post: [0.84, 0.985] };
  const PGAP = 0.45;        // where one phase ends and the next begins: this much more space (× a step)
  /* the band kept free of names on the stroke's exterior side (right of travel — outside the belly loop all the way):
   * the relation stubs lift off into it (create → relSvg); these offsets keep the names out of it */
  const LANE = [18, 26, 34];

  // the stroke: Béziers through the points, densely sampled with arc length (for placing along it). sx stretches it
  // sideways (the map follows the window's width, its height stays): the Béziers are made from the unstretched points
  // and then stretched, so every point keeps its height; fromBase(v) is where a share v of the unstretched length lies
  function ownerStroke(sx = 1) {
    const pts = OWNER.map(([x, y]) => [y * SC, (OX - x) * SC]);   // turned 90° counter-clockwise
    const n = pts.length;
    const ext = [[2 * pts[0][0] - pts[1][0], 2 * pts[0][1] - pts[1][1]], ...pts, [2 * pts[n - 1][0] - pts[n - 2][0], 2 * pts[n - 1][1] - pts[n - 2][1]]];
    const dist = (a, b) => Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])) || 1e-6;   // centripetal (α = ½)
    const segs = [];
    for (let i = 1; i < ext.length - 2; i++) {
      const p0 = ext[i - 1], p1 = ext[i], p2 = ext[i + 1], p3 = ext[i + 2];
      const d1 = dist(p0, p1), d2 = dist(p1, p2), d3 = dist(p2, p3);
      const b1 = [0, 1].map((k) => (d1 * d1 * p2[k] - d2 * d2 * p0[k] + (2 * d1 * d1 + 3 * d1 * d2 + d2 * d2) * p1[k]) / (3 * d1 * (d1 + d2)));
      const b2 = [0, 1].map((k) => (d3 * d3 * p1[k] - d2 * d2 * p3[k] + (2 * d3 * d3 + 3 * d3 * d2 + d2 * d2) * p2[k]) / (3 * d3 * (d3 + d2)));
      segs.push([p1, b1, b2, p2].map((p) => [p[0] * sx, p[1]]));
    }
    const bez = (s, t) => { const u = 1 - t; return [0, 1].map((k) => u * u * u * s[0][k] + 3 * u * u * t * s[1][k] + 3 * u * t * t * s[2][k] + t * t * t * s[3][k]); };
    const N = 24, S = [];
    let L = 0, L0 = 0, prev = null;
    segs.forEach((s, si) => {
      for (let i = si ? 1 : 0; i <= N; i++) {
        const t = i / N, p = bez(s, t);
        if (prev) { L += Math.hypot(p[0] - prev[0], p[1] - prev[1]); L0 += Math.hypot((p[0] - prev[0]) / sx, p[1] - prev[1]); }
        prev = p;
        S.push({ x: p[0], y: p[1], l: L, l0: L0, si, t });
      }
    });
    const fromBase = (v) => {
      const s0 = Math.max(0, Math.min(1, v)) * L0;
      let lo = 0, hi = S.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m].l0 < s0) lo = m; else hi = m; }
      return S[lo].l + (S[hi].l - S[lo].l) * ((s0 - S[lo].l0) / ((S[hi].l0 - S[lo].l0) || 1));
    };
    const find = (s) => { let lo = 0, hi = S.length - 1; s = Math.max(0, Math.min(L, s)); while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m].l < s) lo = m; else hi = m; } return [S[lo], S[hi], (s - S[lo].l) / ((S[hi].l - S[lo].l) || 1)]; };
    const at = (s) => { const [a, b, f] = find(s); return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, th: Math.atan2(b.y - a.y, b.x - a.x) }; };
    // where along the Béziers an arc length lies (segment, t)
    const loc = (s) => { const [a, b, f] = find(s); if (b.si !== a.si) return { si: b.si, t: b.t * f }; return { si: a.si, t: a.t + (b.t - a.t) * f }; };
    // the part of a Bézier between t0 and t1 (de Casteljau)
    const lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    const splitL = (s, t) => { const a = lerp(s[0], s[1], t), b = lerp(s[1], s[2], t), c = lerp(s[2], s[3], t), d = lerp(a, b, t), e = lerp(b, c, t), f = lerp(d, e, t); return [[s[0], a, d, f], [f, e, c, s[3]]]; };
    const part = (s, t0, t1) => { let c = t1 < 1 ? splitL(s, t1)[0] : s; if (t0 > 0) c = splitL(c, t0 / t1)[1]; return c; };
    const C = (c) => ` C${r1(c[1][0])} ${r1(c[1][1])} ${r1(c[2][0])} ${r1(c[2][1])} ${r1(c[3][0])} ${r1(c[3][1])}`;
    // the stroke between two arc lengths, as exact Bézier pieces of the drawing
    const d = (s0, s1) => {
      const A = loc(s0), B = loc(Math.max(s0 + 0.5, s1));
      const parts = [];
      for (let i = A.si; i <= B.si; i++) {
        const t0 = i === A.si ? A.t : 0, t1 = i === B.si ? B.t : 1;
        if (t1 - t0 > 1e-4) parts.push(part(segs[i], t0, t1));
      }
      if (!parts.length) return '';
      return `M${r1(parts[0][0][0])} ${r1(parts[0][0][1])}` + parts.map(C).join('');
    };
    // which side is outside the bend here (away from the centre of curvature), from the turn over ±w
    const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const outward = (s, w = 70) => {
      const k = wrapA(at(s + w).th - at(s - w).th);
      const th = at(s).th, r = [-Math.sin(th), Math.cos(th)];   // the right-hand side of travel (y down)
      return k > 0.02 ? [-r[0], -r[1]] : k < -0.02 ? r : (r[1] >= 0 ? r : [-r[0], -r[1]]);
    };
    // the exterior side (right of travel, y down), from the tangent smoothed over ±w (calm, never jittery)
    const right = (s, w = 12) => {
      let tx = 0, ty = 0;
      for (let k = -2; k <= 2; k++) { const a = at(s + k * w / 2 - 3), b = at(s + k * w / 2 + 3); tx += b.x - a.x; ty += b.y - a.y; }
      const l = Math.hypot(tx, ty) || 1;
      return [-ty / l, tx / l];
    };
    const off = (s, dd) => { const p = at(s), q = right(s); return { x: p.x + q[0] * dd, y: p.y + q[1] * dd }; };
    return { L, sx, at, d, outward, right, off, fromBase, samples: (step) => { const o = []; for (let s = 0; s <= L; s += step) o.push(at(s)); return o; } };
  }
  let STROKE = null;
  const stroke = (sx = 1) => (STROKE && STROKE.sx === sx ? STROKE : (STROKE = ownerStroke(sx)));

  /* The linear layout's flow line: straight runs joined by rounded right-angle corners (quarter arcs of radius rad),
   * with the same interface as the owner's stroke (arc length → point, a stretch as a path, its sides, samples), so
   * the trail, a step's own stretch and the re-inked near relations work unchanged. */
  function polyStroke(pts, rad) {
    const E = [];
    let L = 0, prev = pts[0];
    const line = (a, b) => { const len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len > 1e-6) { E.push({ t: 'L', a, b, len, l0: L }); L += len; } };
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i], nx = pts[i + 1];
      if (!nx) { line(prev, p); break; }
      const d1 = Math.hypot(p[0] - prev[0], p[1] - prev[1]), d2 = Math.hypot(nx[0] - p[0], nx[1] - p[1]);
      const u1 = [(p[0] - prev[0]) / d1, (p[1] - prev[1]) / d1], u2 = [(nx[0] - p[0]) / d2, (nx[1] - p[1]) / d2];
      const cr = u1[0] * u2[1] - u1[1] * u2[0];
      if (Math.abs(cr) < 1e-6) { line(prev, p); prev = p; continue; }
      const r = Math.min(rad, d1 / 2, d2 / 2);
      const st = [p[0] - u1[0] * r, p[1] - u1[1] * r], en = [p[0] + u2[0] * r, p[1] + u2[1] * r];
      line(prev, st);
      const nrm = cr > 0 ? [-u1[1], u1[0]] : [u1[1], -u1[0]];
      const c = [st[0] + nrm[0] * r, st[1] + nrm[1] * r];
      const a0 = Math.atan2(st[1] - c[1], st[0] - c[0]), da = Math.atan2(cr, u1[0] * u2[0] + u1[1] * u2[1]);
      E.push({ t: 'A', c, r, a0, da, len: r * Math.abs(da), l0: L });
      L += r * Math.abs(da);
      prev = en;
    }
    const find = (s) => { s = Math.max(0, Math.min(L, s)); let e = E[E.length - 1]; for (const x of E) if (s <= x.l0 + x.len) { e = x; break; } return [e, (s - e.l0) / (e.len || 1)]; };
    const ptOf = (e, f) => (e.t === 'L' ? [e.a[0] + (e.b[0] - e.a[0]) * f, e.a[1] + (e.b[1] - e.a[1]) * f]
      : [e.c[0] + e.r * Math.cos(e.a0 + e.da * f), e.c[1] + e.r * Math.sin(e.a0 + e.da * f)]);
    const at = (s) => {
      const [e, f] = find(s), p = ptOf(e, f);
      const th = e.t === 'L' ? Math.atan2(e.b[1] - e.a[1], e.b[0] - e.a[0]) : e.a0 + e.da * f + Math.sign(e.da) * Math.PI / 2;
      return { x: p[0], y: p[1], th };
    };
    const d = (s0, s1) => {
      if (s1 < s0) [s0, s1] = [s1, s0];
      let o = '';
      E.forEach((e) => {
        const f0 = Math.max(0, (s0 - e.l0) / e.len), f1 = Math.min(1, (s1 - e.l0) / e.len);
        if (f1 - f0 <= 1e-6) return;
        const p0 = ptOf(e, f0), p1 = ptOf(e, f1);
        if (!o) o = `M${r1(p0[0])} ${r1(p0[1])}`;
        o += e.t === 'L' ? ` L${r1(p1[0])} ${r1(p1[1])}` : ` A${r1(e.r)} ${r1(e.r)} 0 0 ${e.da > 0 ? 1 : 0} ${r1(p1[0])} ${r1(p1[1])}`;
      });
      return o;
    };
    const right = (s) => { const th = at(s).th; return [-Math.sin(th), Math.cos(th)]; };
    const off = (s, dd) => { const p = at(s), q = right(s); return { x: p.x + q[0] * dd, y: p.y + q[1] * dd }; };
    // the arc length of a point on one of the straight runs (a step on its row)
    const proj = (x, y) => {
      let best = null;
      E.forEach((e) => {
        if (e.t !== 'L') return;
        const dx = e.b[0] - e.a[0], dy = e.b[1] - e.a[1], l2 = dx * dx + dy * dy;
        const t = Math.max(0, Math.min(1, ((x - e.a[0]) * dx + (y - e.a[1]) * dy) / l2));
        const dd = Math.hypot(e.a[0] + dx * t - x, e.a[1] + dy * t - y);
        if (!best || dd < best.dd) best = { dd, s: e.l0 + e.len * t };
      });
      return best ? best.s : 0;
    };
    return { L, at, d, right, off, proj, samples: (step) => { const o = []; for (let s = 0; s <= L; s += step) o.push(at(s)); return o; } };
  }
  // an orthogonal polyline with rounded corners (quarter arcs, radius r, shrunk to fit short runs) as a path
  function roundPath(pts, r) {
    let o = `M${r1(pts[0][0])} ${r1(pts[0][1])}`;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i], a = pts[i - 1], b = pts[i + 1];
      if (!b) { o += ` L${r1(p[0])} ${r1(p[1])}`; break; }
      const d1 = Math.hypot(p[0] - a[0], p[1] - a[1]), d2 = Math.hypot(b[0] - p[0], b[1] - p[1]);
      if (d1 < 1e-6 || d2 < 1e-6) continue;
      const u1 = [(p[0] - a[0]) / d1, (p[1] - a[1]) / d1], u2 = [(b[0] - p[0]) / d2, (b[1] - p[1]) / d2];
      const cr = u1[0] * u2[1] - u1[1] * u2[0];
      if (Math.abs(cr) < 1e-6) { o += ` L${r1(p[0])} ${r1(p[1])}`; continue; }
      const rr = Math.min(r, d1 / 2, d2 / 2);
      o += ` L${r1(p[0] - u1[0] * rr)} ${r1(p[1] - u1[1] * rr)} A${r1(rr)} ${r1(rr)} 0 0 ${cr > 0 ? 1 : 0} ${r1(p[0] + u2[0] * rr)} ${r1(p[1] + u2[1] * rr)}`;
    }
    return o;
  }
  // the linear layout's measures (world px): stub reach from a step's centre, lane pitch, port spacing, the clearance
  // kept from the flow line, the first lane below a row, the reserve for a step's fan of up-ports, corner radii
  const LIN = { rad: 18, minGap: 150, phGap: 34 };
  /* … sized for the scale the map is fitted at (kd), so that on screen the stubs reach ≥ 15 px, lanes and ports are ≥ 7
   * px apart and every lane keeps ≥ 13 px from the flow line (never less than the world minimums when zoomed in) */
  function linScale(kd) {
    const k = Math.max(0.25, Math.min(0.8, kd || 0.45));
    LIN.kd = k;
    LIN.stub = Math.max(40, 15.5 / k);
    LIN.lane = Math.max(16, 7.4 / k);
    LIN.sp = Math.max(16, 7.6 / k);
    LIN.clr = Math.max(28, 13.6 / k);
    LIN.lane0 = Math.max(LIN.stub + 12, LIN.clr + 4);
    LIN.crad = Math.max(11, 7 / k);
  }
  linScale(0.45);
  const portUp = (n, j) => Math.round(n.R * 0.45) - j * LIN.sp;   // a step's relation ports: up ones fan left from its top
  const portDn = (n, j) => -12 - j * LIN.sp;                     // … down ones left of its file tree's stem

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const r1 = (n) => Math.round(n * 10) / 10;

  // text measuring (labels are wrapped / shortened to their column so nothing overlaps at any zoom)
  let ctx = null;
  const FONT = () => getComputedStyle(document.body).getPropertyValue('--font') || 'system-ui, sans-serif';
  const measure = (t, font) => { ctx = ctx || document.createElement('canvas').getContext('2d'); ctx.font = font; return ctx.measureText(t).width; };
  function shorten(t, w, font) {
    if (measure(t, font) <= w) return t;
    let s = t;
    while (s.length > 2 && measure(s + '…', font) > w) s = s.slice(0, -1);
    return s.trimEnd() + '…';
  }
  function wrap(t, w, font, max = 2) {
    const words = String(t).split(/\s+/);
    const lines = [];
    let cur = '';
    for (const wd of words) {
      const next = cur ? cur + ' ' + wd : wd;
      if (measure(next, font) <= w || !cur) cur = next;
      else { lines.push(cur); cur = wd; }
    }
    if (cur) lines.push(cur);
    if (lines.length > max) { const rest = lines.slice(max - 1).join(' '); lines.length = max - 1; lines.push(shorten(rest, w, font)); }
    return lines;
  }
  const globRe = (g) => new RegExp('^' + g.split(/(\*\*\/?|\*|\?)/).map((p) => (p === '**/' || p === '**' ? '.*' : p === '*' ? '[^/]*' : p === '?' ? '[^/]' : p.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('') + '$');
  const hidden = (p) => p.split('/').some((s) => s.startsWith('.'));
  const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');
  const baseName = (p) => { const s = p.replace(/\/$/, ''); return s.slice(s.lastIndexOf('/') + 1) + (p.endsWith('/') ? '/' : ''); };
  const hash = (s) => { let h = 7; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
  const PAST = new Set(['done', 'skipped', 'notneeded', 'missing']);

  // ───────── the halo (parametric, seeded) ─────────
  // a seeded random stream: the same seed always gives the same shape
  const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const TAU = Math.PI * 2;
  // closed Catmull-Rom spline through points, as cubic Béziers (same number of segments for the same n,
  // so two contours of one layer can morph into each other)
  function closed(pts) {
    const n = pts.length;
    const Q = (i) => pts[(i + n) % n];
    let d = `M${r1(pts[0][0])} ${r1(pts[0][1])}`;
    for (let i = 0; i < n; i++) {
      const p0 = Q(i - 1), p1 = Q(i), p2 = Q(i + 1), p3 = Q(i + 2);
      d += ` C${r1(p1[0] + (p2[0] - p0[0]) / 6)} ${r1(p1[1] + (p2[1] - p0[1]) / 6)} ${r1(p2[0] - (p3[0] - p1[0]) / 6)} ${r1(p2[1] - (p3[1] - p1[1]) / 6)} ${r1(p2[0])} ${r1(p2[1])}`;
    }
    return d + 'Z';
  }
  // a contour: r(θ) = r · (1 + Σ a_k sin(kθ + φ_k + t·s_k)), a few low harmonics (k = 2…6) with seeded
  // amplitudes and phases; `t` moves along the same family (for the living halo's morph)
  function harmonics(seed, amp) {
    const rnd = rng(seed);
    const H = [];
    for (let k = 2; k <= 6; k++) H.push({ k, a: amp * (0.3 + rnd() * 0.7) / Math.pow(k, 0.85), p: rnd() * TAU, s: (rnd() < 0.5 ? -1 : 1) * (0.6 + rnd() * 0.8) });
    return H;
  }
  function contour(r, H, cx, cy, t = 0, n = 26) {
    const pts = [];
    for (let i = 0; i < n; i++) {
      const th = (i / n) * TAU;
      let m = 1;
      H.forEach((h) => { m += h.a * Math.sin(h.k * th + h.p + t * h.s); });
      pts.push([cx + Math.cos(th) * r * m, cy + Math.sin(th) * r * m]);
    }
    return closed(pts);
  }
  /* Where a step stands is drawn by its halo — each state its own form, so they read apart at a glance, at
   * any zoom, and without colour or motion too (several channels at once):
   *   not started  a smaller mid-grey circle, nothing around it
   *   up next      black; no glow, only a thin, faint, slightly irregular orbit ring at a distance
   *   partly done  black; the halo grows AROUND the circle as an angular growth front from twelve o'clock,
   *                clockwise, over a sweep proportional to the work done (1 of 3 pieces → a third of the
   *                circumference), its leading edge soft and ragged (layers and strands reach different lengths)
   *   done         "hard baked": a solid black disc with a fine white kiln line inside, one crisp concentric ring
   *                round it — no cloud, no motion (finished for sure)
   *   working now  a larger black circle; the richest halo, in the accent: it slowly morphs along its own field
   *                and breathes, with a fine double orbit of accent around it — the focal point of the map
   *   waiting      black; a warm halo with concentric organic ripples running outwards (as loud as "now")
   *   skipped      a thin dashed outline (in the warning tint when it only looks skipped), nothing around it
   * Only "now" (accent) and "waiting" (warm) carry colour or motion; everything else is neutral ink. With
   * reduced motion nothing moves: "now" keeps its accent cloud and its still double orbit, "waiting" its warm
   * cloud and three still concentric rings. */
  /* Motion, each with exactly one meaning (all from state.json):
   *   breathe  — working now, healthy: the current step's halo morphs along its field and swells slowly
   *   tremble  — needs attention: a fine, nervous, high-frequency jitter of a serrated fringe at the halo's edge
   *              (not a shake of the node). Waiting for you (stronger the longer it lasts: barely under 30 min,
   *              clear after a few hours, nervous after a day), a review that blocked, a helper running unusually
   *              long, a step that looks skipped. Only the two most urgent tremble; others keep a still serrated edge
   *   turn     — something is in motion around it: the up-next orbit (with its small satellite) turns slowly;
   *              a step with helpers running in parallel slowly turns its strands
   *   still    — done (never anything soft or moving) and not started
   * With reduced motion nothing moves: the serrated edge stays (still), the orbit stays, the breath stays still. */
  const REACH = { done: 1.75, partial: 3.55, current: 4.7, waiting: 4.0, next: 2.75 };   // in circle radii
  const reach = (n) => REACH[n.vis] || 1.45;
  const coreR = (v, R) => (v === 'current' ? R * 1.28 : v === 'waiting' ? R * 1.15 : v === 'future' || v === 'skipped' ? R * 0.72 : v === 'missing' ? R * 0.8 : R);
  // the page's animation clock in seconds (document timeline): see haloSvg
  const clockNow = () => {
    const tl = typeof document !== 'undefined' && document.timeline && document.timeline.currentTime;
    return (tl != null && tl !== false ? Number(tl) : typeof performance !== 'undefined' ? performance.now() : 0) / 1000;
  };
  const clockVar = () => `--t:${clockNow().toFixed(3)}`;
  const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  // a contour around the centre that stands out only over part of the circle: e(θ) 0 … 1 pulls it in towards
  // `base` (hidden under the circle) where the halo has not grown yet
  function polar(r, H, cx, cy, t, n, env, base) {
    const pts = [];
    for (let i = 0; i < n; i++) {
      const th = (i / n) * TAU;
      let m = 1;
      H.forEach((h) => { m += h.a * Math.sin(h.k * th + h.p + t * h.s); });
      const e = env ? env(th) : 1;
      const rr = base + (r * m - base) * e;
      pts.push([cx * e + Math.cos(th) * rr, cy * e + Math.sin(th) * rr]);
    }
    return closed(pts);
  }
  // an open arc of a contour (a growth ring drawn only as far as it has grown), as a smooth spline
  function arc(r, H, a0, span, cx = 0, cy = 0) {
    const n = Math.max(3, Math.ceil(span / 0.12));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const th = a0 + (i / n) * span;
      let m = 1;
      H.forEach((h) => { m += h.a * Math.sin(h.k * th + h.p); });
      pts.push([cx + Math.cos(th) * r * m, cy + Math.sin(th) * r * m]);
    }
    const Q = (i) => pts[Math.max(0, Math.min(n, i))];
    let d = `M${r1(pts[0][0])} ${r1(pts[0][1])}`;
    for (let i = 0; i < n; i++) {
      const p0 = Q(i - 1), p1 = Q(i), p2 = Q(i + 1), p3 = Q(i + 2);
      d += ` C${r1(p1[0] + (p2[0] - p0[0]) / 6)} ${r1(p1[1] + (p2[1] - p0[1]) / 6)} ${r1(p2[0] - (p3[0] - p1[0]) / 6)} ${r1(p2[1] - (p3[1] - p1[1]) / 6)} ${r1(p2[0])} ${r1(p2[1])}`;
    }
    return d;
  }
  // the growth front: from a0, clockwise, over f of the circle; it rises quickly at its root and fades out
  // softly at its front; `lag` holds a layer's / strand's front back a little (a ragged, organic edge)
  function sweepEnv(a0, f, lag) {
    const S = Math.max(0.1, Math.min(1, f)) * TAU, end = Math.max(S * 0.6, S - lag);
    const wr = Math.min(0.26, S * 0.12), wl = Math.min(0.8, end * 0.3);
    return (th) => {
      const p = ((th - a0) % TAU + TAU) % TAU;
      return p > end ? 0 : Math.min(smooth(p / wr), smooth((end - p) / wl));
    };
  }
  /* The cloud: one seeded field drawn two ways —
   *  · the body: six nested contours of low-opacity ink, blurred, denser towards the circle, their centres
   *    drifting to one seeded side (smoke or a cell, never a round glow);
   *  · the strands: hairline contours of the same field, bundled into growth rings, each fading out across the
   *    halo (a gradient stroke) — or, for a growing halo, rising from the circle and reaching to its own front.
   * o: f = reach 0 … 1 · amp = how loose · drift = how lopsided (× R) · dens = ink · bands = rings of strands ·
   * sweep = the share of the circle grown (partly done) · live = its layers drift (CSS transforms only; one node only). */
  function cloud(n, uid, o) {
    const R = n.R;
    const seed = hash(n.id) + 7;
    const rnd = rng(seed);
    const R0 = R * 1.18, RF = R * 3.5, Rh = R0 + (RF - R0) * (0.12 + 0.88 * o.f) + R * 0.35;
    const ang = rnd() * TAU, drift = R * o.drift;
    const dx = Math.cos(ang) * drift, dy = Math.sin(ang) * drift;
    const a0 = -Math.PI / 2 + (rnd() - 0.5) * 0.3;
    const sweep = o.sweep != null;
    const base = R * 0.55;
    const b0 = Rh * 0.15, blur = b0 <= 8 ? Math.max(1.5, Math.round(b0 * 2) / 2) : Math.min(24, Math.round(b0));
    const field = harmonics(seed + 3, o.amp);
    const fieldAt = (u, extra) => field.map((h) => ({ k: h.k, a: h.a * (0.45 + 0.75 * u), p: h.p + u * 0.9 * h.s, s: h.s })).concat(extra || []);
    const NP = sweep ? 48 : 28;
    // the shape is drawn once; a live cloud moves only by transform (compositor-driven, never a per-frame redraw of a
    // blurred path): each layer drifts — turns and swells a little — on its own period and phase (see .hl in style.css)
    const shape = (r, H, cx, cy, env) => polar(r, H, cx, cy, 0, NP, env, base);
    const sway = (inner, dur, ph, rev) => `<g class="hl${rev ? ' hl-r' : ''}" style="--hd:${dur.toFixed(1)}s;--hp:${(-ph * dur).toFixed(2)}s">${inner}</g>`;
    const bf = `url(#g-blur-${String(blur).replace('.', '_')})`;
    const LAY = 6;
    let body = '';
    for (let i = 0; i < LAY; i++) {
      const u = 1 - i / LAY;                              // 1 = outermost
      const r = R0 + 2 + (Rh - R0 - 2) * u;
      const env = sweep ? sweepEnv(a0, o.sweep, u * 0.22 + rnd() * 0.1 - 0.12) : null;
      const d = shape(r, fieldAt(u), dx * u * u, dy * u * u, env), fo = Math.min(0.24, (0.028 + 0.034 * (1 - u)) * o.dens).toFixed(3);
      // live: each layer carries its own blur inside its moving group, so the layer is rasterised blurred once
      body += o.live ? sway(`<path class="hb" d="${d}" fill-opacity="${fo}" filter="${bf}"/>`, 10 + i * 1.7, i * 0.2, i % 2) : `<path class="hb" d="${d}" fill-opacity="${fo}"/>`;
    }
    const PER = 4;
    let fil = '', grads = '', i = 0;
    for (let bd = 0; bd < o.bands; bd++) {
      const u = (bd + 1) / 3;
      let band = '';
      for (let s = 0; s < PER; s++, i++) {
        const off = (s - (PER - 1) / 2) * (1.1 + 0.5 * u) + (rnd() - 0.5) * 0.8;
        const r = R0 + 2.2 + (RF - R0 - 2.2) * (0.06 + 0.86 * u) * (0.12 + 0.88 * o.f) + off;
        // a strand's own slow drift (k 2–3) lets the strands of one ring cross, part and merge — braided, not grooved
        const own = [{ k: 2 + Math.floor(rnd() * 2), a: (0.012 + rnd() * 0.03) * (0.6 + u), p: rnd() * TAU, s: rnd() < 0.5 ? -1 : 1 },
          { k: 4 + Math.floor(rnd() * 4), a: 0.006 + rnd() * 0.012, p: rnd() * TAU, s: rnd() < 0.5 ? -1 : 1 }];
        const o1 = (0.2 + 0.16 * (1 - u)) * (1 - Math.abs(off) / 6) * (o.strand || 1);
        if (sweep) {
          // a growth ring drawn as far as it has grown: from a ragged root to a ragged front (the longer, the fainter)
          const st = (rnd() - 0.3) * 0.22, lag = (rnd() - 0.25) * 0.55 + (1 - u) * 0.12;
          const span = Math.max(0.3, Math.min(TAU - 0.05, o.sweep * TAU - lag - st));
          band += `<path class="hm hp" d="${arc(r, fieldAt(u, own), a0 + st, span)}" stroke-opacity="${Math.min(0.7, o1 * (1.9 - 0.5 * lag)).toFixed(3)}"/>`;
          continue;
        }
        const d = shape(r, fieldAt(u, own), dx * u, dy * u);
        const ga = ang + Math.PI + (rnd() - 0.5) * 2.2;     // where the strand is strongest (mostly away from the drift)
        const gx = Math.cos(ga) * r, gy = Math.sin(ga) * r;
        grads += `<linearGradient id="${uid}-f${i}" gradientUnits="userSpaceOnUse" x1="${r1(gx)}" y1="${r1(gy)}" x2="${r1(-gx)}" y2="${r1(-gy)}"><stop offset="0" class="hs" stop-opacity="${o1.toFixed(3)}"/><stop offset=".62" class="hs" stop-opacity="${(o1 * (o.even || 0.3)).toFixed(3)}"/><stop offset="1" class="hs" stop-opacity="${(o.floor || 0).toFixed(3)}"/></linearGradient>`;
        band += `<path class="hm" d="${d}" stroke="url(#${uid}-f${i})"/>`;
      }
      // a ring of strands drifts as one, against its neighbours: they cross, part and merge (braided, not grooved)
      fil += o.live && !sweep ? sway(band, 12 + bd * 3.9, 0.3 + bd * 0.28, !(bd % 2)) : band;
    }
    return `${grads}${o.live ? body : `<g filter="${bf}">${body}</g>`}${o.spin ? `<g class="spin spin-slow">${fil}</g>` : fil}`;
  }
  // a thin, slightly irregular ring at q·R (the done membrane, the up-next orbit, the orbits of "now")
  const ring = (n, q, k, amp, cls) => `<path class="${cls}" d="${contour(n.R * q, harmonics(hash(n.id) + k, amp), 0, 0, 0, 24)}"/>`;
  // up next: the orbit, with a small satellite on it, turning slowly (anticipation)
  const orbit = (n) => `<g class="spin">${ring(n, 2.6, 60, 0.05, 'horb')}<circle class="hsat" cx="${r1(n.R * 2.6)}" cy="0" r="${r1(Math.max(1, n.R * 0.13))}"/></g>`;
  // needs attention: a serrated fringe at the halo's edge (fine high harmonics); live, it trembles — four seeded
  // jitter frames of the same outline, faster and deeper the more urgent; still, it is a jagged edge
  function tremSvg(n, live) {
    const a = n.alert, R = n.R;
    const q = R * (['missing', 'skipped', 'future'].includes(n.vis) ? 1.9 : Math.max(1.9, Math.min(3.4, reach(n) * 0.8)));
    const seed = hash(n.id) + 333, amp = 0.022 + 0.06 * a.level;
    const frame = (f, rq) => {
      const rnd = rng(seed + f * 97 + Math.round(rq * 10));
      const H = [];
      for (let k = 9; k <= 16; k++) H.push({ k, a: amp * (0.35 + rnd() * 0.65) * Math.sqrt(9 / k), p: rnd() * TAU, s: 1 });
      return contour(rq, H, 0, 0, 0, 72);
    };
    // live: the four frames stacked, cross-faded in turn by opacity alone (compositor-driven; no per-frame path redraw)
    const edge = (rq, cls) => (live ? [0, 1, 2, 3].map((f) => `<path class="${cls} trf" style="--k:${f}" d="${frame(f, rq)}"/>`).join('') : `<path class="${cls}" d="${frame(0, rq)}"/>`);
    return `<g class="trem tk-${esc(a.kind)}${live ? ' is-live' : ''}"${live ? ` style="--td:${(0.95 - 0.5 * a.level).toFixed(2)}s;${clockVar()}"` : ''}>${edge(q, 'htr')}${edge(q * 0.84, 'htr htr-2')}</g>`;
  }
  // waiting for you: three concentric organic ripples, each growing outwards and fading (still under reduced motion)
  const ripples = (n) => `<g class="rips">${[0, 1, 2].map((i) => `<g class="rip" style="--i:${i}">${ring(n, 1.6, 40 + i, 0.07, 'hrip')}</g>`).join('')}</g>`;
  function haloSvg(n, uid, live) {
    const v = n.vis;
    let g;
    const spin = !!n.parallel;
    // done — finished for sure, "hard baked": one crisp concentric ring (kept for reference: the map and its key draw
    // a finished step as its solid planet body alone, stepHalo)
    if (v === 'done') return `<g class="baked"><circle class="bk-ring" r="${r1(n.R + Math.max(2.6, n.R * 0.36))}"/></g>`;
    if (v === 'partial') g = cloud(n, uid, { f: 0.85, amp: 0.08, drift: 0, dens: 3.4, bands: 3, sweep: n.frac, spin }) + (n.upNext ? orbit(n) : '');
    else if (v === 'current') {
      // the focal point: a larger circle (coreR), the richest halo in the accent, alive, and a fine double orbit
      const big = Object.assign({}, n, { R: n.R * 1.18 });
      g = cloud(big, uid, { f: 1, amp: 0.13, drift: 0.3, dens: 2.3, bands: 3, live, strand: 1.4, even: 0.45, spin })
        + ring(n, 4.3, 90, 0.045, 'hnow') + ring(n, 4.65, 91, 0.06, 'hnow hnow-2');
    } else if (v === 'waiting') g = cloud(n, uid, { f: 0.62, amp: 0.1, drift: 0.2, dens: 2.3, bands: 2, strand: 1.3, spin }) + ripples(n);
    else if (v === 'next') g = orbit(n);
    else return '';
    // --t: the shared clock at the moment this markup is made (= inserted): every halo animation subtracts it from its
    // delay, so a redrawn halo (a state poll, a camera move) continues its cycle where the old one was, never restarts
    return `<g class="halo hv-${v}${live && v === 'current' ? ' is-live' : ''}" style="${clockVar()}">${g}</g>`;
  }
  /* A phase body — the header's planets and the map's steps are one drawing (app.js draws the header with it). It grows
   * with the pipeline, and every layer says what that phase added; each phase keeps the earlier layers:
   *   01 start         the nucleus      — the ground rules the project rests on
   *   02 your idea     a boundary ring  — the idea's scope: what is in, what is out
   *   03 architecture  four spokes      — the load-bearing structure inside that scope
   *   04 plan          a dotted orbit   — the work laid out as pieces around the core
   *   05 build         outward ticks    — increments added and tested
   *   06 finish        a double rim     — checked as a whole and sealed
   * Radii in PR (× the body). Coloured by its state: done ink · current accent with a soft halo · blocked (waiting for
   * you) warm with a ring · next grey with an orbit · later a small grey dot · missing / skipped a dashed outline. */
  const f2 = (v) => Math.round(v * 100) / 100;
  const PR = { ring: 1.5, sp0: 1.12, plan: 1.95, t0: 2.2, t1: 2.55, rim1: 2.8, rim2: 3.0 };
  const LV_OUT = [1, PR.ring, PR.ring, PR.plan, PR.t1, PR.rim2];   // how far each level's body reaches (× the body)
  const LAYER_MEANING = ['the ground rules', 'the scope', 'the structure', 'the pieces', 'tested increments', 'checked and sealed'];
  function planetSvg(kind, x, y, r, level = 0) {
    const C = (cls, rr) => `<circle class="${cls}" cx="${f2(x)}" cy="${f2(y)}" r="${f2(rr)}"/>`;
    const rays = (n, a0, a1, off, cls) => {
      let d = '';
      for (let i = 0; i < n; i++) {
        const t = ((i + off) / n) * Math.PI * 2;
        d += `M${f2(x + Math.cos(t) * a0)} ${f2(y + Math.sin(t) * a0)}L${f2(x + Math.cos(t) * a1)} ${f2(y + Math.sin(t) * a1)}`;
      }
      return `<path class="${cls}" d="${d}"/>`;
    };
    const k = r * (kind === 'later' || kind === 'skipped' ? 0.7 : kind === 'next' ? 0.82 : 1);   // layers scale with the body
    let orn = '';
    if (level >= 1) orn += C('pl-orn', k * PR.ring);                                            // 02 the scope
    if (level >= 2) orn += rays(4, k * PR.sp0, k * PR.ring, 0.125, 'pl-orn pl-orn-spoke');      // 03 the structure
    if (level >= 3) orn += C('pl-orn pl-orn-dots', k * PR.plan);                                // 04 the pieces
    if (level >= 4) orn += rays(8, k * PR.t0, k * PR.t1, 0, 'pl-orn pl-orn-tick');              // 05 tested increments
    if (level >= 5) orn += C('pl-orn pl-orn-fine', k * PR.rim1) + C('pl-orn pl-orn-fine', k * PR.rim2);   // 06 sealed
    let body;
    if (kind === 'done') body = C('pl pl-done', r);
    else if (kind === 'current') body = `<g class="nd-live" style="${clockVar()}">${C('pl-halo', r * 2.1)}</g>` + C('pl pl-now', r * 1.12);
    else if (kind === 'blocked') body = C('pl-ring', r + 3) + C('pl pl-wait', r * 1.05);
    else if (kind === 'next') body = C('pl-orbit', r + 3.2) + C('pl pl-next', r * 0.82);
    else if (kind === 'missing') body = C('pl pl-skip pl-missing', r * 0.85);
    else if (kind === 'skipped') body = C('pl pl-skip', r * 0.7);
    else body = C('pl pl-later', r * 0.7);
    return `<g class="pl-body pk-${kind}" data-adds="${LAYER_MEANING[Math.max(0, Math.min(5, level))]}">${body}${orn}</g>`;
  }
  // the map's states → the planet's kinds (partly done is a solid body: its growing halo says how far)
  const PK = { done: 'done', partial: 'done', current: 'current', waiting: 'blocked', next: 'next', future: 'later', skipped: 'skipped', missing: 'missing' };
  const ornLv = (n) => Math.max(0, Math.min(5, n.level || 0));
  // how far a step's body reaches (its ornaments, its ring or orbit): the names keep clear of it
  const ornOut = (n) => {
    const kind = PK[n.vis] || 'later', lv = ornLv(n), k = n.R * (kind === 'later' || kind === 'skipped' ? 0.7 : kind === 'next' ? 0.82 : 1);
    return Math.max(coreR(n.vis, n.R), lv ? k * LV_OUT[lv] : 0, kind === 'next' ? n.R + 3.2 : kind === 'blocked' ? n.R + 3 : 0);
  };
  // a step's body on the map: its planet; the halo (haloSvg) carries the map's own motion — done needs none (the
  // solid body says it), up next keeps its turning orbit
  const stepBody = (n, R = n.R) => planetSvg(PK[n.vis] || 'later', 0, 0, R, ornLv(n));
  const stepHalo = (n, uid, live) => (n.vis === 'done' ? '' : haloSvg(n, uid, live));
  const BLURS = () => { const s = []; for (let b = 1.5; b <= 8; b += 0.5) s.push(b); for (let b = 9; b <= 24; b++) s.push(b); return s; };

  /* The veil as a reusable drawing (the Document lens lays it under its own content, in its own SVG): organic white
   * dust from the halos' contour family — fully opaque under the given boxes (rounded, lightly softened), then
   * seeded puffs along every box's edge pushed outwards in three ever softer layers. Never a plain rectangle or a
   * radial gradient. Needs the map's blur filters (g-blur-*, g-v30) in the document, so only while a map exists. */
  function veilMarkup(rects, seedKey) {
    const seed = hash(seedKey);
    const rnd = rng(seed + 991);
    const puff = (x, y, r, i, o) => `<path d="${contour(r, harmonics(seed + i * 13, 0.16), x, y, 0, 12)}" fill-opacity="${o.toFixed(3)}"/>`;
    let core = '';
    rects.forEach((r) => { core += `<rect x="${r1(r.x)}" y="${r1(r.y)}" width="${r1(r.w)}" height="${r1(r.h)}" rx="18"/>`; });
    const pts = [];
    rects.forEach((r) => {
      const per = 2 * (r.w + r.h), k = Math.max(4, Math.round(per / 60));
      for (let i = 0; i < k; i++) {
        let t = (i + rnd() * 0.6) / k * per, x, y;
        if (t < r.w) { x = r.x + t; y = r.y; } else if ((t -= r.w) < r.h) { x = r.x + r.w; y = r.y + t; }
        else if ((t -= r.h) < r.w) { x = r.x + r.w - t; y = r.y + r.h; } else { t -= r.w; x = r.x; y = r.y + r.h - t; }
        const cx = r.x + r.w / 2, cy = r.y + r.h / 2, d = Math.hypot(x - cx, y - cy) || 1;
        pts.push({ x, y, ux: (x - cx) / d, uy: (y - cy) / d });
      }
    });
    let lay = '';
    [[0, 30, 0.95, 9], [20, 52, 0.6, 18], [46, 86, 0.3, 'v30']].forEach(([push, r0, o0, blur], li) => {
      let s = '';
      pts.forEach((q, i) => { s += puff(q.x + q.ux * push, q.y + q.uy * push, r0 * (0.8 + rnd() * 0.5), li * 997 + i, o0); });
      lay += `<g filter="url(#${typeof blur === 'string' ? 'g-' + blur : 'g-blur-' + blur})">${s}</g>`;
    });
    return `${lay}<g filter="url(#g-blur-4)">${core}</g>`;
  }

  // ───────── model + layout ─────────
  function buildGraph(d, layout, need, kd, sx = 1, scene = null) {
    const { CAT } = d;
    if (layout === 'linear') linScale(kd);
    const feature = d.feature || '[feature]';
    const sub = (g) => g.replace(/\{feature\}/g, feature);
    const nodes = [], edges = [], regions = [];
    const byId = new Map();
    const add = (n) => { if (byId.has(n.id)) n.id += '@' + (n.owner || nodes.length); nodes.push(n); byId.set(n.id, n); return n; };
    const fileCount = (prefix) => { let n = 0; d.files.forEach((f, p) => { if (p.startsWith(prefix)) n++; }); return n; };
    const folderExists = (p) => (d.folders ? d.folders.has(p) : false) || fileCount(p) > 0;
    const lastTime = (prefix, exact) => {
      let t = null;
      d.files.forEach((f, p) => { if ((exact ? p === prefix : p.startsWith(prefix)) && f.time && (!t || f.time > t)) t = f.time; });
      return t;
    };

    // which directories hold exact-file outputs of which stages (a folder is collapsed only if one stage owns it)
    const dirOwners = new Map();
    CAT.stages.forEach((s) => (s.outputs || []).forEach((o) => {
      const g = sub(o.glob);
      if (/[*?{]/.test(g) || hidden(g)) return;
      const dd = dirOf(g);
      if (!dirOwners.has(dd)) dirOwners.set(dd, new Set());
      dirOwners.get(dd).add(s.id);
    }));
    const shared = new Set(['', 'specs/', `specs/${feature}/`]);
    const loopStages = CAT.stages.filter((s) => s.per_slice);
    // the piece folders hang under the middle step of the loop that writes into them
    const writers = loopStages.filter((s) => (s.outputs || []).some((o) => o.glob.includes('{slice}')));
    const sliceHost = writers[Math.floor((writers.length - 1) / 2)] || null;
    const stripYour = (t) => String(t).replace(/^Materials you put in .*$/i, 'Your materials (documents, API docs, examples)');

    // the files / folders of one stage, in chain order (folders and their children first)
    function satellites(s, st) {
      const rule = s.done || s.slice_done || {};
      const ruleRes = [...(rule.all || []), ...(rule.any || [])].map((g) => globRe(g.replace(/\{feature\}/g, 'f').replace(/\{slice\}/g, 's')));
      const out = [];
      for (const ro of s.reads || []) {
        const inp = (s.inputs || []).find((x) => x.includes(ro));
        out.push({ path: ro, kind: 'folder', labels: [inp ? stripYour(inp) : 'Material you provide'], input: true });
      }
      const files = [];
      for (const o of s.outputs || []) {
        if (hidden(o.glob) || (s.per_slice && o.glob.includes('{slice}'))) continue;
        const g = sub(o.glob);
        const required = ruleRes.some((re) => re.test(o.glob.replace(/\{feature\}/g, 'f').replace(/\{slice\}/g, 's')));
        let path, kind;
        if (g.includes('**')) { path = g.slice(0, g.indexOf('**')); kind = 'folder'; }
        else if (/[*?[]/.test(g.split('/').pop())) { path = dirOf(g); kind = 'folder'; }
        else { path = g; kind = 'file'; }
        const item = { path, kind, labels: [o.label], required };
        if (kind === 'file') files.push(item); else out.push(item);
      }
      // three or more files in a folder only this stage writes → the folder
      const byDir = new Map();
      files.forEach((f) => { const dd = dirOf(f.path); if (!byDir.has(dd)) byDir.set(dd, []); byDir.get(dd).push(f); });
      const fileItems = [];
      byDir.forEach((list, dd) => {
        const owners = dirOwners.get(dd);
        if (list.length >= 3 && !shared.has(dd) && owners && owners.size === 1) fileItems.push({ path: dd, kind: 'folder', labels: list.map((x) => x.labels[0]), required: list.some((x) => x.required), collapsed: true });
        else fileItems.push(...list);
      });
      let items = [...fileItems.filter((x) => x.kind === 'folder'), ...out.filter((x) => !x.input), ...fileItems.filter((x) => x.kind === 'file')];
      // a report folder per helper that writes one (e.g. report-writer → reports/): its newest report, or the folder
      for (const a of s.agents || []) {
        const w = (CAT.agents[a] || {}).writes;
        if (!w) continue;
        const own = (d.stageFiles(s.id) || []).filter((f) => f.path.startsWith(w)).sort((x, y) => String(y.time).localeCompare(String(x.time)))[0];
        const who = (CAT.agents[a] || {}).title || a;
        items.push(own ? { path: own.path, kind: 'file', labels: [`${who}: plain-language report`], report: true }
          : { path: w, kind: 'folder', labels: [`${who}: a plain-language report goes here`], report: true });
      }
      // files the pipeline wrote that no pattern names (build-state attaches them to this stage): their folder
      const covered = (p) => items.some((x) => (x.kind === 'folder' ? p.startsWith(x.path) : p === x.path)) || (s.per_slice && /\/slices\//.test(p));
      const extra = new Map();
      (d.stageFiles(s.id) || []).forEach((f) => {
        if (covered(f.path) || hidden(f.path)) return;
        const dd = dirOf(f.path);
        const key = shared.has(dd) ? f.path : dd;
        if (!extra.has(key)) extra.set(key, { path: key, kind: key === f.path ? 'file' : 'folder', labels: ['More files from this step'], required: true });
      });
      items.push(...[...extra.values()].slice(0, 3));
      items = [...out.filter((x) => x.input), ...items];
      // existence; finished stages drop optional outputs that were never made
      items.forEach((x) => { x.exists = x.kind === 'folder' ? folderExists(x.path) : d.files.has(x.path); });
      if (PAST.has(st)) items = items.filter((x) => x.exists || x.required || x.input || x.report);
      // nesting: a folder that contains another item of the same stage becomes its parent
      const order = [];
      const parentOf = (y) => items.filter((z) => z !== y && z.kind === 'folder' && y.path.startsWith(z.path) && z.path !== y.path).sort((p, q) => q.path.length - p.path.length)[0];
      const place = (x, depth) => { x.depth = depth; order.push(x); items.filter((y) => !order.includes(y) && parentOf(y) === x).forEach((y) => place(y, depth + 1)); };
      items.filter((x) => !parentOf(x)).forEach((x) => { if (!order.includes(x)) place(x, 0); });
      return order;
    }

    // per-piece completion
    const sl = d.slices || [];
    const loopIds = loopStages.map((s) => s.id);
    const stageFrac = (s) => {
      if (!s.per_slice || !sl.length) return null;
      if (s.id === 'drift') { const rest = sl.slice(1); return rest.length ? rest.filter((x) => x.done || Object.values(x.steps || {}).some(Boolean)).length / rest.length : 1; }
      return sl.filter((x) => x.done || (x.steps && x.steps[s.id])).length / sl.length;
    };
    const work = loopIds.filter((id) => id !== 'drift');
    const pieceFrac = (x) => (x.done ? 1 : work.filter((id) => x.steps && x.steps[id]).length / Math.max(1, work.length));

    // a step's visual state (the halo shows it): waiting · current · partial · done · missing · skipped · next · future
    const visOf = (st, f) => (st === 'blocked' ? 'waiting' : st === 'current' ? 'current'
      : f != null && f > 0 && f < 1 ? 'partial' : f === 1 || st === 'done' ? 'done' : st === 'missing' ? 'missing'
        : st === 'skipped' || st === 'notneeded' ? 'skipped' : st === 'next' ? 'next' : 'future');
    // size follows the step's weight (what it makes, who works on it, what you decide there), within a narrow range
    const weight = (s) => (s.outputs || []).length + (s.agents || []).length + 1.5 * (s.gates || []).length + 0.5 * (s.steps || []).length;
    const radius = (s) => Math.max(7.5, Math.min(11.5, 5.6 + 1.5 * Math.sqrt(weight(s))));

    const font = FONT();
    const SF = `500 12px ${font}`, AF = `400 10.5px ${font}`;
    const st = CAT.stages.map((s) => {
      const status = d.status(s.id);
      const frac = stageFrac(s);
      const items = satellites(s, status);
      if (s === sliceHost && sl.length) {
        const sp = `specs/${feature}/slices/`;
        items.push({ path: sp, kind: 'folder', depth: 0, labels: ['One folder per piece: to-do list, research, test results, reviews, handoff'], exists: folderExists(sp), slicesRoot: true });
        sl.forEach((x, i) => {
          const p = `${sp}${x.id}/`;
          items.push({ path: p, kind: 'folder', depth: 1, label: `${x.id}/ ${x.title || ''}`.trim(), labels: [x.title ? `Piece ${i + 1}: ${x.title}` : `Piece ${x.id}`], exists: folderExists(p), piece: x.id, frac: pieceFrac(x), pieceIndex: i });
        });
      }
      return { s, status, frac, vis: visOf(status, frac), items, R: radius(s), lines: wrap(s.title, LABW, SF) };
    });

    // ── the steps along the owner's stroke, by arc length: phases are contiguous stretches with a little more
    //    space between them — the phases before the per-piece loop on the hill and the descent, the loop in the
    //    belly, the phases after it from the top of the belly into the curl (RANGE) ──
    const phases = CAT.phases.filter((ph) => CAT.stages.some((s) => s.phase === ph.id));
    const seq = phases.flatMap((ph) => st.filter((a) => a.s.phase === ph.id).map((a) => ({ a, ph })));
    const stageNode = new Map();
    // a step's node (shared by both layouts): its place, state, alert, decisions
    function makeStage(a, ph, i, x, y, s, extra) {
      const n = add(Object.assign({ id: 's:' + a.s.id, kind: 'stage', sid: a.s.id, stage: a.s, x, y, s, idx: i, R: a.R, status: a.status, frac: a.frac, vis: a.vis, upNext: a.status === 'next',
        alert: (d.alerts && d.alerts[a.s.id]) || null, parallel: d.running ? d.running(a.s.id) >= 2 : false, lines: a.lines, phase: ph, level: phases.indexOf(ph), items: a.items }, extra));
      stageNode.set(a.s.id, n);
      // your decisions: not a node of their own — a tiny mark on the circle (details in the step's panel)
      if ((a.s.gates || []).length) {
        const decided = (d.decisions(a.s.id) || []).some((x2) => x2.answered);
        const optional = a.s.gates.every((g2) => g2.optional);
        n.gate = a.status === 'blocked' ? 'waiting' : PAST.has(a.status) || a.vis === 'partial' ? (optional && !decided ? 'skipped' : 'done') : a.status === 'current' ? 'open' : 'future';
        n.gates = a.s.gates;
      }
      return n;
    }
    // only the two most urgent problems tremble at once; the others keep a still serrated edge
    const liveAlerts = (stages) => stages.filter((n) => n.alert).sort((p, q) => q.alert.score - p.alert.score)
      .forEach((n, i) => { n.alert = Object.assign({}, n.alert, { live: i < 2 }); });
    // the file trees: dots in a straight-lined tree beside (organic) or under (linear) the step, from n.tree
    const order = [];                    // tab / reading order
    let ext = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    const grow = (b) => { ext = { x0: Math.min(ext.x0, b.x0), y0: Math.min(ext.y0, b.y0), x1: Math.max(ext.x1, b.x1), y1: Math.max(ext.y1, b.y1) }; };
    function plantTrees(stages) {
      stages.forEach((n) => {
        order.push(n);
        const T = n.tree;
        if (!T) return;
        const parents = [];
        n.items.forEach((it, i) => {
          const depth = it.depth || 0;
          const kind = it.piece ? 'piece' : it.kind;
          const ax = T.sx + T.hx * (13 + depth * 13), ay = T.y0 + T.vy * AP * i;
          const id = (it.report ? 'r:' + n.sid + ':' : 'a:') + it.path;
          const m = add({ id, kind: it.kind, pk: kind, path: it.path, x: ax, y: ay, hx: T.hx, label: it.lab, labels: it.labels, exists: it.exists, owner: n.sid, input: !!it.input,
            report: !!it.report, depth, piece: it.piece || null, frac: it.frac, pieceIndex: it.pieceIndex, slicesRoot: !!it.slicesRoot,
            count: it.kind === 'folder' ? fileCount(it.path) : 0, time: lastTime(it.path, it.kind === 'file') });
          order.push(m);
          parents[depth] = m;
          const from = depth ? parents[depth - 1] : null;
          const sx = from ? from.x : T.sx, sy = from ? from.y + T.vy * 3.5 : T.sy;
          const lead = !from && T.lead ? `M${r1(n.x + T.hx * (coreR(n.vis, n.R) + 2))} ${r1(sy)} H${r1(sx)}` : `M${r1(sx)} ${r1(sy)}`;
          edges.push({ id: `e:${(from || n).id}>${m.id}`, a: (from || n).id, b: m.id, owner: n.sid, cls: `e-sat${m.exists ? ' is-real' : ' is-plan'}`,
            d: `${lead} V${r1(ay)} H${r1(ax - T.hx * 4.5)}` });
          if (it.slicesRoot) n.sliceFolder = m;
        });
        grow(T.box);
      });
    }
    const past = (n) => ['done', 'partial', 'skipped', 'missing'].includes(n.vis) || n.frac > 0;
    const reached = (n) => past(n) || n.vis === 'current' || n.vis === 'waiting';
    // the ways back, what each step reads and who reads what it makes, the neighbourhoods (shared by both layouts)
    function relate(stages) {
      stages.forEach((n) => { n.backs = []; });
      stages.forEach((a) => (a.stage.returns || []).forEach((r) => {
        const b = stageNode.get(r.to);
        if (!b || b === a) return;
        const w = { from: a, to: b, when: r.when };
        a.backs.push(w);
        if (!b.backs.includes(w)) b.backs.push(w);
      }));
      const makers = new Map();
      CAT.stages.forEach((s) => (s.outputs || []).forEach((o) => { if (!makers.has(o.glob)) makers.set(o.glob, []); makers.get(o.glob).push({ sid: s.id, label: o.label }); }));
      stages.forEach((n) => { n.ins = []; n.outs = []; n.reads = []; });
      stages.forEach((n) => (n.stage.uses || []).forEach((g) => (makers.get(g) || []).forEach(({ sid, label }) => {
        const p = stageNode.get(sid);
        if (!p || p === n) return;
        if (!n.reads.includes(label)) n.reads.push(label);
        if (!n.ins.includes(p)) n.ins.push(p);
        if (!p.outs.includes(n)) p.outs.push(n);
      })));
      // a file or folder: the steps that read it (its maker is its own step)
      const reads = (g, m) => {
        const gs = sub(g);
        if (m.kind === 'file') return gs === m.path || (/[*?]/.test(gs) && globRe(gs).test(m.path));
        if (gs.startsWith(m.path)) return true;
        const slices = `specs/${feature}/slices/`;
        return (m.piece || m.slicesRoot) && gs.startsWith(`${slices}{slice}/`);
      };
      nodes.filter((m) => m.kind !== 'stage' && !m.input).forEach((m) => {
        m.readers = stages.filter((n) => n.sid !== m.owner && (n.stage.uses || []).some((g) => reads(g, m)));
      });
      // neighbourhoods (hover / focus highlights these)
      const adj = new Map(nodes.map((n) => [n.id, new Set([n.id])]));
      const link = (p, q) => { if (adj.has(p) && adj.has(q)) { adj.get(p).add(q); adj.get(q).add(p); } };
      edges.forEach((e) => { if (!/^e:(seg|stroke|trail)/.test(e.id)) link(e.a, e.b); });
      stages.forEach((n, i) => { if (stages[i - 1]) link(n.id, stages[i - 1].id); });
      stages.forEach((n) => n.ins.forEach((p) => link(p.id, n.id)));
      stages.forEach((n) => n.backs.forEach((w) => link(w.from.id, w.to.id)));
      nodes.forEach((m) => (m.readers || []).forEach((n) => link(m.id, n.id)));
      // every step of the loop works in the piece folders
      const sf = sliceHost && stageNode.get(sliceHost.id) && stageNode.get(sliceHost.id).sliceFolder;
      if (sf) writers.forEach((s) => link('s:' + s.id, sf.id));
      return adj;
    }
    /* ── the linear layout: whole phases in rows, each row read left → right like a line of text, a straight
     * "carriage return" (rounded right angles) from the end of one row to the start of the next. Each step's name
     * sits above the line to the right of its circle (clear of its halo's rings), its phase's name above that; its
     * files hang below it to the right; the left of every circle is kept free above and below for its relation
     * ports (create → relSvg routes them in lanes between the rows). The per-piece loop is a rectangular bracket
     * over its steps, the iteration loop a rectangular return round the whole map back to its start. ── */
    function linear() {
      const LS = LS_MAX, PSM = PS_MAX, LH = 14, LP = LIN.lane;
      const PF = `600 10px ${font}`, EF = `500 10px ${font}`;
      const nd = Object.assign({ L: 0, R: 0 }, need || {});
      const laneN = (z) => (nd[z] != null ? nd[z] : 3);
      // rows: whole phases, at most `cap` steps in a row
      const count = (ph) => seq.filter((q) => q.ph === ph).length;
      const cap = Math.max(...phases.map(count), Math.ceil(seq.length / 3) + 2);
      const rowsPh = [];
      let cur = [], cnt = 0;
      phases.forEach((ph) => { const k = count(ph); if (cur.length && cnt + k > cap) { rowsPh.push(cur); cur = []; cnt = 0; } cur.push(ph); cnt += k; });
      if (cur.length) rowsPh.push(cur);
      const loopPh = phases.find((ph) => CAT.stages.some((s) => s.phase === ph.id && s.per_slice));
      // per step: how far its name sits from the circle (clear of its halo's rings), its name's and its tree's size
      // (and of its phase's body, planetSvg)
      const ringR = (a) => { const R = a.R, v = a.vis; return Math.max(ornOut({ vis: v, R, level: phases.findIndex((ph) => ph.id === a.s.phase) }), v === 'current' ? 4.6 * R : v === 'waiting' ? 3.1 * R : a.status === 'next' ? 2.85 * R : v === 'partial' ? 2.5 * R : v === 'done' ? 1.45 * R : coreR(v, R)); };
      const capW = (t) => measure(t.toUpperCase(), PF) + t.length * 1.6;
      const info = seq.map((q, i) => {
        const a = q.a;
        a.lines = wrap(a.s.title, 86, SF, 3);
        a.items.forEach((it) => { it.lab = shorten(it.label || baseName(it.path), ALW - (it.depth || 0) * 13, AF); it.lw = measure(it.lab, AF); });
        const lo = Math.max(a.R + 6, ringR(a) + 7);
        const lw = Math.max(...a.lines.map((l) => measure(l, SF)), 20), lh = a.lines.length * LH + 2;
        const first = !i || seq[i - 1].ph !== q.ph;
        let ph = null;
        if (first) {
          const index = CAT.phases.indexOf(q.ph), nw = measure(String(index + 1).padStart(2, '0'), `500 10px ${font}`) + 9, words = q.ph.title.split(' ');
          let lines = [q.ph.title];
          if ((nw + capW(q.ph.title)) * PSM > 250 && words.length > 2) {
            let cut = 1, bestD = Infinity;
            for (let k = 1; k < words.length; k++) { const dd = Math.abs(capW(words.slice(0, k).join(' ')) - capW(words.slice(k).join(' '))); if (dd < bestD) { bestD = dd; cut = k; } }
            lines = [words.slice(0, cut).join(' '), words.slice(cut).join(' ')];
          }
          ph = { index, numW: nw, lines, w: nw + Math.max(...lines.map(capW)), h: lines.length * 13 - 1 };
        }
        const treeW = a.items.length ? Math.max(...a.items.map((it) => 13 + (it.depth || 0) * 13 + 8 + it.lw)) : 0;
        const ty0 = Math.max(a.R + 13, ringR(a) + 10);
        const id = 's:' + a.s.id, nUp = nd.up ? (nd.up[id] || 0) + (a.s.per_slice ? 1 : 0) : 4, nDn = nd.dn ? nd.dn[id] || 0 : 2;
        // how far its ports reach left of its centre, above and below
        const fanUp = nUp ? Math.max(0, (nUp - 1) * LIN.sp - Math.round(a.R * 0.45)) + 10 : 0, fanDn = nDn ? 12 + (nDn - 1) * LIN.sp + 8 : 0;
        return { q, a, lo, lw, lh, ph, first, treeW, ty0, fanUp, fanDn, treeD: a.items.length ? ty0 + (a.items.length - 1) * AP + 8 : 0, labR: lo + lw * LS * 1.06 };
      });
      // x: each gap leaves room for the name (at its largest, semibold when lit) and the next step's fan of up-ports;
      // a little more between phases
      const rows = [];
      let i0 = 0;
      rowsPh.forEach((phs) => {
        const ix = [];
        for (; i0 < seq.length && phs.includes(seq[i0].ph); i0++) ix.push(i0);
        let x = 0;
        ix.forEach((i, k) => {
          if (k) {
            const p = info[ix[k - 1]], c = info[i], solo = p.ph ? p.lo + p.ph.w * PSM : 0;
            x += Math.max(LIN.minGap, p.labR + 12 + c.fanUp, solo + 16 + c.fanUp, p.treeW + 10 + c.fanDn) + (c.first ? LIN.phGap : 0);
          }
          info[i].x = x;
        });
        rows.push({ ix, phs, loop: !!loopPh && phs.includes(loopPh) });
      });
      // y: above each row its names and phase names (and the loop's bracket), below it the lanes, the deepest file
      // tree, then the return to the next row
      rows.forEach((rw) => {
        rw.lh = Math.max(...rw.ix.map((i) => info[i].lh));
        const phH = Math.max(0, ...rw.ix.map((i) => (info[i].ph ? info[i].ph.h : 0)));
        rw.az = 6 + rw.lh * LS + (phH ? 5 + phH * PSM : 0);
        rw.bk = rw.loop ? rw.az + 9 : 0;
        rw.aze = rw.loop ? rw.bk + 12 : rw.az;
        rw.treeD = Math.max(0, ...rw.ix.map((i) => info[i].treeD));
      });
      let yy = 0;
      rows.forEach((rw, r) => {
        rw.y = yy;
        const n = laneN('g' + r);
        rw.lane0 = yy + LIN.lane0;
        rw.low = Math.max(n ? rw.lane0 + (n - 1) * LP + LIN.clr : yy + LIN.lane0, yy + rw.treeD + 12);
        if (rows[r + 1]) yy = rw.low + 8 + rows[r + 1].aze;
      });
      // x of the returns: out past the row's last name and file tree (and clear of the next row's port fans), back in
      // left of every row's first fan
      const fanOf = (i) => Math.max(info[i].fanUp, info[i].fanDn, 12);
      const X0 = -(Math.max(...rows.map((rw) => fanOf(rw.ix[0]))) + 4 + LIN.clr);
      rows.forEach((rw, r) => {
        const li = info[rw.ix[rw.ix.length - 1]];
        let X1 = li.x + Math.max(li.labR + 14, li.treeW + 14, 60);
        const nx = rows[r + 1];
        if (nx) for (let k = 0; k < 4; k++) nx.ix.forEach((i) => { const qx = info[i].x; if (X1 > qx - fanOf(i) - 4 - LIN.clr && X1 < qx + 12 + LIN.clr) X1 = qx + 12 + LIN.clr; });
        rw.X1 = X1; rw.X0 = X0;
      });
      const pts = [[-40, rows[0].y]];
      rows.forEach((rw, r) => {
        const nx = rows[r + 1];
        if (!nx) { pts.push([info[rw.ix[rw.ix.length - 1]].x + 40, rw.y]); return; }
        pts.push([rw.X1, rw.y], [rw.X1, rw.low], [nx.X0, rw.low], [nx.X0, nx.y]);
      });
      const K = polyStroke(pts, LIN.rad);
      const rowOf = (i) => rows.findIndex((rw) => rw.ix.includes(i));
      const stages = seq.map(({ a, ph }, i) => {
        const r = rowOf(i), y = rows[r].y;
        return makeStage(a, ph, i, info[i].x, y, K.proj(info[i].x, y), { row: r, part: ph === loopPh ? 'loop' : 'line' });
      });
      liveAlerts(stages);
      // names, phase names, file trees
      const hard = [];
      stages.forEach((n, i) => {
        const f = info[i], lx = n.x + f.lo, by = n.y - 6;
        n.lab = { x0: lx, y0: by - f.lh * LS, x1: lx + f.lw * LS * 1.1, y1: by, tx: lx, ty: by - f.lh, anchor: 'start', ox: lx, oy: by };
        hard.push(n.lab);
        if (n.items.length) {
          const y0 = n.y + f.ty0;
          n.tree = { hx: 1, vy: 1, sx: n.x, sy: n.y + coreR(n.vis, n.R) + 2, y0, lead: 0, box: { x0: n.x - 3, x1: n.x + f.treeW, y0: y0 - 8, y1: n.y + f.treeD } };
        }
        n.box = { x0: n.x - n.R * 3.6, y0: Math.min(n.y - n.R * 3.6, n.lab.y0), x1: Math.max(n.x + n.R * 3.6, n.lab.x1), y1: n.y + n.R * 3.6 };
        if (f.ph) {
          const ph = f.ph, py = n.y - 6 - rows[n.row].lh * LS - 5;
          const box = { x0: lx, y0: py - ph.h * PSM, x1: lx + ph.w * PSM, y1: py, tx: lx, ty: py - ph.h, anchor: 'start', ox: lx, oy: py };
          hard.push(box);
          regions.push({ ph: n.phase, index: ph.index, lines: ph.lines, numW: ph.numW, lx, ly: box.ty + 9.5, ox: lx, oy: py, anchor: 'start', box });
        }
      });
      plantTrees(stages);
      // the flow: light grey ahead, ink where the project has been
      let front = -1;
      stages.forEach((n, i) => { if (reached(n)) front = i; });
      const last = stages[stages.length - 1];
      const sEnd = front < 0 ? 0 : front === stages.length - 1 && past(last) ? K.L : stages[front].s;
      edges.push({ id: 'e:stroke', a: '', b: '', cls: 'e-flow e-stroke', d: K.d(0, K.L) });
      if (sEnd > 0) edges.push({ id: 'e:trail', a: '', b: '', cls: 'e-flow e-stroke is-trail', d: K.d(0, sEnd) });
      stages.forEach((n, i) => {
        const s0 = i ? stages[i - 1].s : 0, s1 = stages[i + 1] ? stages[i + 1].s : K.L;
        edges.push({ id: `e:seg:${n.id}`, a: n.id, b: n.id, cls: 'e-seg', d: K.d(s0, s1) });
      });
      const noteW = (t) => measure(t, EF) + t.length * 0.3;
      // per piece: a rectangular bracket over the loop's steps (last → first), its note right of its corner
      const loopNodes = stages.filter((n) => n.stage.per_slice);
      if (loopNodes.length > 1) {
        const a = loopNodes[0], b = loopNodes[loopNodes.length - 1], rw = rows[a.row];
        a.upRes = 1; b.upRes = 1;      // the bracket takes their first up-port
        const yb = rw.y - rw.bk, xa = a.x + portUp(a, 0), xb = b.x + portUp(b, 0);
        const piecesDone = sl.filter((x) => x.done).length;
        const text = sl.length ? `↻ every piece · ${piecesDone} of ${sl.length} done` : '↻ every piece';
        const lx = xb + 12, box = { x0: lx, y0: yb - 6 * PSM, x1: lx + noteW(text) * PSM, y1: yb + 6 * PSM };
        hard.push(box); grow(box);
        edges.push({ id: `e:loop:${a.id}`, a: a.id, b: b.id, cls: `e-loop e-pieces e-bracket${piecesDone ? ' is-trail' : ''}`, arrow: true,
          d: roundPath([[xb, b.y - coreR(b.vis, b.R) - 3], [xb, yb], [xa, yb], [xa, a.y - coreR(a.vis, a.R) - 4]], LIN.crad),
          label: text, lx, ly: yb + 3.5, anchor: 'start', ox: lx, oy: yb, always: true, tip: (a.phase || {}).loop || 'Repeats for every piece' });
      }
      // the margins' corridors (relations that cross a whole row may run round its end) and the iteration loop
      const rl = rows[rows.length - 1];
      const colL = (j) => X0 - LIN.clr - 2 - j * LP;
      let xr = Math.max(...rows.map((rw) => rw.X1), ...hard.map((b) => b.x1));
      const colR = (j) => xr + LIN.clr + 2 + j * LP;
      const Xit = nd.L ? colL(nd.L - 1) - LIN.clr : X0 - LIN.clr;
      const yit = rl.low, itText = '↺ then the next change';
      const ilx = Xit + 26, ibox = { x0: ilx, y0: yit + 4, x1: ilx + noteW(itText) * PSM, y1: yit + 4 + 12 * PSM };
      hard.push(ibox);
      edges.push({ id: 'e:iter-label', a: last.id, b: last.id, cls: 'e-loop e-iter', arrow: true,
        d: roundPath([[last.x + 40, last.y], [rl.X1, last.y], [rl.X1, yit], [Xit, yit], [Xit, rows[0].y], [-44, rows[0].y]], LIN.rad),
        label: itText, lx: ilx, ly: yit + 13, anchor: 'start', ox: ilx, oy: yit + 4, always: true });
      // where a relation may cross a row (between its names and fans), per row: the blocked spans
      rows.forEach((rw) => {
        rw.blocked = rw.ix.map((i) => [stages[i].x - fanOf(i) - 8, stages[i].x + 16]);
        hard.forEach((b) => { if (b.y1 > rw.y - rw.aze - 14 && b.y0 < rw.y + 12) rw.blocked.push([b.x0 - 10, b.x1 + 10]); });
      });
      const viaMemo = new Map();
      function vias(ra, rb) {
        const key = ra + ':' + rb;
        if (viaMemo.has(key)) return viaMemo.get(key);
        const bl = [];
        for (let r = ra; r <= rb; r++) bl.push(...rows[r].blocked);
        for (let r = ra; r < rb; r++) bl.push([rows[r].X1 - LIN.clr - 4, rows[r].X1 + LIN.clr + 4]);
        const out = [];
        const xmax = Math.min(...rows.slice(ra + 1, rb).map((rw) => rw.X1)) - 34;
        let start = null;
        for (let x = 0; x <= xmax + 4; x += 2) {
          const ok = x <= xmax && !bl.some(([p, q]) => x > p && x < q);
          if (ok && start == null) start = x;
          if (!ok && start != null) {
            const w = x - 2 - start;
            if (w >= 12) { const k = Math.max(1, Math.floor((w - 12) / LP) + 1); for (let j = 0; j < k; j++) out.push(start + (w - (k - 1) * LP) / 2 + j * LP); }
            start = null;
          }
        }
        viaMemo.set(key, out);
        return out;
      }
      // bounds: everything but the file trees (which only widen how far the map may be panned)
      let fit = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      const fgrow = (b) => { fit = { x0: Math.min(fit.x0, b.x0), y0: Math.min(fit.y0, b.y0), x1: Math.max(fit.x1, b.x1), y1: Math.max(fit.y1, b.y1) }; };
      hard.forEach(fgrow);
      stages.forEach((n) => { const r = n.R * 2.4; fgrow({ x0: n.x - r, y0: n.y - r, x1: n.x + r, y1: n.y + r }); });
      const zt = laneN('t');
      const laneY = (z, j) => (z === 't' ? rows[0].y - rows[0].aze - 10 - (zt - 1 - j) * LP : rows[+z.slice(1)].lane0 + j * LP);
      fgrow({ x0: Xit - 6, x1: nd.R ? colR(nd.R - 1) + 8 : xr, y0: zt ? laneY('t', 0) - 8 : rows[0].y - rows[0].aze - 4, y1: ibox.y1 });
      const M = 22, MY = 8;
      const bounds = { x: fit.x0 - M, y: fit.y0 - MY, w: fit.x1 - fit.x0 + 2 * M, h: fit.y1 - fit.y0 + 2 * MY };
      grow(fit);
      const extent = { x: ext.x0 - M, y: ext.y0 - M, w: ext.x1 - ext.x0 + 2 * M, h: ext.y1 - ext.y0 + 2 * M };
      const adj = relate(stages);
      return { layout: 'linear', kd: LIN.kd, nodes: order, edges, regions, adj, byId, stageNode, bounds, extent, K, stages, labs: hard, tlabs: [], strokePts: K.samples(6), trailEnd: sEnd,
        centre: { x: (fit.x0 + fit.x1) / 2, y: (fit.y0 + fit.y1) / 2 }, routes: new Map(),
        lin: { rows, need: nd, zones: (z) => (z === 't' ? zt : laneN(z)), laneY, colL, colR, vias } };
    }
    if (layout === 'linear') return linear();
    const HG = window.ItineraryHelix;
    const K = scene ? scene.K : HG ? HG.track(sx) : stroke(sx);
    const isLoopPh = (ph) => CAT.stages.some((s) => s.phase === ph.id && s.per_slice);
    const li = phases.findIndex(isLoopPh);
    const part = (q) => (li < 0 ? 'pre' : phases.indexOf(q.ph) < li ? 'pre' : phases.indexOf(q.ph) === li ? 'loop' : 'post');
    const groups = { pre: [], loop: [], post: [] };
    seq.forEach((q, i) => groups[part(q)].push(i));
    const RG = Object.assign({}, RANGE);
    if (!groups.loop.length) { groups.pre.push(...groups.post); groups.post = []; RG.pre = [RANGE.pre[0], RANGE.post[1]]; }
    const uOf = new Array(seq.length);
    Object.keys(groups).forEach((g) => {
      const ix = groups[g];
      if (!ix.length) return;
      let u = 0;
      const w = ix.map((i, k) => { if (k) u += 1 + (seq[i].ph !== seq[ix[k - 1]].ph ? PGAP : 0); return u; });
      const [a, b] = RG[g];
      ix.forEach((i, k) => { uOf[i] = ix.length === 1 ? (a + b) / 2 : a + (b - a) * (w[k] / u); });
    });
    // A closed clockwise oval: phases stay contiguous, with air between them.
    // The helix shares this sequence; only its projection changes.
    let progress = 0;
    const weights = seq.map((q, i) => { if (i) progress += 1 + (q.ph !== seq[i - 1].ph ? PGAP : 0); return progress; });
    const pos = HG ? weights.map((w) => 0.025 + 0.91 * w / Math.max(1, progress)) : uOf;
    const sOf = (v) => K.fromBase(v);   // a share of the unstretched stroke: the step keeps its height when stretched
    const LH = 14;                       // step label line height
    const stages = seq.map(({ a, ph }, i) => {
      const s = sOf(pos[i]);
      const g = K.at(s);
      const n = makeStage(a, ph, i, g.x, g.y, s, { th: g.th, part: part(seq[i]), out: K.right(s).map((v) => -v), rgt: K.right(s), depth: g.depth || 0 });
      if (scene) n.R *= g.scale;
      return n;
    });
    liveAlerts(stages);

    /* ── names and file trees: each beside its circle, never on the stroke. The relation stubs lift off on the stroke's
     * exterior side (right of travel), so the names prefer the other side: above the hill (its outer side), above
     * the descent, inside the belly loop, outside the curl. A small collision pass: for every step, candidate places
     * around that normal (turned a little, a little further out, and — dearer — across the stroke, beyond the
     * stub band) are scored against the stroke, the stub band, the circles and the living
     * halos, the names placed so far and (lightly) the file trees; the cheapest wins. Boxes are measured as drawn
     * at the fitted view (names grow up to LS_MAX when zoomed out). ── */
    const PF = `600 10px ${font}`, EF = `500 10px ${font}`;
    const nameScale = scene ? 2.4 : LS_MAX, phaseScale = scene ? 2.2 : PS_MAX;
    const strokePts = K.samples(5);
    const SB = strokePts.reduce((o, p) => ({ x0: Math.min(o.x0, p.x), y0: Math.min(o.y0, p.y), x1: Math.max(o.x1, p.x), y1: Math.max(o.y1, p.y) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
    // obstacles: points with a weight (the stroke 22 · the stub band 9)
    const obst = strokePts.map((p) => ({ x: p.x, y: p.y, w: 22 }));
    for (let s0 = 0; s0 <= K.L; s0 += 9) [12, LANE[0] + 2, LANE[1] + 2, LANE[2] + 1].forEach((dd) => { const q = K.off(s0, dd); obst.push({ x: q.x, y: q.y, w: 9 }); });
    const circles = stages.map((n) => ({ id: n.id, x: n.x, y: n.y, r: ornOut(n) + 3, h: ['current', 'waiting'].includes(n.vis) ? n.R * reach(n) * 1.05 : ['partial', 'next'].includes(n.vis) ? n.R * reach(n) * 0.8 : 0 }));
    const hard = [], soft = [];
    const inter = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    function cost(b, self, wSoft = 0.02) {
      let c = 0;
      for (const p of obst) if (p.x > b.x0 - 3 && p.x < b.x1 + 3 && p.y > b.y0 - 3 && p.y < b.y1 + 3) c += p.w;
      for (const q of circles) {
        if (q.id === self) continue;
        const dx = Math.max(b.x0 - q.x, 0, q.x - b.x1), dy = Math.max(b.y0 - q.y, 0, q.y - b.y1), dq = Math.hypot(dx, dy);
        if (dq < q.r + 2) c += 100000;
        else if (dq < q.h) c += 30;           // another step's living halo
      }
      hard.forEach((h) => { const area = inter(b, h); if (area > 0) c += 100000 + area; });
      soft.forEach((h) => { c += inter(b, h) * wSoft; });
      // the map is wider than tall and fitted by its height: a name that reaches past the stroke's top or bottom
      // makes the whole map smaller (sideways it costs less)
      c += Math.max(0, SB.y0 - 6 - b.y0) * 0.45 + Math.max(0, b.y1 - SB.y1 - 6) * 0.45 + Math.max(0, SB.x0 - 40 - b.x0) * 0.03 + Math.max(0, b.x1 - SB.x1 - 40) * 0.03;
      return c;
    }
    // a box leaning away from (ax, ay) in direction u, clear of the circle's vertical axis cx (a stem runs there),
    // scaled by sc about the attach point (as the name grows when zoomed out)
    function lean(ax, ay, ux, uy, w, h, sc, cx) {
      const anchor = !ux && !uy ? 'middle' : ux >= 0 ? 'start' : 'end';
      let x0 = anchor === 'start' ? ax : anchor === 'middle' ? ax - w / 2 : ax - w;
      if (cx != null) x0 = anchor === 'start' ? Math.max(x0, cx + 6) : Math.min(x0, cx - 6 - w);
      const y0 = uy > 0.4 ? ay : uy < -0.4 ? ay - h : ay - h / 2;
      const S = (v, o) => o + (v - o) * sc;
      return { x0: S(x0, ax), y0: S(y0, ay), x1: S(x0 + w, ax), y1: S(y0 + h, ay), tx: anchor === 'start' ? x0 : anchor === 'middle' ? x0 + w / 2 : x0 + w, ty: y0, anchor, ox: ax, oy: ay };
    }
    const rot = (v, a) => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];
    const DEG = Math.PI / 180;
    // a step's file tree: a straight stem from the circle (down or up, from its bottom/top or its outer side), the
    // dots reaching out on the name's side, beyond the name
    function treeOf(n, lab, vy, side, lead = 0) {
      const items = n.items;
      if (!items.length) return null;
      const hx = lab.anchor === 'start' ? 1 : -1;
      const sx = side ? n.x + hx * (n.R + 4 + lead) : n.x;
      const sy = side ? n.y : n.y + vy * (n.R + 4);
      const w = Math.max(...items.map((it) => 13 + (it.depth || 0) * 13 + 8 + it.lw));
      const tx0 = hx > 0 ? sx - 3 : sx - w, tx1 = hx > 0 ? sx + w : sx + 3;
      let y0 = n.y + vy * (n.R + 13);
      if (lab.x1 > tx0 && lab.x0 < tx1) y0 = vy > 0 ? Math.max(y0, lab.y1 + 10) : Math.min(y0, lab.y0 - 10);
      const yl = y0 + vy * AP * (items.length - 1);
      return { hx, vy, sx, sy, y0, lead, box: { x0: tx0, x1: tx1, y0: Math.min(y0, yl) - 8, y1: Math.max(y0, yl) + 8 } };
    }
    stages.forEach((n) => {
      n.items.forEach((it) => { it.lab = shorten(it.label || baseName(it.path), ALW - (it.depth || 0) * 13, AF); it.lw = measure(it.lab, AF); });
      const w = Math.max(...n.lines.map((l) => measure(l, SF)), 20), h = n.lines.length * LH + 2;
      const cr = coreR(n.vis, n.R);
      let best = null;
      // in the belly the names go outside the loop, beyond the stub band (inside, the loop is too narrow); elsewhere
      // on the side away from the stub band
      const outer = n.part === 'loop';
      [[1, outer ? 12 : 0, [0, 12, 26, 55, 95]], [-1, outer ? 0 : 10, [LANE[2] - cr, LANE[2] + 12 - cr, 80, 125]]].forEach(([sgn, sideCost, fars]) => [0, 25, -25, 50, -50, 75, -75].forEach((ang) => fars.forEach((far, fi) => {
        const uu = rot([n.out[0] * sgn, n.out[1] * sgn], ang * DEG);
        const dd = Math.max(cr, ornOut(n) - 3) + 7 + far;   // clear of its phase's body (planetSvg: ornaments, ring, orbit)
        if (sgn < 0) far = fi * 12;
        const lab = lean(n.x + uu[0] * dd, n.y + uu[1] * dd, uu[0], uu[1], w, h, nameScale, n.x);
        let c = sideCost + Math.abs(ang) / 25 * 1.6 + far / 12 * 1.4 + cost(lab, n.id);
        let tree = null;
        if (n.items.length) {
          const opts = [];
          const cy = (lab.y0 + lab.y1) / 2;
          const vys = cy > n.y + 6 ? [1] : cy < n.y - 6 ? [-1] : [n.out[1] >= 0 ? 1 : -1, n.out[1] >= 0 ? -1 : 1];
          // a name beyond the stub band: its tree may hang there too, joined to the circle by a short level lead
          const leads = sgn < 0 ? [0, LANE[2] - n.R] : [0];
          vys.forEach((vy, k) => [false, true].forEach((side) => leads.forEach((ld) => {
            if (ld && !side) return;
            const t = treeOf(n, lab, vy, side, ld); t.c = cost(t.box, n.id, 0.05) * 0.3 + k * 2 + (side ? 1 : 0); opts.push(t);
          })));
          tree = opts.sort((p, q) => p.c - q.c)[0];
          c += tree.c;
        }
        if (!best || c < best.c) best = { c, lab, tree };
      })));
      n.lab = best.lab; n.tree = best.tree;
      hard.push(best.lab);
      if (best.tree) soft.push(best.tree.box);
    });

    // the file trees: dots in a straight-lined tree beside the name (they show when zoomed in or pointed at)
    plantTrees(stages);

    // phases: a small name in spaced capitals beside its own stretch of the stroke — on the exterior side, beyond the
    // stub band, when it fits there (the names of the steps take the other side); it must sit nearer its own steps
    // than any other phase's, so it never reads as the name of its neighbour
    stages.filter((n, i) => !i || stages[i - 1].phase !== n.phase).forEach((f) => {
      const ph = f.phase, index = CAT.phases.indexOf(ph);
      const own = stages.filter((m) => m.phase === ph), lastS = own[own.length - 1].s;
      // one line, or (a little dearer) two, split at the word nearest the middle — a long name fits more places
      const numW = measure(String(index + 1).padStart(2, '0'), `500 10px ${font}`) + 9;
      const capW = (t) => measure(t.toUpperCase(), PF) + t.length * 1.6;
      const words = ph.title.split(' ');
      let cut = 1, bestD = Infinity;
      for (let k = 1; k < words.length; k++) { const dd = Math.abs(capW(words.slice(0, k).join(' ')) - capW(words.slice(k).join(' '))); if (dd < bestD) { bestD = dd; cut = k; } }
      const forms = [[ph.title]].concat(words.length > 2 ? [[words.slice(0, cut).join(' '), words.slice(cut).join(' ')]] : []);
      const near = (b, list) => Math.min(...list.map((m) => Math.hypot((b.x0 + b.x1) / 2 - m.x, (b.y0 + b.y1) / 2 - m.y)));
      const foreign = stages.filter((m) => m.phase !== ph);
      let best = null;
      [f.s - 30, (f.s + lastS) / 2, ...own.map((m) => m.s), lastS + 30].forEach((sA, ai) => {
        const back = K.at(sA), o = K.right(sA);
        const inn = f.part === 'loop';   // the loop's name sits inside the belly (its steps' names are outside)
        forms.forEach((lines, fi) => {
          const w = numW + Math.max(...lines.map(capW)), h = lines.length * 13 - 1;
          [[1, inn ? 6 : 0, [LANE[2] + 10, LANE[2] + 24, LANE[2] + 41, LANE[2] + 63]], [-1, inn ? 0 : 5, [30, 46, 64, 86]]].forEach(([sgn, sc0, dds]) => [0, 30, -30, 60, -60].forEach((ang) => dds.forEach((dd, di) => {
            const uu = rot([o[0] * sgn, o[1] * sgn], ang * DEG);
            const b = lean(back.x + uu[0] * dd, back.y + uu[1] * dd, uu[0], uu[1], w, h, phaseScale);
            const dOwn = near(b, own), dFor = near(b, foreign);
            // two phase names never stack: each keeps a clear field round it from the others
            const fat = { x0: b.x0 - 22, y0: b.y0 - 18, x1: b.x1 + 22, y1: b.y1 + 18 };
            const crowd = regions.reduce((t, r) => t + inter(fat, r.box), 0) * 0.25;
            const c = sc0 + fi * 2.5 + Math.min(ai, 1) * 0.8 + Math.abs(ang) / 30 + di * 1.0 + cost(b, null) + crowd + dOwn / 40 + (dFor < dOwn * 1.15 ? 14 : 0);
            if (!best || c < best.c) best = { c, b, lines };
          })));
        });
      });
      hard.push(best.b);
      regions.push({ ph, index, lines: best.lines, numW, lx: best.b.tx, ly: best.b.ty + 9.5, ox: best.b.ox, oy: best.b.oy, anchor: best.b.anchor, box: best.b });
    });
    // a quiet label near a point (the loops' notes), placed by the same rule
    function note(x, y, text, dirs, extra = 0, grid = 0, lines = [text]) {
      const w = Math.max(...lines.map((t) => measure(t, EF) + t.length * 0.3)), h = 12 * lines.length;
      let best = null;
      const offs = [[0, 0]];
      for (let gx = -grid; gx <= grid; gx += 20) for (let gy = -grid; gy <= grid; gy += 16) if (gx || gy) offs.push([gx, gy]);
      offs.forEach(([gx, gy]) => dirs.forEach(([ux, uy], k) => [0, 10, 22].forEach((dd) => {
        const b = lean(x + gx + ux * dd, y + gy + uy * dd, ux, uy, w, h, phaseScale);
        const c = k * 1.5 + dd / 10 + Math.hypot(gx, gy) / 25 + cost(b, null) + extra;
        if (!best || c < best.c) best = { c, b };
      })));
      hard.push(best.b);
      return best.b;
    }

    // ── the flow: the stroke itself — light grey ahead, ink where the project has been ──
    let front = -1;
    stages.forEach((n, i) => { if (reached(n)) front = i; });
    const last = stages[stages.length - 1];
    const sEnd = front < 0 ? 0 : front === stages.length - 1 && past(last) ? K.L : stages[front].s;
    const addFlow = (id, cls, end) => {
      if (!scene) { edges.push({ id, a: '', b: '', cls, d: K.d(0, end) }); return; }
      for (let s = 0, i = 0; s < end; s += 60, i++) {
        const e = Math.min(end, s + 60), depth = K.at((s + e) / 2).depth;
        edges.push({ id: `${id}:${i}`, a: '', b: '', cls, opacity: 0.72 + depth * 0.28, d: K.d(s, e) });
      }
    };
    addFlow('e:stroke', 'e-flow e-stroke', K.L);
    if (sEnd > 0) addFlow('e:trail', 'e-flow e-stroke is-trail', sEnd);
    // each step's own stretch of the line (from the step before to the step after), drawn while it is pointed at
    stages.forEach((n, i) => {
      const s0 = i ? stages[i - 1].s : 0, s1 = stages[i + 1] ? stages[i + 1].s : K.L;
      edges.push({ id: `e:seg:${n.id}`, a: n.id, b: n.id, cls: 'e-seg', d: K.d(s0, s1) });
    });

    // ── loops: no curves of their own — the belly and the curl of the stroke are the loops ──
    // per piece: the belly of the stroke is the loop (no line of its own) — its note sits inside it, with its count
    const loopNodes = stages.filter((n) => n.stage.per_slice);
    if (loopNodes.length > 1) {
      const a = loopNodes[0], b = loopNodes[loopNodes.length - 1];
      const piecesDone = sl.filter((x) => x.done).length;
      const ph = a.phase || {};
      let cx = 0, cy = 0, k = 0;
      for (let s0 = a.s - 60; s0 <= b.s + 60; s0 += 10) { const p = K.at(s0); cx += p.x; cy += p.y; k++; }
      cx /= k; cy /= k;
      const text = sl.length ? `↻ every piece · ${piecesDone} of ${sl.length} done` : '↻ every piece';
      // An attached inner ring makes the piece loop visible without hovering.
      const mid = K.at((a.s + b.s) / 2);
      if (!scene && HG) { cx = mid.x + (720 * sx - mid.x) * 0.40; cy = mid.y + (370 - mid.y) * 0.40; }
      const labelLines = sl.length ? ['↻ every piece', `${piecesDone} of ${sl.length} done`] : [text];
      const lb = note(cx, cy, text, [[0, 0]], 0, 180, labelLines);
      const ringPath = !scene && HG ? HG.path(Array.from({ length: 81 }, (_, i) => ({ x: cx + 160 * sx * Math.cos(i / 80 * TAU), y: cy + 80 * Math.sin(i / 80 * TAU) })), true) : null;
      edges.push({ id: `e:loop:${a.id}`, a: a.id, b: b.id, cls: 'e-loop e-pieces', d: ringPath, arrow: !!ringPath, label: text, labelLines, labelBox: lb, lx: lb.tx, ly: lb.ty + 9, anchor: lb.anchor, ox: lb.ox, oy: lb.oy, always: true, tip: ph.loop || 'Repeats for every piece' });
      if (ringPath) {
        const dx = mid.x - cx, dy = mid.y - cy, q = 1 / Math.sqrt((dx / (160 * sx)) ** 2 + (dy / 80) ** 2);
        edges.push({ id: 'e:piece-attach', a: a.id, b: b.id, cls: 'e-loop e-pieces', d: `M${r1(mid.x)} ${r1(mid.y)} L${r1(cx + dx * q)} ${r1(cy + dy * q)}` });
      }
      grow(lb);
    }
    // the iteration loop: the curl at the end of the stroke, with its note; the ways back appear while you point
    const curl = K.at(K.L), curl2 = K.at(K.L - 60);
    const cxl = (curl.x + curl2.x) / 2, cyl = (curl.y + curl2.y) / 2;
    const nb = note(cxl, cyl, '↺ then the next change', [[1, 0], [0, -1], [-1, 0], [0, 1]], 0, 40);
    edges.push({ id: 'e:iter-label', a: last.id, b: stages[0].id, cls: 'e-loop e-iter', d: !scene && HG ? K.d(last.s, K.L) + ' ' + K.d(0, stages[0].s) : null, arrow: !scene && !!HG, label: '↺ then the next change', lx: nb.tx, ly: nb.ty + 9, anchor: nb.anchor, ox: nb.ox, oy: nb.oy, always: true });
    grow(nb);
    // the ways back, the relations (what a step reads, who reads what it makes) and the neighbourhoods
    const adj = relate(stages);

    // bounds: the fitted view frames the whole stroke with its names and notes; the file trees only widen how
    // far the map may be panned
    let fit = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    const fgrow = (b) => { fit = { x0: Math.min(fit.x0, b.x0), y0: Math.min(fit.y0, b.y0), x1: Math.max(fit.x1, b.x1), y1: Math.max(fit.y1, b.y1) }; };
    strokePts.forEach((p) => fgrow({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }));
    stages.forEach((n) => {
      const r = n.R * 2.4;
      fgrow({ x0: n.x - r, y0: n.y - r, x1: n.x + r, y1: n.y + r });
      fgrow(n.lab);
      n.box = { x0: Math.min(n.x - n.R * 3.6, n.lab.x0), y0: Math.min(n.y - n.R * 3.6, n.lab.y0), x1: Math.max(n.x + n.R * 3.6, n.lab.x1), y1: Math.max(n.y + n.R * 3.6, n.lab.y1) };
    });
    hard.forEach(fgrow);
    // a little air sideways, very little above and below (the map is fitted by its height on a landscape pane; the
    // relation stubs stay inside the names' band, the chords are routed inside these bounds)
    const M = 22, MY = 8;
    const bounds = { x: fit.x0 - M, y: fit.y0 - MY, w: fit.x1 - fit.x0 + 2 * M, h: fit.y1 - fit.y0 + 2 * MY };
    grow(fit);
    if (scene) scene.turns.forEach((turn) => turn.points.forEach((p) => grow({ x0: p.x - 80, x1: p.x + 80, y0: p.y - 80, y1: p.y + 80 })));
    const extent = { x: ext.x0 - M, y: ext.y0 - M, w: ext.x1 - ext.x0 + 2 * M, h: ext.y1 - ext.y0 + 2 * M };
    // what the relation chords route around: every name / note box (as drawn at its largest), the circles, the stroke
    // (a step's name is a little wider when it lights up in semibold / bold: its box is widened on its free side)
    const labOf = new Map(stages.map((n) => [n.lab, n]));
    const labs = hard.map((b) => {
      if (!labOf.has(b)) return { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 };
      const g = (b.x1 - b.x0) * 0.1;
      return { x0: b.anchor === 'start' ? b.x0 : b.x0 - g, y0: b.y0, x1: b.anchor === 'end' ? b.x1 : b.x1 + g, y1: b.y1 };
    });
    // the names in the file trees (shown while their step is pointed at)
    const tlabs = nodes.filter((m) => m.kind !== 'stage').map((m) => {
      const w = measure(m.label, AF) + 8;
      return { owner: m.owner, x0: m.hx < 0 ? m.x - w : m.x - 4, x1: m.hx < 0 ? m.x + 4 : m.x + w, y0: m.y - 7, y1: m.y + 7 };
    });
    return { layout: scene ? 'helix' : 'organic', scene, sx, vfit: { y0: SB.y0 - 100, y1: SB.y1 + 84 }, nodes: order, edges, regions, adj, byId, stageNode, bounds, extent, K, stages, labs, tlabs, strokePts, trailEnd: sEnd, centre: { x: (fit.x0 + fit.x1) / 2, y: (fit.y0 + fit.y1) / 2 } };
  }

  // ───────── the structure map: the project's code (plain mode; the "Code" map of a Jacquard project) ─────────
  /* Drawn from state.json `structure` (MODEL.md §5): regions (top-level folders), their files, and the evidenced imports,
   * calls and references (a document naming another file) between files. A network, not a list — two levels, depth on
   * demand:
   *  overview  every region a landmark: a circle (larger the more regions it is connected with), its name in spaced
   *            capitals above it (the phase names' style) with its file count, its most connected files (≤ 22) as
   *            satellites on two rings round it; between regions one aggregated link each, always drawn, its stroke by
   *            the evidence behind it. Where the regions sit follows how they connect: a stress layout of the region
   *            graph (linked regions near, at a distance by their link's weight), turned to lie wide.
   *  region    one region opened: all its files as a network — the files it links laid out the same way (each
   *            connected group on its own, packed side by side), the unconnected ones in a quiet block below — their
   *            own links always drawn faint, a short stub from each file towards every other region it links with, and
   *            those regions as landmarks round the network, each where its files pull it. Names on demand: the most
   *            connected files are named where a name fits; the rest show theirs while pointed at or lit as a neighbour.
   * The window rule: the layout is made at one width; the window's width stretches it sideways (x × sx, then any
   * overlap is pushed apart sideways only) — heights and sizes never follow it.
   * "Now": only the files of the latest working session (changed within 24 h of the newest change; at most 10) wear the
   * accent halo; a region wears it when it holds one, and the region of the newest change breathes.
   * Deterministic: sorted inputs, fixed starts and iteration counts, no randomness. */
  const SM = { n1: 8, n2: 14, frame: 560, relMax: 8, edge: 58, labels: 24, nowCap: 10, nowSpan: 24 * 3600000 };
  const REL_TYPES = new Set(['imports', 'calls', 'references']);
  const regionOrder = (a, b) => ((a === '.') - (b === '.')) || (a < b ? -1 : a > b ? 1 : 0);
  const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const finOf = (e) => { const t = Date.parse((e && e.time && e.time.finished) || ''); return isNaN(t) ? -Infinity : t; };
  const SIDX = new WeakMap();
  // the structure, indexed: regions in order (top level last) with their files, the links per file both ways, "now"
  function structIndexOf(S) {
    if (S && SIDX.has(S)) return SIDX.get(S);
    const els = Array.isArray(S && S.elements) ? S.elements : [], rels = Array.isArray(S && S.relations) ? S.relations : [];
    const key = (id) => String(id).slice(String(id).indexOf(':') + 1);
    const region = new Map(), fileReg = new Map(), byId = new Map(), out = new Map(), inn = new Map();
    els.forEach((e) => { if (e.kind === 'region') region.set(key(e.id), { key: key(e.id), el: e, files: [] }); });
    els.forEach((e) => {
      if (e.kind !== 'file') return;
      byId.set(e.id, e);
      const k = e.parent ? key(e.parent) : null;
      if (k != null && region.has(k)) { region.get(k).files.push(e); fileReg.set(e.id, k); }
    });
    const push = (m, k, r) => { if (!m.has(k)) m.set(k, []); m.get(k).push(r); };
    rels.forEach((r) => {
      if (!REL_TYPES.has(r.type) || r.from === r.to || !fileReg.has(r.from) || !fileReg.has(r.to)) return;
      push(out, r.from, r); push(inn, r.to, r);
    });
    const regions = [...region.values()].sort((a, b) => regionOrder(a.key, b.key));
    regions.forEach((r) => r.files.sort(byPath));
    // the latest working session: changed within SM.nowSpan of the newest change, the newest SM.nowCap
    const timed = [...byId.values()].filter((e) => finOf(e) > -Infinity).sort((a, b) => finOf(b) - finOf(a) || byPath(a, b));
    const newest = timed.length ? finOf(timed[0]) : null;
    const now = new Set(timed.filter((e) => finOf(e) >= newest - SM.nowSpan).slice(0, SM.nowCap).map((e) => e.id));
    const nowRegions = new Set([...now].map((id) => fileReg.get(id)));
    const X = { regions, region, byId, fileReg, out, inn, now, nowRegions, latest: timed.length ? fileReg.get(timed[0].id) : null };
    if (S && typeof S === 'object') SIDX.set(S, X);
    return X;
  }
  // ── layout helpers (deterministic) ──
  // stress majorization, one node at a time: each moves to where its target distances to the others are best kept
  function stressLayout(P, D, iters) {
    const n = P.length;
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < n; i++) {
        let ax = 0, ay = 0, sw = 0;
        for (let j = 0; j < n; j++) {
          const d = D[i][j];
          if (i === j || !(d > 0) || d === Infinity) continue;
          let dx = P[i][0] - P[j][0], dy = P[i][1] - P[j][1], l = Math.hypot(dx, dy);
          if (l < 1e-6) { dx = 1e-3 * (i - j); dy = 1e-3; l = Math.hypot(dx, dy); }
          const w = 1 / (d * d);
          ax += w * (P[j][0] + d * dx / l); ay += w * (P[j][1] + d * dy / l); sw += w;
        }
        if (sw) P[i] = [ax / sw, ay / sw];
      }
    }
    return P;
  }
  // turn a point set so its long axis lies level (a map is wider than tall); the first point stays on the left
  function levelOut(P) {
    const n = P.length;
    if (n < 2) return P;
    const mx = P.reduce((t, p) => t + p[0], 0) / n, my = P.reduce((t, p) => t + p[1], 0) / n;
    let sxx = 0, syy = 0, sxy = 0;
    P.forEach(([x, y]) => { sxx += (x - mx) ** 2; syy += (y - my) ** 2; sxy += (x - mx) * (y - my); });
    const a = -0.5 * Math.atan2(2 * sxy, sxx - syy), c = Math.cos(a), s = Math.sin(a);
    let Q = P.map(([x, y]) => [(x - mx) * c - (y - my) * s, (x - mx) * s + (y - my) * c]);
    if (Q[0][0] > 0) Q = Q.map(([x, y]) => [-x, -y]);
    return Q;
  }
  // push overlapping discs apart (all directions, or `sideways` only: heights stay)
  function separate(items, gap, sideways, rounds = 60) {
    for (let it = 0; it < rounds; it++) {
      let moved = false;
      for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
        const a = items[i], b = items[j];
        if (sideways) {
          if (Math.abs(a.y - b.y) >= a.hh + b.hh + gap) continue;
          const need = a.hw + b.hw + gap - Math.abs(a.x - b.x);
          if (need <= 0.01) continue;
          const sg = a.x < b.x || (a.x === b.x && i < j) ? -1 : 1;
          a.x += sg * need / 2; b.x -= sg * need / 2; moved = true;
        } else {
          let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
          const need = a.r + b.r + gap - d;
          if (need <= 0.01) continue;
          if (d < 1e-6) { dx = 1; dy = 0; d = 1; }
          a.x -= dx / d * need / 2; a.y -= dy / d * need / 2; b.x += dx / d * need / 2; b.y += dy / d * need / 2; moved = true;
        }
      }
      if (!moved) break;
    }
  }
  // connected groups (each a list of indices, in index order), the largest first
  function groupsOf(n, adj) {
    const seen = new Array(n).fill(false), out = [];
    for (let s = 0; s < n; s++) {
      if (seen[s]) continue;
      const g = [s]; seen[s] = true;
      for (let k = 0; k < g.length; k++) adj[g[k]].forEach((j) => { if (!seen[j]) { seen[j] = true; g.push(j); } });
      out.push(g.sort((a, b) => a - b));
    }
    return out.sort((a, b) => b.length - a.length || a[0] - b[0]);
  }
  // shortest distances from every node of a group (edge lengths len(i, j))
  function distances(g, adj, len) {
    const idx = new Map(g.map((v, k) => [v, k])), D = g.map(() => new Array(g.length).fill(Infinity));
    g.forEach((s, si) => {
      const d = D[si]; d[si] = 0;
      const done = new Array(g.length).fill(false);
      for (;;) {
        let u = -1;
        for (let k = 0; k < g.length; k++) if (!done[k] && d[k] < Infinity && (u < 0 || d[k] < d[u])) u = k;
        if (u < 0) break;
        done[u] = true;
        adj[g[u]].forEach((j) => { const k = idx.get(j); if (k != null && d[u] + len(g[u], j) < d[k]) d[k] = d[u] + len(g[u], j); });
      }
    });
    return D;
  }
  // groups laid out on their own, then packed in rows (largest first) about as wide as `aspect` × tall
  function packGroups(blocks, gap, aspect) {
    const area = blocks.reduce((t, b) => t + (b.w + gap) * (b.h + gap), 0);
    const W = Math.max(...blocks.map((b) => b.w), Math.sqrt(area * aspect));
    let x = 0, y = 0, rowH = 0;
    blocks.forEach((b) => {
      if (x > 0 && x + b.w > W) { x = 0; y += rowH + gap; rowH = 0; }
      b.ox = x; b.oy = y; x += b.w + gap; rowH = Math.max(rowH, b.h);
    });
    return { w: W, h: y + rowH };
  }
  /* The layout (pure: the same structure, stretch and level → the same map). `open`: a region's key (its own level),
   * else the overview. Returns the map in the shape the view uses for the pipeline map (nodes, byId, bounds, extent,
   * vfit, labs …) plus `K.right` — each node's free side, where its connection stubs prefer to leave (a file: away from
   * the middle of its group; a region: down, away from its name) — so the hover lines are routed by the same code. */
  function buildStructure(d, sx = 1, open = null) {
    const X = structIndexOf((d && d.structure) || {}), font = FONT();
    const PF = `600 10px ${font}`, TF = `600 13px ${font}`, AF = `400 10.5px ${font}`;
    const capW = (t, f = PF, px = 10) => measure(String(t).toUpperCase(), f) + 0.14 * px * String(t).length;
    const nodes = [], byId = new Map(), labs = [], edges = [], normals = [], notes = [];
    const add = (n, nx, ny) => { const l = Math.hypot(nx, ny) || 1; n.s = nodes.length / 1000; normals.push([nx / l, ny / l]); nodes.push(n); byId.set(n.id, n); return n; };
    const files = [...X.byId.values()];
    const cmaxF = Math.max(3, ...files.map((e) => e.centrality || 0)), cmaxR = Math.max(2, ...X.regions.map((r) => r.el.centrality || 0));
    const fileR = (e) => r1(2.4 + 3 * Math.sqrt(Math.min(1, (e.centrality || 0) / cmaxF)));
    const regR = (e) => r1(7.5 + 4 * Math.sqrt(Math.min(1, (e.centrality || 0) / cmaxR)));
    const byRank = (a, b) => (b.centrality || 0) - (a.centrality || 0) || (X.now.has(b.id) ? 1 : 0) - (X.now.has(a.id) ? 1 : 0) || byPath(a, b);
    const regionNode = (r, x, y, extra) => add(Object.assign({ id: 'r:' + r.key, kind: 'region', key: r.key, el: r.el, label: r.el.label, x, y, R: regR(r.el),
      vis: X.nowRegions.has(r.key) ? 'current' : 'quiet', live: X.latest === r.key, count: r.el.file_count || r.files.length }, extra), 0, 1);
    const fileNode = (e, x, y, nx, ny, extra) => add(Object.assign({ id: 'f:' + e.path, kind: 'sfile', path: e.path, el: e, region: X.fileReg.get(e.id), label: e.label || baseName(e.path),
      x, y, R: fileR(e), vis: X.now.has(e.id) ? 'current' : 'quiet', lone: !(e.centrality > 0) }, extra), nx, ny);
    const capLabel = (n, text, count, f, px, gapY) => {
      const w = capW(text, f, px) + (count != null ? 7 + measure(String(count), PF) : 0);
      const y = n.y - gapY;
      n.lab = { x: n.x, y, w, anchor: 'middle' };
      labs.push({ id: n.id, x0: n.x - w / 2 - 3, x1: n.x + w / 2 + 3, y0: y - px - 1, y1: y + 3 });
    };
    // a halo reaches about 4.7 R: the name above keeps clear of it
    const haloTop = (R, now) => (now ? R * 4.7 + 2 : R + 9);
    let level = 'overview', title = null;
    const keepBounds = [];       // what the frame must hold besides nodes and names (not the links: their bow follows sx)
    if (!open || !X.region.has(open)) {
      open = null;
      // ── the overview: the regions where their links pull them ──
      const cl = X.regions.map((r) => {
        const R = regR(r.el), fs = r.files.slice().sort(byRank).slice(0, SM.n1 + SM.n2);
        const mf = Math.max(0, ...fs.map(fileR));
        const ra = R + 24, rb = ra + 27;
        const cr = (fs.length > SM.n1 ? rb : fs.length ? ra : R) + mf + 3;
        const lw = capW(r.el.label) + 7 + measure(String(r.el.file_count || r.files.length), PF);
        return { r, R, fs, ra, rb, cr, lw, top: Math.max(cr + 12, haloTop(R, X.nowRegions.has(r.key)) + 12) };
      });
      const K = cl.length, at = new Map(cl.map((c, i) => [c.r.key, i]));
      const agg = new Map();
      X.out.forEach((list) => list.forEach((rl) => {
        const a = X.fileReg.get(rl.from), b = X.fileReg.get(rl.to);
        if (a === b) return;
        const [p, q] = regionOrder(a, b) < 0 ? [a, b] : [b, a], k = p + '\u0000' + q;
        if (!agg.has(k)) agg.set(k, { a: p, b: q, w: 0, ab: 0, ba: 0 });
        const g = agg.get(k);
        g.w += rl.weight || 1;
        if (a === p) g.ab += 1; else g.ba += 1;
      }));
      const links = [...agg.values()].sort((g, h) => regionOrder(g.a, h.a) || regionOrder(g.b, h.b));
      const adj = cl.map(() => []), wOf = new Map();
      links.forEach((g) => { const i = at.get(g.a), j = at.get(g.b); adj[i].push(j); adj[j].push(i); wOf.set(i + ',' + j, g.w); wOf.set(j + ',' + i, g.w); });
      // a link's length: the two clusters' reach plus a gap that shrinks with its weight
      const span = (i, j) => cl[i].cr + cl[j].cr + 46 + 150 / Math.sqrt(wOf.get(i + ',' + j) || 1);
      const blocks = groupsOf(K, adj).map((g) => {
        const D = distances(g, adj, span);
        const P = g.map((v, k) => { const a = (k / g.length) * TAU - Math.PI / 2, rr = 60 + 40 * g.length; return [Math.cos(a) * rr, Math.sin(a) * rr]; });
        stressLayout(P, D, g.length > 1 ? 300 : 0);
        const Q = levelOut(P);
        const it = g.map((v, k) => ({ v, x: Q[k][0], y: Q[k][1], r: Math.max(cl[v].cr, cl[v].lw / 2) + 8 }));
        separate(it, 26, false);
        const x0 = Math.min(...it.map((p) => p.x - Math.max(cl[p.v].cr, cl[p.v].lw / 2))), x1 = Math.max(...it.map((p) => p.x + Math.max(cl[p.v].cr, cl[p.v].lw / 2)));
        const y0 = Math.min(...it.map((p) => p.y - cl[p.v].top - 12)), y1 = Math.max(...it.map((p) => p.y + cl[p.v].cr));
        return { it, w: x1 - x0, h: y1 - y0, x0, y0 };
      });
      packGroups(blocks, 60, 2.2);
      // the window's width: sideways only
      const pos = [];
      blocks.forEach((b) => b.it.forEach((p) => pos.push({ v: p.v, x: (b.ox + p.x - b.x0) * sx, y: b.oy + p.y - b.y0, hw: Math.max(cl[p.v].cr, cl[p.v].lw / 2) + 10, hh: (cl[p.v].top + 12 + cl[p.v].cr) / 2 })));
      pos.forEach((p) => { p.cy = p.y; p.y = p.cy + (cl[p.v].cr - cl[p.v].top - 12) / 2; });       // the box's middle
      separate(pos.sort((a, b) => a.v - b.v), 18, true);
      pos.forEach((p) => { cl[p.v].x = p.x; cl[p.v].y = p.cy; });
      cl.forEach((c) => {
        const rn = regionNode(c.r, c.x, c.y, { cr: c.cr, drawn: c.fs.length, count: c.r.el.file_count || c.r.files.length });
        capLabel(rn, rn.label, rn.count, PF, 10, c.top);
        // the rings share the files by their lengths (the most connected inside); no file right under the name
        const nf = c.fs.length, n1 = nf <= SM.n1 ? nf : Math.min(SM.n1, Math.max(1, Math.round(nf * c.ra / (c.ra + c.rb))));
        c.fs.forEach((e, i) => {
          const inner = i < n1, m = inner ? n1 : nf - n1, j = inner ? i : i - n1;
          const a = -Math.PI / 2 + ((j + 0.5) / m) * TAU, rad = inner ? c.ra : c.rb;
          fileNode(e, c.x + Math.cos(a) * rad, c.y + Math.sin(a) * rad, Math.cos(a), Math.sin(a));
        });
      });
      // one link per pair of connected regions, always drawn, its stroke by its weight; it bows round the clusters
      // between (the bow that passes fewest of them, the straighter the better)
      const regs = nodes.filter((m) => m.kind === 'region');
      links.forEach((g) => {
        const A = byId.get('r:' + g.a), B = byId.get('r:' + g.b);
        if (!A || !B) return;
        const dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
        const geom = (f) => {
          const cx = (A.x + B.x) / 2 + nx * f * len, cy = (A.y + B.y) / 2 + ny * f * len;
          const to = (P, ox, oy) => { const l = Math.hypot(ox - P.x, oy - P.y) || 1; return [P.x + (ox - P.x) / l * P.cr, P.y + (oy - P.y) / l * P.cr]; };
          return { cx, cy, a: to(A, cx, cy), b: to(B, cx, cy) };
        };
        let best = null;
        [0, 0.12, -0.12, 0.25, -0.25, 0.4, -0.4].forEach((f) => {
          const q = geom(f);
          let c = Math.abs(f) * 2;
          for (let k = 1; k < 16; k++) {
            const t = k / 16, u = 1 - t, x = u * u * q.a[0] + 2 * u * t * q.cx + t * t * q.b[0], y = u * u * q.a[1] + 2 * u * t * q.cy + t * t * q.b[1];
            regs.forEach((o) => { if (o !== A && o !== B && Math.hypot(o.x - x, o.y - y) < o.cr + 4) c += 3; });
            labs.forEach((L) => { if (L.id !== A.id && L.id !== B.id && x > L.x0 && x < L.x1 && y > L.y0 && y < L.y1) c += 2; });
          }
          if (!best || c < best.c - 1e-9) best = { c, q };
        });
        const { q } = best;
        edges.push({ cls: 'e-rl', a: A.id, b: B.id, w: g.w, ab: g.ab, ba: g.ba, d: `M${r1(q.a[0])} ${r1(q.a[1])} Q${r1(q.cx)} ${r1(q.cy)} ${r1(q.b[0])} ${r1(q.b[1])}`,
          sw: r1(Math.min(4.4, 0.8 + 0.55 * Math.sqrt(g.w))) });
      });
    } else {
      // ── one region: its files as a network ──
      level = 'region';
      const R0 = X.region.get(open), all = R0.files, n = all.length, idx = new Map(all.map((e, i) => [e.id, i]));
      const adj = all.map(() => []), ext = new Map();      // ext: file index → Map(other region → links)
      const pair = new Set(), inner = [];
      all.forEach((f, i) => [...(X.out.get(f.id) || []), ...(X.inn.get(f.id) || [])].forEach((rl) => {
        const o = rl.from === f.id ? rl.to : rl.from, j = idx.get(o);
        if (j != null) {
          const k = Math.min(i, j) + ',' + Math.max(i, j);
          if (!pair.has(k)) { pair.add(k); adj[i].push(j); adj[j].push(i); inner.push([Math.min(i, j), Math.max(i, j)]); }
        } else {
          const rk = X.fileReg.get(o);
          if (!ext.has(i)) ext.set(i, new Map());
          ext.get(i).set(rk, (ext.get(i).get(rk) || 0) + 1);
        }
      }));
      adj.forEach((l) => l.sort((a, b) => a - b));
      inner.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
      const pos = all.map(() => ({ x: 0, y: 0 }));
      const groups = groupsOf(n, adj), linked = groups.filter((g) => g.length > 1), loose = groups.filter((g) => g.length === 1).map((g) => g[0]);
      const blocks = linked.map((g) => {
        const D = distances(g, adj, () => SM.edge);
        const order = g.slice().sort((a, b) => byRank(all[a], all[b]));
        const rank = new Map(order.map((v, k) => [v, k]));
        const P = g.map((v) => { const k = rank.get(v), a = k * 2.39996, rr = SM.edge * 0.55 * Math.sqrt(k + 0.5); return [Math.cos(a) * rr, Math.sin(a) * rr]; });
        stressLayout(P, D, g.length > 140 ? 90 : g.length > 60 ? 140 : 220);
        const Q = levelOut(P);
        const it = g.map((v, k) => ({ v, x: Q[k][0], y: Q[k][1], r: fileR(all[v]) + 7 }));
        separate(it, 6, false);
        const x0 = Math.min(...it.map((p) => p.x - p.r)), x1 = Math.max(...it.map((p) => p.x + p.r)), y0 = Math.min(...it.map((p) => p.y - p.r)), y1 = Math.max(...it.map((p) => p.y + p.r));
        return { it, w: x1 - x0, h: y1 - y0, x0, y0 };
      });
      if (loose.length) {
        // the files it links with nothing here: a quiet block, in path order
        const cols = Math.max(1, Math.ceil(Math.sqrt(loose.length * 3))), PX = 30, PY = 26;
        const it = loose.map((v, k) => ({ v, x: (k % cols) * PX, y: Math.floor(k / cols) * PY, r: fileR(all[v]) + 7 }));
        blocks.push({ it, w: (Math.min(cols, loose.length) - 1) * PX + 20, h: (Math.ceil(loose.length / cols) - 1) * PY + 20, x0: -10, y0: -10, loose: true });
      }
      packGroups(blocks, 46, 2.0);
      blocks.forEach((b) => b.it.forEach((p) => { pos[p.v] = { x: b.ox + p.x - b.x0, y: b.oy + p.y - b.y0 }; }));
      // the regions it links with: landmarks round the network, each in the direction of the files that link it
      const cx = pos.reduce((t, p) => t + p.x, 0) / Math.max(1, n), cy = pos.reduce((t, p) => t + p.y, 0) / Math.max(1, n);
      const bx0 = Math.min(...pos.map((p) => p.x)) - 92, bx1 = Math.max(...pos.map((p) => p.x)) + 92;
      const by0 = Math.min(...pos.map((p) => p.y)) - 84, by1 = Math.max(...pos.map((p) => p.y)) + 70;
      const lmw = new Map();
      ext.forEach((m, i) => m.forEach((c, rk) => {
        if (!lmw.has(rk)) lmw.set(rk, { n: 0, x: 0, y: 0 });
        const g = lmw.get(rk); g.n += c; g.x += (pos[i].x - cx) * c; g.y += (pos[i].y - cy) * c;
      }));
      // round a frame about the network (never on top of a file), in the order of the directions their files pull
      // them, evenly spread: the turn of the even spacing that keeps each nearest its own direction
      const fx = (bx0 + bx1) / 2, fy = (by0 + by1) / 2;
      const want = [...lmw.keys()].sort(regionOrder).map((rk) => {
        const g = lmw.get(rk), ux = g.x / g.n + cx - fx, uy = g.y / g.n + cy - fy;
        return { rk, g, a: Math.hypot(ux, uy) < 1e-6 ? -Math.PI / 2 : Math.atan2(uy, ux) };
      }).sort((p, q) => p.a - q.a || regionOrder(p.rk, q.rk));
      const m = want.length, wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x));
      let a0 = 0, bestC = Infinity;
      want.forEach((w, k) => {
        const s0 = w.a - (k / m) * TAU;
        const c = want.reduce((t, v, j) => t + Math.abs(wrap(s0 + (j / m) * TAU - v.a)), 0);
        if (c < bestC - 1e-9) { bestC = c; a0 = s0; }
      });
      const lms = want.map((w, k) => {
        const r = X.region.get(w.rk), a = a0 + (k / m) * TAU, ux = Math.cos(a), uy = Math.sin(a);
        const t = Math.min(ux > 1e-9 ? (bx1 - fx) / ux : ux < -1e-9 ? (bx0 - fx) / ux : Infinity, uy > 1e-9 ? (by1 - fy) / uy : uy < -1e-9 ? (by0 - fy) / uy : Infinity);
        const lw = capW(r.el.label) + 7 + measure(String(w.g.n), PF), R = regR(r.el);
        return { r, links: w.g.n, x: fx + ux * t, y: fy + uy * t, R, rr: Math.max(lw / 2, R) + 14 };
      });
      const lmIt = lms.map((l) => ({ x: l.x, y: l.y, r: l.rr }));
      separate(lmIt, 10, false);
      lmIt.forEach((p, k) => { lms[k].x = p.x; lms[k].y = p.y; });
      // the window's width: sideways only (files and landmarks together)
      const items = all.map((e, i) => ({ i, x: pos[i].x * sx, y: pos[i].y, hw: fileR(e) + 6, hh: fileR(e) + 6 }))
        .concat(lms.map((l, k) => ({ lm: k, x: l.x * sx, y: l.y, hw: l.rr, hh: haloTop(l.R, X.nowRegions.has(l.r.key)) / 2 + l.R + 8 })));
      separate(items, 4, true);
      items.forEach((p) => { if (p.lm != null) lms[p.lm].x = p.x; else { pos[p.i].x = p.x; } });
      const ccx = cx * sx;
      all.forEach((e, i) => fileNode(e, pos[i].x, pos[i].y, pos[i].x - ccx || 1e-3, pos[i].y - cy));
      const lmNodes = lms.map((l) => {
        const ln = regionNode(l.r, l.x, l.y, { landmark: true, links: l.links });
        capLabel(ln, ln.label, ln.links, PF, 10, haloTop(ln.R, ln.vis === 'current'));
        return ln;
      });
      // names on demand: the most connected files are named where the name fits (right, else left of the dot)
      const fnodes = nodes.filter((m) => m.kind === 'sfile');
      const hitsCircle = (b, self) => fnodes.some((q) => q !== self && q.x + q.R > b.x0 && q.x - q.R < b.x1 && q.y + q.R > b.y0 && q.y - q.R < b.y1)
        || lmNodes.some((q) => Math.hypot(Math.max(b.x0 - q.x, 0, q.x - b.x1), Math.max(b.y0 - q.y, 0, q.y - b.y1)) < q.R + 3);
      const clash = (b) => labs.some((L) => L.x0 < b.x1 && b.x0 < L.x1 && L.y0 < b.y1 && b.y0 < L.y1);
      let named = 0;
      fnodes.slice().sort((a, b) => byRank(a.el, b.el)).forEach((m) => {
        const text = shorten(m.label, ALW, AF), w = measure(text, AF);
        const right = { x0: m.x + m.R + 3, x1: m.x + m.R + 5 + w, y0: m.y - 7, y1: m.y + 6 };
        const left = { x0: m.x - m.R - 5 - w, x1: m.x - m.R - 3, y0: m.y - 7, y1: m.y + 6 };
        let side = null;
        if (named < SM.labels && !(m.lone && named >= SM.labels / 2)) side = [right, left].find((b) => !hitsCircle(b, m) && !clash(b)) || null;
        m.lab = { x: side === left ? -(m.R + 4) : m.R + 4, anchor: side === left ? 'end' : 'start', text, w, shown: !!side };
        if (side) { named++; labs.push(Object.assign({ id: m.id }, side)); }
      });
      // the lines between its own files (faint), and a stub from a file towards each other region it links with
      inner.forEach(([i, j]) => {
        const A = byId.get('f:' + all[i].path), B = byId.get('f:' + all[j].path);
        const dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy) || 1;
        edges.push({ cls: 'e-fl', a: A.id, b: B.id, d: `M${r1(A.x + dx / len * (A.R + 2))} ${r1(A.y + dy / len * (A.R + 2))} L${r1(B.x - dx / len * (B.R + 2))} ${r1(B.y - dy / len * (B.R + 2))}` });
      });
      [...ext.keys()].sort((a, b) => a - b).forEach((i) => [...ext.get(i).keys()].sort(regionOrder).forEach((rk) => {
        const A = byId.get('f:' + all[i].path), L = byId.get('r:' + rk);
        const dx = L.x - A.x, dy = L.y - A.y, len = Math.hypot(dx, dy) || 1, s0 = A.R + 2, s1 = A.R + 2 + Math.min(16, len / 3);
        edges.push({ cls: 'e-stub', a: A.id, b: L.id, d: `M${r1(A.x + dx / len * s0)} ${r1(A.y + dy / len * s0)} L${r1(A.x + dx / len * s1)} ${r1(A.y + dy / len * s1)}` });
      }));
      // the region's own name over its network (in the basket like any region)
      const tw = capW(R0.el.label, TF, 13) + 9 + measure(String(all.length), PF);
      const topY = Math.min(...nodes.map((m) => m.y - (m.vis === 'current' ? m.R * 4.7 : m.R)), ...labs.map((L) => L.y0));
      const leftX = Math.min(...nodes.map((m) => m.x - m.R), ...labs.map((L) => L.x0));
      title = { id: 'rt:' + open, kind: 'rtitle', key: open, el: R0.el, label: R0.el.label, count: all.length, x: leftX, y: topY - 22, w: tw };
      nodes.push(title); byId.set(title.id, title);
      labs.push({ id: title.id, x0: title.x - 3, x1: title.x + tw + 3, y0: title.y - 14, y1: title.y + 4 });
      if (loose.length && linked.length) {
        const lb = blocks.find((b) => b.loose), lx = Math.min(...lb.it.map((p) => byId.get('f:' + all[p.v].path).x)), ly = Math.min(...lb.it.map((p) => byId.get('f:' + all[p.v].path).y));
        const text = `${loose.length} not linked with others here`, w = measure(text, AF), nb = { x0: lx - 4, x1: lx - 4 + w, y0: ly - 24, y1: ly - 10 };
        // (only where it is clear of every name and circle)
        if (!labs.some((L) => L.x0 < nb.x1 && nb.x0 < L.x1 && L.y0 < nb.y1 && nb.y0 < L.y1) && !nodes.some((q) => q.R && q.x + q.R > nb.x0 && q.x - q.R < nb.x1 && q.y + q.R > nb.y0 && q.y - q.R < nb.y1)) {
          notes.push({ x: nb.x0, y: ly - 14, text }); labs.push(Object.assign({ id: 'note' }, nb));
        }
      }
    }
    // the frame: everything drawn, at least SM.frame tall (the fitted scale, and with it every size on screen, is the
    // same for a small project as for a large one)
    const circ = nodes.filter((m) => m.R);
    const xs = [], ys = [];
    circ.forEach((m) => { const h = m.vis === 'current' ? m.R * 2.6 : m.R + 3; xs.push(m.x - h, m.x + h); ys.push(m.y - h, m.y + h); });
    labs.forEach((b) => { xs.push(b.x0, b.x1); ys.push(b.y0, b.y1); });
    keepBounds.forEach((b) => { xs.push(b.x0, b.x1); ys.push(b.y0, b.y1); });
    notes.forEach((t) => { xs.push(t.x, t.x + measure(t.text, AF)); ys.push(t.y - 10, t.y + 4); });
    if (!xs.length) { xs.push(-100, 100); ys.push(-60, 60); }
    const x0 = Math.min(...xs) - 10, x1 = Math.max(...xs) + 10, y0 = Math.min(...ys) - 10, y1 = Math.max(...ys) + 10;
    const bounds = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    const mid = (y0 + y1) / 2, fh = Math.max(SM.frame, y1 - y0);
    const extent = { x: x0 - 160, y: Math.min(y0, mid - fh / 2) - 120, w: x1 - x0 + 320, h: Math.max(y1 - y0, fh) + 240 };
    const K = { right: (s) => normals[Math.round(s * 1000)] || [0, 1] };
    const latest = X.latest != null ? byId.get('r:' + X.latest) : null;
    return { layout: 'structure', plain: true, level, open, sx, X, nodes, byId, edges, labs, notes, title, K, normals,
      stages: circ, tlabs: [], strokePts: [], trailEnd: -1e9, regions: [], bounds, extent, vfit: { y0: mid - fh / 2, y1: mid + fh / 2 },
      stageNode: new Map(), now: latest || circ.find((m) => m.vis === 'current') || circ[0] || null,
      centre: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 } };
  }
  /* What pointing at a structure node draws and lights (relLinesOf's counterpart): a file — what it imports and calls
   * (`in`: solid, the arrow at the file, as a step's reads) and what imports and calls it (`out`: dotted, the arrow at
   * that file), each to the file's own node, or to its region's landmark where the file itself is not drawn; a landmark
   * — the open region's files it is connected with; a region in the overview — the regions it is linked with (lit, its
   * aggregated links darken; no routed lines). The nearest SM.relMax are lines, the rest are lit and named. */
  function structRelOf(G, m) {
    if (!G.relCache) G.relCache = new Map();
    if (G.relCache.has(m.id)) return G.relCache.get(m.id);
    const X = G.X, rows = new Map();
    const put = (q, dir, n = 1) => {
      if (!q || q === m) return;
      if (!rows.has(q.id)) rows.set(q.id, { q, reads: 0, readBy: 0 });
      rows.get(q.id)[dir] += n;
    };
    // a file → its node, else its region's node (the overview: not its own region; a region level: a landmark)
    const proxy = (fid) => {
      const e = X.byId.get(fid);
      if (!e) return null;
      const f = G.byId.get('f:' + e.path);
      if (f) return f;
      const rk = X.fileReg.get(fid);
      if (G.open ? rk === G.open : m.kind === 'sfile' && rk === m.region) return null;
      return G.byId.get('r:' + rk) || null;
    };
    let hidden = 0;
    if (m.kind === 'sfile') {
      (X.out.get(m.el.id) || []).forEach((r) => { const q = proxy(r.to); if (q) put(q, 'reads'); else hidden++; });
      (X.inn.get(m.el.id) || []).forEach((r) => { const q = proxy(r.from); if (q) put(q, 'readBy'); else hidden++; });
    } else if (m.kind === 'region' && G.open) {
      X.region.get(G.open).files.forEach((f) => {
        (X.out.get(f.id) || []).forEach((r) => { if (X.fileReg.get(r.to) === m.key) { const q = G.byId.get('f:' + f.path); if (q) put(q, 'readBy'); else hidden++; } });
        (X.inn.get(f.id) || []).forEach((r) => { if (X.fileReg.get(r.from) === m.key) { const q = G.byId.get('f:' + f.path); if (q) put(q, 'reads'); else hidden++; } });
      });
    } else if (m.kind === 'region') {
      G.edges.forEach((e) => {
        if (e.cls !== 'e-rl' || (e.a !== m.id && e.b !== m.id)) return;
        const mine = e.a === m.id, q = G.byId.get(mine ? e.b : e.a);
        if (mine ? e.ab : e.ba) put(q, 'reads', mine ? e.ab : e.ba);
        if (mine ? e.ba : e.ab) put(q, 'readBy', mine ? e.ba : e.ab);
      });
    }
    const list = [...rows.values()].map((r) => ({ q: r.q, reads: r.reads, readBy: r.readBy, cls: r.reads && r.readBy ? 'both' : r.reads ? 'in' : 'out', d: Math.hypot(r.q.x - m.x, r.q.y - m.y) }))
      .sort((a, b) => a.d - b.d || (a.q.id < b.q.id ? -1 : 1));
    const lines = m.kind === 'sfile' || (m.kind === 'region' && G.open) ? list.slice(0, SM.relMax) : [];
    const far = lines.map((r) => (r.cls === 'out' ? { a: m, b: r.q, cls: 'out' } : { a: r.q, b: m, cls: r.cls }));
    const out = { src: m, near: [], far, more: lines.length ? list.slice(lines.length).map((r) => r.q) : [], list, hidden };
    G.relCache.set(m.id, out);
    return out;
  }
  // the structure's counts behind a node (the tooltip, aria): a file's imports / calls both ways; a region's files
  function structCounts(G, m) {
    const X = G.X;
    if (m.kind === 'sfile') {
      const o = X.out.get(m.el.id) || [], i = X.inn.get(m.el.id) || [];
      const c = (l, t) => l.filter((r) => r.type === t).length;
      return [['in', 'imports', c(o, 'imports')], ['in', 'calls', c(o, 'calls')], ['in', 'names', c(o, 'references')],
        ['out', 'imported by', c(i, 'imports')], ['out', 'called by', c(i, 'calls')], ['out', 'named by', c(i, 'references')]].filter((x) => x[2]);
    }
    const r = X.region.get(m.key);
    if (!r) return [];
    const res = [];
    if (m.kind === 'region' && G.open) {
      const l = structRelOf(G, m).list;
      const a = l.reduce((t, x) => t + x.readBy, 0), b = l.reduce((t, x) => t + x.reads, 0);
      if (a) res.push(['out', `drawn on by ${l.filter((x) => x.readBy).length} files here`, a]);
      if (b) res.push(['in', `draws on ${l.filter((x) => x.reads).length} files here`, b]);
      return res;
    }
    const l = structRelOf(G, m).list;
    const reads = l.filter((x) => x.reads).length, by = l.filter((x) => x.readBy).length;
    if (reads) res.push(['in', 'draws on', reads, 'region']);
    if (by) res.push(['out', 'drawn on by', by, 'region']);
    return res;
  }
  // a structure node: a region (its planet: accent and the living halo when it changed recently, else ink), a file (a
  // bare planet sized by how connected it is; grey when connected with nothing), the open region's title
  function structSvg(n, api) {
    const aria = esc(api.structAria ? api.structAria(n) : n.label);
    if (n.kind === 'rtitle') {
      return `<g class="gn gt" data-id="${esc(n.id)}" data-el="${esc(n.el.id)}" transform="translate(${r1(n.x)} ${r1(n.y)})" tabindex="0" role="button" aria-label="${aria}">
        <rect class="hit" x="-4" y="-16" width="${r1(n.w + 8)}" height="22" rx="5"/><rect class="fr" x="-5" y="-17" width="${r1(n.w + 10)}" height="24" rx="6"/>
        <text class="plabel st-title" x="0" y="0">${esc(n.label)}<tspan class="pnum" dx="9">${n.count}</tspan></text></g>`;
    }
    if (n.kind === 'region') {
      const hs = n.vis === 'current' ? haloSvg(Object.assign({}, n, { vis: 'current' }), 'hr-' + hash(n.id), n.live && !reduced()) : '';
      const L = n.lab, ly = r1(L.y - n.y), lx0 = r1(-L.w / 2);
      return `<g class="gn gs gr v-${n.vis}${n.landmark ? ' is-landmark' : ''}" data-id="${esc(n.id)}" data-el="${esc(n.el.id)}" transform="translate(${r1(n.x)} ${r1(n.y)})" tabindex="0" role="button" aria-label="${aria}">
        ${hs ? `<g class="hk-now">${hs}</g>` : ''}<rect class="hit" x="${r1(-n.R - 5)}" y="${r1(-n.R - 5)}" width="${r1(2 * n.R + 10)}" height="${r1(2 * n.R + 10)}" rx="8"/><rect class="hit" x="${r1(lx0 - 3)}" y="${r1(ly - 12)}" width="${r1(L.w + 6)}" height="16" rx="4"/>
        <circle class="fr" r="${r1(n.R + 4.5)}"/>${planetSvg(n.vis === 'current' ? 'current' : 'done', 0, 0, n.R, 0)}
        <text class="plabel" x="0" y="${ly}" text-anchor="middle" style="transform-origin:0px ${r1(ly - 4)}px">${esc(n.label)}<tspan class="pnum" dx="7">${esc(n.landmark ? n.links : n.count)}</tspan></text></g>`;
    }
    const kind = n.vis === 'current' ? 'current' : n.lone ? 'later' : 'done';
    // a name: shown where it fits (the most connected), else on demand (pointed at, focused, lit as a neighbour)
    const L = n.lab, left = L && L.anchor === 'end';
    const lab = L ? `<text class="alabel${L.shown ? '' : ' lab-opt'}" x="${r1(L.x)}" y="3.6"${left ? ' text-anchor="end"' : ''}>${esc(L.text)}</text>` : '';
    const box = L && L.shown ? (left ? [L.x - L.w - 2, n.R + 4] : [-n.R - 4, L.x + L.w + 4]) : [-n.R - 4, n.R + 4];
    return `<g class="gn gs gf v-${n.vis}${n.lone ? ' is-lone' : ''}" data-id="${esc(n.id)}" data-el="${esc(n.el.id)}" transform="translate(${r1(n.x)} ${r1(n.y)})" tabindex="0" role="button" aria-label="${aria}">
      <rect class="hit" x="${r1(box[0])}" y="-9" width="${r1(box[1] - box[0])}" height="18" rx="5"/>${L && L.shown ? `<rect class="fr" x="${r1(box[0] - 1)}" y="-9.5" width="${r1(box[1] - box[0] + 2)}" height="19" rx="6"/>` : `<circle class="fr" r="${r1(n.R + 4)}"/>`}
      ${planetSvg(kind, 0, 0, n.R, 0)}${lab}</g>`;
  }
  // the always-drawn lines: region links (stroke by weight) or the open region's own file lines
  const structEdgesSvg = (G) => G.edges.map((e) => `<g class="ge ${e.cls}" data-a="${esc(e.a)}" data-b="${esc(e.b)}"><path d="${e.d}"${e.sw ? ` style="stroke-width:${e.sw}px"` : ''}/></g>`).join('')
    + G.notes.map((t) => `<text class="st-note" x="${r1(t.x)}" y="${r1(t.y)}">${esc(t.text)}</text>`).join('');

  // ───────── drawing ─────────
  const HK = { current: 'hk-now', waiting: 'hk-wait' };
  function stageSvg(n, api) {
    const R = n.R, v = n.vis;
    const live = v === 'current' && !reduced();
    const uid = 'h-' + String(n.sid).replace(/[^\w-]/g, '_');
      const hs = stepHalo(n, uid, live);
    const halo = (hs ? `<g class="${HK[v] || 'hk-ink'}">${hs}</g>` : '') + (n.alert ? tremSvg(n, n.alert.live && !reduced()) : '');
    // its phase's body, the header's planet at the map's size (planetSvg)
    const core = stepBody(n);
    // a decision of yours at this step: a tiny mark at the circle's upper right
    let mark = '';
    if (n.gate) {
      const a = -Math.PI / 4, q = coreR(v, R) + 5.2;
      mark = `<circle class="dmark dm-${esc(n.gate)}" cx="${r1(Math.cos(a) * q)}" cy="${r1(Math.sin(a) * q)}" r="2.3"/>`;
    }
    // the name: beside the circle on the outer side of the bend (placed in buildGraph); it grows about the point
    // nearest the circle when zoomed out
    const L = n.lab, ox = L.ox - n.x, oy = L.oy - n.y, tx = L.tx - n.x, ty = L.ty - n.y;
    const lines = `<g class="sl" style="transform-origin:${r1(ox)}px ${r1(oy)}px">${n.lines.map((l, i) => `<text class="slabel" x="${r1(tx)}" y="${r1(ty + 11 + i * 14)}" text-anchor="${L.anchor}">${esc(l)}</text>`).join('')}</g>`;
    const lw = Math.max(...n.lines.map((l) => measure(l, `500 12px ${FONT()}`)), 20), lh = n.lines.length * 14 + 2;
    const lx0 = L.anchor === 'start' ? tx : tx - lw;
    const aria = api.aria(n) + (n.gate ? ` You decide something here: ${GATE_TXT[n.gate] || n.gate}.` : '') + motionText(n, ' ') + relText(n, ' ');
    return `<g class="gn gs v-${esc(v)}" data-id="${esc(n.id)}" data-el="${esc(elRef(n))}" transform="translate(${r1(n.x)} ${r1(n.y)})" tabindex="0" role="button" aria-label="${esc(aria)}">
      ${halo}<rect class="hit" x="${r1(-R - 5)}" y="${r1(-R - 5)}" width="${r1(2 * R + 10)}" height="${r1(2 * R + 10)}" rx="8"/><rect class="hit" x="${r1(lx0 - 3)}" y="${r1(ty - 2)}" width="${r1(lw + 6)}" height="${r1(lh + 3)}" rx="4"/>
      <circle class="fr" r="${r1(R + 4.5)}"/>${core}${mark}${lines}</g>`;
  }
  // what a step reads and feeds, or who reads a file (tooltip, aria) — from stages.json `uses`
  const names = (list, max = 4) => { const t = list.slice(0, max); return t.join(', ') + (list.length > max ? ` and ${list.length - max} more` : ''); };
  const soft = (t) => String(t).replace(/\s*\(.*?\)\s*/g, ' ').trim();
  const lc = (t) => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
  function relParts(n) {
    if (n.kind === 'stage') {
      const out = [];
      if (n.reads && n.reads.length) out.push(['Reads', names(n.reads.map((t, i) => (i ? lc(soft(t)) : soft(t))), 5)]);
      if (n.outs && n.outs.length) out.push(['Feeds', names(n.outs.map((m) => m.stage.title))]);
      (n.backs || []).forEach((w) => out.push(w.from === n ? ['Back to', `${w.to.stage.title}, if ${w.when}`] : ['Back here from', `${w.from.stage.title}, if ${w.when}`]));
      return out;
    }
    return n.readers && n.readers.length ? [['Read by', names(n.readers.map((m) => m.stage.title))]] : [];
  }
  const relText = (n, pre = '') => relParts(n).map(([k, v]) => `${pre}${k}: ${v}.`).join('');
  // why a node moves (tooltip, aria)
  const motionText = (n, pre = '') => (n.alert ? `${pre}Needs attention: ${n.alert.text}.` : '') + (n.parallel ? `${pre}Helpers are working here in parallel.` : '');
  const GATE_TXT = { waiting: 'waiting for your answer', done: 'answered', skipped: 'not needed', open: 'coming up', future: 'later' };

  // files and folders: small dots (a folder a little larger, a piece folder with a thin progress ring)
  function artSvg(n, api) {
    const r = n.pk === 'piece' ? 3.4 : n.kind === 'folder' ? 3 : 2.2;
    let ring = '';
    if (n.pk === 'piece') {
      const st = api.pieceState(n.piece);
      const f = n.frac || 0, c = 2 * Math.PI * (r + 2.6);
      ring = `<circle class="pring" r="${r1(r + 2.6)}"/>${f > 0 ? `<circle class="pprog pf-${esc(st)}" r="${r1(r + 2.6)}" stroke-dasharray="${r1(c * f)} ${r1(c)}" transform="rotate(-90)"/>` : ''}`;
    }
    const lw = measure(n.label, `400 10.5px ${FONT()}`);
    const L = n.hx < 0;      // the tree reaches left: the name sits left of the dot
    return `<g class="gn ga ${n.exists ? 'is-real' : 'is-plan'} k-${esc(n.pk)}${n.input ? ' is-input' : ''}" data-id="${esc(n.id)}" data-el="${esc(elRef(n))}" data-owner="${esc(n.owner)}" transform="translate(${r1(n.x)} ${r1(n.y)})" tabindex="0" role="button" aria-label="${esc(api.aria(n) + relText(n, ' '))}">
      <rect class="hit" x="${L ? r1(-lw - 11) : -7}" y="-8" width="${r1(lw + 18)}" height="16" rx="5"/>
      <rect class="fr" x="${L ? r1(-lw - 12) : -8}" y="-8.5" width="${r1(lw + 20)}" height="17" rx="6"/>
      ${ring}<circle class="dot" r="${r}"/>
      <text class="alabel" x="${r1(L ? -(r + 5) : r + 5)}" y="3.6"${L ? ' text-anchor="end"' : ''}>${esc(n.label)}</text></g>`;
  }

  const nodeSvg = (n, api) => (n.kind === 'stage' ? stageSvg(n, api) : n.el ? structSvg(n, api) : artSvg(n, api));
  // what a node is in the model, for the context basket (actions-ui.js maps it to a model id; a folder maps to nothing)
  const elRef = (n) => (n.kind === 'stage' ? 'stage:' + n.sid : n.piece ? 'piece:' + n.piece : 'file:' + n.path);
  // a step's state as a tiny drawing (the legend, the phase card): the same forms as on the map, small
  let iconSeq = 0;
  function stateIcon(n, R = 3) {
    const m = { id: 'ic-' + (n.sid || n.id || n.vis), vis: n.vis, frac: n.frac, upNext: n.upNext, alert: n.alert, parallel: n.parallel, R };
    const hs = stepHalo(m, 'ic' + (iconSeq++), m.vis === 'current' && !reduced());
    const tr = m.alert ? tremSvg(m, m.alert.live && !reduced()) : '';
    return `<svg class="g-ic" viewBox="-13 -13 26 26" aria-hidden="true"><g class="gs v-${esc(m.vis)}">${hs ? `<g class="${HK[m.vis] || 'hk-ink'}">${hs}</g>` : ''}${tr}${stepBody(m, R)}</g></svg>`;
  }

  // the relations a hover shows: what it reads and the ways back, then who reads it (nearest first). A relation with
  // the step right next to it along the flow line is not a line of its own: that stretch of the line is re-inked in
  // the relation's style. At most REL_MAX other lines; the rest stay lit (rings) and are named in the tooltip.
  const REL_MAX = 5;
  /* What the oval's router (helix.js ovalRoutes) is given for one hover on a flat oval layout P at zoom k: the steps
   * (body + ornaments as their clearance, phase as their region), the lines, the names as drawn at this zoom (the
   * layout keeps room for them at their largest; each grows about its own origin as style.css scales it: --ls names,
   * --ps phases and notes) and the sizes on screen (stub, arrowhead, junction dot, the stubs' minimum spacing). */
  function ovalRouteInput(P, lines, k) {
    const cl = (v, a, b) => Math.max(a, Math.min(b, v));
    const ls = Math.min(LS_MAX, Math.max(1, 0.8 / k)) / LS_MAX, ps = Math.min(PS_MAX, Math.max(1, 0.85 / k)) / PS_MAX;
    const at = (b, ox, oy, f) => ({ x0: ox + (b.x0 - ox) * f, y0: oy + (b.y0 - oy) * f, x1: ox + (b.x1 - ox) * f, y1: oy + (b.y1 - oy) * f });
    const dot = cl(2 / k, 1.9, 4.6), ends = new Set(lines.flatMap((l) => [l.a.id, l.b.id]));
    return {
      K: P.K, centre: { x: 720 * P.sx, y: 370 }, wrap: true,
      nodes: P.stages.map((n) => ({ id: n.id, x: n.x, y: n.y, s: n.s, idx: n.idx, r: ornOut(n) + 3 })),
      rels: lines.map((l) => ({ a: l.a.id, b: l.b.id, cls: l.cls })),
      // lit: the names of the steps these lines join (full strength while pointing); the rest recede (style.css is-hl)
      labels: P.stages.map((n) => Object.assign(at(n.lab, n.lab.ox ?? n.lab.x0, n.lab.oy ?? n.lab.y0, ls), { lit: ends.has(n.id), id: n.id }))
        .concat(P.regions.map((r) => Object.assign(at(r.box, r.ox ?? r.box.x0, r.oy ?? r.box.y0, ps), { lit: false })))
        .concat(P.edges.filter((e) => e.labelBox).map((e) => Object.assign(at(e.labelBox, e.ox ?? e.labelBox.x0, e.oy ?? e.labelBox.y0, ps), { lit: false }))),
      // h (how far a curve's controls reach along its end directions) is kept within 18–160 px on screen
      Z: { head: cl(5.2 / k, 4.5, 13), gap: Math.max(11 / k, 2 * dot + 6 / k), clr: 6 / k, hMin: 18 / k, hMax: 160 / k } };
  }
  function relLinesOf(G, m) {
    if (G.plain) return structRelOf(G, m);
    const src = m.kind === 'stage' ? m : G.stageNode.get(m.owner);
    const ins = m.kind === 'stage' ? m.ins : [], backs = m.kind === 'stage' ? m.backs : [];
    const outs = (m.kind === 'stage' ? m.outs : (m.readers || [])).slice().sort((p, q) => Math.abs(p.s - src.s) - Math.abs(q.s - src.s));
    const all = [...ins.map((q) => ({ a: q, b: src, cls: 'in' })), ...backs.map((w) => ({ a: w.from, b: w.to, cls: 'back' })), ...outs.map((q) => ({ a: src, b: q, cls: 'out' }))];
    // a step that both reads from and feeds the same step: one line, an arrowhead at each end ("both ways")
    const pair = (r) => [r.a.id, r.b.id].sort().join('|');
    const merged = [];
    all.forEach((r) => {
      if (r.cls === 'in' || r.cls === 'out') {
        const twin = merged.find((x) => (x.cls === 'in' || x.cls === 'out') && x.cls !== r.cls && pair(x) === pair(r));
        if (twin) { twin.cls = 'both'; return; }
      }
      merged.push(Object.assign({}, r));
    });
    const near = [], far = [], used = new Set();
    merged.forEach((r) => {
      const key = [r.a.id, r.b.id].sort().join('|');
      if (Math.abs(r.a.idx - r.b.idx) === 1 && !used.has(key)) { used.add(key); near.push(r); } else far.push(r);
    });
    const more = far.slice(REL_MAX).filter((r) => r.cls === 'out').map((r) => r.b);
    return { src, near, far: far.slice(0, REL_MAX), more };
  }

  /* Linear relations: orthogonal connectors in lanes. Every end leaves its step perpendicular to the row (up or
   * down) by a short stub from a port — the ports of one side of a step fan out to its left, ≥ LIN.sp apart, ordered
   * so connectors nest (what turns left: inner lanes leftmost; what turns right: outer lanes leftmost) — then runs
   * level in a lane of the gutter between the rows (one lane per connector, never shared, LIN.lane apart, ≥
   * LIN.clr from the flow line) and drops perpendicular into the other step. Same row: what it reads (and both ways)
   * above the row, who reads it below, ways back on the emptier side; next row: one lane in the gutter between;
   * further: down a crossing column (between a row's names and fans, or round the rows' ends) and on in a second
   * lane. The lanes of each gutter are ordered by exhaustive search for the fewest crossings (crossings are always
   * perpendicular) and the shortest drops. Routes are in world units (computed once per layout, not per zoom). */
  function routeLinear(G, m) {
    if (G.routes.has(m.id)) return G.routes.get(m.id);
    const Lz = G.lin, rows = Lz.rows;
    const { src, near, far } = relLinesOf(G, m);
    const lines = [], segs = [], ends = [];
    const end = (node, side) => { const e = { node, side, x: node.x }; ends.push(e); return e; };
    const seg = (z, A, eA, B, eB) => { const s = { z, A, eA, B, eB, lane: 0 }; segs.push(s); if (A.node) A.seg = s; if (B.node) B.seg = s; return s; };
    const cnt = {};
    let nL = 0, nR = 0;
    const usedVia = new Set();
    far.forEach((r) => {
      const a = r.a, b = r.b, ln = { cls: r.cls, a, b, chain: [] };
      lines.push(ln);
      if (a.row === b.row) {
        let side = r.cls === 'out' ? 'dn' : r.cls === 'back' ? null : 'up';
        if (!side) side = (cnt[a.row + 'up'] || 0) <= (cnt[a.row + 'dn'] || 0) ? 'up' : 'dn';
        cnt[a.row + side] = (cnt[a.row + side] || 0) + 1;
        const z = side === 'up' ? (a.row ? 'g' + (a.row - 1) : 't') : 'g' + a.row, e = side === 'up' ? 'B' : 'T';
        const EA = end(a, side), EB = end(b, side);
        ln.chain = [EA, seg(z, EA, e, EB, e), EB];
        return;
      }
      const down = a.row < b.row, top = down ? a : b, bot = down ? b : a;
      const ET = end(top, 'dn'), EB = end(bot, 'up');
      let parts;
      if (bot.row - top.row === 1) parts = [ET, seg('g' + top.row, ET, 'T', EB, 'B'), EB];
      else {
        // a crossing column: between a row's names and fans, or round the rows' ends (dearer)
        const cand = Lz.vias(top.row, bot.row).filter((x) => !usedVia.has(x)).map((x) => ({ x, c: Math.abs(top.x - x) + Math.abs(x - bot.x) }));
        cand.push({ x: Lz.colL(nL), c: Math.abs(top.x - Lz.colL(nL)) + Math.abs(Lz.colL(nL) - bot.x) + 80, side: 'L' });
        cand.push({ x: Lz.colR(nR), c: Math.abs(top.x - Lz.colR(nR)) + Math.abs(Lz.colR(nR) - bot.x) + 80, side: 'R' });
        const v = cand.sort((p, q) => p.c - q.c)[0];
        if (v.side === 'L') nL++; else if (v.side === 'R') nR++; else usedVia.add(v.x);
        const V = { x: v.x, via: true };
        parts = [ET, seg('g' + top.row, ET, 'T', V, 'B'), V, seg('g' + (bot.row - 1), V, 'T', EB, 'B'), EB];
      }
      ln.chain = down ? parts : parts.slice().reverse();
    });
    // the lanes of one gutter: the order with the fewest crossings, then the shortest drops
    const zones = new Map();
    segs.forEach((s) => { if (!zones.has(s.z)) zones.set(s.z, []); zones.get(s.z).push(s); });
    const crossV = (s, t, ls, lt) => {
      const h0 = Math.min(t.A.x, t.B.x), h1 = Math.max(t.A.x, t.B.x);
      let c = 0;
      [[s.A.x, s.eA], [s.B.x, s.eB]].forEach(([x, e]) => { if (x > h0 + 0.5 && x < h1 - 0.5 && (e === 'T' ? lt < ls : lt > ls)) c++; });
      return c;
    };
    function orderLanes(list) {
      const n = list.length;
      const cost = (perm) => {
        let c = 0;
        for (let i = 0; i < n; i++) {
          const s = list[i], l = perm[i];
          c += (s.eA === 'T' ? l + 1 : n - l) + (s.eB === 'T' ? l + 1 : n - l);
          for (let j = 0; j < n; j++) if (j !== i) {
            const t = list[j], lt = perm[j];
            c += 1000 * crossV(s, t, l, lt);
            // a drop from the upper row and a rise from the lower one in the same column must not overlap
            [[s.A.x, s.eA], [s.B.x, s.eB]].forEach(([x, e]) => [[t.A.x, t.eA], [t.B.x, t.eB]].forEach(([x2, e2]) => {
              if (e === 'T' && e2 === 'B' && Math.abs(x - x2) < LIN.lane && lt <= l) c += 50000;
            }));
          }
        }
        return c;
      };
      let best = null;
      if (n <= 7) {
        const perm = [], used = new Array(n).fill(false);
        const rec = () => {
          if (perm.length === n) { const c = cost(perm); if (!best || c < best.c) best = { c, p: perm.slice() }; return; }
          for (let l = 0; l < n; l++) if (!used[l]) { used[l] = true; perm.push(l); rec(); perm.pop(); used[l] = false; }
        };
        rec();
      } else {
        const key = (s) => (s.eA === 'T' && s.eB === 'T' ? 0 : s.eA === 'B' && s.eB === 'B' ? 2 : 1) * 1e5 + (s.eA === 'B' && s.eB === 'B' ? -1 : 1) * Math.abs(s.A.x - s.B.x);
        const idx = list.map((s, i) => i).sort((p, q) => key(list[p]) - key(list[q]));
        const p = []; idx.forEach((i, l) => { p[i] = l; });
        best = { p };
      }
      list.forEach((s, i) => { s.lane = best.p[i]; });
    }
    // ports: per step and side, ordered so the connectors nest
    function ports() {
      const by = new Map();
      ends.forEach((e) => { const k = e.node.id + e.side; if (!by.has(k)) by.set(k, []); by.get(k).push(e); });
      by.forEach((list) => {
        const q = list[0].node, side = list[0].side;
        list.forEach((e) => {
          const s = e.seg, o = s.A === e ? s.B : s.A, n = zones.get(s.z).length;
          e.h = Math.sign(o.x - q.x) || 1;
          e.dep = side === 'up' ? n - 1 - s.lane : s.lane;
        });
        const ord = [...list.filter((e) => e.h < 0).sort((p, r) => p.dep - r.dep), ...list.filter((e) => e.h > 0).sort((p, r) => r.dep - p.dep)];
        const res = side === 'up' ? (q.upRes || 0) : 0;
        ord.forEach((e, k) => { const j = res + (ord.length - 1 - k); e.x = q.x + (side === 'up' ? portUp(q, j) : portDn(q, j)); });
      });
    }
    for (let it = 0; it < 3; it++) { zones.forEach(orderLanes); ports(); }
    zones.forEach(orderLanes);
    // lane index → its place in the gutter: the lanes that touch the upper row from the top, the ones that only
    // touch the lower row from the bottom of the reserved lanes
    const slot = (s) => {
      const n = zones.get(s.z).length, N = Lz.zones(s.z);
      return s.eA === 'B' && s.eB === 'B' ? N - n + s.lane : s.lane;
    };
    const tipY = (e) => e.node.y + (e.side === 'up' ? -LIN.stub : LIN.stub);
    lines.forEach((ln) => {
      const P = [];
      ln.chain.forEach((c, i) => {
        if (c.node) { P.push([c.x, tipY(c)]); return; }
        if (c.via) return;
        const y = Lz.laneY(c.z, slot(c)), prev = ln.chain[i - 1], next = ln.chain[i + 1];
        P.push([prev.x, y], [next.x, y]);
      });
      ln.pts = P;
      ln.ea = ln.chain[0]; ln.eb = ln.chain[ln.chain.length - 1];
    });
    const need = {};
    zones.forEach((list, z) => { need[z] = list.length; });
    const sides = { up: ends.filter((e) => e.side === 'up').length, dn: ends.filter((e) => e.side === 'dn').length };
    const out = { src, near, lines, ends, need, nL, nR, sides };
    G.routes.set(m.id, out);
    return out;
  }
  // the lanes and margin columns a layout must reserve: the most any hover needs
  function linNeed(G) {
    const nd = { L: 0, R: 0, up: {}, dn: {} };
    G.nodes.forEach((n) => {
      if (n.kind !== 'stage' && !(n.readers && n.readers.length)) return;
      const r = routeLinear(G, n);
      Object.keys(r.need).forEach((z) => { nd[z] = Math.max(nd[z] || 0, r.need[z]); });
      nd.L = Math.max(nd.L, r.nL); nd.R = Math.max(nd.R, r.nR);
      const c = {};
      r.ends.forEach((e) => { const k = e.side + e.node.id; c[k] = (c[k] || 0) + 1; });
      Object.keys(c).forEach((k) => { const t = k.slice(0, 2), id = k.slice(2); nd[t][id] = Math.max(nd[t][id] || 0, c[k]); });
    });
    G.lin.rows.forEach((rw, i) => { if (nd['g' + i] == null) nd['g' + i] = 0; });
    if (nd.t == null) nd.t = 0;
    G.routes = new Map();
    return nd;
  }

  // Organic | Linear: ?layout= in the URL wins, then the remembered choice, then organic
  const LAY_KEY = 'itinerary.layout';
  function layoutPref() {
    const q = new URLSearchParams(location.search).get('layout');
    if (q === 'linear' || q === 'organic') return q;
    try { return localStorage.getItem(LAY_KEY) === 'linear' ? 'linear' : 'organic'; } catch (e) { return 'organic'; }
  }

  function create(host, api) {
    let G = null;              // the built graph
    let view = { k: 1, x: 0, y: 0 };
    let W = 0, H = 0;
    let fitted = false;
    let sxCur = 1;             // the organic map's sideways stretch (wantSx): its width follows the window's
    let hoverId = null, focusId = null, popId = null;
    let inset = 0;             // px covered by the detail panel on the right
    let saved = null;          // the view before the panel opened
    let anim = null;
    let layout = layoutPref();
    let dimension = new URLSearchParams(location.search).get('dim') === '3d' ? '3d' : '2d';
    let rotation = window.ItineraryHelix ? window.ItineraryHelix.DEFAULT_ANGLE : 0;
    let tilt = window.ItineraryHelix ? window.ItineraryHelix.DEFAULT_TILT : 0;
    /* Which map: the pipeline (time) or the code (the project's structure, buildStructure). A Jacquard project shows
     * the pipeline unless ?map=code; a plain project has only the code. regionKey: the region open on the code map. */
    let mapKind = new URLSearchParams(location.search).get('map') === 'code' ? 'code' : 'pipeline';
    let regionKey = null, regionSaved = null;
    const plainOnly = () => !!(api.mode && api.mode() === 'plain');
    const isCode = () => plainOnly() || mapKind === 'code';
    const sxable = (g) => !!g && (g.layout === 'organic' || g.layout === 'helix' || !!g.plain);
    const isHelix = () => !isCode() && dimension === '3d' && !!window.ItineraryHelix;
    const buildPipeline = (data, sx) => buildGraph(data, isHelix() ? 'organic' : layout, null, null, sx,
      isHelix() ? window.ItineraryHelix.scene(data, sx, rotation, tilt) : null);
    const LEG = (d, vb = '-12 -12 24 24') => `<svg viewBox="${vb}" aria-hidden="true">${d}</svg>`;
    // the legend teaches every state with a tiny live example (the same drawing as on the map, small)
    const lgState = (vis, frac, extra) => stateIcon(Object.assign({ id: 'lg-' + vis + (extra ? '-m' : ''), vis, frac }, extra || {}));
    const blurs = BLURS().map((b) => `<filter id="g-blur-${String(b).replace('.', '_')}" x="-60%" y="-60%" width="220%" height="220%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${b}"/></filter>`).join('')
      + [30, 44].map((b) => `<filter id="g-v${b}" x="-40%" y="-40%" width="180%" height="180%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${b}"/></filter>`).join('');

    const layBtn = (m, label, title) => `<button type="button" class="vt" data-maplayout="${m}" aria-pressed="${layout === m}" title="${title}">${label}</button>`;
    host.innerHTML = `<svg class="g-svg" xmlns="http://www.w3.org/2000/svg" aria-labelledby="g-title" role="group">
        <title id="g-title">The pipeline as a map: steps and the files they make</title>
        <defs>
          <marker id="g-arr" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M1.6 1.8 L6 4 L1.6 6.2" fill="none" stroke="context-stroke" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/></marker>
          ${blurs}
          <pattern id="g-hatch" width="2.6" height="2.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="co-hatch-l" width="1.1" height="2.6"/></pattern>
        </defs>
        <g class="g-vp"><g class="g-history"></g><g class="g-tints" aria-hidden="true"></g><g class="g-regions"></g><g class="g-edges"></g><g class="g-rails" aria-hidden="true"></g><g class="g-nodes"></g><g class="g-ovl" aria-hidden="true"></g></g>
      </svg>
      <div class="g-cellwrap" hidden><div class="g-cellbody"></div><div class="g-cell-link" aria-hidden="true"></div>
        <div class="g-cellcard" role="dialog" aria-modal="false" aria-labelledby="g-cell-title"></div></div>
      <div class="g-lenswrap" hidden><div class="g-lenshost"></div></div>
      <div class="g-tip" role="tooltip" id="g-tip" hidden></div>
      <div class="g-pop" id="g-pop" role="dialog" aria-label="File or folder" hidden></div>
      <div class="g-dock">
        <div class="g-mv">
          <button type="button" class="g-mv-b" aria-haspopup="true" aria-expanded="false" aria-controls="g-mv-panel" aria-label="Map view: ${layout === 'linear' ? 'Linear' : 'Organic'} layout" title="Map view: map, layout, key"><span class="g-mv-t">${layout === 'linear' ? 'Linear' : 'Organic'}</span><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg></button>
          <div class="g-mv-panel" id="g-mv-panel" role="group" aria-label="Map view" hidden>
            <div class="mv-sec g-mv-kind" hidden><span class="mv-h" id="g-mv-kh">Map</span>
              <div class="vtoggle ltoggle" role="group" aria-labelledby="g-mv-kh"><button type="button" class="vt" data-mapkind="pipeline" aria-pressed="true" title="The pipeline: its phases and steps">Pipeline</button><button type="button" class="vt" data-mapkind="code" aria-pressed="false" title="The code: its regions, files, imports and calls">Code</button></div></div>
            <div class="mv-sec g-mv-lay"><span class="mv-h" id="g-mv-lh">Layout</span>
              <div class="vtoggle ltoggle" role="group" aria-labelledby="g-mv-lh">${layBtn('organic', 'Organic', 'A closed oval with a loop for each piece')}${layBtn('linear', 'Linear', 'Rows and right angles')}</div></div>
            <div class="mv-sec g-mv-dim"><span class="mv-h" id="g-mv-dh">Dimensions</span><div class="vtoggle ltoggle" role="group" aria-labelledby="g-mv-dh"><button type="button" class="vt" data-mapdim="2d" aria-pressed="${dimension === '2d'}">2D</button><button type="button" class="vt" data-mapdim="3d" aria-pressed="${dimension === '3d'}">3D</button></div></div>
            <button type="button" class="mv-item" data-mv="now"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="2.6"/><circle cx="12" cy="12" r="7.5"/></svg><span class="mv-now-t">Centre on current work</span></button>
            <div class="mv-sec"><button type="button" class="mv-disc" aria-expanded="false" aria-controls="g-mv-key">Key<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg></button>
              <div class="g-key" id="g-mv-key" hidden>
          <div class="lg-row">
            <span class="lg-future">${lgState('future')}Not started</span>
            <span class="lg-next">${lgState('next')}Up next</span>
            <span class="lg-partial">${lgState('partial', 1 / 3)}Partly done</span>
            <span class="lg-done">${lgState('done')}Done</span>
            <span class="lg-now">${lgState('current')}Working now</span>
            <span class="lg-wait">${lgState('waiting')}Waiting for you</span>
            <span class="lg-skip">${lgState('skipped')}Skipped</span>
          </div>
          <div class="lg-more lg-grow">
            <span class="lg-mo">Six faint tints identify phases 01–06.</span>
            <span class="lg-mo lg-helix">3D: time rises · one turn per recorded pass · drag sideways to rotate, vertically to tilt · ← / → rotate, ↑ / ↓ tilt · Shift+drag or Shift+arrows to pan · wheel to zoom · 0 to reset. Earlier turns are records, not snapshots of past code. Dotted turn: a possible next change.</span>
            <span class="lg-mo lg-mo-k">A step grows with its phase</span>
            ${['01 the ground rules', '02 + the scope', '03 + the structure', '04 + the pieces', '05 + tested increments', '06 + checked and sealed']
              .map((t, i) => `<span class="lg-mo">${LEG(planetSvg('done', 0, 0, 3, i), '-10 -10 20 20')}${t}</span>`).join('')}
          </div>
                <div class="lg-more">
            <span class="lg-mo lg-mo-k">Motion</span>
            <span class="lg-mo">${lgState('current', null, { R: 3 })}breathes · working</span>
            <span class="lg-mo">${lgState('partial', 0.5, { alert: { kind: 'block', level: 0.75, live: true } })}trembles · needs attention</span>
            <span class="lg-mo">${lgState('next', null, { parallel: true })}turns · up next, parallel helpers</span>
            <span class="lg-mo">still · the rest</span>
            <span class="lg-br"></span>
            <span class="lg-mo lg-mo-k">Point at a step</span>
            <span class="lg-mo lg-rel">${LEG('<path class="lg-base" d="M-13 8 H13"/><circle class="lg-c" cx="-8" cy="8" r="2.2"/><circle class="lg-c" cx="8" cy="8" r="2.2"/><path class="lg-stub" d="M-8 5 V-2"/><path class="lg-stub" d="M8 5 V-2"/><path class="lg-in" d="M-6 -2 H5.6" marker-end="url(#g-arr)"/><circle class="lg-j" cx="-8" cy="-2" r="1.3"/><circle class="lg-j" cx="8" cy="-2" r="1.3"/>', '-14 -6 28 17')}what it reads <i>(arrow at the step)</i></span>
            <span class="lg-mo lg-rel">${LEG('<path class="lg-base" d="M-13 8 H13"/><circle class="lg-c" cx="-8" cy="8" r="2.2"/><circle class="lg-c" cx="8" cy="8" r="2.2"/><path class="lg-stub" d="M-8 5 V-2"/><path class="lg-stub" d="M8 5 V-2"/><path class="lg-out" d="M-6 -2 H5.6" marker-end="url(#g-arr)"/><circle class="lg-j" cx="-8" cy="-2" r="1.3"/><circle class="lg-j" cx="8" cy="-2" r="1.3"/>', '-14 -6 28 17')}who reads it <i>(arrow at the reader)</i></span>
            <span class="lg-mo lg-rel">${LEG('<path class="lg-base" d="M-13 8 H13"/><circle class="lg-c" cx="-8" cy="8" r="2.2"/><circle class="lg-c" cx="8" cy="8" r="2.2"/><path class="lg-stub" d="M-8 5 V-2"/><path class="lg-stub" d="M8 5 V-2"/><path class="lg-back" d="M6 -2 H-5.6" marker-end="url(#g-arr)"/><circle class="lg-j" cx="-8" cy="-2" r="1.3"/><circle class="lg-j" cx="8" cy="-2" r="1.3"/>', '-14 -6 28 17')}way back</span>
            <span class="lg-mo">${LEG('<circle class="lg-c" cx="0" cy="0" r="3"/><circle class="lg-ring" cx="0" cy="0" r="6.5"/>')}lit · related</span>
            <span class="lg-br"></span>
            <span class="lg-files">${LEG('<path class="lg-tree" d="M-7 -8 V5 H-2"/><circle class="dot" cx="1" cy="5" r="2.2"/><path class="lg-tree" d="M-7 -1 H-2"/><circle class="dot" cx="1" cy="-1" r="2.2"/>')}Files and folders (zoom in, or point at a step)</span>
                </div>
          <div class="lg-row lg-code" hidden>
            <span>${LEG(planetSvg('done', 0, 0, 5))}Region</span>
            <span>${LEG(planetSvg('done', -4, 0, 2.4) + planetSvg('done', 5, 0, 4.2))}File · larger, more connected</span>
            <span>${LEG(planetSvg('current', 0, 0, 3.6))}Changed recently</span>
            <span>${LEG(planetSvg('later', 0, 0, 3.4))}Connected with nothing</span>
          </div>
          <div class="lg-more lg-code" hidden>
            <span class="lg-mo lg-mo-k">Point at a file</span>
            <span class="lg-mo lg-rel">${LEG('<circle class="lg-c" cx="-8" cy="8" r="2.2"/><circle class="lg-c" cx="8" cy="8" r="2.2"/><path class="lg-stub" d="M-8 5 V-2"/><path class="lg-stub" d="M8 5 V-2"/><path class="lg-in" d="M-6 -2 H5.6" marker-end="url(#g-arr)"/><circle class="lg-j" cx="-8" cy="-2" r="1.3"/><circle class="lg-j" cx="8" cy="-2" r="1.3"/>', '-14 -6 28 17')}what it imports and calls <i>(arrow at the file)</i></span>
            <span class="lg-mo lg-rel">${LEG('<circle class="lg-c" cx="-8" cy="8" r="2.2"/><circle class="lg-c" cx="8" cy="8" r="2.2"/><path class="lg-stub" d="M-8 5 V-2"/><path class="lg-stub" d="M8 5 V-2"/><path class="lg-out" d="M-6 -2 H5.6" marker-end="url(#g-arr)"/><circle class="lg-j" cx="-8" cy="-2" r="1.3"/><circle class="lg-j" cx="8" cy="-2" r="1.3"/>', '-14 -6 28 17')}what imports and calls it</span>
            <span class="lg-br"></span>
            <span class="lg-mo">${LEG('<path class="lg-rl" d="M-12 2 Q0 9 12 2"/>', '-14 -4 28 14')}between regions · thicker, more evidence</span>
            <span class="lg-mo">Open a region: its files by name</span>
          </div>
              </div></div>
          </div>
        </div>
        <button type="button" class="g-fit" aria-label="Fit the whole map" title="Fit the whole map (0)"><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="13" rx="1.5"/><path d="M6.6 6.6 4.2 4.2M4.2 6.4V4.2h2.2M9.4 6.6l2.4-2.4M9.6 4.2h2.2v2.2M6.6 9.4l-2.4 2.4M4.2 9.6v2.2h2.2M9.4 9.4l2.4 2.4M11.8 9.6v2.2H9.6"/></svg></button>
      </div>`;
    const svg = host.querySelector('.g-svg');
    const vp = host.querySelector('.g-vp');
    const gR = host.querySelector('.g-regions'), gE = host.querySelector('.g-edges'), gN = host.querySelector('.g-nodes'), gL = host.querySelector('.g-rails'), gO = host.querySelector('.g-ovl');
    const gH = host.querySelector('.g-history'), gT = host.querySelector('.g-tints');
    const tip = host.querySelector('.g-tip'), pop = host.querySelector('.g-pop');
    const cellWrap = host.querySelector('.g-cellwrap'), cellBody = host.querySelector('.g-cellbody'), cellCard = host.querySelector('.g-cellcard'), cellLink = host.querySelector('.g-cell-link');
    const lensWrap = host.querySelector('.g-lenswrap'), lensHost = host.querySelector('.g-lenshost');
    const svgTitle = host.querySelector('#g-title');
    const PIPE_TITLE = svgTitle.textContent, CODE_TITLE = 'The code as a map: its regions, their files and the imports and calls between them';

    // ── view transform ──
    // a docked composer (Ask / Brief / Change) takes the right edge while a cell or the lens is open: they lay out in the rest
    let dockPx = 0, dockWanted = false;
    const visW = () => Math.max(120, W - inset - (dockWanted ? dockPx : 0));
    const kMin = () => {
      const min = Math.min(0.3, fitK() * 0.8);
      // Zoom out far enough to see recorded passes, while Fit favours the readable current turn.
      return isHelix() && G ? Math.min(min, visW() / G.extent.w * .85, H / G.extent.h * .85) : min;
    };
    // file pebbles and their labels show only well past the fitted view (relative to it, so a larger or smaller map
    // or pane doesn't change that), and never below the scale where the pebbles are drawn at their true size
    const lodK = () => Math.min(K_MAX * 0.9, Math.max(LOD_MIN, fitK() * LOD_REL));
    const clampK = (k) => Math.min(K_MAX, Math.max(kMin(), k));
    // keep at least a part of the map on screen
    function clampView(v) {
      if (!G) return v;
      const b = G.extent, m = 90;
      const x = Math.min(visW() - m - b.x * v.k, Math.max(m - (b.x + b.w) * v.k, v.x));
      const y = Math.min(H - m - b.y * v.k, Math.max(m - (b.y + b.h) * v.k, v.y));
      return { k: v.k, x, y };
    }
    function apply() {
      view = clampView(view);
      vp.setAttribute('transform', `translate(${r1(view.x)} ${r1(view.y)}) scale(${Math.round(view.k * 1000) / 1000})`);
      svg.classList.toggle('lod-1', view.k >= lodK());
      svg.classList.toggle('lod-0', view.k < 0.42);
      svg.style.setProperty('--ls', Math.min(isHelix() ? 2.4 : LS_MAX, Math.max(1, (isHelix() ? 1 : 0.8) / view.k)).toFixed(3));
      svg.style.setProperty('--ps', Math.min(isHelix() ? 2.2 : PS_MAX, Math.max(1, (isHelix() ? 1 : 0.85) / view.k)).toFixed(3));
      svg.style.setProperty('--hw', Math.min(0.75, Math.max(0.4, 0.62 * view.k)).toFixed(2));   // halo strands: finer when far away
      svg.style.setProperty('--vk', (Math.round(view.k * 1000) / 1000).toString());   // halo hairlines: px on screen (style.css)
      if (relFor && zoomStep() !== relStep && G.byId.get(relFor)) highlight(relFor);
      if (G && warmStep !== null && zoomStep() !== warmStep) warm();
      if (tipFor) placeTip(tipFor);
      if (popId) placePop();
      if (cellId) placeCell();
    }
    function animateTo(target, ms = 420) {
      if (anim) cancelAnimationFrame(anim);
      target = clampView(target);
      if (reduced() || ms === 0) { view = target; apply(); return; }
      const from = Object.assign({}, view), t0 = performance.now();
      const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
      const step = (now) => {
        const t = Math.min(1, (now - t0) / ms), e = ease(t);
        view = { k: from.k + (target.k - from.k) * e, x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e };
        apply();
        anim = t < 1 ? requestAnimationFrame(step) : null;
      };
      anim = requestAnimationFrame(step);
    }
    function zoomAt(px, py, factor, animate) {
      const k = clampK(view.k * factor);
      const f = k / view.k;
      const t = { k, x: px - (px - view.x) * f, y: py - (py - view.y) * f };
      if (animate) animateTo(t, 260); else { if (anim) { cancelAnimationFrame(anim); anim = null; } view = t; apply(); }
    }
    const PADB = 62;           // the cell and the phase card keep clear of the bottom band (the legend, the fit button)
    // the fitted map keeps clear of the bottom band as it is drawn: the dock (Map view menu + fit button) —
    // measured. The key lives in the Map view menu now, so no key strip takes canvas any more
    const CTLB = 6;            // the dock's distance from the bottom edge (style.css)
    function bandB() {
      const c = host.querySelector('.g-dock');
      return (c ? c.offsetHeight + CTLB : 0) + 4;
    }
    const PADT = 10, PADX = 18;  // the fit's air above the map and at its sides
    // what the fit frames vertically: the bounds — organic: at least the stroke with a fixed band for the names above
    // and below it (vfit), so the height fitted, and with it every step's height on screen, does not change with the
    // names' places as the map is stretched
    function vFrame(g = G) {
      const b = g.bounds;
      if (!g.vfit) return { y: b.y, h: b.h };
      const y0 = Math.min(b.y, g.vfit.y0), y1 = Math.max(b.y + b.h, g.vfit.y1);
      return { y: y0, h: y1 - y0 };
    }
    function fitK() {
      if (!G || !W || !H) return 1;
      const b = G.bounds;
      return Math.min(K_MAX, Math.min((visW() - PADX * 2) / b.w, (H - PADT - bandB()) / vFrame().h));
    }
    /* The window's width: the organic map keeps its height (fitted by it, as ever: nodes, names and their sizes stay
     * put vertically) and is stretched sideways to fill the width — its layout's x, not a zoom (circles stay round,
     * names keep their size; the names and trees are placed afresh on the stretched stroke). Within SXR; beyond it
     * the fit falls back to the uniform scale. Only while the map is as fitted (a view the reader zoomed or panned is
     * kept, layout and all); "fit" (button, key 0) stretches it to the window again. */
    const SXR = [0.5, 3.2];
    // the map's width on screen when fitted by its height, and the width it should fill (a hair narrower than the
    // pane, so the height, not the width, sets the fitted scale)
    const sxClamp = (v) => Math.max(SXR[0], Math.min(SXR[1], Math.round(v * 1000) / 1000));
    const fitWOf = (g) => g.bounds.w * Math.min(K_MAX, (H - PADT - bandB()) / vFrame(g).h);
    const goalW = () => (visW() - PADX * 2) * 0.985;
    function wantSx() {
      if (!sxable(G) || !W || !H) return sxCur;
      return sxClamp(G.sx * goalW() / fitWOf(G));
    }
    // the stretch for this window, from the unstretched map every time (the same window → the same map): a first
    // guess in proportion, then the line through the two (the names do not stretch, so the width is not quite
    // proportional to it)
    function stretch(data) {
      const buildAt = (sx) => (G.plain ? buildStructure(data, sx, regionKey) : buildPipeline(data, sx));
      const g1 = G.sx === 1 ? G : buildAt(1), w1 = fitWOf(g1);
      const s1 = sxClamp(goalW() / w1);
      let sx = s1, g = s1 === 1 ? g1 : buildAt(s1);
      if (Math.abs(s1 - 1) > 0.01) { const w2 = fitWOf(g); if (Math.abs(w2 - w1) > 1) sx = sxClamp(1 + (goalW() - w1) * (s1 - 1) / (w2 - w1)); }
      if (sx !== s1) g = sx === 1 ? g1 : buildAt(sx);
      sxCur = sx; G = g;
    }
    // fit: stretched to the window again (rebuilt when that changes it), the whole map in view
    function refit(ms) {
      if (sxable(G) && Math.abs(wantSx() - G.sx) / G.sx >= 0.01) { fitted = false; fitSnap = null; render(); return; }
      animateTo(fitView(), ms);
    }
    function fitView() {
      if (!G) return view;
      const b = G.bounds, k = fitK(), hb = H - PADT - bandB(), f = vFrame();
      return { k, x: (visW() - b.w * k) / 2 - b.x * k, y: PADT + (hb - f.h * k) / 2 - f.y * k };
    }
    function centreOn(n, k, dx = 30, dy = 30) {
      return { k, x: visW() / 2 - (n.x + dx) * k, y: (H - PADB) / 2 - (n.y + dy) * k };
    }
    // as close to a target as possible without showing empty space past the map's edges
    function contain(v) {
      const b = G.extent, w = visW(), h = H - PADB;
      const ax = (lo, hi, val) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, val)));
      return { k: v.k, x: ax(w - (b.x + b.w) * v.k, -b.x * v.k, v.x), y: ax(h - (b.y + b.h) * v.k, -b.y * v.k, v.y) };
    }
    const nowNode = () => {
      if (G && G.plain) return G.now;
      const c = api.currentStage();
      return (c && G && G.stageNode.get(c)) || (G && G.nodes[0]);
    };
    // first look: the whole map, then a gentle drift towards where the project is now
    // the first view is kept as long as nobody has moved the map: if the map or its pane changes size meanwhile
    // (the self-hosted face loading, the header settling), the whole-map view is fitted again
    let fitSnap = null;
    const untouched = () => !!fitSnap && view.k === fitSnap.k && view.x === fitSnap.x && view.y === fitSnap.y && !cellId;
    function initialView() {
      if (!G || !W || !H) return;
      fitted = true;
      const f = fitView();
      view = f; apply();
      fitSnap = f;
      const n = nowNode();
      // only when the whole map is too small to read does it drift towards "now"
      if (isHelix() || !n || (f.k >= 0.42 || visW() >= 620) || api.keepFit && api.keepFit()) return;   // helix already enlarges its labels; keep every phase in view
      const k = Math.min(1, f.k * 1.3);
      if (k > f.k * 1.05) setTimeout(() => { if (view.k === f.k && view.x === f.x) animateTo(contain(centreOn(n, k)), 1100); }, reduced() ? 0 : 700);
    }

    // ── render ──
    let camMoved = false;      // set by a camera turn (3D): render keeps an open cell on its step and turns its satellites
    function render() {
      const turned = camMoved;
      try { renderNow(); } finally { if (turned) camMoved = false; }
    }
    function renderNow() {
      if (lens && lensFrom) lens.refresh();
      const data = api.data();
      const code = isCode();
      if (code) {
        // the code map: the overview or one region (a region gone from the structure closes)
        if (regionKey && !structIndexOf(data.structure || {}).region.has(regionKey)) { regionKey = null; regionSaved = null; if (api.cellFocus) api.cellFocus(null); }
        G = buildStructure(data, sxCur, regionKey);
        if ((!fitted || untouched()) && W && H && Math.abs(wantSx() - G.sx) / G.sx >= 0.01) stretch(data);
        const g = G;
        g.adj = { get: (id) => (g.byId.has(id) ? new Set(related(g.byId.get(id)).keys()) : undefined) };
      } else if (layout === 'linear' && !isHelix()) {
        // the gutters are made as tall as the most lanes any hover needs (routing depends only on the x layout); the
        // lanes are sized for the scale the map will be fitted at (two rounds: the fit depends a little on them)
        let kd = G && G.layout === 'linear' ? G.kd : 0.45;
        for (let it = 0; it < 3; it++) {
          G = buildGraph(data, layout, null, kd);
          G = buildGraph(data, layout, linNeed(G), kd);
          const k = W && H ? fitK() : kd;
          if (Math.abs(k - kd) / kd < 0.04) break;
          kd = k;
        }
      } else {
        G = buildPipeline(data, sxCur);
        // as fitted: stretched to the window (rebuilt only when the window asks for a clearly different stretch)
        if ((!fitted || untouched()) && W && H && Math.abs(wantSx() - G.sx) / G.sx >= 0.01) stretch(data);
      }
      svg.dataset.layout = code ? 'structure' : G.layout;
      svg.classList.toggle('is-code', code);
      if (svgTitle.textContent !== (code ? CODE_TITLE : PIPE_TITLE)) { svgTitle.textContent = code ? CODE_TITLE : PIPE_TITLE; host.setAttribute('aria-label', code ? 'Map of the code' : 'Map of the pipeline'); }
      syncMenu();
      drawTrackContext();
      relMemo = new Map(); strokeGrid = null; warmStep = null;
      if (code) { gR.innerHTML = ''; gE.innerHTML = structEdgesSvg(G); } else gR.innerHTML = G.regions.map((r) => {
        const st = api.phaseStatus(r.ph.id);
        return `<g class="g-region ph-${esc(st)}"><text class="plabel" x="${r1(r.lx)}" y="${r1(r.ly)}" text-anchor="${r.anchor || 'start'}" style="transform-origin:${r1(r.ox ?? r.lx)}px ${r1(r.oy ?? r.ly)}px"><tspan class="pnum">${String(r.index + 1).padStart(2, '0')}</tspan><tspan dx="9">${esc(r.lines[0])}</tspan>${r.lines[1] ? `<tspan x="${r1(r.anchor === 'end' ? r.lx : r.lx + r.numW)}" dy="13">${esc(r.lines[1])}</tspan>` : ''}</text></g>`;
      }).join('');
      if (!code) gE.innerHTML = G.edges.map((e) => `<g class="ge ${e.cls}${e.hover ? ' is-hover' : ''}" data-a="${esc(e.a)}" data-b="${esc(e.b)}"${e.owner ? ` data-owner="${esc(e.owner)}"` : ''}>${e.d ? `<path d="${e.d}"${e.opacity == null ? '' : ` opacity="${e.opacity.toFixed(3)}"`}${e.arrow ? ' marker-end="url(#g-arr)"' : ''}/>` : ''}${e.label ? `<text class="elabel${e.always ? ' is-always' : ''}" x="${r1(e.lx)}" y="${r1(e.ly)}" text-anchor="${e.anchor || 'middle'}" style="transform-origin:${r1(e.ox ?? e.lx)}px ${r1(e.oy ?? e.ly)}px">${(e.labelLines || [e.label]).map((line, i) => `<tspan x="${r1(e.lx)}" dy="${i ? 12 : 0}">${esc(line)}</tspan>`).join('')}</text>` : ''}</g>`).join('');
      const hadFocus = document.activeElement && gN.contains(document.activeElement) ? document.activeElement.dataset.id : null;
      gN.innerHTML = G.nodes.map((n) => nodeSvg(n, api)).join('');
      select(api.selected());
      if ((!fitted || untouched()) && W && H) initialView();
      if (hadFocus) { const el = gN.querySelector(`[data-id="${CSS.escape(hadFocus)}"]`); if (el) el.focus({ preventScroll: true }); }
      if (cellPhase) {
        if (!phaseNodes(cellPhase).length) closeCell({ instant: true, focus: false });
        else { const sc = cellCard.scrollTop; fillCell(null); highlightPhase(cellPhase); cellCard.scrollTop = sc; }
      } else if (cellId) {
        const n = G.byId.get(cellId);
        if (!n) closeCell({ instant: true, focus: false });
        else if (camMoved && cellGeo && cellGeo.three) {
          // the camera turned with the cell open: the step stays where the cell is, its satellites turn round it
          if (anim) { cancelAnimationFrame(anim); anim = null; }
          view = { k: view.k, x: cellGeo.cx - n.x * view.k, y: cellGeo.cy - n.y * view.k };
          orbitCell(n); markCell(cellId); highlight(cellId);
        } else {
          const inCard = cellCard.contains(document.activeElement), sc = cellCard.scrollTop;
          fillCell(n); markCell(cellId); highlight(cellId); cellCard.scrollTop = sc;
          if (inCard) { const t = cellCard.querySelector('#g-cell-title'); if (t) t.focus({ preventScroll: true }); }
        }
      } else if (drag && drag.rotate && drag.relation) highlight(drag.relation);
      else if (hoverId) highlight(hoverId);
      else highlight(hadFocus || null); // never leave old connector geometry after a camera rebuild
      if (popId) { if (!G.byId.get(popId)) closePop(); else gN.querySelectorAll('.gn').forEach((el) => el.classList.toggle('is-popped', el.dataset.id === popId)); }
      drawOverlay();
      apply();
      warm();
    }

    function drawTrackContext() {
      const HG = window.ItineraryHelix;
      gH.innerHTML = ''; gT.innerHTML = '';
      if (!HG || !G || G.plain) return;
      gT.innerHTML = G.regions.map((r) => {
        const own = G.stages.filter((n) => n.phase.id === r.ph.id);
        if (!own.length) return '';
        return `<path d="${G.K.d(Math.max(0, own[0].s - 50), Math.min(G.K.L, own[own.length - 1].s + 50))}" stroke="${HG.COLOURS[r.index % 6]}"/>`;
      }).join('');
      if (!G.scene) return;
      gH.innerHTML = G.scene.turns.map((turn) => {
        const future = turn.status === 'future';
        const title = future ? 'Possible next pass; no work or completion is implied' : turn.current ? 'Current project state' : `Recorded pass: ${turn.title || turn.label} (${turn.status}). Historical step states are not available.`;
        return `<g class="h-turn${turn.current ? ' h-current' : future ? ' h-future' : ' h-past'}" data-pass="${esc(turn.id)}"><title>${esc(title)}</title><path class="h-plane" d="${turn.plane}"/>${turn.current ? '' : `<path class="h-track" d="${turn.d}"/>${turn.markers.map((m) => `<g class="h-marker" transform="translate(${r1(m.x)} ${r1(m.y)})">${planetSvg('later', 0, 0, 4 * m.scale, m.level)}</g>`).join('')}`}<text class="h-label" x="${r1(turn.labelX)}" y="${r1(turn.labelY)}" text-anchor="middle" style="transform-origin:${r1(turn.labelX)}px ${r1(turn.labelY)}px">${esc(turn.label)}${turn.current ? ' · current' : ''}</text></g>`;
      }).join('') + G.scene.coils.map((coil) => `<path class="h-coil${coil.done ? ' is-done' : ''}" d="${coil.d}"><title>${esc(coil.id + ': ' + coil.title)}${coil.done ? ' · done' : ''}</title></path>`).join('');
    }

    /* ── a change's scope on the code map (changes-ui.js; CHANGE-LOOP.md) ──
     * Only while the person shows it: { files: Map path → { role, status, untested }, regions: Map key → aggregate }.
     * touch: a solid ring · verify: an outline ring · frozen: a hatched ring · untested: a small open triangle; the ring
     * takes the loop's status colour (unknown grey, red, green, regressed amber). A region (the overview, the landmarks
     * round an open region) aggregates its files: the strongest role's ring, the worst status, the counts under it.
     * Drawn on top of the nodes and never hit-tested (the nodes underneath keep every click and key). */
    let ovl = null;
    const ovRing = (role, st, r) => (role === 'frozen'
      ? `<circle class="co-hatch${st}" r="${r1(r)}"/><circle class="co-ring co-frozen${st}" r="${r1(r + 1.9)}"/>`
      : `<circle class="co-ring co-${role}${st}" r="${r1(r)}"/>`);
    function drawOverlay() {
      const on = !!(ovl && G && G.plain);
      svg.classList.toggle('has-chg', on);
      gN.querySelectorAll('.chg-in').forEach((n) => n.classList.remove('chg-in'));
      if (!on) { if (gO.innerHTML) gO.innerHTML = ''; return; }
      const mark = (n) => { const g = gN.querySelector(`[data-id="${CSS.escape(n.id)}"]`); if (g) g.classList.add('chg-in'); };
      let h = '';
      G.nodes.forEach((n) => {
        if (n.kind === 'sfile') {
          const v = ovl.files && ovl.files.get(n.path);
          if (!v) return;
          const st = v.status ? ' st-' + v.status : '', R = n.R;
          h += `<g class="co co-${v.role}" transform="translate(${r1(n.x)} ${r1(n.y)})">${ovRing(v.role, st, R + 3.4)}${v.untested ? `<path class="co-untested" d="M${r1(-R - 6.5)} ${r1(-R - 0.5)}l2.7 -4.6 2.7 4.6z"/>` : ''}</g>`;
          mark(n);
        } else if (n.kind === 'region') {
          const g = ovl.regions && ovl.regions.get(n.key);
          if (!g || !(g.n || g.new)) return;
          const st = g.status ? ' st-' + g.status : '', R = n.R;
          const words = [g.touch && `${g.touch} touch`, g.new && `${g.new} new`, g.verify && `${g.verify} verify`, g.frozen && `${g.frozen} frozen`].filter(Boolean).join(' · ');
          // a file the change will create lives here: a dashed ring outside (it is not on the map yet)
          h += `<g class="co co-reg co-${g.role}" transform="translate(${r1(n.x)} ${r1(n.y)})">${g.n ? ovRing(g.role, st, R + 6) : ''}${g.new ? `<circle class="co-ring co-new" r="${r1(R + (g.n ? 9.5 : 6))}"/>` : ''}${g.untested ? `<path class="co-untested" d="M${r1(-R - 9.5)} ${r1(-R - 1)}l3 -5.2 3 5.2z"/>` : ''}<text class="co-count" x="0" y="${r1((n.cr || R + 8) + 13)}" text-anchor="middle">${esc(words)}</text></g>`;
          mark(n);
        }
      });
      gO.innerHTML = h;
    }
    // the scope in view: the files it names (or their regions on the overview), fitted with some air
    function frameOverlay(ms = 520) {
      if (!ovl || !G || !G.plain || !W || !H) return;
      const ns = G.nodes.filter((n) => (n.kind === 'sfile' && ovl.files && ovl.files.has(n.path)) || (n.kind === 'region' && ovl.regions && ovl.regions.has(n.key) && !n.landmark));
      if (!ns.length) return;
      const pad = 40, x0 = Math.min(...ns.map((n) => n.x - n.R - 30)), x1 = Math.max(...ns.map((n) => n.x + n.R + 30));
      const y0 = Math.min(...ns.map((n) => n.y - n.R - 30)), y1 = Math.max(...ns.map((n) => n.y + n.R + 30));
      const hb = H - PADT - bandB();
      // the change panel (a docked card on the right) keeps its part of the pane: the scope is framed left of it
      const vw = Math.max(240, visW() - (dockWanted ? 0 : measureDock()));
      const k = Math.min(K_MAX, Math.max(Math.min(fitK(), 0.9 * (vw - pad * 2) / Math.max(1, x1 - x0)), Math.min(1.6, (vw - pad * 2) / Math.max(1, x1 - x0), (hb - pad * 2) / Math.max(1, y1 - y0))));
      animateTo({ k, x: vw / 2 - ((x0 + x1) / 2) * k, y: PADT + hb / 2 - ((y0 + y1) / 2) * k }, ms);
    }
    let selSid = null, hlOwner = null;
    function select(sid) {
      selSid = sid || null;
      gN.querySelectorAll('.is-sel').forEach((el) => el.classList.remove('is-sel'));
      const el = sid && gN.querySelector(`[data-id="${CSS.escape('s:' + sid)}"]`);
      if (el) el.classList.add('is-sel');
      showTrees();
    }
    // level of detail: a step's files show while it is pointed at, focused or open in the panel (and when zoomed in)
    function showTrees() {
      const own = new Set([selSid, hlOwner].filter(Boolean));
      [...gN.querySelectorAll('.ga'), ...gE.querySelectorAll('.e-sat')].forEach((el) => el.classList.toggle('show', own.has(el.dataset.owner)));
    }

    // ── neighbourhood highlight + tooltip ──
    // pointing at a step: it, what it reads, who reads it and the ways back (a file: its step and the steps that read it)
    function related(n) {
      const r = new Map([[n.id, 'src']]);
      if (G.plain) { structRelOf(G, n).list.forEach((x) => r.set(x.q.id, x.reads ? 'in' : 'out')); return r; }
      const put = (q, role) => { if (q && !r.has(q.id)) r.set(q.id, role); };
      if (n.kind === 'stage') {
        n.ins.forEach((q) => put(q, 'in'));
        n.outs.forEach((q) => put(q, 'out'));
        n.backs.forEach((w) => { put(w.from, 'back'); put(w.to, 'back'); });
      } else {
        put(G.stageNode.get(n.owner), 'writer');
        (n.readers || []).forEach((q) => put(q, 'out'));
      }
      return r;
    }
    function highlight(id) {
      const nb0 = id && G && G.adj.get(id);
      const n = nb0 && G.byId.get(id);
      hlOwner = n ? (n.kind === 'stage' ? n.sid : n.owner) : null;
      // pointing: the node, what it is related to and its own file tree (the rest dims); a cell: its neighbourhood
      const rel = n && !svg.classList.contains('is-cellmode') ? related(n) : null;
      const nb = n ? new Set(rel ? rel.keys() : nb0) : null;
      if (nb && hlOwner) { nb.add('s:' + hlOwner); G.nodes.forEach((m) => { if (m.owner === hlOwner) nb.add(m.id); }); }
      svg.classList.toggle('is-hl', !!nb);
      gN.querySelectorAll('.gn').forEach((el) => {
        const k = el.dataset.id;
        el.classList.toggle('on', !!nb && nb.has(k));
        el.classList.toggle('rel', !!rel && k !== id && rel.has(k));
        el.classList.toggle('rel-src', !!rel && k === id);
      });
      gE.querySelectorAll('.ge').forEach((el) => {
        const a = el.dataset.a === id, b = el.dataset.b === id;
        el.classList.toggle('on', !!nb && (a || b || (!!hlOwner && el.dataset.owner === hlOwner)));
      });
      gL.innerHTML = rel ? relSvg(n, rel) : '';
      relFor = rel ? id : null; relStep = zoomStep();
      showTrees();
    }
    /* Relations, while a step (or a file) is pointed at — lift-off stubs and direct chords, never a copy of the
     * stroke: every step involved lifts off the stroke by a short stub along its outward normal (the exterior side,
     * the names' free band; turned to the other side only where a name sits there), ending in a small junction dot.
     * One chord per relation joins two stub tips: straight, unless a straight line would pass within ~16 px of the
     * stroke, a circle or a name — then one gentle quadratic arc, bulging away (outward when it is a toss-up); it is
     * never routed along the stroke. Reads: solid ink, arrowhead at the pointed step's stub; read by: dotted grey,
     * arrowhead at the reader's stub; ways back: dashed, arrowhead at the step it returns to. The related steps get
     * a crisp ring (the pointed one the strongest) — the rings carry the meaning, the lines confirm it. */
    /* scale-aware sizes (world px), by zoom step: the stub reaches about 29 px on screen (at least 30 world px, so
     * it always clears the circle; never into a name — it is shortened, or turned, where one sits), the arrowheads
     * and junction dots keep a readable size on screen too */
    const zoomStep = () => Math.round(Math.log(view.k) * 8);
    function relSizes() {
      const k = Math.exp(zoomStep() / 8), cl = (v, a, b) => Math.max(a, Math.min(b, v));
      // the code map's files sit closer together than steps: shorter stubs (still clear of their own circle)
      if (G && G.plain) return { stub: cl(20 / k, 18, 56), head: cl(5.2 / k, 4.5, 13), dot: cl(2 / k, 1.9, 4.6) };
      return { stub: cl(26 / k, 30, 70), head: cl(5.2 / k, 4.5, 13), dot: cl(2 / k, 1.9, 4.6) };
    }
    let relMemo = new Map(), strokeGrid = null, relFor = null, relStep = null, OBS = [];
    let PT = null;     // the code map: every stub tip placed so far in one hover (tips of different files keep apart too)
    // the nearest stroke sample within r of (x, y) (its distance and the stroke's direction there), or null
    function nearStroke(x, y, r) {
      if (!strokeGrid) {
        strokeGrid = new Map();
        G.strokePts.forEach((p) => { const k = `${Math.floor(p.x / 24)},${Math.floor(p.y / 24)}`; if (!strokeGrid.has(k)) strokeGrid.set(k, []); strokeGrid.get(k).push(p); });
      }
      const gx = Math.floor(x / 24), gy = Math.floor(y / 24);
      let best = null;
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
        const list = strokeGrid.get(`${gx + i},${gy + j}`);
        if (list) for (const p of list) { const d2 = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y); if (d2 < r * r && (!best || d2 < best.d2)) best = { d2, p }; }
      }
      return best ? { d: Math.sqrt(best.d2), th: best.p.th } : null;
    }
    const inBox = (x, y, b, m) => x > b.x0 - m && x < b.x1 + m && y > b.y0 - m && y < b.y1 + m;
    const segDist = (x, y, a, b) => {
      const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2));
      return Math.hypot(a.x + dx * t - x, a.y + dy * t - y);
    };
    /* Stubs: every far relation lifts off each of its two steps by a stub. Its side: the exterior, unless the other
     * step lies clearly behind the stroke (more than ~110° off the exterior normal) — then the side facing it, so a
     * stub never points back across its own stroke. Its angle blends between straight out (perpendicular to the
     * stroke) and towards the other step: straight out when the stretch of stroke between the two is inked (travelled)
     * or long, or a straight path would pass close to the stroke; aimed at the other step only when that stretch is
     * grey and short. The chord then leaves the stub in its own direction (no kink). Several stubs at one step fan
     * out, in the order of where they lead, far enough apart that their tips stay ≥ 7 px apart on screen; when two lead
     * the same way, the nearer relation takes the stub nearer the stroke (the inner arc), the farther one the stub
     * nearer the normal (the outer arc), like an arc diagram. A stub's tip keeps the clearance from the stroke, and it
     * never runs into a name or another circle (shortened first, then turned towards the normal). */
    const MAXA = 1.2;
    /* The pointed step's own stubs (the hub) do not fan round the normal: they share out the free room round it. A
     * direction is blocked where its stub (to the junction dot, with a margin) would touch a name, another circle or
     * the stroke (in a cone that keeps the tip's clearance — the stroke's two tangents are always blocked, which cuts
     * the circle into its two sides); the room of a side is its free directions that face (within FACE) a step its
     * lines lead to. Each side's lines divide that room evenly, in proportion to the free arcs (each line in the middle
     * of its equal share), in the order of where they lead, so they do not cross at the step. Tips stay ≥ two
     * arrowheads apart: when a side lacks the room its stubs grow (up to 2.1×), then every other one steps out to a
     * second ring, and a side that holds fewer than it has hands lines over to the other. Lines no room holds are
     * returned (fanOf fans them out as before). Deterministic: same map, zoom step and lines → same stubs. */
    const HB = 240, HUBL = [1, 1.3, 1.65, 2.1], FACE = 1.75;
    function hubFan(q, ends, Z, clr, memo) {
      const e = coreR(q.vis, q.R) + 2.5, ext = G.K.right(q.s), w = TAU / HB;
      const gap = Math.max(11 / view.k, 2 * Z.dot + 6 / view.k);   // two arrowheads side by side, with air
      const gmin = (L) => Math.max(0.22, 2 * Math.asin(Math.min(1, gap / (2 * L))));
      // the free directions at stub length L (strict: the tip keeps the whole clearance from the stroke)
      const mask = (L, strict) => {
        const mk = `hub:${q.id}:${r1(L)}:${strict ? 1 : 0}`;
        if (memo && memo.has(mk)) return memo.get(mk);
        const reach = L + Z.dot + 12, cl = Math.min(clr, L * 0.85) * (strict ? 1 : 0.5);
        const obs = OBS.filter((Lb) => Lb.x0 < q.x + reach && Lb.x1 > q.x - reach && Lb.y0 < q.y + reach && Lb.y1 > q.y - reach);
        const circ = G.stages.filter((v) => v !== q && Math.hypot(v.x - q.x, v.y - q.y) < reach + coreR(v.vis, v.R) + 8);
        const n = Math.max(4, Math.ceil((L - e) / 4)), ok = [];
        for (let i = 0; i < HB; i++) {
          const ux = Math.cos((i + 0.5) * w), uy = Math.sin((i + 0.5) * w);
          let f = true;
          for (let j = 1; j <= n && f; j++) {
            const r = e + (L - e) * j / n, x = q.x + ux * r, y = q.y + uy * r, tip = j === n;
            if (obs.some((Lb) => inBox(x, y, Lb, 3 + (tip ? Z.dot + 2 : 1)))) f = false;
            else if (circ.some((v) => Math.hypot(v.x - x, v.y - y) < coreR(v.vis, v.R) + (tip ? Z.dot + 6 : 5))) f = false;
            else if (r > L * 0.4 && nearStroke(x, y, cl * r / L)) f = false;
          }
          ok.push(f);
        }
        if (memo) memo.set(mk, ok);
        return ok;
      };
      // one side's free arcs at length L (as angles off that side's normal o) — only the directions that face (within
      // FACE) one of the steps its lines lead to: a stub never starts its line backwards — and its n equal shares
      const bear = (list) => list.map((x) => { const dx = x.other.x - q.x, dy = x.other.y - q.y, l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l]; });
      const shares = (L, o, n, strict, cone) => {
        const ok = mask(L, strict), arcs = [];
        const off = (a) => Math.atan2(o[0] * Math.sin(a) - o[1] * Math.cos(a), o[0] * Math.cos(a) + o[1] * Math.sin(a));
        const bins = [];
        for (let i = 0; i < HB; i++) {
          const a = (i + 0.5) * w, t = off(a), c = Math.cos(a), sn = Math.sin(a);
          if (Math.abs(t) < Math.PI / 2 && (!cone || cone.some((v) => v[0] * c + v[1] * sn >= Math.cos(FACE)))) bins.push({ i, t });
        }
        bins.sort((p, r) => p.t - r.t);
        let cur = null;
        bins.forEach((b) => { if (ok[b.i]) { if (!cur) arcs.push(cur = { t0: b.t - w / 2, len: 0, bins: [] }); cur.len += w; cur.bins.push(b.i); } else cur = null; });
        const use = arcs.filter((A) => A.bins.length >= 3);    // no slivers
        const F = use.reduce((t, A) => t + A.len, 0);
        const ts = [];
        for (let k = 0; k < n; k++) {
          let p = (k + 0.5) / n * F;
          for (const A of use) { if (p <= A.len) { ts.push(A.t0 + p); break; } p -= A.len; }
        }
        return { F, ts, fit: F > 0 && F / n >= gmin(L) };
      };
      const rotO = (o, t) => [o[0] * Math.cos(t) - o[1] * Math.sin(t), o[0] * Math.sin(t) + o[1] * Math.cos(t)];
      const tips = new Map(), sideOf = new Map(ends.map((x) => [x, x.side])), left = [];
      const rawOf = (x, sd) => { const o = [ext[0] * sd, ext[1] * sd], dx = x.other.x - q.x, dy = x.other.y - q.y; return Math.atan2(o[0] * dy - o[1] * dx, o[0] * dx + o[1] * dy); };
      // the rooms tried in turn: facing the steps and keeping the stroke's clearance, then without the clearance
      const ROOMS = [[true, 1], [false, 1]];
      // how many stubs a side holds without crowding (at the best length, in the first room it has)
      const cap = (sd) => {
        const o = [ext[0] * sd, ext[1] * sd];
        for (const [strict, fc] of ROOMS) { const c = Math.max(...HUBL.map((f) => Math.floor(shares(Z.stub * f, o, 1, strict, fc && bear(ends)).F / gmin(Z.stub * f) + 1e-6))); if (c) return c; }
        return 0;
      };
      // a side that cannot hold its lines hands the ones leading nearest the other side over to it, while it has room
      const cp = { 1: cap(1), '-1': cap(-1) }, cnt = (sd) => ends.filter((x) => sideOf.get(x) === sd).length;
      [1, -1].forEach((sd) => {
        while (cnt(sd) > cp[sd] && cnt(-sd) < cp[-sd]) {
          const x = ends.filter((y) => sideOf.get(y) === sd).sort((p, r) => Math.abs(rawOf(r, sd)) - Math.abs(rawOf(p, sd)) || (p.other.id < r.other.id ? -1 : 1))[0];
          sideOf.set(x, -sd);
        }
      });
      for (const sd of [1, -1]) {
        const o = [ext[0] * sd, ext[1] * sd];
        // in the order of where they lead (ties: the shorter span first, then by name — stable between renders); a line
        // to a step behind this side wraps round the nearer end of it, so its bearing is mirrored about that end: the
        // farther round it goes, the farther from that end its stub (wrapped chords nest instead of crossing)
        const raw = (x) => { const t = rawOf(x, sd); return t > Math.PI / 2 ? 1.5 * Math.PI - t : t < -Math.PI / 2 ? -1.5 * Math.PI - t : t; };
        const L0 = ends.filter((x) => sideOf.get(x) === sd).sort((p, r) => raw(p) - raw(r) || p.span - r.span || (p.other.id < r.other.id ? -1 : 1));
        if (!L0.length) continue;
        // two that lead almost the same way nest like an arc diagram: the nearer (along the stroke) takes the stub
        // nearer the stroke, the farther one the outer arc — so their chords do not cross once they leave the step
        for (let pass = 0; pass < L0.length; pass++) {
          let sw = false;
          for (let i = 0; i + 1 < L0.length; i++) {
            const p = L0[i], r = L0[i + 1], m = (raw(p) + raw(r)) / 2;
            if (Math.abs(raw(r) - raw(p)) < 0.1 && (m > 0 ? p.span < r.span : p.span > r.span)) { L0[i] = r; L0[i + 1] = p; sw = true; }
          }
          if (!sw) break;
        }
        // the shortest stubs that fit on one ring, else on two (every other stub stepped out, where that one is clear),
        // in the first room that holds them; no room holds them: they fan out as any other step's (fanOf)
        const binOf = (u) => Math.floor(((Math.atan2(u[1], u[0]) + TAU) % TAU) / w);
        const gring = (L) => Math.max(0.12, Math.asin(Math.min(1, gap / (2 * L))), Math.asin(Math.min(1, (Z.dot + Z.head * 0.6) / L)));
        const ringOK = (c) => c.S.F > 0 && c.S.F / L0.length >= gring(c.L) && c.S.ts.every((t, k) => !(k % 2) || mask(c.L * 1.45, c.strict)[binOf(rotO(o, t))]);
        let pick = null;
        for (const [strict, fc] of ROOMS) {
          const cs = HUBL.map((f) => ({ L: Z.stub * f, S: shares(Z.stub * f, o, L0.length, strict, fc && bear(L0)), strict }));
          pick = cs.find((c) => c.S.fit) || cs.filter(ringOK).map((c) => Object.assign(c, { ring: true }))[0];
          if (pick) break;
        }
        if (!pick) { left.push(...L0); continue; }
        const outer = pick.ring ? pick.L * 1.45 : 0, okO = outer ? mask(outer, pick.strict) : null;
        L0.forEach((x, k) => {
          const u = rotO(o, pick.S.ts[k]), A = { x: q.x + u[0] * e, y: q.y + u[1] * e };
          const l = outer && k % 2 && okO[binOf(u)] ? outer : pick.L;
          const b = { x: q.x + u[0] * l, y: q.y + u[1] * l };
          // a stub turned more than a right angle away from where its line leads makes the chord loop back: dear
          const dx = x.other.x - q.x, dy = x.other.y - q.y, off = Math.acos(Math.max(-1, Math.min(1, (u[0] * dx + u[1] * dy) / (Math.hypot(dx, dy) || 1))));
          tips.set(x, { a: A, b, u, bad: (pick.strict ? 0 : 1) + Math.max(0, off - Math.PI / 2) * 0.5 });
        });
      }
      // tips that still come too close (no room even so): dear, for the side search
      const tl = [...tips.values()];
      tl.forEach((P, i) => tl.slice(i + 1).forEach((R) => { if (Math.hypot(P.b.x - R.b.x, P.b.y - R.b.y) < gap) R.bad += 2; }));
      tips.forEach((t, x) => { x.tip = t; });
      return left;
    }
    function fanOf(q, ends, Z, clr, memo, hub) {
      const key = q.id + ':' + ends.map((x) => x.other.id + (x.ch.side > 0 ? '+' : '-')).join(',');
      // (the code map keeps every tip of a hover apart from the others' (PT): its tips are not memoised, its masks are)
      const tipMemo = G.plain ? null : memo;
      if (tipMemo && tipMemo.has(key)) { tipMemo.get(key).forEach((t, i) => { ends[i].tip = t; }); return; }
      const ext = G.K.right(q.s), e = coreR(q.vis, q.R) + 2.5;
      const SEP = Math.max(0.32, (10 / view.k) / Z.stub);
      ends.forEach((x) => {
        const p = x.other, dx = p.x - q.x, dy = p.y - q.y;
        x.dist = Math.hypot(dx, dy);
        const ang = (o) => Math.atan2(o[0] * dy - o[1] * dx, o[0] * dx + o[1] * dy);
        x.side = x.ch.side;
        // a step that lies clearly behind this side (more than ~120° off its normal) is reached from the other side:
        // the line would otherwise loop back over its own circle
        if (Math.abs(ang([ext[0] * x.side, ext[1] * x.side])) > 2.1) x.side = -x.side;
        x.o = [ext[0] * x.side, ext[1] * x.side];
        const aim = Math.max(-MAXA, Math.min(MAXA, ang(x.o)));
        // how much it may aim at the other step
        const s0 = Math.min(q.s, p.s), s1 = Math.max(q.s, p.s), span = s1 - s0 || 1;
        x.span = span;
        const inked = Math.max(0, Math.min(s1, G.trailEnd) - s0) / span;
        let close = 0;
        for (let i = 2; i <= 8; i++) { const f = i / 10; if (nearStroke(q.x + dx * f, q.y + dy * f, clr * 1.3)) { close = 1; break; } }
        const w = Math.max(Math.min(1, inked / 0.3), Math.max(0, Math.min(1, (span - 140) / 220)), close);
        const lim = Math.acos(Math.min(0.95, (clr + Z.dot) / Z.stub));
        x.a = Math.max(-lim, Math.min(lim, aim * (1 - w)));
      });
      // the pointed step shares out its room (hubFan); what finds none there fans out as below
      const rest = hub ? hubFan(q, ends, Z, clr, memo) : ends;
      if (G.plain && PT) ends.forEach((x) => { if (!rest.includes(x)) PT.push(x.tip.b); });
      if (!rest.length) { if (tipMemo) tipMemo.set(key, ends.map((x) => x.tip)); return; }
      [1, -1].forEach((sd) => {
        const raw = (x) => { const dx = x.other.x - q.x, dy = x.other.y - q.y; return Math.atan2(x.o[0] * dy - x.o[1] * dx, x.o[0] * dx + x.o[1] * dy); };
        // in the order of where they lead; ties (straight out): the side they lead to, then nested — on each side the
        // nearer relation (along the stroke) nearer that side, the farther one nearer the middle (the outer arc)
        const L = rest.filter((x) => x.side === sd).sort((p, r) => {
          const da = p.a - r.a;
          if (Math.abs(da) > 0.02) return da;
          const sp = Math.sign(raw(p)) || 1, sr = Math.sign(raw(r)) || 1;
          if (sp !== sr) return sp - sr;
          return sp > 0 ? r.span - p.span : p.span - r.span;
        });
        if (L.length > 1) {
          // spread round their mean, keeping the order
          const mean = L.reduce((t, x) => t + x.a, 0) / L.length;
          const need = SEP * (L.length - 1);
          const span = L[L.length - 1].a - L[0].a;
          if (span < need) L.forEach((x, i) => { x.a = mean - need / 2 + SEP * i; });
          else for (let i = 1; i < L.length; i++) L[i].a = Math.max(L[i].a, L[i - 1].a + SEP);
          // a stub fanned far round runs close along the stroke: its tip keeps the clearance (L·cos a ≥ clr)
          const UB = Math.min(MAXA + 0.3, Math.acos(Math.min(0.95, (clr + Z.dot) / Z.stub))), LB = -UB;
          if (L[L.length - 1].a > UB) { const d = L[L.length - 1].a - UB; L.forEach((x) => { x.a -= d; }); }
          if (L[0].a < LB) { const d = LB - L[0].a; L.forEach((x) => { x.a += d; }); }
        }
      });
      // a stub (and its dot) never touches a name or another circle; its tip keeps the clearance from the stroke if it can
      const reach = Z.stub + 20;
      const obs = OBS.filter((Lb) => Lb.x0 < q.x + reach && Lb.x1 > q.x - reach && Lb.y0 < q.y + reach && Lb.y1 > q.y - reach);
      const circ = G.stages.filter((w) => w !== q && Math.abs(w.x - q.x) < reach + 20 && Math.abs(w.y - q.y) < reach + 20);
      const clear = (a, b, strict) => {
        const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4);
        for (let i = 1; i <= n; i++) {
          const x = a.x + (b.x - a.x) * i / n, y = a.y + (b.y - a.y) * i / n;
          if (obs.some((Lb) => inBox(x, y, Lb, 3 + (i === n ? Z.dot + 2 : 1)))) return false;
        }
        if (strict && nearStroke(b.x, b.y, Math.min(clr, Z.stub * 0.85))) return false;
        // the code map's files sit close: a stub must not pass over another circle on its way either
        if (G.plain && circ.some((w) => segDist(w.x, w.y, a, b) < coreR(w.vis, w.R) + 2)) return false;
        return !circ.some((w) => Math.hypot(w.x - b.x, w.y - b.y) < coreR(w.vis, w.R) + 8);
      };
      const taken = ends.filter((x) => !rest.includes(x)).map((x) => x.tip.b).concat(G.plain && PT ? PT : []);
      rest.forEach((x) => {
        let S = null;
        const rot = (a) => [x.o[0] * Math.cos(a) - x.o[1] * Math.sin(a), x.o[0] * Math.sin(a) + x.o[1] * Math.cos(a)];
        const turns = [0, 0.12, -0.12, 0.24, -0.24, 0.38, -0.38, 0.55, -0.55, 0.75, -0.75].map((d) => x.a - Math.sign(x.a || 1) * d);
        const free = (b) => taken.every((t) => Math.hypot(t.x - b.x, t.y - b.y) > 9 / view.k);
        // the stub's own side first (keeping the clearance, then without it), the other side as a last resort
        [[true, 1], [false, 1], [true, -1], [false, -1]].forEach(([strict, sg]) => turns.forEach((a) => {
          if (S || Math.abs(a) > MAXA + 0.45) return;
          const u0 = rot(a), u = [u0[0] * sg, u0[1] * sg], A = { x: q.x + u[0] * e, y: q.y + u[1] * e };
          for (let l = Z.stub; l >= (G.plain ? Math.min(Z.stub, e + 8) : 26) && !S; l -= G.plain ? 3 : 5) { const b = { x: q.x + u[0] * l, y: q.y + u[1] * l }; if (free(b) && clear(A, b, strict)) S = { a: A, b, u }; }
        }));
        // the code map: nowhere clear — the least crowded of all directions round the circle (facing its line if a tie)
        if (!S && G.plain) {
          let best = null;
          for (let i = 0; i < 48; i++) {
            const t = (i / 48) * TAU, u = [Math.cos(t), Math.sin(t)], A = { x: q.x + u[0] * e, y: q.y + u[1] * e }, b = { x: q.x + u[0] * Z.stub, y: q.y + u[1] * Z.stub };
            let c = 0;
            circ.forEach((w) => { const d = segDist(w.x, w.y, A, b) - coreR(w.vis, w.R); if (d < 6) c += (6 - d) * 10; });
            obs.forEach((Lb) => { if (inBox(b.x, b.y, Lb, 3)) c += 40; });
            taken.forEach((tk) => { const d = Math.hypot(tk.x - b.x, tk.y - b.y), m = 9 / view.k; if (d < m) c += (m - d) * 8; });
            const dx = x.other.x - q.x, dy = x.other.y - q.y;
            c += (1 - (u[0] * dx + u[1] * dy) / (Math.hypot(dx, dy) || 1)) * 4;
            if (!best || c < best.c) best = { c, S: { a: A, b, u, bad: c > 8 ? 2 : 1 } };
          }
          S = best.S;
        }
        if (!S) { const u = rot(x.a); S = { a: { x: q.x + u[0] * e, y: q.y + u[1] * e }, b: { x: q.x + u[0] * 26, y: q.y + u[1] * 26 }, u, bad: 2 }; }
        else if (nearStroke(S.b.x, S.b.y, Math.min(clr, Z.stub * 0.85))) S.bad = 1;
        taken.push(S.b);
        if (G.plain && PT) PT.push(S.b);
        x.tip = S;
      });
      if (tipMemo) tipMemo.set(key, ends.map((x) => x.tip));
    }
    const relLines = (m) => relLinesOf(G, m);
    // segment intersection (proper): the sine of its angle, or 0
    const segX = (p1, p2, p3, p4) => {
      const d = (p2.x - p1.x) * (p4.y - p3.y) - (p2.y - p1.y) * (p4.x - p3.x);
      if (!d) return 0;
      const ua = ((p3.x - p1.x) * (p4.y - p3.y) - (p3.y - p1.y) * (p4.x - p3.x)) / d, ub = ((p3.x - p1.x) * (p2.y - p1.y) - (p3.y - p1.y) * (p2.x - p1.x)) / d;
      if (ua <= 0 || ua >= 1 || ub <= 0 || ub >= 1) return 0;
      return Math.abs(d) / ((Math.hypot(p2.x - p1.x, p2.y - p1.y) * Math.hypot(p4.x - p3.x, p4.y - p3.y)) || 1);
    };
    /* The chords of one hover, routed together: each is a cubic that leaves its stub tip in the stub's direction and
     * arrives along the other stub (tangent-continuous at both ends). Its reach — how far the two controls go out along
     * the stubs, i.e. how far it bows out — is chosen per chord, the shortest spans first and the longer ones around
     * them, so they nest and bow to the same side, with more offset for a longer span. A reach is refused (very dear)
     * when the chord comes closer than the clearance to the stroke (≈ 12 px on screen) anywhere along it, and dear when
     * it runs closer than ≈ 6 px alongside another chord, crosses one (crossings that cannot be avoided are kept few and
     * steep), passes a circle or a name, or leaves the map; two more passes let every chord re-choose. */
    const REACH = [0.12, 0.26, 0.42, 0.62, 0.9];
    function routeAll(chs, Z, clr, memo) {
      const bb = G.bounds, segs = chs.flatMap((c) => [c.SA, c.SB]);
      const sep = 8 / view.k;
      chs.forEach((ch) => {
        const A = ch.SA.b, B = ch.SB.b, ua = ch.SA.u, ub = ch.SB.u;
        const len = Math.hypot(B.x - A.x, B.y - A.y) || 1;
        ch.len = len;
        ch.span = Math.abs(ch.a.s - ch.b.s);
        // how far a control may go out along its stub: far when the stub points at the other end, short when it points
        // aside (the chord then turns towards the other end right after the stub — a bridge, never a balloon)
        const dx = (B.x - A.x) / len, dy = (B.y - A.y) / len;
        const g = (d) => (d >= 0 ? 0.6 + 0.4 * d : Math.max(0.12, 0.6 + 0.95 * d));
        const al = g(ua[0] * dx + ua[1] * dy), bl = g(-(ub[0] * dx + ub[1] * dy));
        const ck = `${r1(A.x)},${r1(A.y)},${r1(B.x)},${r1(B.y)},${r1(ua[0] * 100)},${r1(ua[1] * 100)},${r1(ub[0] * 100)},${r1(ub[1] * 100)}`;
        if (memo && memo.has(ck)) { ch.cands = memo.get(ck); return; }
        ch.cands = REACH.flatMap((fa) => REACH.map((fb) => [fa, fb])).map(([fa, fb]) => {
          const f = (fa + fb) / 2, la = fa * len * al + 4, lb = fb * len * bl + 4;
          const c1 = { x: A.x + ua[0] * la, y: A.y + ua[1] * la }, c2 = { x: B.x + ub[0] * lb, y: B.y + ub[1] * lb };
          const n = Math.max(12, Math.ceil(len * (1 + f) / 8)), seg = len * (1 + f * 0.8) / n;
          const pts = [];
          const hx0 = Math.min(A.x, B.x, c1.x, c2.x) - 30, hx1 = Math.max(A.x, B.x, c1.x, c2.x) + 30, hy0 = Math.min(A.y, B.y, c1.y, c2.y) - 30, hy1 = Math.max(A.y, B.y, c1.y, c2.y) + 30;
          const stg = G.stages.filter((q) => q.x > hx0 && q.x < hx1 && q.y > hy0 && q.y < hy1);
          const obs = OBS.filter((Lb) => Lb.x0 < hx1 && Lb.x1 > hx0 && Lb.y0 < hy1 && Lb.y1 > hy0);
          const sg = segs.filter((S) => S !== ch.SA && S !== ch.SB && Math.min(S.a.x, S.b.x) < hx1 && Math.max(S.a.x, S.b.x) > hx0 && Math.min(S.a.y, S.b.y) < hy1 && Math.max(S.a.y, S.b.y) > hy0);
          let c = f * len * 0.02 + Math.abs(fa - fb) * len * 0.01, tight = 0;
          for (let i = 0; i <= n; i++) {
            const t = i / n, v = 1 - t;
            const x = v * v * v * A.x + 3 * v * v * t * c1.x + 3 * v * t * t * c2.x + t * t * t * B.x;
            const y = v * v * v * A.y + 3 * v * v * t * c1.y + 3 * v * t * t * c2.y + t * t * t * B.y;
            pts.push({ x, y });
            const ns = nearStroke(x, y, clr);
            if (ns) {
              const tx = 3 * v * v * (c1.x - A.x) + 6 * v * t * (c2.x - c1.x) + 3 * t * t * (B.x - c2.x), ty = 3 * v * v * (c1.y - A.y) + 6 * v * t * (c2.y - c1.y) + 3 * t * t * (B.y - c2.y);
              const cos = Math.abs(tx * Math.cos(ns.th) + ty * Math.sin(ns.th)) / (Math.hypot(tx, ty) || 1);
              c += seg * (5 + 40 * cos * cos);
              if (ns.d < seg * 0.6 + 1 && cos > 0.78) c += 500;   // crossing it, but at a shallow angle
              tight = Math.max(tight, cos);
            }
            if (!i || i === n) continue;
            for (const q of stg) { const r = coreR(q.vis, q.R) + 9; if (Math.abs(q.x - x) < r && Math.abs(q.y - y) < r && Math.hypot(q.x - x, q.y - y) < r) c += 400; }
            for (const Lb of obs) if (inBox(x, y, Lb, 6)) { c += seg * 0.7; break; }
            if (x < bb.x || x > bb.x + bb.w || y < bb.y || y > bb.y + bb.h) c += seg * 3;
            for (const S of sg) if (segDist(x, y, S.a, S.b) < sep * 0.8) { c += seg * 1.5; break; }
          }
          if (tight > 0.5) c += 400 * tight;   // somewhere it runs along the stroke
          const box = pts.reduce((o, p) => ({ x0: Math.min(o.x0, p.x), y0: Math.min(o.y0, p.y), x1: Math.max(o.x1, p.x), y1: Math.max(o.y1, p.y) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
          const step = Math.max(1, Math.round(15 / seg));
          const co = pts.filter((p, i) => i % step === 0 || i === pts.length - 1);
          return { c1, c2, pts: co, c, box, seg: seg * step, vs: new Map() };
        });
        if (memo) memo.set(ck, ch.cands);
      });
      const against0 = (p, q) => {
        if (p.box.x0 > q.box.x1 + sep || q.box.x0 > p.box.x1 + sep || p.box.y0 > q.box.y1 + sep || q.box.y0 > p.box.y1 + sep) return 0;
        let c = 0;
        const X = [];
        for (let i = 1; i < p.pts.length; i++) {
          const a0 = p.pts[i - 1], a1 = p.pts[i];
          if (Math.max(a0.x, a1.x) < q.box.x0 || Math.min(a0.x, a1.x) > q.box.x1 || Math.max(a0.y, a1.y) < q.box.y0 || Math.min(a0.y, a1.y) > q.box.y1) continue;
          for (let j = 1; j < q.pts.length; j++) {
          const sn = segX(a0, a1, q.pts[j - 1], q.pts[j]);
          if (sn) { c += 300 + 300 * (1 - sn); X.push(p.pts[i]); }
          }
        }
        // running alongside: closer than sep, away from their ends and from a crossing
        const P = p.pts, Q = q.pts, ends = [P[0], P[P.length - 1], Q[0], Q[Q.length - 1]];
        const qb = q.box;
        for (let i = 1; i < P.length - 1; i++) {
          const a = P[i];
          if (a.x < qb.x0 - sep || a.x > qb.x1 + sep || a.y < qb.y0 - sep || a.y > qb.y1 + sep) continue;
          if (ends.some((e) => Math.hypot(a.x - e.x, a.y - e.y) < sep * 1.6) || X.some((e) => Math.hypot(a.x - e.x, a.y - e.y) < sep * 2)) continue;
          for (let j = 1; j < Q.length; j++) if (segDist(a.x, a.y, Q[j - 1], Q[j]) < sep) { c += 260 + p.seg * 12; break; }
        }
        return c;
      };
      const against = (p, q) => { if (!p.vs.has(q)) p.vs.set(q, against0(p, q)); return p.vs.get(q); };
      const order = chs.slice().sort((p, q) => p.span - q.span || p.len - q.len);
      const pick = (ch, others) => {
        let best = null;
        ch.cands.forEach((cd) => { let c = cd.c; others.forEach((o) => { if (o !== ch && o.pick) c += against(cd, o.pick); }); if (!best || c < best.c) best = { c, cd }; });
        ch.pick = best.cd;
      };
      order.forEach((ch, i) => pick(ch, order.slice(0, i)));
      for (let pass = 0; pass < 2; pass++) order.forEach((ch) => pick(ch, order));
      let total = 0;
      order.forEach((ch, i) => { total += ch.pick.c; for (let j = i + 1; j < order.length; j++) total += against(ch.pick, order[j].pick); });
      return total;
    }
    const headSvg = (s1, ux, uy, h, cls) => {
      const ca = Math.cos(0.49), sa = Math.sin(0.49);
      const w1 = { x: s1.x - h * (ux * ca - uy * sa), y: s1.y - h * (uy * ca + ux * sa) }, w2 = { x: s1.x - h * (ux * ca + uy * sa), y: s1.y - h * (uy * ca - ux * sa) };
      return `<path class="rh rh-${cls}" d="M${r1(w1.x)} ${r1(w1.y)} L${r1(s1.x)} ${r1(s1.y)} L${r1(w2.x)} ${r1(w2.y)}"/>`;
    };
    // one chord: starts just past the junction dot, ends a little short of the other one (the arrowhead lands on it)
    function chordSvg(ch, Z) {
      const A = ch.SA.b, B = ch.SB.b, { c1, c2 } = ch.pick, ua = ch.SA.u, ub = ch.SB.u;
      const s0 = { x: A.x + ua[0] * (Z.dot + 0.4), y: A.y + ua[1] * (Z.dot + 0.4) };
      const s1 = { x: B.x + ub[0] * (Z.dot + 0.8), y: B.y + ub[1] * (Z.dot + 0.8) };
      const d = `M${r1(s0.x)} ${r1(s0.y)} C${r1(c1.x)} ${r1(c1.y)} ${r1(c2.x)} ${r1(c2.y)} ${r1(s1.x)} ${r1(s1.y)}`;
      return `<path class="rc rc-${ch.cls}" d="${d}"/>` + headSvg(s1, -ub[0], -ub[1], Z.head, ch.cls) + (ch.cls === 'both' ? headSvg(s0, -ua[0], -ua[1], Z.head, ch.cls) : '');
    }
    // a near relation: the stretch of the stroke between the two steps, re-inked in the relation's style, with its arrowhead
    function stretchSvg(r, Z) {
      const K = G.K, fwd = r.b.s > r.a.s;
      const ta = coreR(r.a.vis, r.a.R) + 3, tb = coreR(r.b.vis, r.b.R) + 3;
      const s0 = fwd ? r.a.s + ta : r.a.s - ta, s1 = fwd ? r.b.s - tb : r.b.s + tb;
      if (fwd ? s1 <= s0 : s1 >= s0) return '';
      const p = K.at(s1), th = p.th + (fwd ? 0 : Math.PI), p0 = K.at(s0), th0 = p0.th + (fwd ? Math.PI : 0);
      return `<path class="rf rf-${r.cls}" d="${K.d(Math.min(s0, s1), Math.max(s0, s1))}"/>` + headSvg(p, Math.cos(th), Math.sin(th), Z.head, r.cls)
        + (r.cls === 'both' ? headSvg(p0, Math.cos(th0), Math.sin(th0), Z.head, r.cls) : '');
    }
    // linear: stubs from the ports, junction dots, the orthogonal connectors (rounded corners) with their arrowheads
    function linRelSvg(m, rel, Z) {
      const R = routeLinear(G, m);
      let st = '', dots = '', ch = '';
      R.ends.forEach((e) => {
        const q = e.node, role = q === R.src ? 'src' : rel.get(q.id) || 'out';
        const ty = q.y + (e.side === 'up' ? -LIN.stub : LIN.stub);
        const dx = e.x - q.x, dy = ty - q.y, l = Math.hypot(dx, dy) || 1, r0 = coreR(q.vis, q.R) + 2.5;
        st += `<path class="rs rs-${role}" d="M${r1(q.x + dx / l * r0)} ${r1(q.y + dy / l * r0)} L${r1(e.x)} ${r1(ty)}"/>`;
        dots += `<circle class="rj rj-${role}" cx="${r1(e.x)}" cy="${r1(ty)}" r="${r1(Z.dot)}"/>`;
      });
      R.lines.forEach((ln) => {
        const P = ln.pts.map((p) => p.slice()), n = P.length;
        const sh = (i, j, dd) => { const a = P[i], b = P[j], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; a[0] += (b[0] - a[0]) / l * dd; a[1] += (b[1] - a[1]) / l * dd; };
        sh(0, 1, Z.dot + 0.4);
        sh(n - 1, n - 2, Z.dot + 0.8);
        const dir = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
        const u = dir(P[n - 2], P[n - 1]);
        ch += `<path class="rc rc-${ln.cls}" d="${roundPath(P, LIN.crad)}"/>` + headSvg({ x: P[n - 1][0], y: P[n - 1][1] }, u[0], u[1], Z.head, ln.cls);
        if (ln.cls === 'both') { const u0 = dir(P[1], P[0]); ch += headSvg({ x: P[0][0], y: P[0][1] }, u0[0], u0[1], Z.head, ln.cls); }
      });
      return { svg: R.near.map((r) => stretchSvg(r, Z)).join('') + st + ch + dots, sides: `above ${R.sides.up} · below ${R.sides.dn} · along the line ${R.near.length}` };
    }
    // routing is done ahead, a little at a time while the page is idle, so pointing feels instant
    let warmTimer = null, warmStep = null;
    function warm() {
      clearTimeout(warmTimer);
      if (!G) return;
      warmStep = zoomStep();
      const list = G.plain ? G.nodes.filter((n) => (n.kind === 'sfile' && !n.lone) || n.landmark) : G.nodes.filter((n) => n.kind === 'stage' || (n.readers && n.readers.length));
      let i = 0;
      // in idle time only, and not while the tab is hidden (the work waits for it to come back)
      const later = (f, ms) => { warmTimer = setTimeout(() => (window.requestIdleCallback ? window.requestIdleCallback(f, { timeout: 1500 }) : f()), ms); };
      const step = (idle) => {
        if (zoomStep() !== warmStep) return;
        if (document.hidden) { later(step, 1000); return; }
        const t0 = performance.now(), budget = idle && idle.timeRemaining ? Math.max(4, Math.min(10, idle.timeRemaining())) : 8;
        while (i < list.length && performance.now() - t0 < budget) { const n = list[i++]; relSvg(n, related(n)); }
        if (i < list.length) later(step, 40);
      };
      later(step, 600);
    }
    /* The oval's relations (2D and 3D): helix.js ovalRoutes plans them on the flat oval — one cubic per relation, rim
     * to rim, its ends fanned into the interior by where their other ends lie. 2D draws each as that one cubic; 3D
     * draws the very same curve lifted into the helix (each point keeps its place in plan, its height runs linearly
     * from the origin step's to the target step's), projected by the camera and lighter the further back. The
     * arrowhead sits on the target's rim; the lit rings as everywhere else. */
    let planMemo = null;
    // the flat oval a 3D view's lines are planned on: the 2D layout of the same steps at the same stretch (cached)
    function ovalPlan() {
      if (G.layout === 'organic') return G;
      const key = G.sx + '|' + G.stages.map((n) => `${n.id}:${n.vis}:${n.s}:${n.level}`).join(',');
      if (!planMemo || planMemo.key !== key) planMemo = { key, G: buildGraph(api.data(), 'organic', null, null, G.sx) };
      return planMemo.G;
    }
    function ovalRelSvg(src, rel, lines, Z) {
      const HG = window.ItineraryHelix, P = ovalPlan();
      const R = HG.ovalRoutes(ovalRouteInput(P, lines, Math.exp(zoomStep() / 8)));
      if (G.layout === 'organic') {
        // one cubic per relation, rim to rim; the arrowhead lands on the target's rim ('both': on both rims)
        return R.routes.map((r) => `<path class="rc rc-${r.cls}" data-from="${esc(r.a)}" data-to="${esc(r.b)}" d="${r.d}"/>`
          + headSvg(r.B.pt, -r.B.u[0], -r.B.u[1], Z.head, r.cls) + (r.cls === 'both' ? headSvg(r.A.pt, -r.A.u[0], -r.A.u[1], Z.head, r.cls) : '')).join('');
      }
      // 3D: the same curve sampled in plan, its height running linearly from the origin step's to the target's, projected
      const S = G.scene, L = P.K.L, o3 = { sx: G.sx, angle: S.angle, tilt: S.tilt, pivot: S.current + 0.5 };
      const timeOf = (id) => S.current + P.byId.get(id).s / L;
      const pt = (p) => `${r1(p.x)} ${r1(p.y)}`;
      const dir = (p, q) => { const dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l]; };
      return R.routes.map((r) => {
        const Q = HG.liftRoute(r, timeOf(r.a), timeOf(r.b), o3), n = Q.length;
        const depth = Q.reduce((a, q) => a + q.depth, 0) / n, op = 0.42 + 0.58 * (depth + 1) / 2;
        const uB = dir(Q[n - 2], Q[n - 1]), uA = dir(Q[1], Q[0]);
        return `<g opacity="${op.toFixed(2)}"><path class="rc rc-${r.cls}" data-from="${esc(r.a)}" data-to="${esc(r.b)}" d="M${Q.map(pt).join(' L')}"/>`
          + headSvg(Q[n - 1], uB[0], uB[1], Z.head, r.cls) + (r.cls === 'both' ? headSvg(Q[0], uA[0], uA[1], Z.head, r.cls) : '') + '</g>';
      }).join('');
    }
    function relSvg(m, rel) {
      const memo = m.id + '@' + zoomStep(), Z = relSizes();
      if (relMemo.has(memo)) return relMemo.get(memo);
      const P = (p) => `${r1(p.x)} ${r1(p.y)}`;
      // the rings: every related step (the pointed one the strongest; a file: a ring round its dot)
      let o = '';
      rel.forEach((role, id) => {
        const q = G.byId.get(id);
        if (!q || (G.plain && !q.R)) return;
        const r = q.kind === 'stage' || G.plain ? coreR(q.vis, q.R) + (role === 'src' ? 6 : 5.2) : (q.pk === 'piece' ? 8.6 : 6.4);
        o += `<circle class="rr${role === 'src' ? ' rr-src' : ''}" cx="${r1(q.x)}" cy="${r1(q.y)}" r="${r1(r)}"/>`;
      });
      if (G.layout === 'linear') {
        const L = linRelSvg(m, rel, Z);
        const lo = `<g class="rels${m.kind === 'stage' ? '' : ' is-file'}" data-sides="${L.sides}">${o}${L.svg}</g>`;
        relMemo.set(memo, lo);
        return lo;
      }
      const { src, near, far } = relLines(m);
      if (G.layout === 'helix' || G.layout === 'organic') {
        const out = `<g class="rels${m.kind === 'stage' ? '' : ' is-file'}" data-sides="${G.layout === 'helix' ? 'interior chords, lifted into the helix' : 'interior chords'}">${o}${src ? ovalRelSvg(src, rel, near.concat(far), Z) : ''}</g>`;
        relMemo.set(memo, out);
        return out;
      }
      let relSides = `along the stroke ${near.length}`;
      const clr = 13.5 / view.k;        // a chord keeps ≥ 12 px from the stroke on screen (with a little margin)
      const own = m.kind === 'stage' ? m.sid : m.owner;
      OBS = G.labs.concat(G.tlabs.filter((b) => b.owner === own));
      if (src) {
        o += near.map((r) => stretchSvg(r, Z)).join('');
        if (far.length) {
          // a line keeps to one side of the stroke at both its ends (a bridge, never an S across it): first the
          // exterior, unless the other side faces the two steps clearly better; then each line in turn tries the other
          // side, and keeps it when the whole picture gets cheaper (fewer crossings, more clearance)
          const pref = far.map((r) => {
            const face = (sg) => [[r.a, r.b], [r.b, r.a]].reduce((t, [q, p]) => {
              const oo = G.K.right(q.s), dx = p.x - q.x, dy = p.y - q.y, l = Math.hypot(dx, dy) || 1;
              return t + sg * (oo[0] * dx + oo[1] * dy) / l;
            }, 0);
            return face(-1) > face(1) + 0.5 ? -1 : 1;
          });
          const fanMemo = new Map(), candMemo = new Map();
          const run = (sides) => {
            const chs = far.map((r, i) => ({ cls: r.cls, a: r.a, b: r.b, side: sides[i] }));
            const ends = new Map();
            const end = (q, other, ch, k) => { if (!ends.has(q)) ends.set(q, []); ends.get(q).push({ ch, k, other }); };
            chs.forEach((ch) => { end(ch.a, ch.b, ch, 'SA'); end(ch.b, ch.a, ch, 'SB'); });
            let bad = 0;
            // (the code map: the pointed file first, and every file's tips keep apart from the others' — no memo)
            if (G.plain) PT = [];
            const order = G.plain ? [...ends].sort((p, r) => (p[0] === src ? -1 : r[0] === src ? 1 : 0)) : [...ends];
            order.forEach(([q, list]) => { fanOf(q, list, Z, clr, fanMemo, q === src); list.forEach((x) => { x.ch[x.k] = x.tip; bad += x.tip.bad || 0; }); });
            PT = null;
            // more than three curves on one side crowd it: the others are better off across
            const nExt = sides.filter((sd) => sd > 0).length, nInt = sides.length - nExt;
            const crowd = (Math.max(0, nExt - 3) + Math.max(0, nInt - 3)) * 90;
            const cost = routeAll(chs, Z, clr, candMemo) + bad * 250 + crowd + sides.reduce((t, sd, i) => t + (sd !== pref[i] ? 30 : 0), 0);
            return { chs, ends, cost };
          };
          // the starting layouts: each line on its preferred side; or one relation type per side (what it reads on one,
          // who reads it on the other) — the cheapest is then improved line by line
          const typed = (sIn) => far.map((r) => (r.cls === 'out' ? -sIn : sIn));
          let sides = pref.slice(), best = run(sides);
          // (the code map has no stroke to keep to one side of: its stubs aim freely, one routing is enough)
          if (!G.plain && far.some((r) => r.cls === 'out') && far.some((r) => r.cls !== 'out')) [typed(1), typed(-1)].forEach((t) => { const r = run(t); if (r.cost < best.cost) { best = r; sides = t; } });
          for (let i = 0; i < (G.plain ? 0 : far.length); i++) {
            const t = sides.slice(); t[i] = -t[i];
            const r = run(t);
            if (r.cost < best.cost) { best = r; sides = t; }
          }
          const { chs } = best;
          relSides = `exterior ${sides.filter((sd) => sd > 0).length} · interior ${sides.filter((sd) => sd < 0).length} · along the stroke ${near.length}`;
          let st = '', dots = '';
          best.ends.forEach((list, q) => {
            const role = q === src ? 'src' : rel.get(q.id) || 'out';
            list.forEach((x) => {
              st += `<path class="rs rs-${role}" d="M${P(x.tip.a)} L${P(x.tip.b)}"/>`;
              dots += `<circle class="rj rj-${role}" cx="${r1(x.tip.b.x)}" cy="${r1(x.tip.b.y)}" r="${r1(Z.dot)}"/>`;
            });
          });
          o += st + chs.map((ch) => chordSvg(ch, Z)).join('') + dots;
        }
      }
      const out = `<g class="rels${m.kind === 'stage' || G.plain ? '' : ' is-file'}" data-sides="${relSides}">${o}</g>`;
      relMemo.set(memo, out);
      return out;
    }
    let tipFor = null, tipTimer = null;
    /* The tooltip is a slim chip — name · state on one line, the relations as counts on a second ("Reads 3 · Feeds 5",
     * each with a tiny sample of its line) — in a corner of the map (top left first), never over what the pointing
     * lights up; the details are a click away (the cell). */
    // the code map's chip: name · where and when, then the imports and calls behind it (counts), what is lit but not drawn
    function structChip(n) {
      const kindT = n.kind === 'sfile' ? (G.X.region.get(n.region) || { el: { label: n.region } }).el.label : n.kind === 'rtitle' ? 'this region' : n.landmark ? 'connected region' : 'region';
      const when = api.structWhen ? api.structWhen(n.el) : '';
      const unit = (v, u) => `${v} ${u}${v === 1 ? '' : 's'}`;
      const rel = structCounts(G, n).map(([k, t, v, u]) => `<span class="tc-r tc-${k}"><i aria-hidden="true"></i>${esc(u ? `${t} ${unit(v, u)}` : `${t} ${v}`)}</span>`);
      if (n.kind === 'region' && !G.open && n.drawn < n.count) rel.push(`<span class="tc-x">${esc(`${n.drawn} of ${n.count} files drawn · open it for all`)}</span>`);
      const R = n.kind === 'rtitle' ? null : structRelOf(G, n);
      const more = R ? R.more : [];
      return `<span class="tc-1"><strong>${esc(n.label)}</strong><span class="tc-st${n.el.recent ? ' st-current' : ''}">${esc([kindT, when].filter(Boolean).join(' · '))}</span></span>`
        + (rel.length ? `<span class="tc-2">${rel.join('<span class="tc-sep" aria-hidden="true">·</span>')}</span>` : '')
        + (more.length ? `<span class="tc-3">Not drawn, lit: ${esc(names(more.map((q) => q.label), 3))}</span>` : '')
        + (R && R.hidden ? `<span class="tc-3">${esc(`${unit(R.hidden, 'more connection')} in this region, not drawn here`)}</span>` : '');
    }
    function chipHtml(n) {
      if (G.plain) return structChip(n);
      const t = document.createElement('div');
      t.innerHTML = api.tipHtml(n);
      const name = n.kind === 'stage' ? n.stage.title : ((t.querySelector('strong') || {}).textContent || n.label || '');
      const state = n.kind === 'stage' ? api.statusText(n) : ((t.querySelector('.g-tip-st') || {}).textContent || '');
      const rel = [];
      // a step with many relations draws the nearest few as lines (relLines); the others are named here
      const more = n.kind === 'stage' || (n.readers && n.readers.length) ? relLines(n).more : [];
      if (n.kind === 'stage') {
        if (n.ins.length) rel.push(['in', `Reads ${n.ins.length}`]);
        if (n.outs.length) rel.push(['out', `Feeds ${n.outs.length}`]);
        if (n.backs.length) rel.push(['back', n.backs.length > 1 ? `${n.backs.length} ways back` : 'Way back']);
      } else if (n.readers && n.readers.length) rel.push(['out', `Read by ${n.readers.length}`]);
      const extra = [n.alert ? [`tc-alert tk-${n.alert.kind}`, n.alert.text] : null, n.gate ? [`tc-you dm-${n.gate}`, `You decide here · ${GATE_TXT[n.gate] || n.gate}`] : null,
        n.parallel ? ['', 'Helpers in parallel'] : null].filter(Boolean);
      const two = [...rel.map(([k, v]) => `<span class="tc-r tc-${k}"><i aria-hidden="true"></i>${esc(v)}</span>`), ...extra.map(([k, v]) => `<span class="tc-x ${esc(k)}">${esc(v)}</span>`)];
      return `<span class="tc-1"><strong>${esc(name)}</strong>${state ? `<span class="tc-st st-${esc(n.vis || '')}">${esc(state)}</span>` : ''}</span>`
        + (two.length ? `<span class="tc-2">${two.join('<span class="tc-sep" aria-hidden="true">·</span>')}</span>` : '')
        + (more.length ? `<span class="tc-3">Not drawn, lit: ${esc(names(more.map((q) => q.stage.title), 3))}</span>` : '');
    }
    function showTip(id, delay = 90) {
      clearTimeout(tipTimer);
      tipTimer = setTimeout(() => {
        const n = G && G.byId.get(id);
        if (!n || popId === id) return;
        tip.innerHTML = chipHtml(n);
        tip.hidden = false;
        tipFor = id;
        placeTip(id);
      }, delay);
    }
    function hideTip() { clearTimeout(tipTimer); tip.hidden = true; tipFor = null; }
    const screenOf = (n) => ({ x: view.x + n.x * view.k, y: view.y + n.y * view.k });
    function placeAt(el, n, below) {
      const p = screenOf(n);
      const w = el.offsetWidth, h = el.offsetHeight;
      const r = (n.R || 8) * view.k;
      let x = p.x - 18, y = below ? p.y + r + 14 : p.y - r - h - 12;
      if (y < 6) y = p.y + r + 14;
      if (y + h > H - 6) y = Math.max(6, p.y - r - h - 12);
      x = Math.max(8, Math.min(x, visW() - w - 8));
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    }
    // what the chip must never cover (host px): the lit rings and names, and points along every stub and chord
    function litShapes() {
      const hr = host.getBoundingClientRect();
      const rect = (b) => ({ x0: b.left - hr.left, y0: b.top - hr.top, x1: b.right - hr.left, y1: b.bottom - hr.top });
      const boxes = [...gL.querySelectorAll('.rr'), ...gN.querySelectorAll('.gs.rel .sl, .gs.rel-src .sl, .gs.rel .pl-body, .gs.rel-src .pl-body, .ga.rel-src .dot, .ga.rel-src .alabel')]
        .map((el) => rect(el.getBoundingClientRect()));
      const pts = [];
      gL.querySelectorAll('.rs, .rc').forEach((el) => {
        const m = el.getScreenCTM(), L = el.getTotalLength();
        if (!m) return;
        for (let s = 0; s <= L; s += Math.max(2, L / 40)) { const q = el.getPointAtLength(s); pts.push({ x: m.a * q.x + m.c * q.y + m.e - hr.left, y: m.b * q.x + m.d * q.y + m.f - hr.top }); }
      });
      return { boxes, pts };
    }
    function placeTip(id) {
      const n = G.byId.get(id);
      if (!n || tip.hidden) return;
      const p = screenOf(n), w = tip.offsetWidth, h = tip.offsetHeight, r = (n.R || 6) * view.k;
      const { boxes, pts } = litShapes();
      const lg = host.querySelector('.g-dock').getBoundingClientRect(), hr = host.getBoundingClientRect();
      const floor = Math.min(H, lg.top - hr.top) - 6;
      // the corners first (top left, bottom left above the key, top right), then beside the node
      const cands = [[10, 8], [10, floor - h], [visW() - w - 10, 8], [visW() - w - 10, floor - h - 44],
        [p.x - 18, p.y - r - h - 14], [p.x - 18, p.y + r + 16], [p.x + r + 18, p.y - h / 2], [p.x - r - 18 - w, p.y - h / 2]];
      let best = null;
      cands.forEach(([x, y], i) => {
        x = Math.max(8, Math.min(x, visW() - w - 8)); y = Math.max(6, Math.min(y, floor - h));
        const b = { x0: x - 4, y0: y - 4, x1: x + w + 4, y1: y + h + 4 };
        let c = i * 0.5;
        if (p.x > b.x0 - r && p.x < b.x1 + r && p.y > b.y0 - r && p.y < b.y1 + r) c += 1000;
        boxes.forEach((q) => { if (q.x1 > b.x0 && q.x0 < b.x1 && q.y1 > b.y0 && q.y0 < b.y1) c += 40; });
        pts.forEach((q) => { if (q.x > b.x0 && q.x < b.x1 && q.y > b.y0 && q.y < b.y1) c += 4; });
        if (!best || c < best.c) best = { c, x, y };
      });
      tip.style.transform = `translate(${Math.round(best.x)}px, ${Math.round(best.y)}px)`;
    }

    // ── popover for files and folders (click / Enter / right-click) ──
    let popAnchor = null;      // a cell's satellite button, when the popover belongs to one
    function openPopAt(n, el) {
      hideTip();
      popId = n.id; popAnchor = el;
      pop.innerHTML = api.popHtml(n);
      pop.hidden = false;
      placePop();
    }
    function openPop(id) {
      const n = G.byId.get(id);
      if (!n) return;
      hideTip();
      popAnchor = null;
      popId = id;
      pop.innerHTML = api.popHtml(n);
      pop.hidden = false;
      placePop();
      gN.querySelectorAll('.gn').forEach((el) => el.classList.toggle('is-popped', el.dataset.id === id));
    }
    function placePop() {
      if (popAnchor) {
        const r = popAnchor.getBoundingClientRect(), hr = host.getBoundingClientRect();
        const w = pop.offsetWidth, h = pop.offsetHeight;
        const x = Math.max(8, Math.min(r.left - hr.left - 10, visW() - w - 8));
        let y = r.bottom - hr.top + 8;
        if (y + h > H - 6) y = Math.max(6, r.top - hr.top - h - 8);
        pop.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
        return;
      }
      const n = G && G.byId.get(popId); if (n) placeAt(pop, n, true);
    }
    function closePop(refocus) {
      if (!popId) return;
      const id = popId;
      popId = null; popAnchor = null; pop.hidden = true; pop.innerHTML = '';
      gN.querySelectorAll('.is-popped').forEach((el) => el.classList.remove('is-popped'));
      if (refocus) { const el = gN.querySelector(`[data-id="${CSS.escape(id)}"]`); if (el) el.focus({ preventScroll: true }); }
    }

    function activate(id, how) {
      const n = G && G.byId.get(id);
      if (!n) return;
      hideTip();
      // the code map: a region opens (its own level), a file opens the lens (its imports and calls, with the lines)
      if (G.plain) {
        if (n.kind === 'region') openRegion(n.key);
        else if (n.kind === 'sfile') openLens(n.path, { kind: 'map', nodeId: id });
        return;
      }
      if (n.kind === 'stage') { closePop(); openCell(id); return; }
      // an existing file opens the Document lens (what it draws on, what builds on it); right-click keeps the card
      if (how !== 'menu' && n.kind === 'file' && n.exists && openLens(n.path, { kind: 'map', nodeId: id })) return;
      if (how !== 'menu' && n.exists) api.reveal(n);
      openPop(id);
      if (how === 'key') { const b = pop.querySelector('button'); if (b) b.focus({ preventScroll: true }); }
    }

    // ── pointer: pan, pinch, click ──
    const pts = new Map();
    let drag = null, moved = false, pinch = null, rotationFrame = null;
    const local = (e) => { const r = svg.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      pts.set(e.pointerId, local(e));
      moved = false;
      if (pts.size === 1) drag = { p: local(e), v: Object.assign({}, view), id: e.pointerId, angle: rotation, tilt, relation: relFor, rotate: isHelix() && !e.shiftKey && !cellPhase && !lensFrom };
      else if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: view.k, v: Object.assign({}, view), m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
        drag = null;
      }
    });
    svg.addEventListener('pointermove', (e) => {
      const p = local(e);
      if (pts.has(e.pointerId)) pts.set(e.pointerId, p);
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()];
        const dd = Math.hypot(a.x - b.x, a.y - b.y);
        const k = clampK(pinch.k * dd / Math.max(1, pinch.d));
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const f = k / pinch.v.k;
        view = { k, x: m.x - (pinch.m.x - pinch.v.x) * f, y: m.y - (pinch.m.y - pinch.v.y) * f };
        moved = true; apply();
        return;
      }
      if (!drag || drag.id !== e.pointerId) return;
      const dx = p.x - drag.p.x, dy = p.y - drag.p.y;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      if (!moved) { moved = true; svg.setPointerCapture(e.pointerId); svg.classList.add('is-panning'); hideTip(); if (anim) { cancelAnimationFrame(anim); anim = null; } }
      if (drag.rotate) {
        rotation = drag.angle + dx / Math.max(160, W) * TAU;
        tilt = window.ItineraryHelix.clampTilt(drag.tilt - dy / Math.max(160, H) * 1.4);
        fitSnap = null; camMoved = true;
        if (!rotationFrame) rotationFrame = requestAnimationFrame(() => { rotationFrame = null; render(); });
        return;
      }
      view = { k: view.k, x: drag.v.x + dx, y: drag.v.y + dy };
      apply();
    });
    const end = (e) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (drag && drag.id === e.pointerId) drag = null;
      svg.classList.remove('is-panning');
    };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
    svg.addEventListener('click', (e) => {
      if (moved) { moved = false; return; }
      const g = e.target.closest('.gn');
      if (g) { focusId = g.dataset.id; activate(g.dataset.id, 'click'); return; }
      if (popId) { closePop(); return; }
      if (cellId) closeCell();
    });
    svg.addEventListener('contextmenu', (e) => {
      const g = e.target.closest('.ga');
      if (!g) return;
      e.preventDefault();
      activate(g.dataset.id, 'menu');
    });
    svg.addEventListener('dblclick', (e) => {
      if (e.target.closest('.gn')) return;
      const p = local(e);
      zoomAt(p.x, p.y, 1.8, true);
    });
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = local(e);
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      zoomAt(p.x, p.y, Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0016)), false);
      hideTip();
    }, { passive: false });
    svg.addEventListener('pointerover', (e) => {
      const g = e.target.closest('.gn');
      if (!g || (drag && moved)) return;
      hoverId = g.dataset.id; if (!cellId) highlight(hoverId); showTip(hoverId);
    });
    svg.addEventListener('pointerout', (e) => {
      const g = e.target.closest('.gn');
      if (!g || (e.relatedTarget && g.contains(e.relatedTarget))) return;
      hoverId = null;
      if (cellId) { hideTip(); return; }
      const f = document.activeElement && document.activeElement.closest && document.activeElement.closest('.gn');
      if (f && gN.contains(f)) highlight(f.dataset.id); else highlight(null);
      // the keyboard's tooltip stays (the map may slide under a resting mouse)
      if (!(f && gN.contains(f) && tipFor === f.dataset.id)) hideTip();
    });

    // ── keyboard ──
    host.addEventListener('focusin', (e) => {
      const g = e.target.closest && e.target.closest('.gn');
      if (!g) return;
      focusId = g.dataset.id;
      if (!cellId) highlight(focusId);
      // keyboard focus brings the node into view; a click never moves the map
      if (e.target.matches(':focus-visible')) { ensureVisible(G.byId.get(focusId)); showTip(focusId, 0); }
    });
    host.addEventListener('focusout', (e) => {
      if (e.relatedTarget && host.contains(e.relatedTarget)) return;
      if (!hoverId && !cellId) highlight(null);
      hideTip();
    });
    host.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const inPop = e.target.closest && e.target.closest('.g-pop');
      if (e.key === 'Escape' && (popId || !tip.hidden)) { e.preventDefault(); e.stopPropagation(); const sat = popAnchor, pop1 = !!popId; closePop(!sat); hideTip(); if (!pop1) clearHighlight(); if (sat && sat.isConnected) sat.focus({ preventScroll: true }); return; }
      // up one level the page's way (Back and the trail do the same); the last Escape clears the pointed node's highlight
      if (e.key === 'Escape' && (lensFrom || cellId || regionKey)) { e.preventDefault(); e.stopPropagation(); goUp(); return; }
      if (e.key === 'Escape' && clearHighlight()) { e.preventDefault(); e.stopPropagation(); return; }
      if (inPop || (e.target.closest && e.target.closest('.g-cellwrap, .g-lenswrap'))) return;
      const g = e.target.closest && e.target.closest('.gn');
      if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); activate(g.dataset.id, 'key'); return; }
      if (e.target.closest && e.target.closest('button')) return;
      const c = { x: visW() / 2, y: (H - PADB) / 2 };
      const step = e.shiftKey ? 220 : 70;
      let used = true;
      if (e.key === '+' || e.key === '=') zoomAt(c.x, c.y, 1.3, true);
      else if (e.key === '-' || e.key === '_') zoomAt(c.x, c.y, 1 / 1.3, true);
      else if (e.key === '0') resetFit();
      else if (isHelix() && !e.shiftKey && !cellPhase && !lensFrom && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { rotation += (e.key === 'ArrowLeft' ? -1 : 1) * 0.18; fitSnap = null; camMoved = true; render(); }
      else if (isHelix() && !e.shiftKey && !cellPhase && !lensFrom && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { tilt = window.ItineraryHelix.clampTilt(tilt + (e.key === 'ArrowUp' ? 1 : -1) * 0.08); fitSnap = null; camMoved = true; render(); }
      else if (e.key === 'ArrowLeft') animateTo({ k: view.k, x: view.x + step, y: view.y }, 160);
      else if (e.key === 'ArrowRight') animateTo({ k: view.k, x: view.x - step, y: view.y }, 160);
      else if (e.key === 'ArrowUp') animateTo({ k: view.k, x: view.x, y: view.y + step }, 160);
      else if (e.key === 'ArrowDown') animateTo({ k: view.k, x: view.x, y: view.y - step }, 160);
      else used = false;
      if (used) { e.preventDefault(); hideTip(); }
    });
    // switching the layout: a short cross-fade (instant with reduced motion); an open cell or phase card reopens on
    // the new map, the pointed node stays lit, the whole map is fitted again
    let swapTimer = null;
    function setDimension(value) {
      if ((value !== '2d' && value !== '3d') || value === dimension || isCode()) return;
      const keep = cellPhase ? { phase: cellPhase } : cellId ? { id: cellId } : null;
      closeLens({ silent: true });
      if (cellId) closeCell({ instant: true, focus: false, restore: false });
      closePop(); hideTip();
      dimension = value; rotation = window.ItineraryHelix.DEFAULT_ANGLE;
      tilt = window.ItineraryHelix.DEFAULT_TILT;
      const p = new URLSearchParams(location.search);
      if (value === '3d') p.set('dim', '3d'); else p.delete('dim');
      history.replaceState(history.state, '', location.pathname + '?' + p.toString().replace(/%2F/gi, '/') + location.hash);
      swapView(() => {
        fitted = false; fitSnap = null; saved = null; render();
        if (keep && keep.phase) openPhase(keep.phase);
        else if (keep && G.byId.has(keep.id)) openCell(keep.id);
      });
    }
    function resetFit() {
      if (isHelix()) { rotation = window.ItineraryHelix.DEFAULT_ANGLE; tilt = window.ItineraryHelix.DEFAULT_TILT; fitted = false; fitSnap = null; camMoved = !!(cellId && !cellPhase); render(); }
      else refit();
    }
    function setLayout(l) {
      if (l === layout || (l !== 'linear' && l !== 'organic')) return;
      layout = l;
      try { localStorage.setItem(LAY_KEY, l); } catch (e) { /* not remembered: fine */ }
      const p = new URLSearchParams(location.search);
      if (l === 'linear') p.set('layout', 'linear'); else p.delete('layout');
      const q = p.toString().replace(/%2F/gi, '/');
      history.replaceState(history.state, '', location.pathname + (q ? '?' + q : '') + location.hash);
      document.querySelectorAll('[data-maplayout]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.maplayout === l)));
      syncMv();
      const swap = () => {
        // what is open at the moment of the swap (a cell or phase card opened during the fade counts too)
        const keep = cellPhase ? { phase: cellPhase } : cellId ? { id: cellId } : null;
        if (anim) { cancelAnimationFrame(anim); anim = null; }
        clearTimeout(cellTimer);
        closeLens({ silent: true });
        if (cellId) closeCell({ instant: true, focus: false, restore: false });
        closePop(); hideTip();
        fitted = false; fitSnap = null; saved = null;
        render();
        if (keep && keep.phase) openPhase(keep.phase);
        else if (keep && G.byId.get(keep.id)) openCell(keep.id);
        svg.classList.remove('is-swapping');
      };
      clearTimeout(swapTimer);
      if (reduced()) swap();
      else { svg.classList.add('is-swapping'); swapTimer = setTimeout(swap, 170); }
    }
    // the one map control besides the menu: fit the whole map (zooming is the wheel, a pinch, or + / − / 0 on the map)
    host.querySelector('.g-fit').addEventListener('click', () => {
      if (cellId) closeCell({ restore: false, instant: true, focus: false });
      resetFit();
    });
    // ── the Map view menu: layout, centre on current work, the key and appearance (one small button by the zoom
    // buttons; everything here used to be permanent chrome). A disclosure panel: Esc or a click outside closes it
    // and focus returns to its button; Tab out of it closes it too.
    const dock = host.querySelector('.g-dock'), mvB = host.querySelector('.g-mv-b'), mvP = host.querySelector('.g-mv-panel');
    const mvOpen = (open, refocus) => {
      if (open === !mvP.hidden) return;
      mvP.hidden = !open; mvB.setAttribute('aria-expanded', String(open));
      if (open) {
        mvP.style.maxHeight = Math.max(160, host.clientHeight - dock.offsetHeight - 24) + 'px';
        closePop(); hideTip();
      } else if (refocus) mvB.focus({ preventScroll: true });
    };
    // the button names the map in use (a Jacquard project: both maps, the one shown emphasised — so the way back to
    // the pipeline is in sight on the code map), and the menu holds the rest
    function syncMv() {
      const t = mvB.querySelector('.g-mv-t'), code = isCode();
      const name = isHelix() ? '3D helix' : layout === 'linear' ? 'Linear' : 'Organic oval';
      if (plainOnly()) { t.textContent = 'code'; mvB.setAttribute('aria-label', 'Map view: the code map'); return; }
      t.innerHTML = `<span class="mv-k${code ? '' : ' on'}">pipeline</span><span class="mv-dot" aria-hidden="true"> · </span><span class="mv-k${code ? ' on' : ''}">code</span>`;
      mvB.setAttribute('aria-label', code ? 'Map view: the code map (the pipeline map is one click away)' : `Map view: the pipeline map, ${name} layout (the code map is one click away)`);
    }
    // the menu follows the map in use: Pipeline | Code (a Jacquard project only), the layout and key of that map
    function syncMenu() {
      const code = isCode();
      mvP.querySelector('.g-mv-kind').hidden = plainOnly();
      mvP.querySelectorAll('[data-mapkind]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mapkind === (code ? 'code' : 'pipeline'))));
      mvP.querySelector('.g-mv-lay').hidden = code || isHelix();
      mvP.querySelector('.g-mv-dim').hidden = code;
      mvP.querySelectorAll('[data-mapdim]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mapdim === dimension)));
      mvP.querySelector('.lg-helix').hidden = !isHelix();
      mvP.querySelectorAll('#g-mv-key > *').forEach((el) => { const want = el.classList.contains('lg-code') ? !code : code; if (el.hidden !== want) el.hidden = want; });
      mvP.querySelector('.mv-now-t').textContent = code ? 'Centre on the latest change' : 'Centre on current work';
      syncMv();
    }
    /* Pipeline | Code: the other map, after the same short cross-fade as a layout switch. On a Jacquard project the
     * code map is one level above the pipeline map (app.js: the trail says "Code", Escape and Back return); what is
     * open on the map (a cell, the lens, a region) closes first. */
    function setMap(k, opts = {}) {
      if (plainOnly() || (k !== 'code' && k !== 'pipeline') || k === mapKind) return;
      if (anim) { cancelAnimationFrame(anim); anim = null; }
      clearTimeout(cellTimer);
      closeLens({ silent: true });
      if (cellId) closeCell({ instant: true, focus: false, restore: false });
      if (regionKey) { regionKey = null; regionSaved = null; if (api.cellFocus) api.cellFocus(null); }
      closePop(); hideTip(); hoverId = null;
      mapKind = k;
      syncMenu();
      const go = () => { fitted = false; fitSnap = null; saved = null; render(); highlight(null); svg.classList.remove('is-swapping'); };
      clearTimeout(swapTimer);
      if (opts.instant || reduced() || !G) go(); else { svg.classList.add('is-swapping'); swapTimer = setTimeout(go, 170); }
      if (api.mapChange) api.mapChange(k);
    }
    // a region of the code map opens as its own level (the overview's view is kept to return to exactly)
    function swapView(fn) {
      clearTimeout(swapTimer);
      if (reduced() || !G) { fn(); svg.classList.remove('is-swapping'); return; }
      svg.classList.add('is-swapping');
      swapTimer = setTimeout(() => { fn(); svg.classList.remove('is-swapping'); }, 170);
    }
    function openRegion(key) {
      if (!W || !H) { deferred = () => openRegion(key); return true; }
      if (!structIndexOf(api.data().structure || {}).region.has(key)) return false;
      if (!isCode()) setMap('code', { instant: true });
      if (regionKey === key) return true;
      hideTip(); closePop(); closeLens({ silent: true });
      if (!regionKey) regionSaved = fitted && !untouched() ? { view: Object.assign({}, view), sx: sxCur } : null;
      regionKey = key;
      if (api.cellFocus) api.cellFocus({ region: key });
      swapView(() => {
        hoverId = null; fitted = false; fitSnap = null;
        render(); highlight(null);
        const t = gN.querySelector('.gt');
        if (t) t.focus({ preventScroll: true });
      });
      return true;
    }
    function closeRegion(opts = {}) {
      if (!regionKey) return;
      const was = regionKey, back = regionSaved;
      regionKey = null; regionSaved = null;
      hideTip(); closePop(); closeLens({ silent: true });
      if (api.cellFocus) api.cellFocus(null);
      const go = () => {
        hoverId = null; fitSnap = null;
        if (back) { sxCur = back.sx; fitted = true; render(); view = back.view; apply(); } else { fitted = false; render(); }
        highlight(null);
        if (opts.focus !== false) { const el = gN.querySelector(`[data-id="${CSS.escape('r:' + was)}"]`); if (el) el.focus({ preventScroll: true }); }
      };
      if (opts.instant) { clearTimeout(swapTimer); svg.classList.remove('is-swapping'); go(); } else swapView(go);
    }
    mvP.querySelectorAll('[data-mapkind]').forEach((b) => b.addEventListener('click', () => setMap(b.dataset.mapkind)));
    mvP.querySelectorAll('[data-mapdim]').forEach((b) => b.addEventListener('click', () => setDimension(b.dataset.mapdim)));
    mvB.addEventListener('click', () => {
      const open = mvP.hidden;
      mvOpen(open);
      if (open) { const f = mvP.querySelector('.vt[aria-pressed="true"]') || mvP.querySelector('button'); if (f) f.focus({ preventScroll: true }); }
    });
    mvP.querySelectorAll('.mv-disc').forEach((d) => d.addEventListener('click', () => {
      const open = d.getAttribute('aria-expanded') !== 'true';
      d.setAttribute('aria-expanded', String(open));
      mvP.querySelector('#' + d.getAttribute('aria-controls')).hidden = !open;
    }));
    mvP.querySelector('[data-mv="now"]').addEventListener('click', () => {
      if (cellId) closeCell({ restore: false, instant: true, focus: false });
      const n = nowNode(); if (n) animateTo(contain(centreOn(n, Math.max(view.k, 1))));
      mvOpen(false, true);
    });
    dock.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !mvP.hidden) { e.preventDefault(); e.stopPropagation(); mvOpen(false, true); } });
    dock.addEventListener('focusout', (e) => { if (!mvP.hidden && e.relatedTarget && !dock.contains(e.relatedTarget)) mvOpen(false); });
    document.addEventListener('pointerdown', (e) => { if (!mvP.hidden && !(e.target.closest && e.target.closest('.g-mv'))) mvOpen(false); });
    pop.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pa]');
      if (!b) return;
      const n = G.byId.get(popId);
      if (!n) return;
      const a = b.dataset.pa;
      if (a === 'close') { closePop(true); return; }
      if (a === 'step') { closePop(); api.openStage(n.owner); return; }
      if (a === 'piece') { closePop(); api.openPiece(n.piece); return; }
      if (a === 'read') { closePop(); api.readFile(n); return; }
      api.popAction(a, n, b);
    });
    document.addEventListener('pointerdown', (e) => { if (popId && !pop.contains(e.target) && !(e.target.closest && e.target.closest('.ga, .g-sat'))) closePop(); });


    // ── the cell: a clicked step grows into a large cell (microscope zoom) with its details beside it ──
    // The map zooms so the step sits left of centre; an overlay redraws it large (nucleus + its own seeded halo,
    // alive if it is the current step), growing from the node's own size. Its files orbit it as satellite dots;
    // a card anchored to it holds the essentials. Esc / empty canvas / × shrink it back to the exact former view.
    let cellId = null, cellSaved = null, cellGeo = null, cellTimer = null;
    // the cell's geometry for a step: its size follows its own halo (a finished step makes the largest cell); the
    // map zooms so the neighbours sit just outside it; the card goes to the right, below the flow line (so the next
    // step stays visible) — or, on a narrow pane, under the cell
    function cellLayout(n) {
      const w = visW(), h = H - PADB;
      const narrow = w < 720;
      const Rmax = narrow ? Math.max(64, Math.min(112, h * 0.2, w * 0.27)) : Math.max(84, Math.min(150, h * 0.3, w * 0.16));
      const RB = Rmax / Math.max(3.85, reach(n));
      const Rh = Math.max(RB * reach(n), Rmax * 0.85);   // the satellites keep their orbit even round a small halo (a finished step's ring)
      const Rs = Rh + 14;
      const k = Math.min(2.2, Math.max(1.1, (Rs + 72) / P));
      // 3D: the files sit on a sphere round the step and turn with the helix, so they pass on every side — the card
      // moves right of the whole sphere and its names (too little room for that: the narrow arrangement, card below)
      if (isHelix() && !narrow) {
        const lab = Math.min(194, Math.max(0, ...G.nodes.filter((m) => m.owner === n.sid).map(satW))) + 20;
        const cx = Rs + lab + 12, left = cx + Rs + lab, width = Math.min(430, w - left - 16);
        if (width >= 280) {
          const cy = Math.max(Rs + 12, Math.min(h * 0.46, h - Rs - 8)), top = 12;
          return { three: true, narrow, RB, Rh, Rs, k, cx, cy, card: { left, top, width, maxH: H - PADB - top - 4 } };
        }
      }
      if (narrow || isHelix()) {
        const cy = Rs + 14, top = cy + Rs + 14;
        return { three: isHelix(), narrow: true, RB, Rh, Rs, k, cx: w / 2, cy, card: { left: 12, top, width: w - 24, maxH: Math.max(160, H - PADB - top - 4) } };
      }
      const cx = Math.max(Rs + 200, w * 0.36);
      const cy = Math.max(Rs + 12, Math.min(h * 0.42, h - Rs - 8));
      const left = cx + Rh + 22;
      let top = cy + 62, maxH = H - PADB - top - 4;      // stays clear of the legend and the zoom buttons
      if (maxH < 200) { top = 12; maxH = H - PADB - 16; }   // a short pane: the card may cover the next step
      return { narrow, RB, Rh, Rs, k, cx, cy, card: { left, top, width: Math.min(430, w - left - 16), maxH } };
    }
    function cellNodeHtml(n, L) {
      const big = Object.assign({}, n, { R: L.RB });
      const live = n.vis === 'current' && !reduced();
      const S = Math.ceil(L.Rh * 1.7 + 20);
      const uid = 'cell-' + String(n.sid).replace(/[^\w-]/g, '_');
      const hs = stepHalo(big, uid, live);
      const halo = (hs ? `<g class="${HK[n.vis] || 'hk-ink'}">${hs}</g>` : '') + (n.alert ? tremSvg(big, n.alert.live && !reduced()) : '');
      const core = stepBody(n, L.RB);
      // the veil (organic white dust under the cell's content) is filled in by buildVeil once laid out
      const lens = '<g class="g-veil"></g>';
      // satellites: the step's files and folders — wide: two arcs on the left, above and below the flow line;
      // narrow: an arc over the top (names on hover / focus)
      const items = G.nodes.filter((m) => m.owner === n.sid);
      if (L.three) {
        const O = orbitOf(n, L, items), ln = satLines(O, L);
        const sat3 = items.map((it, i) => `<button type="button" class="g-sat is-3d side-${O[i].side} ${it.exists ? 'is-real' : 'is-plan'}${it.kind === 'folder' ? ' is-folder' : ''}" data-sat="${esc(it.id)}" data-el="${esc(elRef(it))}" style="${satStyle(O[i])}" aria-label="${esc(api.aria(it))}" title="${esc(it.path)}">
          <span class="g-sat-dot" aria-hidden="true"></span><span class="g-sat-label">${esc(it.label)}</span></button>`).join('');
        return `<svg class="g-cellsvg" width="${2 * S}" height="${2 * S}" viewBox="${-S} ${-S} ${2 * S} ${2 * S}" style="left:${-S}px;top:${-S}px" aria-hidden="true">
          <g class="g-cellgrow gs v-${esc(n.vis)}">${lens}${halo}<g class="g-satln is-back">${ln.back}</g>${core}<g class="g-satln is-front">${ln.front}</g></g></svg>
        <div class="g-sats" role="group" aria-label="Files and folders of this step">${sat3}</div>`;
      }
      const m = items.length;
      const deg = Math.PI / 180;
      const sat = items.map((it, i) => {
        let th;
        if (L.narrow) th = (200 + (m > 1 ? (i / (m - 1)) * 140 : 70)) * deg;
        else {
          // the arcs keep ~60 px clear of the flow line (the neighbours and their names live there)
          const a0 = Math.max(22, Math.asin(Math.min(0.95, 60 / L.Rs)) / deg);
          const half = Math.ceil(m / 2), step = Math.min(15, (100 - a0) / Math.max(1, half));
          const u = (m - 1) / 2 - i;                       // > 0: above the line, from the top down
          th = (180 + (u >= 0 ? 1 : -1) * (a0 + (Math.abs(u) - (m % 2 ? 0 : 0.5)) * step)) * deg;
        }
        const x = Math.cos(th) * L.Rs, y = Math.sin(th) * L.Rs;
        const side = Math.cos(th) < -0.25 ? 'l' : Math.cos(th) > 0.25 ? 'r' : 'm';
        return `<button type="button" class="g-sat side-${side} ${it.exists ? 'is-real' : 'is-plan'}${it.kind === 'folder' ? ' is-folder' : ''}" data-sat="${esc(it.id)}" data-el="${esc(elRef(it))}" style="left:${r1(x)}px;top:${r1(y)}px" aria-label="${esc(api.aria(it))}" title="${esc(it.path)}">
          <span class="g-sat-dot" aria-hidden="true"></span><span class="g-sat-label">${esc(it.label)}</span></button>`;
      }).join('');
      return `<svg class="g-cellsvg" width="${2 * S}" height="${2 * S}" viewBox="${-S} ${-S} ${2 * S} ${2 * S}" style="left:${-S}px;top:${-S}px" aria-hidden="true">
          <g class="g-cellgrow gs v-${esc(n.vis)}">${lens}${halo}${core}</g></svg>
        <div class="g-sats" role="group" aria-label="Files and folders of this step">${sat}</div>`;
    }
    /* The 3D cell (helix.js cellOrbit): the satellites' places for the camera now; their connectors run from the
     * body's rim to each dot, the ones behind the step drawn under its body, the front ones over it, both lighter
     * the further back. orbitCell moves them in place as the camera turns (no rebuild; the veil follows shortly). */
    const satW = (it) => Math.min(190, measure(it.label || '', `400 11.5px ${FONT()}`)) + 4;
    const satBody = (n, L) => ornOut(Object.assign({}, n, { R: L.RB })) + 4;
    const orbitOf = (n, L, items) => window.ItineraryHelix.cellOrbit(items.map((it) => ({ w: L.narrow ? 0 : satW(it) })),
      { radius: L.Rs, body: satBody(n, L), angle: rotation, tilt, labels: !L.narrow });
    const satStyle = (p) => `left:${r1(p.x)}px;top:${r1(p.y)}px;z-index:${p.z};--so:${p.opacity.toFixed(2)};--ds:${p.scale.toFixed(2)};--ly:${p.ly}px`;
    function satLines(O, L) {
      const rb = L.RB * 1.2 + 3;
      const one = (p) => { const d = Math.hypot(p.x, p.y) || 1, a = Math.min(rb, d - 6); return `<path d="M${r1(p.x / d * a)} ${r1(p.y / d * a)} L${r1(p.x)} ${r1(p.y)}" stroke-opacity="${(p.opacity * 0.9).toFixed(2)}"/>`; };
      return { back: O.filter((p) => p.depth < 0).map(one).join(''), front: O.filter((p) => p.depth >= 0).map(one).join('') };
    }
    let veilTimer = null;
    function orbitCell(n) {
      const L = cellGeo;
      if (!L || !L.three) return;
      const items = G.nodes.filter((m) => m.owner === n.sid), O = orbitOf(n, L, items), ln = satLines(O, L);
      items.forEach((it, i) => {
        const b = cellBody.querySelector(`[data-sat="${CSS.escape(it.id)}"]`);
        if (!b) return;
        b.setAttribute('style', satStyle(O[i]));
        b.classList.toggle('side-l', O[i].side === 'l'); b.classList.toggle('side-r', O[i].side === 'r');
      });
      const back = cellBody.querySelector('.g-satln.is-back'), front = cellBody.querySelector('.g-satln.is-front');
      if (back) back.innerHTML = ln.back;
      if (front) front.innerHTML = ln.front;
      clearTimeout(veilTimer);
      veilTimer = setTimeout(() => { if (cellId && !cellPhase && G && G.byId.get(cellId)) buildVeil(G.byId.get(cellId)); }, 140);
    }
    // follow the node on screen (every apply); the card keeps its place relative to the cell
    function placeCell() {
      if (!cellId || !G) return;
      const n = cellAnchor();
      if (!n || !cellGeo) return;
      const p = screenOf(n), L = cellGeo;
      cellBody.style.transform = `translate(${r1(p.x)}px, ${r1(p.y)}px)`;
      const c = L.card;
      Object.assign(cellCard.style, {
        left: `${r1(p.x + (c.left - L.cx))}px`,
        top: `${r1(p.y + (c.top - L.cy))}px`,
        width: `${r1(c.width)}px`, maxHeight: `${r1(c.maxH)}px` });
      cellLink.style.display = 'none';
    }
    /* The veil: an organic white dust under everything the cell lays out (the cell, its satellites, its card),
     * so nothing of the map shows through the information — opaque where the text and dots are, then thinning
     * out with distance in seeded puffs drawn with the halos' own contour family (never a rectangle, never a
     * plain radial gradient). Sized from the laid-out content's real bounds, rebuilt whenever the cell is. */
    function buildVeil(n) {
      const g = cellBody.querySelector('.g-veil');
      const box = cellBody.querySelector('.g-cellsvg');
      if (!g || !box || !cellGeo) return;
      const p = screenOf(n), hr = host.getBoundingClientRect();
      const rel = (r, m) => ({ x: r.left - hr.left - p.x - m, y: r.top - hr.top - p.y - m, w: r.width + 2 * m, h: r.height + 2 * m });
      const rects = [];
      cellBody.querySelectorAll('.g-sat').forEach((b) => rects.push(rel(b.getBoundingClientRect(), 12)));
      const cr = cellCard.getBoundingClientRect();
      if (cr.width) rects.push(rel(cr, 20));
      const disc = !cellGeo.phase;
      const cellR = disc ? cellGeo.Rh * 1.1 + 12 : 0;
      const rnd = rng(hash(n.id) + 991);
      const puff = (x, y, r, i, o) => `<path d="${contour(r, harmonics(hash(n.id) + i * 13, 0.16), x, y, 0, 12)}" fill-opacity="${o.toFixed(3)}"/>`;
      // the core: fully opaque under the content (rounded boxes + the cell's disc), only lightly softened
      let core = disc ? `<path d="${contour(cellR, harmonics(hash(n.id) + 5, 0.08), 0, 0, 0, 20)}"/>` : '';
      rects.forEach((r) => { core += `<rect x="${r1(r.x)}" y="${r1(r.y)}" width="${r1(r.w)}" height="${r1(r.h)}" rx="18"/>`; });
      // the falloff: puffs along every box's edge (and round the cell), pushed outwards in three ever softer layers;
      // the further from the cell, the thinner
      const pts = [];
      const edge = (r) => {
        const per = 2 * (r.w + r.h), k = Math.max(4, Math.round(per / 54));
        for (let i = 0; i < k; i++) {
          let t = (i + rnd() * 0.6) / k * per, x, y;
          if (t < r.w) { x = r.x + t; y = r.y; } else if ((t -= r.w) < r.h) { x = r.x + r.w; y = r.y + t; }
          else if ((t -= r.h) < r.w) { x = r.x + r.w - t; y = r.y + r.h; } else { t -= r.w; x = r.x; y = r.y + r.h - t; }
          const cx = r.x + r.w / 2, cy = r.y + r.h / 2, d = Math.hypot(x - cx, y - cy) || 1;
          pts.push({ x, y, ux: (x - cx) / d, uy: (y - cy) / d });
        }
      };
      rects.forEach(edge);
      const kc = disc ? Math.max(8, Math.round(cellR / 14)) : 0;
      for (let i = 0; i < kc; i++) { const a = (i / kc) * TAU + rnd() * 0.3; pts.push({ x: Math.cos(a) * cellR, y: Math.sin(a) * cellR, ux: Math.cos(a), uy: Math.sin(a) }); }
      const LAY = [[0, 30, 0.95, 9], [20, 52, 0.6, 18], [46, 86, 0.32, 'v30']];
      let lay = '';
      LAY.forEach(([push, r0, o0, blur], li) => {
        let s = '';
        pts.forEach((q, i) => {
          const dist = Math.hypot(q.x, q.y);
          const fade = 1 - 0.45 * Math.min(1, dist / 700);
          s += puff(q.x + q.ux * push, q.y + q.uy * push, r0 * (0.8 + rnd() * 0.5), li * 997 + i, o0 * fade);
        });
        lay += `<g filter="url(#${typeof blur === 'string' ? 'g-' + blur : 'g-blur-' + blur})">${s}</g>`;
      });
      // and round the cell itself, a wide, thin breath of white
      const rings = (disc ? [[cellR + 40, 0.4, 18], [cellR + 100, 0.17, 'v30'], [cellR + 170, 0.08, 'v44']] : []).map(([r, o, blur], i) =>
        `<g filter="url(#${typeof blur === 'string' ? 'g-' + blur : 'g-blur-' + blur})"><path d="${contour(r, harmonics(hash(n.id) + 70 + i, 0.14), 0, 0, 0, 18)}" fill-opacity="${o}"/></g>`).join('');
      g.innerHTML = `${rings}${lay}<g filter="url(#g-blur-4)">${core}</g>`;
      // the cell's own canvas must hold the whole veil
      let ext = cellR + 300;
      rects.forEach((r) => { ext = Math.max(ext, Math.abs(r.x) + 160, Math.abs(r.x + r.w) + 160, Math.abs(r.y) + 160, Math.abs(r.y + r.h) + 160); });
      const S = Math.ceil(ext);
      Object.assign(box.style, { left: `${-S}px`, top: `${-S}px` });
      box.setAttribute('width', 2 * S); box.setAttribute('height', 2 * S); box.setAttribute('viewBox', `${-S} ${-S} ${2 * S} ${2 * S}`);
    }
    function fillCell(n) {
      if (cellPhase) { fillPhase(cellPhase); return; }
      cellBody.innerHTML = cellNodeHtml(n, cellGeo || (cellGeo = cellLayout(n)));
      cellCard.innerHTML = `<button type="button" class="g-cell-x" data-cell="close" aria-label="Close (Esc)" title="Close (Esc)">×</button>
        <div class="g-cell-body">${api.cellHtml(n.sid)}</div>
        <p class="g-cell-more"><button type="button" class="act" data-cell="more">All details<span aria-hidden="true"> →</span></button></p>`;
      placeCell();
      buildVeil(n);
    }
    function markCell(id) {
      gN.querySelectorAll('.is-celled').forEach((el) => el.classList.remove('is-celled'));
      gE.querySelectorAll('.is-celled').forEach((el) => el.classList.remove('is-celled'));
      if (!id) return;
      const n = G.byId.get(id);
      const el = gN.querySelector(`[data-id="${CSS.escape(id)}"]`);
      if (el) el.classList.add('is-celled');
      gN.querySelectorAll(`.ga[data-owner="${CSS.escape(n.sid)}"]`).forEach((x) => x.classList.add('is-celled'));
      gE.querySelectorAll(`.e-sat[data-owner="${CSS.escape(n.sid)}"]`).forEach((x) => x.classList.add('is-celled'));
    }
    function openCell(id) {
      const n = G && G.byId.get(id);
      if (!n || n.kind !== 'stage') return;
      hideTip(); closePop();
      clearTimeout(cellTimer);
      const switching = !!cellId;
      if (!switching) cellSaved = Object.assign({}, view);
      cellId = id; cellPhase = null;
      syncDock(false);
      if (api.cellFocus) api.cellFocus({ phase: n.phase && n.phase.id, stage: n.sid });   // the header zooms to its phase
      cellGeo = cellLayout(n);
      const L = cellGeo;
      cellWrap.hidden = false;
      cellWrap.classList.toggle('is-narrow', L.narrow);
      fillCell(n);
      svg.classList.add('is-cellmode');
      markCell(id);
      highlight(id);
      const k = L.k;
      const target = { k, x: L.cx - n.x * k, y: L.cy - n.y * k };
      // grow from the node's present size to the full cell, in step with the zoom
      const grow = cellBody.querySelector('.g-cellgrow');
      const s0 = Math.max(0.05, (n.R * view.k) / L.RB);
      cellWrap.classList.remove('is-open');
      grow.style.transition = 'none';
      grow.style.transform = `scale(${s0})`;
      placeCell();
      void grow.getBoundingClientRect();
      grow.style.transition = '';
      grow.style.transform = 'scale(1)';
      requestAnimationFrame(() => cellWrap.classList.add('is-open'));
      if (anim) cancelAnimationFrame(anim);
      if (reduced()) { view = target; apply(); } else animateTo(target, 620);
      const t = cellCard.querySelector('#g-cell-title');
      if (t) t.focus({ preventScroll: true });
    }
    function closeCell(opts = {}) {
      if (!cellId) return;
      const id = cellId, n = G && G.byId.get(id), wasPhase = cellPhase;
      if (api.cellFocus) api.cellFocus(null);
      const back = opts.restore === false ? null : cellSaved;
      cellWrap.classList.remove('is-open');
      const grow = cellBody.querySelector('.g-cellgrow');
      const L = cellGeo || (n && !wasPhase && cellLayout(n));
      const done = () => {
        if (cellId !== id) return;
        cellId = null; cellSaved = null; cellGeo = null; cellPhase = null;
        cellWrap.hidden = true; cellBody.innerHTML = ''; cellCard.innerHTML = '';
        svg.classList.remove('is-cellmode');
        markCell(null);
        highlight(hoverId || null);
        syncDock(false);
      };
      if (opts.instant || reduced() || (!n && !wasPhase)) {
        if (back) { view = back; apply(); }
        done();
      } else {
        if (grow && back && n && L && L.RB) grow.style.transform = `scale(${Math.max(0.05, (n.R * back.k) / L.RB)})`;
        if (back) animateTo(back, 480);
        cellTimer = setTimeout(done, 500);
      }
      if (opts.focus !== false) {
        const el = wasPhase ? (api.phaseReturn && api.phaseReturn(wasPhase)) : gN.querySelector(`[data-id="${CSS.escape(id)}"]`);
        if (el) el.focus({ preventScroll: true });
      }
    }
    cellWrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-cell],[data-sat],[data-cellstage],[data-celllens]');
      if (!b) return;
      if (b.dataset.cell === 'close') { goUp(); return; }
      if (b.dataset.cell === 'more') {
        const ph = cellPhase, sid = ph ? null : G.byId.get(cellId).sid;
        closeCell({ instant: true, focus: false });
        if (ph) api.openPhase(ph); else api.openStage(sid);
        return;
      }
      if (b.dataset.cellstage) { openCell(b.dataset.cellstage); return; }
      if (b.dataset.celllens) { openLens(b.dataset.celllens, { kind: 'phase', pid: cellPhase }); return; }
      if (b.dataset.sat) {
        const it = G.byId.get(b.dataset.sat);
        if (!it) return;
        if (it.kind === 'file' && it.exists && openLens(it.path, { kind: 'cell', satId: it.id })) return;
        if (it.exists) api.reveal(it);
        openPopAt(it, b);
      }
    });
    cellWrap.addEventListener('contextmenu', (e) => {
      const b = e.target.closest('[data-sat]');
      if (!b) return;
      e.preventDefault();
      const it = G.byId.get(b.dataset.sat);
      if (it) openPopAt(it, b);
    });

    /* The phase cell: a phase (from the header bar or any phase link) frames its own steps on the map — the
     * rest steps back, as around a step's cell — and its essentials sit beside them on the same organic white
     * veil (no panel): name, state, its steps as small state-drawn circles (click one, on the map or in the
     * card, and it grows into its own cell), pieces, your decisions, files; "All details" opens the full panel. */
    let cellPhase = null;
    const phaseNodes = (pid) => (G ? G.nodes.filter((m) => m.kind === 'stage' && m.phase && m.phase.id === pid) : []);
    const cellAnchor = () => (cellPhase ? cellGeo && cellGeo.anchor : G.byId.get(cellId));
    function phaseLayout(pid) {
      const ns = phaseNodes(pid);
      const w = visW(), h = H - PADB;
      const narrow = w < 720;
      // the phase's steps with their names and the phase's own name
      const rg = G.regions.find((r) => r.ph.id === pid);
      const bx = ns.map((n) => n.box).concat(rg ? [rg.box] : []);
      const x0 = Math.min(...bx.map((b) => b.x0)) - 6, x1 = Math.max(...bx.map((b) => b.x1)) + 6;
      const y0 = Math.min(...bx.map((b) => b.y0)) - 6, y1 = Math.max(...bx.map((b) => b.y1)) + 6;
      const bw = x1 - x0, bh = y1 - y0;
      const anchor = { x: x0, y: y0, R: 0, id: 'phase:' + pid };
      if (narrow) {
        const areaH = Math.max(150, Math.min(h * 0.4, 280));
        const k = Math.min(1.5, (w - 24) / bw, (areaH - 8) / bh);
        const vx = (w - bw * k) / 2 - x0 * k, vy = 8 - y0 * k;
        const top = 8 + bh * k + 26;
        return { phase: true, narrow, anchor, view: { k, x: vx, y: vy }, cx: vx + x0 * k, cy: vy + y0 * k,
          card: { left: 12, top, width: w - 24, maxH: Math.max(160, h - top - 4) } };
      }
      const cardW = Math.min(410, Math.max(290, w * 0.34));
      const areaW = w - cardW - 14 - 96;    // clear of the veil's soft edge
      const k = Math.min(1.5, (areaW - 28) / bw, (h - 40) / bh);
      const vx = 28 + (areaW - 28 - bw * k) / 2 - x0 * k, vy = Math.max(16, (h - bh * k) / 2 - 20) - y0 * k;
      return { phase: true, narrow, anchor, view: { k, x: vx, y: vy }, cx: vx + x0 * k, cy: vy + y0 * k,
        card: { left: w - cardW - 14, top: 10, width: cardW, maxH: h - 14 } };
    }
    function highlightPhase(pid) {
      const ids = new Set(phaseNodes(pid).map((n) => n.id));
      hlOwner = null;
      gL.innerHTML = '';
      svg.classList.add('is-hl');
      gN.querySelectorAll('.gn').forEach((el) => el.classList.toggle('on', ids.has(el.dataset.id)));
      gE.querySelectorAll('.ge').forEach((el) => el.classList.toggle('on', ids.has(el.dataset.a) && ids.has(el.dataset.b) && !el.matches('.is-hover')));
      showTrees();
    }
    function fillPhase(pid) {
      const steps = phaseNodes(pid).map((n) => `<li><button type="button" class="gc-step v-${esc(n.vis)}" data-cellstage="${esc(n.id)}" data-el="${esc(elRef(n))}">${stateIcon(n)}<span class="gc-step-t">${esc(n.stage.title)}</span><span class="gc-step-s">${esc(api.statusText(n))}</span></button></li>`).join('');
      cellBody.innerHTML = '<svg class="g-cellsvg" width="10" height="10" viewBox="-5 -5 10 10" aria-hidden="true"><g class="g-veil"></g></svg>';
      cellCard.innerHTML = `<button type="button" class="g-cell-x" data-cell="close" aria-label="Close (Esc)" title="Close (Esc)">×</button>
        <div class="g-cell-body">${api.phaseCellHtml(pid, `<ul class="gc-steps">${steps}</ul>`)}</div>
        <p class="g-cell-more"><button type="button" class="act" data-cell="more">All details<span aria-hidden="true"> →</span></button></p>`;
      placeCell();
      buildVeil(cellGeo.anchor);
    }
    let deferred = null;       // a cell asked for before the map has a size (a deep link): opened once it has one
    function openPhase(pid) {
      if (!W || !H) { deferred = () => openPhase(pid); return; }
      if (isCode()) setMap('pipeline', { instant: true });    // a phase lives on the pipeline map
      if (!G || !phaseNodes(pid).length) return;
      hideTip(); closePop();
      clearTimeout(cellTimer);
      if (!cellId) cellSaved = Object.assign({}, view);
      markCell(null);
      cellId = 'p:' + pid; cellPhase = pid;
      syncDock(false);
      if (api.cellFocus) api.cellFocus({ phase: pid, stage: null });
      cellGeo = phaseLayout(pid);
      cellWrap.hidden = false;
      cellWrap.classList.toggle('is-narrow', cellGeo.narrow);
      cellWrap.classList.remove('is-open');
      fillCell(null);
      svg.classList.add('is-cellmode');
      highlightPhase(pid);
      requestAnimationFrame(() => cellWrap.classList.add('is-open'));
      if (anim) cancelAnimationFrame(anim);
      if (reduced()) { view = cellGeo.view; apply(); } else animateTo(cellGeo.view, 620);
      const t = cellCard.querySelector('#g-cell-title');
      if (t) t.focus({ preventScroll: true });
    }

    /* The Document lens over the map: a clicked file (a cell's satellite, a phase card's file row, a file on the map,
     * the reader's "Connections") opens in place of the cell, on the same organic white veil; Back / × / Esc return
     * to exactly where it was opened (the cell or phase card stays open underneath). lens.js draws it. */
    let lens = null, lensFrom = null;
    function lensBackLabel() {
      const f = lensFrom || {};
      if (f.kind === 'cell' && cellId && G.byId.get(cellId)) return 'Back to ' + G.byId.get(cellId).stage.title;
      if (f.kind === 'phase' && cellPhase) return 'Back to the phase';
      if (f.kind === 'reader') return 'Back to ' + (f.label || 'the document');
      if (regionKey && G && G.title) return 'Back to ' + G.title.label;
      return 'Back to the map';
    }
    function openLens(path, from) {
      if (!window.ItineraryLens || !api.lens || !path) return false;
      if (!W || !H) { deferred = () => openLens(path, from); return true; }
      hideTip(); closePop();
      lensFrom = Object.assign({ path }, from || {});
      if (cellId) cellWrap.classList.add('is-lensed');
      else { svg.classList.add('is-cellmode'); highlight(null); }
      svg.classList.add('is-lensmode');
      if (!lens) {
        lens = window.ItineraryLens.create(lensHost, Object.assign({}, api.lens, {
          back: () => goUp(),
          backLabel: () => lensBackLabel(),
          veil: (el, rects, seed) => { el.innerHTML = veilMarkup(rects, seed); },
          structure: () => isCode(),       // on the code map a file's imports and calls are its connections too
        }));
      }
      lensWrap.hidden = false;
      syncDock(true);
      lens.open(path);
      if (reduced()) lensWrap.classList.add('is-open');
      else requestAnimationFrame(() => lensWrap.classList.add('is-open'));
      if (api.navChange) api.navChange();
      return true;
    }
    function closeLens(opts = {}) {
      if (!lensFrom) return;
      const f = lensFrom;
      lensFrom = null;
      lensWrap.classList.remove('is-open');
      lensWrap.hidden = true;
      lensWrap.style.right = '';
      if (lens) lens.close();
      svg.classList.remove('is-lensmode');
      // a ?lens= deep link has been used: closing must not reopen it on the next reload
      if (/[?&]lens=/.test(location.search)) {
        const p = new URLSearchParams(location.search);
        p.delete('lens');
        const q = p.toString().replace(/%2F/gi, '/');
        history.replaceState(history.state, '', location.pathname + (q ? '?' + q : '') + location.hash);
      }
      if (cellId) cellWrap.classList.remove('is-lensed');
      else { svg.classList.remove('is-cellmode'); highlight(hoverId || null); }
      if (api.navChange) api.navChange();
      if (opts.silent) return;
      if (f.kind === 'reader' && f.back) { f.back(); return; }
      const el = f.kind === 'cell' ? cellWrap.querySelector(`[data-sat="${CSS.escape(f.satId || '')}"]`)
        : f.kind === 'phase' ? cellWrap.querySelector(`[data-celllens="${CSS.escape(f.path)}"]`)
          : f.nodeId ? gN.querySelector(`[data-id="${CSS.escape(f.nodeId)}"]`) : null;
      if (el) el.focus({ preventScroll: true });
    }

    // the page's "up one level" (app.js: Escape, Back and the trail agree); on its own the map closes the top layer
    function goUp() { if (!(api.up && api.up())) { if (lensFrom) closeLens(); else if (cellId) closeCell(); else if (regionKey) closeRegion(); } }
    // a node's highlight left behind by the pointer or the keyboard (the map dimmed around it): cleared by Escape
    function clearHighlight() {
      if (cellId || lensFrom || !svg.classList.contains('is-hl')) return false;
      hoverId = null; highlight(null); hideTip();
      return true;
    }

    function ensureVisible(n) {
      if (!n) return;
      const p = screenOf(n), m = 50;
      if (p.x < m || p.x > visW() - m - 110 || p.y < m || p.y > H - PADB - m) animateTo(contain(centreOn(n, Math.max(view.k, 0.85), 40, 20)), 300);
    }

    // ── the docked composer ──
    // The composer (actions-ui.js) is a card on the right edge. While a cell or the lens is open they lay out in what is
    // left of the pane (the lens wrap is narrowed, the cell re-laid out and re-centred), so the composer never covers
    // their content; on a narrow pane (under ~340 px left) it takes the width instead and the content stays behind it.
    function measureDock() {
      const c = document.querySelector('.ab-composer:not([hidden])');
      if (!c || !c.getClientRects().length || !W) return 0;
      const hr = host.getBoundingClientRect(), px = Math.max(0, Math.round(hr.right - c.getBoundingClientRect().left + 12));
      return hr.width - px < 340 ? 0 : px;
    }
    function relayoutCell() {
      if (!cellId || !G || !W || !H) return;
      const sc = cellCard.scrollTop;
      let target;
      if (cellPhase) { cellGeo = phaseLayout(cellPhase); target = cellGeo.view; }
      else {
        const n = G.byId.get(cellId);
        if (!n) return;
        cellGeo = cellLayout(n);
        target = { k: cellGeo.k, x: cellGeo.cx - n.x * cellGeo.k, y: cellGeo.cy - n.y * cellGeo.k };
      }
      cellWrap.classList.toggle('is-narrow', cellGeo.narrow);
      fillCell(cellPhase ? null : G.byId.get(cellId));
      cellCard.scrollTop = sc;
      if (anim) cancelAnimationFrame(anim);
      if (reduced()) { view = target; apply(); } else animateTo(target, 320);
    }
    function syncDock(relayout) {
      const px = measureDock(), want = px > 0 && !!(cellId || lensFrom);
      const was = dockWanted ? dockPx : 0, now = want ? px : 0;
      dockPx = px; dockWanted = want;
      lensWrap.style.right = lensFrom && want ? `${px}px` : '';
      if (relayout && was !== now) relayoutCell();
    }
    window.addEventListener('itinerary:composer', () => syncDock(true));

    // ── size ──
    let sxTimer = null;
    const ro = new ResizeObserver(() => {
      const r = host.getBoundingClientRect();
      W = r.width; H = r.height;
      const controls = host.querySelector('.g-dock');
      if (controls) document.documentElement.style.setProperty('--map-controls-right', `${Math.ceil(controls.getBoundingClientRect().right + 8)}px`);
      syncDock(false);
      // linear: a pane that fits the map at a clearly different scale gets its lanes resized
      if (W && H && G && G.layout === 'linear' && Math.abs(Math.max(0.25, Math.min(0.8, fitK())) - G.kd) / G.kd > 0.08) render();
      else if (W && H && G && (!fitted || untouched())) {
        initialView();
        // organic: stretched to the new width once the window settles (render fits it again)
        clearTimeout(sxTimer);
        if (sxable(G) && Math.abs(wantSx() - G.sx) / G.sx >= 0.01) sxTimer = setTimeout(() => { if (G && (!fitted || untouched())) render(); }, 90);
      }
      else if (W && H && G) {
        if (cellPhase) { cellGeo = phaseLayout(cellPhase); cellWrap.classList.toggle('is-narrow', cellGeo.narrow); fillCell(null); }
        else if (cellId && G.byId.get(cellId)) { cellGeo = cellLayout(G.byId.get(cellId)); cellWrap.classList.toggle('is-narrow', cellGeo.narrow); fillCell(G.byId.get(cellId)); }
        apply();
      }
      if (deferred && W && H && G) { const f = deferred; deferred = null; f(); }
    });
    ro.observe(host);
    ro.observe(host.querySelector('.g-dock'));

    return {
      render,
      select,
      // the detail panel covers the right part (px wide; 0 = it covers everything): keep the chosen node visible
      panel(open, px, nodeId) {
        hideTip();
        closePop();
        if (open) closeLens({ silent: true });
        if (cellId) closeCell({ instant: true, focus: false });
        if (open) {
          if (!saved) saved = Object.assign({}, view);
          inset = px || 0;
          const n = nodeId && G && G.byId.get(nodeId);
          if (n && inset) {
            const p = screenOf(n);
            if (p.x > visW() - 60 || p.x < 30) animateTo({ k: view.k, x: view.x + (visW() * 0.5 - p.x), y: view.y }, 320);
          }
        } else {
          inset = 0;
          if (saved) { const s = saved; saved = null; animateTo(s, 280); }
        }
      },
      focusNode(id) { const el = gN.querySelector(`[data-id="${CSS.escape(id)}"]`); if (el) { focusId = id; el.focus({ preventScroll: true }); } },
      fit() { refit(0); },
      closePop,
      closeCell,
      openPhase,
      openLens(path, from) { return openLens(path, from); },
      closeLens,
      refreshLens() { if (lens && lensFrom) lens.refresh(); },
      get lensOpen() { return !!lensFrom; },
      // where the lens was opened from ({ kind: 'map' | 'cell' | 'phase' | 'reader', path, label }), null = closed
      get lensFrom() { return lensFrom ? Object.assign({}, lensFrom) : null; },
      clearHighlight,
      get lens() { return lensFrom ? lens : null; },
      openStep(sid) { if (!W || !H) { deferred = () => this.openStep(sid); return; } if (isCode()) setMap('pipeline', { instant: true }); if (G && G.byId.get('s:' + sid)) openCell('s:' + sid); },
      get popOpen() { return !!popId; },
      get cellOpen() { return !!cellId; },
      get view() { return Object.assign({}, view); },
      get layout() { return layout; },
      get dimension() { return dimension; },
      setDimension,
      setLayout,
      // the code map (buildStructure): which map is shown, and the region open on it
      setMap,
      get mapKind() { return isCode() ? 'code' : 'pipeline'; },
      get region() { return regionKey; },
      openRegion,
      closeRegion,
      // a change's scope on the code map (changes-ui.js): null hides it; frame: bring the scope into view
      setOverlay(o, opts = {}) { ovl = o || null; drawOverlay(); if (ovl && opts.frame) { if (!W || !H) deferred = () => frameOverlay(); else frameOverlay(); } },
      get overlay() { return !!ovl; },
    };
  }

  window.ItineraryGraph = { create, stateIcon, layoutPref, veilMarkup, planetSvg, structureLayout: buildStructure, pipelineLayout: buildGraph, relLinesOf, ovalRouteInput };
})();
