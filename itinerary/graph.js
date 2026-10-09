/* Itinerary — graph view: the pipeline as a quiet map (steps and the files and folders they make). Drawn
 * from stages.json + state.json at runtime, like the list; app.js hands it the data and the actions (open a
 * step, show a folder) through a small api object.
 *
 * Visual language: a step is a circle on the owner's hand-drawn stroke (a little larger when the step weighs
 * more). A finished step is "hard baked" (a crisp disc and ring, nothing soft); a step still relevant carries an
 * organic halo — grown in proportion to the work done (e.g. 1 of 3 pieces), slowly alive where the project is
 * now, warm when it waits for you, an orbit when it is up next; a step not started is a small grey circle.
 * Relations run on a rail (an offset copy of the stroke) while a step is pointed at. Files and folders are small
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
  const K_MAX = 2.6, LOD = 1.0;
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
  /* the relation rail: an offset copy of the stroke on its exterior side (right of travel — outside the belly
   * loop all the way, so it never crosses the stroke): lane 1 carries what a step reads, lane 2 who reads it */
  const LANE = [18, 26, 34];

  // the stroke: Béziers through the points, densely sampled with arc length (for placing along it)
  function ownerStroke() {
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
      segs.push([p1, b1, b2, p2]);
    }
    const bez = (s, t) => { const u = 1 - t; return [0, 1].map((k) => u * u * u * s[0][k] + 3 * u * u * t * s[1][k] + 3 * u * t * t * s[2][k] + t * t * t * s[3][k]); };
    const N = 24, S = [];
    let L = 0, prev = null;
    segs.forEach((s, si) => {
      for (let i = si ? 1 : 0; i <= N; i++) {
        const t = i / N, p = bez(s, t);
        if (prev) L += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
        prev = p;
        S.push({ x: p[0], y: p[1], l: L, si, t });
      }
    });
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
    // the offset copy of the stroke between two arc lengths at distance dd: a parallel track, as a smooth path
    const rail = (s0, s1, dd) => {
      const a = Math.max(0, Math.min(s0, s1)), b = Math.min(L, Math.max(s0, s1));
      const n = Math.max(2, Math.ceil((b - a) / 7));
      const p = [];
      for (let i = 0; i <= n; i++) p.push(off(a + (b - a) * i / n, dd));
      let o = `M${r1(p[0].x)} ${r1(p[0].y)}`;
      for (let i = 1; i < p.length - 1; i++) o += ` Q${r1(p[i].x)} ${r1(p[i].y)} ${r1((p[i].x + p[i + 1].x) / 2)} ${r1((p[i].y + p[i + 1].y) / 2)}`;
      return o + ` L${r1(p[p.length - 1].x)} ${r1(p[p.length - 1].y)}`;
    };
    return { L, at, d, outward, right, off, rail, samples: (step) => { const o = []; for (let s = 0; s <= L; s += step) o.push(at(s)); return o; } };
  }
  let STROKE = null;
  const stroke = () => STROKE || (STROKE = ownerStroke());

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
   * sweep = the share of the circle grown (partly done) · live = morph along the field (SMIL; one node only). */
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
    const anim = (r, H, cx, cy, dur, ph, env) => {
      const a = polar(r, H, cx, cy, 0, NP, env, base);
      if (!o.live) return [a, ''];
      const b = polar(r, H, cx, cy, 0.9 + ph, NP, env, base), c = polar(r, H, cx, cy, -0.8 - ph, NP, env, base);
      return [a, `<animate attributeName="d" dur="${dur}s" repeatCount="indefinite" calcMode="spline" keyTimes="0;.33;.67;1" keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1" values="${a};${b};${c};${a}"/>`];
    };
    const LAY = 6;
    let body = '';
    for (let i = 0; i < LAY; i++) {
      const u = 1 - i / LAY;                              // 1 = outermost
      const r = R0 + 2 + (Rh - R0 - 2) * u;
      const env = sweep ? sweepEnv(a0, o.sweep, u * 0.22 + rnd() * 0.1 - 0.12) : null;
      const [d, an] = anim(r, fieldAt(u), dx * u * u, dy * u * u, 10 + i * 1.7, i * 0.2, env);
      body += `<path class="hb" d="${d}" fill-opacity="${Math.min(0.24, (0.028 + 0.034 * (1 - u)) * o.dens).toFixed(3)}">${an}</path>`;
    }
    const PER = 4;
    let fil = '', grads = '', i = 0;
    for (let bd = 0; bd < o.bands; bd++) {
      const u = (bd + 1) / 3;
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
          fil += `<path class="hm hp" d="${arc(r, fieldAt(u, own), a0 + st, span)}" stroke-opacity="${Math.min(0.7, o1 * (1.9 - 0.5 * lag)).toFixed(3)}"/>`;
          continue;
        }
        const [d, an] = anim(r, fieldAt(u, own), dx * u, dy * u, 12 + i * 1.3, 0.3 + i * 0.07);
        const ga = ang + Math.PI + (rnd() - 0.5) * 2.2;     // where the strand is strongest (mostly away from the drift)
        const gx = Math.cos(ga) * r, gy = Math.sin(ga) * r;
        grads += `<linearGradient id="${uid}-f${i}" gradientUnits="userSpaceOnUse" x1="${r1(gx)}" y1="${r1(gy)}" x2="${r1(-gx)}" y2="${r1(-gy)}"><stop offset="0" class="hs" stop-opacity="${o1.toFixed(3)}"/><stop offset=".62" class="hs" stop-opacity="${(o1 * (o.even || 0.3)).toFixed(3)}"/><stop offset="1" class="hs" stop-opacity="${(o.floor || 0).toFixed(3)}"/></linearGradient>`;
        fil += `<path class="hm" d="${d}" stroke="url(#${uid}-f${i})">${an}</path>`;
      }
    }
    return `${grads}<g filter="url(#g-blur-${String(blur).replace('.', '_')})">${body}</g>${o.spin ? `<g class="spin spin-slow">${fil}</g>` : fil}`;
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
    const edge = (rq, cls) => {
      const d0 = frame(0, rq);
      if (!live) return `<path class="${cls}" d="${d0}"/>`;
      return `<path class="${cls}" d="${d0}"><animate attributeName="d" dur="${(0.95 - 0.5 * a.level).toFixed(2)}s" repeatCount="indefinite" values="${[d0, frame(1, rq), frame(2, rq), frame(3, rq), d0].join(';')}"/></path>`;
    };
    return `<g class="trem tk-${esc(a.kind)}${live ? ' is-live' : ''}">${edge(q, 'htr')}${edge(q * 0.84, 'htr htr-2')}</g>`;
  }
  // waiting for you: three concentric organic ripples, each growing outwards and fading (still under reduced motion)
  const ripples = (n) => `<g class="rips">${[0, 1, 2].map((i) => `<g class="rip" style="--i:${i}">${ring(n, 1.6, 40 + i, 0.07, 'hrip')}</g>`).join('')}</g>`;
  function haloSvg(n, uid, live) {
    const v = n.vis;
    let g;
    const spin = !!n.parallel;
    // done — finished for sure, "hard baked": no cloud, no motion, nothing organic — one crisp concentric ring
    // around the solid disc (with the white kiln line inside it, see coreSvg), like a fired ceramic stamp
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
    return `<g class="halo hv-${v}${live && v === 'current' ? ' is-live' : ''}">${g}</g>`;
  }
  // the circle itself; a finished step also carries a fine white kiln line inside its disc (the stamp's mark)
  const coreSvg = (v, R) => `<circle class="core" r="${r1(coreR(v, R))}"/>` + (v === 'done' ? `<circle class="bk-in" r="${r1(R * 0.52)}"/>` : '');
  const BLURS = () => { const s = []; for (let b = 1.5; b <= 8; b += 0.5) s.push(b); for (let b = 9; b <= 24; b++) s.push(b); return s; };

  // ───────── model + layout ─────────
  function buildGraph(d) {
    const { CAT } = d;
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
    const K = stroke();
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
    const pos = uOf;
    const sOf = (v) => K.L * v;
    const LH = 14;                       // step label line height
    const stageNode = new Map();
    const stages = seq.map(({ a, ph }, i) => {
      const s = sOf(pos[i]);
      const g = K.at(s);
      const n = add({ id: 's:' + a.s.id, kind: 'stage', sid: a.s.id, stage: a.s, x: g.x, y: g.y, th: g.th, s, idx: i, part: part(seq[i]), out: K.right(s).map((v) => -v), rgt: K.right(s), R: a.R, status: a.status, frac: a.frac, vis: a.vis, upNext: a.status === 'next',
        alert: (d.alerts && d.alerts[a.s.id]) || null, parallel: d.running ? d.running(a.s.id) >= 2 : false, lines: a.lines, phase: ph, items: a.items });
      stageNode.set(a.s.id, n);
      // your decisions: not a node of their own — a tiny mark on the circle (details in the step's panel)
      if ((a.s.gates || []).length) {
        const decided = (d.decisions(a.s.id) || []).some((x) => x.answered);
        const optional = a.s.gates.every((g2) => g2.optional);
        n.gate = a.status === 'blocked' ? 'waiting' : PAST.has(a.status) || a.vis === 'partial' ? (optional && !decided ? 'skipped' : 'done') : a.status === 'current' ? 'open' : 'future';
        n.gates = a.s.gates;
      }
      return n;
    });

    // only the two most urgent problems tremble at once; the others keep a still serrated edge
    stages.filter((n) => n.alert).sort((p, q) => q.alert.score - p.alert.score)
      .forEach((n, i) => { n.alert = Object.assign({}, n.alert, { live: i < 2 }); });

    /* ── names and file trees: each beside its circle, never on the stroke. The relation rail runs on the stroke's
     * exterior side (right of travel), so the names prefer the other side: above the hill (its outer side), above
     * the descent, inside the belly loop, outside the curl. A small collision pass: for every step, candidate places
     * around that normal (turned a little, a little further out, and — dearer — across the stroke, beyond the
     * rail's band) are scored against the stroke, the rail's band, the circles and the living
     * halos, the names placed so far and (lightly) the file trees; the cheapest wins. Boxes are measured as drawn
     * at the fitted view (names grow up to LS_MAX when zoomed out). ── */
    const PF = `600 10px ${font}`, EF = `500 10px ${font}`;
    const strokePts = K.samples(5);
    const SB = strokePts.reduce((o, p) => ({ x0: Math.min(o.x0, p.x), y0: Math.min(o.y0, p.y), x1: Math.max(o.x1, p.x), y1: Math.max(o.y1, p.y) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
    // obstacles: points with a weight (the stroke 22 · the rail's band 9)
    const obst = strokePts.map((p) => ({ x: p.x, y: p.y, w: 22 }));
    for (let s0 = 0; s0 <= K.L; s0 += 9) [12, LANE[0] + 2, LANE[1] + 2, LANE[2] + 1].forEach((dd) => { const q = K.off(s0, dd); obst.push({ x: q.x, y: q.y, w: 9 }); });
    const circles = stages.map((n) => ({ id: n.id, x: n.x, y: n.y, r: coreR(n.vis, n.R) + 3, h: ['current', 'waiting'].includes(n.vis) ? n.R * reach(n) * 1.05 : ['partial', 'next'].includes(n.vis) ? n.R * reach(n) * 0.8 : 0 }));
    const hard = [], soft = [];
    const inter = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    function cost(b, self, wSoft = 0.02) {
      let c = 0;
      for (const p of obst) if (p.x > b.x0 - 3 && p.x < b.x1 + 3 && p.y > b.y0 - 3 && p.y < b.y1 + 3) c += p.w;
      for (const q of circles) {
        if (q.id === self) continue;
        const dx = Math.max(b.x0 - q.x, 0, q.x - b.x1), dy = Math.max(b.y0 - q.y, 0, q.y - b.y1), dq = Math.hypot(dx, dy);
        if (dq < q.r + 2) c += 60;
        else if (dq < q.h) c += 30;           // another step's living halo
      }
      hard.forEach((h) => { c += inter(b, h) * 0.5; });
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
      // in the belly the names go outside the loop, beyond the rail's lanes (inside, the loop is too narrow); elsewhere
      // on the side away from the rail
      const outer = n.part === 'loop';
      [[1, outer ? 12 : 0, [0, 12, 26]], [-1, outer ? 0 : 10, [LANE[2] - cr, LANE[2] + 12 - cr]]].forEach(([sgn, sideCost, fars]) => [0, 25, -25, 50, -50, 75, -75].forEach((ang) => fars.forEach((far, fi) => {
        const uu = rot([n.out[0] * sgn, n.out[1] * sgn], ang * DEG);
        const dd = cr + 7 + far;
        if (sgn < 0) far = fi * 12;
        const lab = lean(n.x + uu[0] * dd, n.y + uu[1] * dd, uu[0], uu[1], w, h, LS_MAX, n.x);
        let c = sideCost + Math.abs(ang) / 25 * 1.6 + far / 12 * 1.4 + cost(lab, n.id);
        let tree = null;
        if (n.items.length) {
          const opts = [];
          const cy = (lab.y0 + lab.y1) / 2;
          const vys = cy > n.y + 6 ? [1] : cy < n.y - 6 ? [-1] : [n.out[1] >= 0 ? 1 : -1, n.out[1] >= 0 ? -1 : 1];
          // a name beyond the rail: its tree may hang there too, joined to the circle by a short level lead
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
    const order = [];                    // tab / reading order
    let ext = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    const grow = (b) => { ext = { x0: Math.min(ext.x0, b.x0), y0: Math.min(ext.y0, b.y0), x1: Math.max(ext.x1, b.x1), y1: Math.max(ext.y1, b.y1) }; };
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

    // phases: a small name in spaced capitals beside its own stretch of the stroke — on the exterior side, beyond the
    // rail's lanes, when it fits there (the names of the steps take the other side); it must sit nearer its own steps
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
            const b = lean(back.x + uu[0] * dd, back.y + uu[1] * dd, uu[0], uu[1], w, h, PS_MAX);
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
    function note(x, y, text, dirs, extra = 0, grid = 0) {
      const w = measure(text, EF) + text.length * 0.3, h = 12;
      let best = null;
      const offs = [[0, 0]];
      for (let gx = -grid; gx <= grid; gx += 20) for (let gy = -grid; gy <= grid; gy += 16) if (gx || gy) offs.push([gx, gy]);
      offs.forEach(([gx, gy]) => dirs.forEach(([ux, uy], k) => [0, 10, 22].forEach((dd) => {
        const b = lean(x + gx + ux * dd, y + gy + uy * dd, ux, uy, w, h, PS_MAX);
        const c = k * 1.5 + dd / 10 + Math.hypot(gx, gy) / 25 + cost(b, null) + extra;
        if (!best || c < best.c) best = { c, b };
      })));
      hard.push(best.b);
      return best.b;
    }

    // ── the flow: the stroke itself — light grey ahead, ink where the project has been ──
    const past = (n) => ['done', 'partial', 'skipped', 'missing'].includes(n.vis) || n.frac > 0;
    const reached = (n) => past(n) || n.vis === 'current' || n.vis === 'waiting';
    let front = -1;
    stages.forEach((n, i) => { if (reached(n)) front = i; });
    const last = stages[stages.length - 1];
    const sEnd = front < 0 ? 0 : front === stages.length - 1 && past(last) ? K.L : stages[front].s;
    edges.push({ id: 'e:stroke', a: '', b: '', cls: 'e-flow e-stroke', d: K.d(0, K.L) });
    if (sEnd > 0) edges.push({ id: 'e:trail', a: '', b: '', cls: 'e-flow e-stroke is-trail', d: K.d(0, sEnd) });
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
      const lb = note(cx, cy, text, [[0, 0]], 0, 100);
      edges.push({ id: `e:loop:${a.id}`, a: a.id, b: b.id, cls: 'e-loop e-note e-pieces', label: text, lx: lb.tx, ly: lb.ty + 9, anchor: lb.anchor, ox: lb.ox, oy: lb.oy, always: true, tip: ph.loop || 'Repeats for every piece' });
      grow(lb);
    }
    // the iteration loop: the curl at the end of the stroke, with its note; the ways back appear while you point
    const curl = K.at(K.L), curl2 = K.at(K.L - 60);
    const cxl = (curl.x + curl2.x) / 2, cyl = (curl.y + curl2.y) / 2;
    const nb = note(cxl, cyl, '↺ then the next change', [[1, 0], [0, -1], [-1, 0], [0, 1]], 0, 40);
    edges.push({ id: 'e:iter-label', a: last.id, b: last.id, cls: 'e-loop e-iter e-note', label: '↺ then the next change', lx: nb.tx, ly: nb.ty + 9, anchor: nb.anchor, ox: nb.ox, oy: nb.oy, always: true });
    grow(nb);
    // the ways back (shown while you point at one of the two ends): on the rail too — its third, outermost lane,
    // dashed, from the step that may send the work back to the step it returns to (see rails)
    stages.forEach((n) => { n.backs = []; });
    stages.forEach((a) => (a.stage.returns || []).forEach((r) => {
      const b = stageNode.get(r.to);
      if (!b || b === a) return;
      const w = { from: a, to: b, when: r.when };
      a.backs.push(w);
      if (!b.backs.includes(w)) b.backs.push(w);
    }));

    /* ── relations: what a step reads, and who reads what it makes (stages.json `uses`: the output globs each step
     * reads, from the pipeline docs' "Reads" lines). Not lines of their own: while you point at a step (or a file)
     * they run along the rail — an offset copy of the stroke on its exterior side (drawn in create → rails). ── */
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
    const M = 22;                        // (the rail, shown only while pointing, lies within this margin)
    const bounds = { x: fit.x0 - M, y: fit.y0 - M, w: fit.x1 - fit.x0 + 2 * M, h: fit.y1 - fit.y0 + 2 * M };
    grow(fit);
    const extent = { x: ext.x0 - M, y: ext.y0 - M, w: ext.x1 - ext.x0 + 2 * M, h: ext.y1 - ext.y0 + 2 * M };
    return { nodes: order, edges, regions, adj, byId, stageNode, bounds, extent, K, stages };
  }

  // ───────── drawing ─────────
  const HK = { current: 'hk-now', waiting: 'hk-wait' };
  function stageSvg(n, api) {
    const R = n.R, v = n.vis;
    const live = v === 'current' && !reduced();
    const uid = 'h-' + String(n.sid).replace(/[^\w-]/g, '_');
    const hs = haloSvg(n, uid, live);
    const halo = (hs ? `<g class="${HK[v] || 'hk-ink'}">${hs}</g>` : '') + (n.alert ? tremSvg(n, n.alert.live && !reduced()) : '');
    // not started: a smaller grey circle; skipped: a dashed outline; now: a larger one; otherwise solid black
    const core = coreSvg(v, R);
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
    return `<g class="gn gs v-${esc(v)}" data-id="${esc(n.id)}" transform="translate(${r1(n.x)} ${r1(n.y)})" tabindex="0" role="button" aria-label="${esc(aria)}">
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
    return `<g class="gn ga ${n.exists ? 'is-real' : 'is-plan'} k-${esc(n.pk)}${n.input ? ' is-input' : ''}" data-id="${esc(n.id)}" data-owner="${esc(n.owner)}" transform="translate(${r1(n.x)} ${r1(n.y)})" tabindex="0" role="button" aria-label="${esc(api.aria(n) + relText(n, ' '))}">
      <rect class="hit" x="${L ? r1(-lw - 11) : -7}" y="-8" width="${r1(lw + 18)}" height="16" rx="5"/>
      <rect class="fr" x="${L ? r1(-lw - 12) : -8}" y="-8.5" width="${r1(lw + 20)}" height="17" rx="6"/>
      ${ring}<circle class="dot" r="${r}"/>
      <text class="alabel" x="${r1(L ? -(r + 5) : r + 5)}" y="3.6"${L ? ' text-anchor="end"' : ''}>${esc(n.label)}</text></g>`;
  }

  const nodeSvg = (n, api) => (n.kind === 'stage' ? stageSvg(n, api) : artSvg(n, api));
  // a step's state as a tiny drawing (the legend, the phase card): the same forms as on the map, small
  let iconSeq = 0;
  function stateIcon(n, R = 3) {
    const m = { id: 'ic-' + (n.sid || n.id || n.vis), vis: n.vis, frac: n.frac, upNext: n.upNext, alert: n.alert, parallel: n.parallel, R };
    const hs = haloSvg(m, 'ic' + (iconSeq++), m.vis === 'current' && !reduced());
    const tr = m.alert ? tremSvg(m, m.alert.live && !reduced()) : '';
    return `<svg class="g-ic" viewBox="-13 -13 26 26" aria-hidden="true"><g class="gs v-${esc(m.vis)}">${hs ? `<g class="${HK[m.vis] || 'hk-ink'}">${hs}</g>` : ''}${tr}${coreSvg(m.vis, R)}</g></svg>`;
  }

  function create(host, api) {
    let G = null;              // the built graph
    let view = { k: 1, x: 0, y: 0 };
    let W = 0, H = 0;
    let fitted = false;
    let hoverId = null, focusId = null, popId = null;
    let inset = 0;             // px covered by the detail panel on the right
    let saved = null;          // the view before the panel opened
    let anim = null;
    const LEG = (d, vb = '-12 -12 24 24') => `<svg viewBox="${vb}" aria-hidden="true">${d}</svg>`;
    // the legend teaches every state with a tiny live example (the same drawing as on the map, small)
    const lgState = (vis, frac, extra) => stateIcon(Object.assign({ id: 'lg-' + vis + (extra ? '-m' : ''), vis, frac }, extra || {}));
    const blurs = BLURS().map((b) => `<filter id="g-blur-${String(b).replace('.', '_')}" x="-60%" y="-60%" width="220%" height="220%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${b}"/></filter>`).join('')
      + [30, 44].map((b) => `<filter id="g-v${b}" x="-40%" y="-40%" width="180%" height="180%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${b}"/></filter>`).join('');

    host.innerHTML = `<svg class="g-svg" xmlns="http://www.w3.org/2000/svg" aria-labelledby="g-title" role="group">
        <title id="g-title">The pipeline as a map: steps and the files they make</title>
        <defs>
          <marker id="g-arr" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M1.6 1.8 L6 4 L1.6 6.2" fill="none" stroke="context-stroke" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/></marker>
          ${blurs}
        </defs>
        <g class="g-vp"><g class="g-regions"></g><g class="g-edges"></g><g class="g-rails" aria-hidden="true"></g><g class="g-nodes"></g></g>
      </svg>
      <div class="g-cellwrap" hidden><div class="g-cellbody"></div><div class="g-cell-link" aria-hidden="true"></div>
        <div class="g-cellcard" role="dialog" aria-modal="false" aria-labelledby="g-cell-title"></div></div>
      <div class="g-tip" role="tooltip" id="g-tip" hidden></div>
      <div class="g-pop" id="g-pop" role="dialog" aria-label="File or folder" hidden></div>
      <div class="g-legend" aria-hidden="true">
        <span class="lg-future">${lgState('future')}Not started</span>
        <span class="lg-next">${lgState('next')}Up next</span>
        <span class="lg-partial">${lgState('partial', 1 / 3)}Partly done</span>
        <span class="lg-done">${lgState('done')}Done</span>
        <span class="lg-now">${lgState('current')}Working now</span>
        <span class="lg-wait">${lgState('waiting')}Waiting for you</span>
        <span class="lg-skip">${lgState('skipped')}Skipped</span>
        <span class="lg-br"></span>
        <span class="lg-mo lg-mo-k">Motion</span>
        <span class="lg-mo">${lgState('current', null, { R: 3 })}breathes · working</span>
        <span class="lg-mo">${lgState('partial', 0.5, { alert: { kind: 'block', level: 0.75, live: true } })}trembles · needs attention</span>
        <span class="lg-mo">${lgState('next', null, { parallel: true })}turns · up next, parallel helpers</span>
        <span class="lg-mo">still · the rest</span>
        <span class="lg-mo lg-mo-k">Point at a step</span>
        <span class="lg-mo lg-rel">${LEG('<path class="lg-base" d="M-13 7 H13"/><circle class="lg-c" cx="-9" cy="7" r="2.2"/><circle class="lg-c" cx="9" cy="7" r="2.2"/><path class="lg-in" d="M-9 -1 H9"/><path class="lg-in" d="M-9 -1 V4"/><path class="lg-in" d="M9 -1 V4.2" marker-end="url(#g-arr)"/>', '-14 -5 28 15')}what it reads</span>
        <span class="lg-mo lg-rel">${LEG('<path class="lg-base" d="M-13 7 H13"/><circle class="lg-c" cx="-9" cy="7" r="2.2"/><circle class="lg-c" cx="9" cy="7" r="2.2"/><path class="lg-out" d="M-9 -3 H9"/><path class="lg-in" d="M-9 -3 V4"/><path class="lg-out" d="M9 -3 V4.2" marker-end="url(#g-arr)"/>', '-14 -5 28 15')}who reads it</span>
        <span class="lg-mo lg-rel">${LEG('<path class="lg-base" d="M-13 7 H13"/><circle class="lg-c" cx="-9" cy="7" r="2.2"/><circle class="lg-c" cx="9" cy="7" r="2.2"/><path class="lg-back" d="M9 -3 H-9"/><path class="lg-back" d="M9 -3 V4"/><path class="lg-back" d="M-9 -3 V4.2" marker-end="url(#g-arr)"/>', '-14 -5 28 15')}way back</span>
        <span class="lg-files">${LEG('<path class="lg-tree" d="M-7 -8 V5 H-2"/><circle class="dot" cx="1" cy="5" r="2.2"/><path class="lg-tree" d="M-7 -1 H-2"/><circle class="dot" cx="1" cy="-1" r="2.2"/>')}Files (zoom in)</span>
      </div>
      <div class="g-ctrl" role="group" aria-label="Zoom">
        <button type="button" data-z="out" aria-label="Zoom out" title="Zoom out (−)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg></button>
        <button type="button" data-z="in" aria-label="Zoom in" title="Zoom in (+)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12M12 6v12"/></svg></button>
        <button type="button" data-z="now" aria-label="Centre on where the project is now" title="Where the project is now"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="2.6"/><circle cx="12" cy="12" r="7.5"/></svg></button>
        <button type="button" data-z="fit" class="g-fit" aria-label="Fit the whole map" title="Fit the whole map (0)">Fit</button>
      </div>`;
    const svg = host.querySelector('.g-svg');
    const vp = host.querySelector('.g-vp');
    const gR = host.querySelector('.g-regions'), gE = host.querySelector('.g-edges'), gN = host.querySelector('.g-nodes'), gL = host.querySelector('.g-rails');
    const tip = host.querySelector('.g-tip'), pop = host.querySelector('.g-pop');
    const cellWrap = host.querySelector('.g-cellwrap'), cellBody = host.querySelector('.g-cellbody'), cellCard = host.querySelector('.g-cellcard'), cellLink = host.querySelector('.g-cell-link');

    // ── view transform ──
    const visW = () => Math.max(120, W - inset);
    const kMin = () => Math.min(0.3, fitK() * 0.8);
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
      svg.classList.toggle('lod-1', view.k >= LOD);
      svg.classList.toggle('lod-0', view.k < 0.42);
      svg.style.setProperty('--ls', Math.min(LS_MAX, Math.max(1, 0.8 / view.k)).toFixed(3));
      svg.style.setProperty('--ps', Math.min(PS_MAX, Math.max(1, 0.85 / view.k)).toFixed(3));
      svg.style.setProperty('--hw', Math.min(0.75, Math.max(0.4, 0.62 * view.k)).toFixed(2));   // halo strands: finer when far away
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
    const PADB = 62;           // the legend (states, then motions) and the zoom buttons sit at the bottom
    function fitK() {
      if (!G || !W || !H) return 1;
      const b = G.bounds, pad = 18;
      return Math.min(K_MAX, Math.min((visW() - pad * 2) / b.w, (H - pad * 2 - PADB) / b.h));
    }
    function fitView() {
      if (!G) return view;
      const b = G.bounds, k = fitK();
      return { k, x: (visW() - b.w * k) / 2 - b.x * k, y: (H - PADB - b.h * k) / 2 - b.y * k };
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
      if (!n || (f.k >= 0.42 || visW() >= 620) || api.keepFit && api.keepFit()) return;   // only on narrow panes (under 620 px wide)
      const k = Math.min(1, f.k * 1.3);
      if (k > f.k * 1.05) setTimeout(() => { if (view.k === f.k && view.x === f.x) animateTo(contain(centreOn(n, k)), 1100); }, reduced() ? 0 : 700);
    }

    // ── render ──
    function render() {
      G = buildGraph(api.data());
      gR.innerHTML = G.regions.map((r) => {
        const st = api.phaseStatus(r.ph.id);
        return `<g class="g-region ph-${esc(st)}"><text class="plabel" x="${r1(r.lx)}" y="${r1(r.ly)}" text-anchor="${r.anchor || 'start'}" style="transform-origin:${r1(r.ox ?? r.lx)}px ${r1(r.oy ?? r.ly)}px"><tspan class="pnum">${String(r.index + 1).padStart(2, '0')}</tspan><tspan dx="9">${esc(r.lines[0])}</tspan>${r.lines[1] ? `<tspan x="${r1(r.anchor === 'end' ? r.lx : r.lx + r.numW)}" dy="13">${esc(r.lines[1])}</tspan>` : ''}</text></g>`;
      }).join('');
      gE.innerHTML = G.edges.map((e) => `<g class="ge ${e.cls}${e.hover ? ' is-hover' : ''}" data-a="${esc(e.a)}" data-b="${esc(e.b)}"${e.owner ? ` data-owner="${esc(e.owner)}"` : ''}>${e.d ? `<path d="${e.d}"${e.arrow ? ' marker-end="url(#g-arr)"' : ''}/>` : ''}${e.label ? `<text class="elabel${e.always ? ' is-always' : ''}" x="${r1(e.lx)}" y="${r1(e.ly)}" text-anchor="${e.anchor || 'middle'}" style="transform-origin:${r1(e.ox ?? e.lx)}px ${r1(e.oy ?? e.ly)}px">${esc(e.label)}</text>` : ''}</g>`).join('');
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
        else {
          const inCard = cellCard.contains(document.activeElement), sc = cellCard.scrollTop;
          fillCell(n); markCell(cellId); highlight(cellId); cellCard.scrollTop = sc;
          if (inCard) { const t = cellCard.querySelector('#g-cell-title'); if (t) t.focus({ preventScroll: true }); }
        }
      } else if (hoverId) highlight(hoverId);
      if (popId) { if (!G.byId.get(popId)) closePop(); else gN.querySelectorAll('.gn').forEach((el) => el.classList.toggle('is-popped', el.dataset.id === popId)); }
      apply();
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
    function highlight(id) {
      const nb0 = id && G && G.adj.get(id);
      const n = nb0 && G.byId.get(id);
      hlOwner = n ? (n.kind === 'stage' ? n.sid : n.owner) : null;
      // the neighbourhood, plus the whole file tree of the step it belongs to
      const nb = nb0 && new Set(nb0);
      if (nb && hlOwner) { nb.add('s:' + hlOwner); G.nodes.forEach((m) => { if (m.owner === hlOwner) nb.add(m.id); }); }
      svg.classList.toggle('is-hl', !!nb);
      gN.querySelectorAll('.gn').forEach((el) => el.classList.toggle('on', !!nb && nb.has(el.dataset.id)));
      gE.querySelectorAll('.ge').forEach((el) => {
        const a = el.dataset.a === id, b = el.dataset.b === id;
        el.classList.toggle('on', !!nb && (a || b || (!!hlOwner && el.dataset.owner === hlOwner)));
      });
      gL.innerHTML = n && !svg.classList.contains('is-cellmode') ? railsSvg(n) : '';
      showTrees();
    }
    /* The relation rail: what a step reads and who reads it, routed along an offset copy of the flow stroke on its
     * exterior side — a parallel track, like an extrusion of the line — never a chord across the map. Lane 1
     * (LANE[0] from the stroke) carries the inputs: solid ink, from each step it reads to the step pointed at, where
     * a small arrowhead points into it. Lane 2 (LANE[1]) carries the consumers: dotted grey, from it to each step
     * that reads it, an arrowhead into each reader. Lane 3 (LANE[2]) carries the ways back, dashed. Every step involved joins its lane by a short perpendicular
     * tick (a small junction dot where it meets the rail). A file or folder: the same, from its step to its readers. */
    function railsSvg(m) {
      const K = G.K;
      const src = m.kind === 'stage' ? m : G.stageNode.get(m.owner);
      if (!src) return '';
      const ins = m.kind === 'stage' ? m.ins : [], outs = m.kind === 'stage' ? m.outs : (m.readers || []);
      const backs = m.kind === 'stage' ? m.backs : [];
      if (!ins.length && !outs.length && !backs.length) return '';
      const edge = (q) => coreR(q.vis, q.R) + 2.5;
      const P = (q) => `${r1(q.x)} ${r1(q.y)}`;
      const tick = (q, d, cls, arrow) => `<path class="${cls}" d="M${P(K.off(q.s, d))} L${P(K.off(q.s, edge(q)))}"${arrow ? ' marker-end="url(#g-arr)"' : ''}/>`;
      const dot = (q, d, cls) => { const p = K.off(q.s, d); return `<circle class="${cls}" cx="${r1(p.x)}" cy="${r1(p.y)}" r="1.7"/>`; };
      const lane = (list, d, cls) => {
        if (!list.length) return '';
        const ss = list.map((q) => q.s).concat(src.s);
        return `<path class="${cls}" d="${K.rail(Math.min(...ss), Math.max(...ss), d)}"/>`;
      };
      let o = lane(ins, LANE[0], 'rl rl-in') + lane(outs, LANE[1], 'rl rl-out');
      ins.forEach((q) => { o += tick(q, LANE[0], 'rt rt-in') + dot(q, LANE[0], 'rj rj-in'); });
      outs.forEach((q) => { o += tick(q, LANE[1], 'rt rt-out', true) + dot(q, LANE[1], 'rj rj-out'); });
      // the ways back: lane 3, dashed, from the step that sends the work back to the step it returns to
      backs.forEach((w) => {
        o += `<path class="rl rl-back" d="${K.rail(w.to.s, w.from.s, LANE[2])}"/>`;
        if (w.from !== src) o += tick(w.from, LANE[2], 'rt rt-back');
        if (w.to !== src) o += tick(w.to, LANE[2], 'rt rt-back', true);
        o += dot(w.from, LANE[2], 'rj rj-back') + dot(w.to, LANE[2], 'rj rj-back');
      });
      // the step pointed at (or the file's own step): one tick out to the outermost lane it uses
      const top = backs.length ? LANE[2] : outs.length ? LANE[1] : LANE[0];
      o += tick(src, top, 'rt rt-src', ins.length > 0 || backs.some((w) => w.to === src));
      if (ins.length) o += dot(src, LANE[0], 'rj rj-in');
      if (outs.length) o += dot(src, LANE[1], 'rj rj-src');
      return `<g class="rails${m.kind === 'stage' ? '' : ' is-file'}">${o}</g>`;
    }
    let tipFor = null, tipTimer = null;
    function showTip(id, delay = 90) {
      clearTimeout(tipTimer);
      tipTimer = setTimeout(() => {
        const n = G && G.byId.get(id);
        if (!n || popId === id) return;
        tip.innerHTML = api.tipHtml(n) + (n.gate ? `<span class='g-tip-st g-tip-you dm-${esc(n.gate)}'>You decide here · ${esc(GATE_TXT[n.gate] || n.gate)}</span>` : '')
          + (n.alert ? `<span class='g-tip-st g-tip-alert tk-${esc(n.alert.kind)}'>${esc(n.alert.text)}</span>` : '')
          + (n.parallel ? `<span class='g-tip-st'>Helpers working here in parallel</span>` : '')
          + relParts(n).map(([k, v]) => `<span class='g-tip-rel g-tip-${k === 'Reads' ? 'in' : /^Back/.test(k) ? 'back' : 'out'}'><b>${esc(k)}</b> ${esc(v)}</span>`).join('');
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
    // the tooltip goes where it hides least of what the pointing shows: of the candidate places round the node, the one
    // covering the fewest highlighted steps and rail junctions (never the node itself)
    function placeTip(id) {
      const n = G.byId.get(id);
      if (!n || tip.hidden) return;
      const p = screenOf(n), w = tip.offsetWidth, h = tip.offsetHeight, r = (n.R || 8) * view.k;
      const hr = host.getBoundingClientRect();
      const keep = [...gN.querySelectorAll('.gn.on .core, .gn.on .dot'), ...gL.querySelectorAll('.rj')].map((el) => { const b = el.getBoundingClientRect(); return { x: (b.left + b.right) / 2 - hr.left, y: (b.top + b.bottom) / 2 - hr.top }; });
      const cands = [[p.x - 18, p.y - r - h - 12], [p.x - 18, p.y + r + 14], [p.x + r + 16, p.y - h / 2], [p.x - r - 16 - w, p.y - h / 2],
        [p.x - w + 18, p.y - r - h - 12], [p.x - w + 18, p.y + r + 14]];
      let best = null;
      cands.forEach(([x, y], i) => {
        x = Math.max(8, Math.min(x, visW() - w - 8)); y = Math.max(6, Math.min(y, H - h - 6));
        let c = i * 0.5;
        if (p.x > x - r - 4 && p.x < x + w + r + 4 && p.y > y - r - 4 && p.y < y + h + r + 4) c += 1000;
        keep.forEach((q) => { if (q.x > x - 4 && q.x < x + w + 4 && q.y > y - 4 && q.y < y + h + 4) c += 10; });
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
      if (n.kind === 'stage') { closePop(); openCell(id); return; }
      if (how !== 'menu' && n.exists) api.reveal(n);
      openPop(id);
      if (how === 'key') { const b = pop.querySelector('button'); if (b) b.focus({ preventScroll: true }); }
    }

    // ── pointer: pan, pinch, click ──
    const pts = new Map();
    let drag = null, moved = false, pinch = null;
    const local = (e) => { const r = svg.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      pts.set(e.pointerId, local(e));
      moved = false;
      if (pts.size === 1) drag = { p: local(e), v: Object.assign({}, view), id: e.pointerId };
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
      if (e.key === 'Escape' && (popId || !tip.hidden)) { e.preventDefault(); e.stopPropagation(); const sat = popAnchor; closePop(!sat); hideTip(); if (sat && sat.isConnected) sat.focus({ preventScroll: true }); return; }
      if (e.key === 'Escape' && cellId) { e.preventDefault(); e.stopPropagation(); closeCell(); return; }
      if (inPop || (e.target.closest && e.target.closest('.g-cellwrap'))) return;
      const g = e.target.closest && e.target.closest('.gn');
      if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); activate(g.dataset.id, 'key'); return; }
      if (e.target.closest && e.target.closest('button')) return;
      const c = { x: visW() / 2, y: (H - PADB) / 2 };
      const step = e.shiftKey ? 220 : 70;
      let used = true;
      if (e.key === '+' || e.key === '=') zoomAt(c.x, c.y, 1.3, true);
      else if (e.key === '-' || e.key === '_') zoomAt(c.x, c.y, 1 / 1.3, true);
      else if (e.key === '0') animateTo(fitView());
      else if (e.key === 'ArrowLeft') animateTo({ k: view.k, x: view.x + step, y: view.y }, 160);
      else if (e.key === 'ArrowRight') animateTo({ k: view.k, x: view.x - step, y: view.y }, 160);
      else if (e.key === 'ArrowUp') animateTo({ k: view.k, x: view.x, y: view.y + step }, 160);
      else if (e.key === 'ArrowDown') animateTo({ k: view.k, x: view.x, y: view.y - step }, 160);
      else used = false;
      if (used) { e.preventDefault(); hideTip(); }
    });
    host.querySelector('.g-ctrl').addEventListener('click', (e) => {
      const b = e.target.closest('[data-z]');
      if (!b) return;
      if (cellId && (b.dataset.z === 'fit' || b.dataset.z === 'now')) closeCell({ restore: false, instant: true, focus: false });
      const c = { x: visW() / 2, y: (H - PADB) / 2 };
      if (b.dataset.z === 'in') zoomAt(c.x, c.y, 1.35, true);
      else if (b.dataset.z === 'out') zoomAt(c.x, c.y, 1 / 1.35, true);
      else if (b.dataset.z === 'fit') animateTo(fitView());
      else if (b.dataset.z === 'now') { const n = nowNode(); if (n) animateTo(contain(centreOn(n, Math.max(view.k, 1)))); }
    });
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
      if (narrow) {
        const cy = Rs + 14, top = cy + Rs + 14;
        return { narrow, RB, Rh, Rs, k, cx: w / 2, cy, card: { left: 12, top, width: w - 24, maxH: Math.max(160, H - PADB - top - 4) } };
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
      const hs = haloSvg(big, uid, live);
      const halo = (hs ? `<g class="${HK[n.vis] || 'hk-ink'}">${hs}</g>` : '') + (n.alert ? tremSvg(big, n.alert.live && !reduced()) : '');
      const core = coreSvg(n.vis, L.RB);
      // the veil (organic white dust under the cell's content) is filled in by buildVeil once laid out
      const lens = '<g class="g-veil"></g>';
      // satellites: the step's files and folders — wide: two arcs on the left, above and below the flow line;
      // narrow: an arc over the top (names on hover / focus)
      const items = G.nodes.filter((m) => m.owner === n.sid);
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
        return `<button type="button" class="g-sat side-${side} ${it.exists ? 'is-real' : 'is-plan'}${it.kind === 'folder' ? ' is-folder' : ''}" data-sat="${esc(it.id)}" style="left:${r1(x)}px;top:${r1(y)}px" aria-label="${esc(api.aria(it))}" title="${esc(it.path)}">
          <span class="g-sat-dot" aria-hidden="true"></span><span class="g-sat-label">${esc(it.label)}</span></button>`;
      }).join('');
      return `<svg class="g-cellsvg" width="${2 * S}" height="${2 * S}" viewBox="${-S} ${-S} ${2 * S} ${2 * S}" style="left:${-S}px;top:${-S}px" aria-hidden="true">
          <g class="g-cellgrow gs v-${esc(n.vis)}">${lens}${halo}${core}</g></svg>
        <div class="g-sats" role="group" aria-label="Files and folders of this step">${sat}</div>`;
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
      const b = e.target.closest('[data-cell],[data-sat],[data-cellstage]');
      if (!b) return;
      if (b.dataset.cell === 'close') { closeCell(); return; }
      if (b.dataset.cell === 'more') {
        const ph = cellPhase, sid = ph ? null : G.byId.get(cellId).sid;
        closeCell({ instant: true, focus: false });
        if (ph) api.openPhase(ph); else api.openStage(sid);
        return;
      }
      if (b.dataset.cellstage) { openCell(b.dataset.cellstage); return; }
      if (b.dataset.sat) {
        const it = G.byId.get(b.dataset.sat);
        if (!it) return;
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
      const steps = phaseNodes(pid).map((n) => `<li><button type="button" class="gc-step v-${esc(n.vis)}" data-cellstage="${esc(n.id)}">${stateIcon(n)}<span class="gc-step-t">${esc(n.stage.title)}</span><span class="gc-step-s">${esc(api.statusText(n))}</span></button></li>`).join('');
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
      if (!G || !phaseNodes(pid).length) return;
      hideTip(); closePop();
      clearTimeout(cellTimer);
      if (!cellId) cellSaved = Object.assign({}, view);
      markCell(null);
      cellId = 'p:' + pid; cellPhase = pid;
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

    function ensureVisible(n) {
      if (!n) return;
      const p = screenOf(n), m = 50;
      if (p.x < m || p.x > visW() - m - 110 || p.y < m || p.y > H - PADB - m) animateTo(contain(centreOn(n, Math.max(view.k, 0.85), 40, 20)), 300);
    }

    // ── size ──
    const ro = new ResizeObserver(() => {
      const r = host.getBoundingClientRect();
      W = r.width; H = r.height;
      if (W && H && G && (!fitted || untouched())) initialView();
      else if (W && H && G) {
        if (cellPhase) { cellGeo = phaseLayout(cellPhase); cellWrap.classList.toggle('is-narrow', cellGeo.narrow); fillCell(null); }
        else if (cellId && G.byId.get(cellId)) { cellGeo = cellLayout(G.byId.get(cellId)); cellWrap.classList.toggle('is-narrow', cellGeo.narrow); fillCell(G.byId.get(cellId)); }
        apply();
      }
      if (deferred && W && H && G) { const f = deferred; deferred = null; f(); }
    });
    ro.observe(host);

    return {
      render,
      select,
      // the detail panel covers the right part (px wide; 0 = it covers everything): keep the chosen node visible
      panel(open, px, nodeId) {
        hideTip();
        closePop();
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
      fit() { animateTo(fitView(), 0); },
      closePop,
      closeCell,
      openPhase,
      openStep(sid) { if (!W || !H) { deferred = () => this.openStep(sid); return; } if (G && G.byId.get('s:' + sid)) openCell('s:' + sid); },
      get popOpen() { return !!popId; },
      get cellOpen() { return !!cellId; },
      get view() { return Object.assign({}, view); },
    };
  }

  window.ItineraryGraph = { create, stateIcon };
})();
