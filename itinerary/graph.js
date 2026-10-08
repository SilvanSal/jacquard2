/* Itinerary — graph view: the pipeline as a living map (steps, your decisions, the files and folders they
 * make). Drawn from stages.json + state.json at runtime, like the list; app.js hands it the data and the
 * actions (open a step, show a folder) through a small api object.
 *
 * Layout is computed, never stored, and never moves (no physics): two phases per row, rows alternate
 * direction (a meander: left→right, a soft U-turn, right→left …), each row rides a gentle wave. A step's
 * files hang below it as a short chain of pebbles on root-like tendrils. Your decisions are small "You" nodes
 * on the step. The per-piece loop arcs over its steps; the iteration loop returns along the outside.
 * Every line is a curve (cubic Béziers / Catmull-Rom splines): nothing is straight.
 *
 * Shapes are parametric: a step is a blob — a few perturbed points on a circle joined by a closed spline —
 * whose size follows the step's weight (outputs, helpers, decisions), whose wobble and fill follow its state
 * (seed outline → liquid level → settled fill), seeded by its id so it never changes between renders.
 * Pan / zoom is an SVG transform (wheel or pinch zooms at the pointer, drag pans, keyboard + − 0 and arrows). */
(() => {
  'use strict';

  // ───────── geometry (world units = CSS px at zoom 1) ─────────
  const P = 150;            // step pitch along a row
  const PGAP = 72;          // extra space where one phase ends and the next begins
  const STRETCH = 1.45;     // a short row may spread up to this much, then it is centred
  const LABW = 116;         // step label width (two lines at most)
  const ALW = 98;           // file / folder label width
  const AP = 22;            // file chain pitch
  const WAVE = 21;          // amplitude of each row's wave
  const TOP = 100;          // row top → its spine (phase label, decisions and loop arcs live above)
  const ROWGAP = 22;
  const K_MAX = 2.6, LOD = 0.78;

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

  // ───────── parametric shapes ─────────
  // a seeded random stream: the same seed always gives the same shape
  const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  // closed Catmull-Rom spline through points, as cubic Béziers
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
  // open Catmull-Rom spline through points; `a` / `b` are phantom points that set the start / end direction
  function spline(pts, a, b) {
    let d = `M${r1(pts[0][0])} ${r1(pts[0][1])}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || a || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || b || p2;
      d += ` C${r1(p1[0] + (p2[0] - p0[0]) / 6)} ${r1(p1[1] + (p2[1] - p0[1]) / 6)} ${r1(p2[0] - (p3[0] - p1[0]) / 6)} ${r1(p2[1] - (p3[1] - p1[1]) / 6)} ${r1(p2[0])} ${r1(p2[1])}`;
    }
    return d;
  }
  // a blob: n points on a circle of radius r, each nudged in angle and radius by `amp`
  function blob(r, seed, amp = 0.12, n = 7) {
    const rnd = rng(seed);
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.5;
      const rr = r * (1 + (rnd() * 2 - 1) * amp);
      pts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
    }
    return closed(pts);
  }
  // a phase's cell: a closed spline that hugs its steps — the top follows the row's wave, the bottom each
  // step's chain of files — lightly perturbed (seeded), so every phase gets its own soft, organic outline
  function cell(cols, seed) {
    const rnd = rng(seed);
    const j = () => (rnd() - 0.5) * 6;
    const c = [...cols].sort((p, q) => p.x - q.x);
    const topOf = (n) => n.y - n.R - 36, botOf = (n) => n.bottom + 12;
    const L = c[0], Rt = c[c.length - 1];
    const pts = [];
    pts.push([L.left - 8 + j(), (topOf(L) + botOf(L)) / 2 - 10]);
    c.forEach((n) => { pts.push([n.left + 6 + j(), topOf(n) + j()]); pts.push([n.right - 6 + j(), topOf(n) + 4 + j()]); });
    pts.push([Rt.right + 14 + j(), (topOf(Rt) + botOf(Rt)) / 2]);
    [...c].reverse().forEach((n) => { pts.push([n.right + j(), botOf(n) + j()]); pts.push([n.left + 10 + j(), botOf(n) + 4 + j()]); });
    return closed(pts);
  }
  // liquid level inside a shape of half-height r: a softly waving surface at fraction f
  const liquid = (f, r, w = r) => {
    const y = r1(r - 2 * r * f), x = w + 3;
    return `M${-x} ${y} C${r1(-x / 2)} ${r1(y - 1.6)} ${r1(-x / 6)} ${r1(y + 1.6)} 0 ${y} S${r1(x / 2)} ${r1(y - 1.4)} ${x} ${y} V${r + 4} H${-x} Z`;
  };
  // a pebble (file / folder): a rounded square or a wider rounded slab, slightly turned
  const pebble = (w, h, rx) => `M${r1(-w / 2 + rx)} ${r1(-h / 2)} H${r1(w / 2 - rx)} Q${r1(w / 2)} ${r1(-h / 2)} ${r1(w / 2)} ${r1(-h / 2 + rx)} V${r1(h / 2 - rx)} Q${r1(w / 2)} ${r1(h / 2)} ${r1(w / 2 - rx)} ${r1(h / 2)} H${r1(-w / 2 + rx)} Q${r1(-w / 2)} ${r1(h / 2)} ${r1(-w / 2)} ${r1(h / 2 - rx)} V${r1(-h / 2 + rx)} Q${r1(-w / 2)} ${r1(-h / 2)} ${r1(-w / 2 + rx)} ${r1(-h / 2)} Z`;
  const PEB = { file: [8.4, 8.4, 2.6], folder: [12, 9, 3], piece: [15, 11, 3.8] };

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

    // a step's visual state (the blob shows it): waiting · current · partial · done · missing · skipped · next · future
    const visOf = (st, f) => (st === 'blocked' ? 'waiting' : st === 'current' ? 'current'
      : f != null && f > 0 && f < 1 ? 'partial' : f === 1 || st === 'done' ? 'done' : st === 'missing' ? 'missing'
        : st === 'skipped' || st === 'notneeded' ? 'skipped' : st === 'next' ? 'next' : 'future');
    // size follows the step's weight: what it makes, who works on it, what you decide there
    const weight = (s) => (s.outputs || []).length + (s.agents || []).length + 1.5 * (s.gates || []).length + 0.5 * (s.steps || []).length;
    const radius = (s) => Math.max(9, Math.min(16, 7 + 2.3 * Math.sqrt(weight(s))));

    const font = FONT();
    const SF = `500 12.5px ${font}`, AF = `400 11px ${font}`;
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

    // ── rows: two phases per row, alternating direction (a meander) ──
    const phases = CAT.phases.filter((ph) => CAT.stages.some((s) => s.phase === ph.id));
    const rows = [];
    for (let i = 0; i < phases.length; i += 2) rows.push(phases.slice(i, i + 2));
    const rowSeq = rows.map((phs) => {
      const seq = [];
      let s = 0;
      phs.forEach((ph, k) => st.filter((a) => a.s.phase === ph.id).forEach((a, j) => {
        if (seq.length) s += P + (k && !j ? PGAP : 0);
        seq.push({ a, s, ph });
      }));
      return { seq, len: s };
    });
    const Lmax = Math.max(1, ...rowSeq.map((r) => r.len));

    const stageNode = new Map();
    const order = [];                    // tab / reading order
    let top = 0;
    const rowBox = [];
    rowSeq.forEach((rw, ri) => {
      const dir = ri % 2 ? -1 : 1;
      const k = rw.len ? Math.min(STRETCH, Lmax / rw.len) : 1;
      const off = (Lmax - rw.len * k) / 2;
      const spine = top + TOP;
      let bottom = spine + 40;
      rw.seq.forEach(({ a, s, ph }) => {
        const x = dir > 0 ? off + s * k : Lmax - off - s * k;
        const y = spine + WAVE * Math.sin((x / Lmax) * Math.PI * 1.7 + ri * 2.3);
        const n = add({ id: 's:' + a.s.id, kind: 'stage', sid: a.s.id, stage: a.s, x, y, R: a.R, status: a.status, frac: a.frac, vis: a.vis, lines: a.lines, row: ri, dir, phase: ph });
        stageNode.set(a.s.id, n);
        order.push(n);
        // your decisions: a small node on the step's upper side, facing where the flow comes from
        if ((a.s.gates || []).length) {
          const decided = (d.decisions(a.s.id) || []).some((x) => x.answered);
          const optional = a.s.gates.every((g) => g.optional);
          const gs = a.status === 'blocked' ? 'waiting' : PAST.has(a.status) || a.vis === 'partial' ? (optional && !decided ? 'skipped' : 'done') : a.status === 'current' ? 'open' : 'future';
          const g = add({ id: 'g:' + a.s.id, kind: 'gate', sid: a.s.id, owner: a.s.id, x: x - a.R - 11, y: y - a.R - 15, status: gs, optional, gates: a.s.gates });
          order.push(g);
          edges.push({ id: `e:${g.id}>${n.id}`, a: g.id, b: n.id, cls: `e-gate is-${gs}`,
            d: `M${r1(g.x + 4.5)} ${r1(g.y + 4.5)} C${r1(g.x + 9)} ${r1(g.y + 10)} ${r1(x - a.R * 0.95)} ${r1(y - a.R * 0.85)} ${r1(x - a.R * 0.62)} ${r1(y - a.R * 0.62)}` });
        }
        // the chain of files under the label, on root-like tendrils
        let yy = y + a.R + 15 + (a.lines.length - 1) * 15 + 21;
        const seed = hash(a.s.id);
        const parents = [];
        n.right = x - a.R + Math.max(...a.lines.map((l) => measure(l, SF)));
        a.items.forEach((it, i) => {
          const depth = it.depth || 0;
          const kind = it.piece ? 'piece' : it.kind;
          const ax = x - a.R + 7 + depth * 15 + 2.2 * Math.sin(i * 1.3 + (seed % 7));
          const label = shorten(it.label || baseName(it.path), ALW - depth * 15, AF);
          const id = (it.report ? 'r:' + a.s.id + ':' : 'a:') + it.path;
          const m = add({ id, kind: it.kind, pk: kind, path: it.path, x: ax, y: yy, label, labels: it.labels, exists: it.exists, owner: a.s.id, input: !!it.input,
            report: !!it.report, depth, piece: it.piece || null, frac: it.frac, pieceIndex: it.pieceIndex, slicesRoot: !!it.slicesRoot,
            count: it.kind === 'folder' ? fileCount(it.path) : 0, time: lastTime(it.path, it.kind === 'file'), rot: ((hash(id) % 15) - 7) });
          order.push(m);
          parents[depth] = m;
          const from = depth ? parents[depth - 1] : null;
          const w = PEB[kind][0] / 2;
          // leaves the blob (or the parent pebble) downwards, runs along a lane left of the labels, turns into the pebble
          const sx = from ? from.x - 1 : x - a.R * 0.72, sy = from ? from.y + 5 : y + a.R * 0.7;
          const lane = (from ? from.x - 3 : x - a.R - 5) + ((hash(id) % 5) - 2) * 0.6;
          const ex = ax - w - 2.5;
          edges.push({ id: `e:${(from || n).id}>${m.id}`, a: (from || n).id, b: m.id, cls: `e-sat${m.exists ? ' is-real' : ' is-plan'}`,
            d: `M${r1(sx)} ${r1(sy)} C${r1(lane - 1)} ${r1(sy + (yy - sy) * 0.42)} ${r1(lane)} ${r1(yy - 1)} ${r1(ex)} ${r1(yy)}` });
          n.right = Math.max(n.right, ax + 11 + measure(label, AF));
          if (it.slicesRoot) n.sliceFolder = m;
          yy += AP;
        });
        n.bottom = a.items.length ? yy - AP + 12 : y + a.R + 15 + (a.lines.length - 1) * 15 + 8;
        n.left = x - a.R - 18;
        bottom = Math.max(bottom, n.bottom);
      });
      rowBox.push({ top, spine, bottom, dir });
      top = bottom + ROWGAP;
    });

    // phase cells: a soft, barely-there field hugging each phase's steps, its name just above
    rows.forEach((phs) => phs.forEach((ph) => {
      const ns = [...stageNode.values()].filter((n) => n.phase === ph);
      if (!ns.length) return;
      const x0 = Math.min(...ns.map((n) => n.left)) - 14, x1 = Math.max(...ns.map((n) => n.right)) + 18;
      const y0 = Math.min(...ns.map((n) => n.y - n.R)) - 46, y1 = Math.max(...ns.map((n) => n.bottom)) + 16;
      const first = [...ns].sort((p, q) => p.x - q.x)[0];
      regions.push({ ph, index: CAT.phases.indexOf(ph), x: x0, y: y0, w: x1 - x0, h: y1 - y0, d: cell(ns, hash(ph.id)), lx: first.left + 2, ly: first.y - first.R - 46 });
    }));

    // ── flow ──
    const stages = order.filter((n) => n.kind === 'stage');
    const past = (n) => ['done', 'partial', 'skipped', 'missing'].includes(n.vis) || n.frac > 0;
    const reached = (n) => past(n) || n.vis === 'current' || n.vis === 'waiting';
    let sideMax = -Infinity, sideMin = Infinity;
    stages.forEach((a, i) => {
      const b = stages[i + 1];
      if (!b) return;
      const trail = past(a) && reached(b);
      const cls = `e-flow${trail ? ' is-trail' : ''}`;
      if (a.row === b.row) {
        const dir = a.dir, L = Math.abs(b.x - a.x) - a.R - b.R;
        const sag = ((hash(a.sid) % 7) - 3) * 2.4;            // a calm, slightly uneven S
        const x0 = a.x + dir * (a.R + 3), x1 = b.x - dir * (b.R + 5);
        edges.push({ id: `e:${a.id}>${b.id}`, a: a.id, b: b.id, cls, arrow: true,
          d: `M${r1(x0)} ${r1(a.y)} C${r1(x0 + dir * L * 0.4)} ${r1(a.y + sag)} ${r1(x1 - dir * L * 0.4)} ${r1(b.y - sag)} ${r1(x1)} ${r1(b.y)}` });
      } else {
        // the meander's turn: out past the row's last column, a long soft bend down, back into the next row
        const s = a.dir;
        const cols = [...stageNode.values()].filter((n) => n.row === a.row || n.row === b.row);
        const edge = s > 0 ? Math.max(...cols.filter((n) => Math.abs(n.x - a.x) < P * 0.6 || Math.abs(n.x - b.x) < P * 0.6).map((n) => n.right)) : Math.min(...cols.filter((n) => Math.abs(n.x - a.x) < P * 0.6 || Math.abs(n.x - b.x) < P * 0.6).map((n) => n.left));
        const X = edge + s * 30;
        const mid = (a.y + b.y) / 2;
        const pts = [[a.x + s * (a.R + 3), a.y], [X - s * 6, a.y + 34], [X + s * 6, mid], [X - s * 10, b.y - 30], [b.x + s * (b.R + 5), b.y]];
        edges.push({ id: `e:${a.id}>${b.id}`, a: a.id, b: b.id, cls: cls + ' e-turn', arrow: true, d: spline(pts, [a.x - s * 40, a.y], [b.x - s * 40, b.y]) });
        if (s > 0) sideMax = Math.max(sideMax, X + 14); else sideMin = Math.min(sideMin, X - 14);
      }
    });

    // ── loops ──
    // per piece: an arc over the steps that repeat (last → first)
    const loopNodes = loopStages.map((s) => stageNode.get(s.id)).filter(Boolean);
    if (loopNodes.length > 1) {
      const a = loopNodes[loopNodes.length - 1], b = loopNodes[0];
      const topY = Math.min(...loopNodes.map((n) => n.y - n.R)) - 40;
      const piecesDone = sl.filter((x) => x.done).length;
      const ph = CAT.phases.find((p) => p.id === b.stage.phase) || {};
      const s = Math.sign(a.x - b.x) || 1;
      const pts = [[a.x - s * 2, a.y - a.R - 3], [a.x - s * 26, topY + 8], [(a.x + b.x) / 2, topY - 4], [b.x + s * 30, topY + 8], [b.x + s * 3, b.y - b.R - 4]];
      edges.push({ id: `e:loop:${a.id}>${b.id}`, a: a.id, b: b.id, cls: `e-loop${piecesDone ? ' is-trail' : ''}`, arrow: true,
        d: spline(pts, [a.x, a.y], [b.x, b.y + 20]),
        label: sl.length ? `every piece · ${piecesDone} of ${sl.length} done` : 'every piece', lx: b.x + (a.x - b.x) * 0.66, ly: topY - 8, always: true, tip: ph.loop || 'Repeats for every piece' });
    }
    // the iteration loop: from the last step back up along the outside; one trunk that forks to each target
    const last = stages[stages.length - 1];
    const rets = (last.stage.returns || []).map((r) => ({ r, b: stageNode.get(r.to) })).filter((x) => x.b);
    if (rets.length) {
      const s = last.dir;
      const X = (s > 0 ? Math.max(sideMax, ...stages.map((n) => n.right)) : Math.min(sideMin, ...stages.map((n) => n.left))) + s * 34;
      rets.sort((p, q) => q.b.y - p.b.y);                   // the nearer target forks off first
      rets.forEach(({ r, b }, k) => {
        const ty = b.y - b.R - 36;
        const pts = [[last.x + s * (last.R + 3), last.y], [X - s * 12, last.y - 30], [X, (last.y + ty) / 2], [X - s * 14, ty - 4], [b.x + s * 34, ty + 2], [b.x + s * 4, b.y - b.R - 4]];
        edges.push({ id: `e:iter:${last.id}>${b.id}`, a: last.id, b: b.id, cls: 'e-loop e-iter', arrow: true, d: spline(pts, [last.x - s * 40, last.y], [b.x, b.y + 30]),
          label: `if ${r.when}`, lx: b.x + s * 38, ly: ty - 7, anchor: s > 0 ? 'start' : 'end', hover: true, tip: `Back to “${b.stage.title}” for ${r.when}` });
      });
      edges.push({ id: 'e:iter-label', a: last.id, b: last.id, cls: 'e-loop e-iter e-note', d: '', label: 'next change', lx: last.x + s * (last.R + 12), ly: last.y - 12, anchor: s > 0 ? 'start' : 'end', always: true });
      if (s > 0) sideMax = Math.max(sideMax, X + 16); else sideMin = Math.min(sideMin, X - 16);
    }
    // other ways back (shown while you point at one of the two ends)
    stages.forEach((a) => (a.stage.returns || []).forEach((r) => {
      if (a === last) return;
      const b = stageNode.get(r.to);
      if (!b) return;
      const topY = Math.min(a.y - a.R, b.y - b.R) - 30 - Math.min(18, Math.abs(a.x - b.x) / 30);
      const s = Math.sign(b.x - a.x) || 1;
      const pts = [[a.x + s * 3, a.y - a.R - 3], [a.x + s * 22, topY + 6], [(a.x + b.x) / 2, topY], [b.x - s * 22, topY + 6], [b.x - s * 2, b.y - b.R - 4]];
      edges.push({ id: `e:ret:${a.id}>${b.id}`, a: a.id, b: b.id, cls: 'e-ret', arrow: true, d: spline(pts, [a.x, a.y], [b.x, b.y + 20]),
        label: `if ${r.when}`, lx: (a.x + b.x) / 2, ly: topY - 6, hover: true });
    }));

    // neighbourhoods (hover / focus highlights these)
    const adj = new Map(nodes.map((n) => [n.id, new Set([n.id])]));
    const link = (p, q) => { if (adj.has(p) && adj.has(q)) { adj.get(p).add(q); adj.get(q).add(p); } };
    edges.forEach((e) => link(e.a, e.b));
    // every step of the loop works in the piece folders
    const sf = sliceHost && stageNode.get(sliceHost.id) && stageNode.get(sliceHost.id).sliceFolder;
    if (sf) writers.forEach((s) => link('s:' + s.id, sf.id));

    const minX = Math.min(sideMin, ...regions.map((r) => r.x)) - 24;
    const maxX = Math.max(sideMax, ...regions.map((r) => r.x + r.w)) + 24;
    const maxY = rowBox.length ? rowBox[rowBox.length - 1].bottom + 20 : 400;
    const bounds = { x: minX, y: -4, w: maxX - minX, h: maxY + 4 };
    return { nodes: order, edges, regions, adj, byId, stageNode, bounds };
  }

  // ───────── drawing ─────────
  function stageSvg(n, api) {
    const R = n.R, seed = hash(n.id), v = n.vis, f = n.frac;
    const live = (v === 'current' || v === 'waiting') && !reduced();
    const lines = `<g class="sl" style="transform-origin:${r1(-R)}px ${r1(R + 4)}px">${n.lines.map((l, i) => `<text class="slabel" x="${r1(-R)}" y="${r1(R + 15 + i * 15)}">${esc(l)}</text>`).join('')}</g>`;
    let h = '';
    const filled = v === 'done' || v === 'waiting' || (v === 'current' && !(f > 0 && f < 1));
    const liquidLevel = v === 'partial' || (v === 'current' && f > 0 && f < 1) ? f : null;
    if (v === 'current' || v === 'waiting') {
      // the living halo: slowly breathes and morphs between two shapes (static with reduced motion)
      const a = blob(R * 2, seed + 5, 0.13, 8), b = blob(R * 2.2, seed + 17, 0.17, 8);
      h += `<path class="halo" d="${a}">${live ? `<animate attributeName="d" dur="6s" repeatCount="indefinite" calcMode="spline" keyTimes="0;.5;1" keySplines=".45 0 .55 1;.45 0 .55 1" values="${a};${b};${a}"/>` : ''}</path>`;
    }
    if (filled || liquidLevel != null) {
      const shape = blob(R, seed, v === 'done' ? 0.06 : 0.1);
      if (v === 'done') h += `<path class="ring" d="${blob(R * 1.38, seed + 3, 0.05, 8)}"/>`;
      if (liquidLevel != null) {
        const cid = `lq-${esc(n.sid)}`;
        h += `<clipPath id="${cid}"><path d="${liquid(liquidLevel, R * 1.15, R * 1.15)}"/></clipPath>`;
        h += `<path class="core is-hollow" d="${shape}"/><path class="fill" d="${shape}" clip-path="url(#${cid})"/><path class="rim" d="${shape}"/>`;
      } else {
        h += `<path class="core" d="${shape}"/>`;
        if (v === 'done') h += `<path class="glow" d="${blob(R * 0.5, seed + 9, 0.12, 6)}" transform="translate(${r1(-R * 0.18)} ${r1(-R * 0.2)})"/>`;
      }
    } else {
      // not started: a small seed of the shape it will become
      const k = v === 'next' ? 0.72 : v === 'missing' ? 0.8 : 0.6;
      h += `<path class="core is-seed" d="${blob(R * k, seed, 0.17, 6)}"/>`;
    }
    const lw = Math.max(...n.lines.map((l) => measure(l, `500 12.5px ${FONT()}`)), 20);
    const hitH = R + 22 + (n.lines.length - 1) * 15;
    return `<g class="gn gs v-${esc(v)}" data-id="${esc(n.id)}" transform="translate(${r1(n.x)} ${r1(n.y)})" tabindex="0" role="button" aria-label="${esc(api.aria(n))}">
      <rect class="hit" x="${r1(-R - 6)}" y="${r1(-R - 6)}" width="${r1(Math.max(2 * R + 12, lw + 12))}" height="${r1(hitH + R + 6)}" rx="10"/>
      <path class="fr" d="${blob(R + 7, seed + 1, 0.06, 8)}"/>${h}${lines}</g>`;
  }

  function gateSvg(n, api) {
    const s = n.status;
    return `<g class="gn gg gt-${esc(s)}${n.optional ? ' is-optional' : ''}" data-id="${esc(n.id)}" transform="translate(${r1(n.x)} ${r1(n.y)})" tabindex="0" role="button" aria-label="${esc(api.aria(n))}">
      <rect class="hit" x="-12" y="-22" width="24" height="32" rx="8"/>
      <circle class="fr" r="10.5"/>
      ${s === 'waiting' ? '<circle class="halo" r="12"/>' : ''}<circle class="core" r="5.6"/>
      <text class="glabel" x="0" y="-10">You</text></g>`;
  }

  function artSvg(n, api) {
    const [w, h, rx] = PEB[n.pk];
    const shape = pebble(w, h, rx);
    let body;
    if (n.pk === 'piece') {
      const st = api.pieceState(n.piece);
      const f = n.frac || 0;
      const cid = `pc-${esc(n.piece)}`;
      body = `<path class="peb is-hollow" d="${shape}"/>${f > 0 ? `<clipPath id="${cid}"><path d="${liquid(f, h / 2 + 0.6, w / 2)}"/></clipPath><path class="pfill pf-${esc(st)}" d="${shape}" clip-path="url(#${cid})"/>` : ''}<path class="prim pf-${esc(st)}" d="${shape}"/>`;
    } else body = `<path class="peb" d="${shape}"/>`;
    const lw = measure(n.label, `400 11px ${FONT()}`);
    return `<g class="gn ga ${n.exists ? 'is-real' : 'is-plan'} k-${esc(n.pk)}${n.input ? ' is-input' : ''}" data-id="${esc(n.id)}" transform="translate(${r1(n.x)} ${r1(n.y)})" tabindex="0" role="button" aria-label="${esc(api.aria(n))}">
      <rect class="hit" x="-9" y="-10" width="${r1(lw + 24)}" height="20" rx="6"/>
      <rect class="fr" x="-10" y="-10.5" width="${r1(lw + 26)}" height="21" rx="7"/>
      <g transform="rotate(${n.rot})">${body}</g>
      <text class="alabel" x="${r1(w / 2 + 5)}" y="3.8">${esc(n.label)}</text></g>`;
  }

  const nodeSvg = (n, api) => (n.kind === 'stage' ? stageSvg(n, api) : n.kind === 'gate' ? gateSvg(n, api) : artSvg(n, api));

  function create(host, api) {
    let G = null;              // the built graph
    let view = { k: 1, x: 0, y: 0 };
    let W = 0, H = 0;
    let fitted = false;
    let hoverId = null, focusId = null, popId = null;
    let inset = 0;             // px covered by the detail panel on the right
    let saved = null;          // the view before the panel opened
    let anim = null;
    const LEG = (cls, d, vb = '-12 -12 24 24') => `<svg viewBox="${vb}" aria-hidden="true">${d}</svg>`;

    host.innerHTML = `<svg class="g-svg" xmlns="http://www.w3.org/2000/svg" aria-labelledby="g-title" role="group">
        <title id="g-title">The pipeline as a map: steps, your decisions and the files they make</title>
        <defs>
          <marker id="g-arr" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M1.4 1.6 L6.2 4 L1.4 6.4" fill="none" stroke="context-stroke" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></marker>
          <filter id="g-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.6"/></filter>
        </defs>
        <g class="g-vp"><g class="g-regions"></g><g class="g-edges"></g><g class="g-nodes"></g></g>
      </svg>
      <div class="g-tip" role="tooltip" id="g-tip" hidden></div>
      <div class="g-pop" id="g-pop" role="dialog" aria-label="File or folder" hidden></div>
      <div class="g-legend" aria-hidden="true">
        <span class="lg-done">${LEG('', `<path class="ring" d="${blob(10, 3, 0.05, 8)}"/><path class="core" d="${blob(7, 4, 0.06)}"/>`)}Done</span>
        <span class="lg-part">${LEG('', `<clipPath id="lg-lq"><path d="${liquid(0.4, 8, 8)}"/></clipPath><path class="core is-hollow" d="${blob(7, 9)}"/><path class="fill" d="${blob(7, 9)}" clip-path="url(#lg-lq)"/><path class="rim" d="${blob(7, 9)}"/>`)}Partly done</span>
        <span class="lg-cur">${LEG('', `<path class="halo" d="${blob(11, 6, 0.12, 8)}"/><path class="core" d="${blob(6.5, 21)}"/>`)}Now</span>
        <span class="lg-wait">${LEG('', `<path class="halo" d="${blob(11, 8, 0.12, 8)}"/><path class="core" d="${blob(6.5, 22)}"/>`)}Waiting for you</span>
        <span class="lg-later">${LEG('', `<path class="core is-seed" d="${blob(5, 31, 0.17, 6)}"/>`)}Later</span>
        <span class="lg-you">${LEG('', '<circle class="core" r="4.6"/>')}Your decision</span>
        <span class="lg-real">${LEG('', `<path class="peb" d="${pebble(10, 8, 2.8)}"/>`, '-8 -8 16 16')}File or folder</span>
        <span class="lg-plan">${LEG('', `<path class="peb" d="${pebble(10, 8, 2.8)}"/>`, '-8 -8 16 16')}Not made yet</span>
      </div>
      <div class="g-ctrl" role="group" aria-label="Zoom">
        <button type="button" data-z="out" aria-label="Zoom out" title="Zoom out (−)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg></button>
        <button type="button" data-z="in" aria-label="Zoom in" title="Zoom in (+)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12M12 6v12"/></svg></button>
        <button type="button" data-z="now" aria-label="Centre on where the project is now" title="Where the project is now"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="2.6"/><circle cx="12" cy="12" r="7.5"/></svg></button>
        <button type="button" data-z="fit" class="g-fit" aria-label="Fit the whole map" title="Fit the whole map (0)">Fit</button>
      </div>`;
    const svg = host.querySelector('.g-svg');
    const vp = host.querySelector('.g-vp');
    const gR = host.querySelector('.g-regions'), gE = host.querySelector('.g-edges'), gN = host.querySelector('.g-nodes');
    const tip = host.querySelector('.g-tip'), pop = host.querySelector('.g-pop');

    // ── view transform ──
    const visW = () => Math.max(120, W - inset);
    const kMin = () => Math.min(0.3, fitK() * 0.8);
    const clampK = (k) => Math.min(K_MAX, Math.max(kMin(), k));
    // keep at least a part of the map on screen
    function clampView(v) {
      if (!G) return v;
      const b = G.bounds, m = 90;
      const x = Math.min(visW() - m - b.x * v.k, Math.max(m - (b.x + b.w) * v.k, v.x));
      const y = Math.min(H - m - b.y * v.k, Math.max(m - (b.y + b.h) * v.k, v.y));
      return { k: v.k, x, y };
    }
    function apply() {
      view = clampView(view);
      vp.setAttribute('transform', `translate(${r1(view.x)} ${r1(view.y)}) scale(${Math.round(view.k * 1000) / 1000})`);
      svg.classList.toggle('lod-1', view.k >= LOD);
      svg.classList.toggle('lod-0', view.k < 0.42);
      svg.style.setProperty('--ls', Math.min(1.28, Math.max(1, 0.8 / view.k)).toFixed(3));
      svg.style.setProperty('--ps', Math.min(1.7, Math.max(1, 0.85 / view.k)).toFixed(3));
      const s = 24 * view.k;
      host.style.backgroundSize = `${r1(s)}px ${r1(s)}px`;
      host.style.backgroundPosition = `${r1(view.x)}px ${r1(view.y)}px`;
      if (tipFor) placeTip(tipFor);
      if (popId) placePop();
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
    const PADB = 44;           // the legend and the zoom buttons sit at the bottom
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
      const b = G.bounds, w = visW(), h = H - PADB;
      const ax = (lo, hi, val) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, val)));
      return { k: v.k, x: ax(w - (b.x + b.w) * v.k, -b.x * v.k, v.x), y: ax(h - (b.y + b.h) * v.k, -b.y * v.k, v.y) };
    }
    const nowNode = () => {
      const c = api.currentStage();
      return (c && G && G.stageNode.get(c)) || (G && G.nodes[0]);
    };
    // first look: the whole map, then a gentle drift towards where the project is now
    function initialView() {
      if (!G || !W || !H) return;
      fitted = true;
      const f = fitView();
      view = f; apply();
      const n = nowNode();
      if (!n || api.keepFit && api.keepFit()) return;
      const k = Math.min(1, f.k * 1.3);
      if (k > f.k * 1.05) setTimeout(() => { if (view.k === f.k && view.x === f.x) animateTo(contain(centreOn(n, k)), 1100); }, reduced() ? 0 : 700);
    }

    // ── render ──
    function render() {
      G = buildGraph(api.data());
      gR.innerHTML = G.regions.map((r) => {
        const st = api.phaseStatus(r.ph.id);
        return `<g class="g-region ph-${esc(st)}"><path d="${r.d}"/>
          <text class="plabel" x="${r1(r.lx)}" y="${r1(r.ly)}" style="transform-origin:${r1(r.lx)}px ${r1(r.ly)}px"><tspan class="pnum">${r.index + 1}</tspan><tspan dx="8">${esc(r.ph.title)}</tspan></text></g>`;
      }).join('');
      gE.innerHTML = G.edges.map((e) => `<g class="ge ${e.cls}${e.hover ? ' is-hover' : ''}" data-a="${esc(e.a)}" data-b="${esc(e.b)}">${e.d ? `<path d="${e.d}"${e.arrow ? ' marker-end="url(#g-arr)"' : ''}/>` : ''}${e.label ? `<text class="elabel${e.always ? ' is-always' : ''}" x="${r1(e.lx)}" y="${r1(e.ly)}" text-anchor="${e.anchor || 'middle'}">${esc(e.label)}</text>` : ''}</g>`).join('');
      const hadFocus = document.activeElement && gN.contains(document.activeElement) ? document.activeElement.dataset.id : null;
      gN.innerHTML = G.nodes.map((n) => nodeSvg(n, api)).join('');
      select(api.selected());
      if (!fitted && W && H) initialView();
      if (hadFocus) { const el = gN.querySelector(`[data-id="${CSS.escape(hadFocus)}"]`); if (el) el.focus({ preventScroll: true }); }
      if (hoverId) highlight(hoverId);
      if (popId) { if (!G.byId.get(popId)) closePop(); else gN.querySelectorAll('.gn').forEach((el) => el.classList.toggle('is-popped', el.dataset.id === popId)); }
      apply();
    }
    function select(sid) {
      gN.querySelectorAll('.is-sel').forEach((el) => el.classList.remove('is-sel'));
      if (!sid) return;
      const el = gN.querySelector(`[data-id="${CSS.escape('s:' + sid)}"]`);
      if (el) el.classList.add('is-sel');
    }

    // ── neighbourhood highlight + tooltip ──
    function highlight(id) {
      const nb = id && G && G.adj.get(id);
      svg.classList.toggle('is-hl', !!nb);
      const n = nb && G.byId.get(id);
      const self = new Set([id]);
      if (n && n.kind === 'gate') self.add('s:' + n.sid);
      gN.querySelectorAll('.gn').forEach((el) => el.classList.toggle('on', !!nb && nb.has(el.dataset.id)));
      gE.querySelectorAll('.ge').forEach((el) => el.classList.toggle('on', !!nb && (self.has(el.dataset.a) || self.has(el.dataset.b))));
      gR.querySelectorAll('.g-region').forEach((el) => el.classList.remove('on'));
    }
    let tipFor = null, tipTimer = null;
    function showTip(id, delay = 90) {
      clearTimeout(tipTimer);
      tipTimer = setTimeout(() => {
        const n = G && G.byId.get(id);
        if (!n || popId === id) return;
        tip.innerHTML = api.tipHtml(n);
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
    function placeTip(id) { const n = G.byId.get(id); if (n && !tip.hidden) placeAt(tip, n, false); }

    // ── popover for files and folders (click / Enter / right-click) ──
    function openPop(id) {
      const n = G.byId.get(id);
      if (!n) return;
      hideTip();
      popId = id;
      pop.innerHTML = api.popHtml(n);
      pop.hidden = false;
      placePop();
      gN.querySelectorAll('.gn').forEach((el) => el.classList.toggle('is-popped', el.dataset.id === id));
    }
    function placePop() { const n = G && G.byId.get(popId); if (n) placeAt(pop, n, true); }
    function closePop(refocus) {
      if (!popId) return;
      const id = popId;
      popId = null; pop.hidden = true; pop.innerHTML = '';
      gN.querySelectorAll('.is-popped').forEach((el) => el.classList.remove('is-popped'));
      if (refocus) { const el = gN.querySelector(`[data-id="${CSS.escape(id)}"]`); if (el) el.focus({ preventScroll: true }); }
    }

    function activate(id, how) {
      const n = G && G.byId.get(id);
      if (!n) return;
      hideTip();
      if (n.kind === 'stage') { closePop(); api.openStage(n.sid); return; }
      if (n.kind === 'gate') { closePop(); api.openStage(n.sid, 'decisions'); return; }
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
      closePop();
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
      hoverId = g.dataset.id; highlight(hoverId); showTip(hoverId);
    });
    svg.addEventListener('pointerout', (e) => {
      const g = e.target.closest('.gn');
      if (!g || (e.relatedTarget && g.contains(e.relatedTarget))) return;
      hoverId = null;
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
      highlight(focusId);
      // keyboard focus brings the node into view; a click never moves the map
      if (e.target.matches(':focus-visible')) { ensureVisible(G.byId.get(focusId)); showTip(focusId, 0); }
    });
    host.addEventListener('focusout', (e) => {
      if (e.relatedTarget && host.contains(e.relatedTarget)) return;
      if (!hoverId) highlight(null);
      hideTip();
    });
    host.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const inPop = e.target.closest && e.target.closest('.g-pop');
      if (e.key === 'Escape' && (popId || !tip.hidden)) { e.preventDefault(); e.stopPropagation(); closePop(true); hideTip(); return; }
      if (inPop) return;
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
    document.addEventListener('pointerdown', (e) => { if (popId && !pop.contains(e.target) && !(e.target.closest && e.target.closest('.ga'))) closePop(); });

    function ensureVisible(n) {
      if (!n) return;
      const p = screenOf(n), m = 50;
      if (p.x < m || p.x > visW() - m - 110 || p.y < m || p.y > H - PADB - m) animateTo(contain(centreOn(n, Math.max(view.k, 0.85), 40, 20)), 300);
    }

    // ── size ──
    const ro = new ResizeObserver(() => {
      const r = host.getBoundingClientRect();
      W = r.width; H = r.height;
      if (W && H && G && !fitted) initialView();
      else if (W && H && G) apply();
    });
    ro.observe(host);

    return {
      render,
      select,
      // the detail panel covers the right part (px wide; 0 = it covers everything): keep the chosen node visible
      panel(open, px, nodeId) {
        hideTip();
        closePop();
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
      get popOpen() { return !!popId; },
      get view() { return Object.assign({}, view); },
    };
  }

  window.ItineraryGraph = { create };
})();
