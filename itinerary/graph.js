/* Itinerary — graph view: the pipeline as a static network (stages, your decisions, the files and folders
 * they make). Drawn from stages.json + state.json at runtime, like the list; app.js hands it the data and
 * the actions (open a step, show a folder) through a small api object.
 *
 * Layout is computed, not stored: phases are packed into rows of at most ROWMAX stages (in order), stages sit
 * on a horizontal spine, each stage's files hang below it as a small tree, your decisions sit on the line
 * leaving the stage, rows are joined by a soft carriage-return line, the per-piece loop arcs over the build
 * row and the iteration loop returns along the right edge. Same catalogue + state = same picture; nothing moves.
 * Pan / zoom is an SVG transform (wheel or pinch zooms at the pointer, drag pans, keyboard + − 0 and arrows). */
(() => {
  'use strict';

  // ───────── geometry (world units = CSS px at zoom 1) ─────────
  const COL = 178;        // stage spacing on a row
  const PGAP = 34;        // extra space between two phases on the same row
  const MX = 118, MY = 30; // margins (the row connectors run in the left margin)
  const ARC = 78;         // above the spine: phase label + loop arcs
  const SAT0 = 64, SATH = 23; // first file row below the spine, row height
  const ROWGAP = 62;      // between rows (the carriage-return line runs here)
  const ROWMAX = 6;       // stages per row
  const LABW = 150;       // stage label width
  const RIGHT = 166;      // a stage's column extends this far right (label, files)
  const K_MIN = 0.22, K_MAX = 3, LOD = 0.78;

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

  // organic blobs: a few perturbed points on a circle, joined by a closed Catmull-Rom spline (as cubic Béziers).
  // Every node has its own stable seed (its id), so the shape never changes between renders.
  const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  function blob(r, seed, amp = 0.12, n = 7) {
    const rnd = rng(seed);
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.5;
      const rr = r * (1 + (rnd() * 2 - 1) * amp);
      pts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
    }
    const P = (i) => pts[(i + n) % n];
    let d = `M${r1(pts[0][0])} ${r1(pts[0][1])}`;
    for (let i = 0; i < n; i++) {
      const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
      d += ` C${r1(p1[0] + (p2[0] - p0[0]) / 6)} ${r1(p1[1] + (p2[1] - p0[1]) / 6)} ${r1(p2[0] - (p3[0] - p1[0]) / 6)} ${r1(p2[1] - (p3[1] - p1[1]) / 6)} ${r1(p2[0])} ${r1(p2[1])}`;
    }
    return d + 'Z';
  }
  // liquid level inside a blob: a softly waving surface at fraction f of the height (radius r)
  const liquid = (f, r) => {
    const y = r1(r - 2 * r * f), w = r + 3;
    return `M${-w} ${y} C${r1(-w / 2)} ${r1(y - 1.6)} ${r1(-w / 6)} ${r1(y + 1.6)} 0 ${y} S${r1(w / 2)} ${r1(y - 1.4)} ${w} ${y} V${w} H${-w} Z`;
  };

  // ───────── model: nodes, edges, regions ─────────
  function buildGraph(d) {
    const { CAT } = d;
    const feature = d.feature || '[feature]';
    const sub = (g) => g.replace(/\{feature\}/g, feature);
    const nodes = [], edges = [], regions = [], labels = [];
    const byId = new Map();
    const add = (n) => { nodes.push(n); byId.set(n.id, n); return n; };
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

    // the satellites (files / folders) of one stage, in tree order
    const loopStages = CAT.stages.filter((s) => s.per_slice);
    const sliceHost = loopStages.find((s) => (s.outputs || []).some((o) => o.glob.includes('{slice}')));
    function satellites(s, st) {
      const rule = s.done || s.slice_done || {};
      const ruleRes = [...(rule.all || []), ...(rule.any || [])].map((g) => globRe(g.replace(/\{feature\}/g, 'f').replace(/\{slice\}/g, 's')));
      const out = [];
      for (const ro of s.reads || []) {
        out.push({ path: ro, kind: 'folder', labels: [s.inputs && s.inputs.find((x) => x.includes(ro)) ? stripYour(s.inputs.find((x) => x.includes(ro))) : 'Material you provide'], input: true });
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
      // folders first, files in catalogue order, children right after their parent folder
      let items = [...fileItems.filter((x) => x.kind === 'folder'), ...out.filter((x) => !x.input), ...fileItems.filter((x) => x.kind === 'file')];
      // a shared report folder per helper that writes one (e.g. report-writer → reports/)
      for (const a of s.agents || []) {
        const w = (CAT.agents[a] || {}).writes;
        if (!w) continue;
        const own = (d.stageFiles(s.id) || []).filter((f) => f.path.startsWith(w)).sort((x, y) => String(y.time).localeCompare(String(x.time)))[0];
        items.push(own ? { path: own.path, kind: 'file', labels: [`${(CAT.agents[a] || {}).title || a}: plain-language report`], report: true }
          : { path: w, kind: 'folder', labels: [`${(CAT.agents[a] || {}).title || a}: a plain-language report goes here`], report: true });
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
      const place = (x, depth) => { x.depth = depth; order.push(x); items.filter((y) => y !== x && !order.includes(y) && y.path.startsWith(x.path) && x.kind === 'folder' && !items.some((z) => z !== x && z !== y && z.kind === 'folder' && z.path.startsWith(x.path) && y.path.startsWith(z.path) && z.path.length > x.path.length)).forEach((y) => place(y, depth + 1)); };
      items.filter((x) => !items.some((y) => y !== x && y.kind === 'folder' && x.path.startsWith(y.path) && y.path !== x.path)).forEach((x) => { if (!order.includes(x)) place(x, 0); });
      return order;
    }
    const stripYour = (t) => String(t).replace(/^Materials you put in .*$/i, 'Your materials (documents, API docs, examples)');

    // per-piece completion
    const sl = d.slices || [];
    const loopIds = loopStages.map((s) => s.id);
    const stageFrac = (s) => {
      if (!s.per_slice || !sl.length) return null;
      if (s.id === 'drift') { const rest = sl.slice(1); return rest.length ? rest.filter((x) => x.done || Object.values(x.steps || {}).some(Boolean)).length / rest.length : 1; }
      return sl.filter((x) => x.done || (x.steps && x.steps[s.id])).length / sl.length;
    };
    const pieceFrac = (x) => (x.done ? 1 : loopIds.filter((id) => id !== 'drift' && x.steps && x.steps[id]).length / Math.max(1, loopIds.filter((id) => id !== 'drift').length));

    // ── rows: phases packed in order, at most ROWMAX stages per row ──
    const rows = [];
    let row = null;
    CAT.phases.forEach((ph) => {
      const st = CAT.stages.filter((s) => s.phase === ph.id);
      if (!st.length) return;
      if (!row || row.count + st.length > ROWMAX) { row = { phases: [], count: 0 }; rows.push(row); }
      row.phases.push({ ph, stages: st, index: CAT.phases.indexOf(ph) });
      row.count += st.length;
    });

    const font = FONT();
    const SF = `500 13px ${font}`, AF = `400 11.5px ${font}`;
    let y = MY;
    const stageNode = new Map();
    let maxRight = 0;
    rows.forEach((rw, ri) => {
      const spine = y + ARC;
      let x = MX, maxSat = 0;
      rw.stages = [];
      rw.phases.forEach((p) => {
        p.x0 = x;
        p.stages.forEach((s) => {
          const st = d.status(s.id);
          const sats = satellites(s, st);
          const n = add({ id: 's:' + s.id, kind: 'stage', sid: s.id, stage: s, x, y: spine, status: st, frac: stageFrac(s), lines: wrap(s.title, LABW, SF), sats, row: ri, phase: p.ph });
          stageNode.set(s.id, n);
          rw.stages.push(n);
          let rowsUsed = sats.length;
          if (s === sliceHost && sl.length) rowsUsed += 1 + sl.length;
          maxSat = Math.max(maxSat, rowsUsed);
          x += COL;
        });
        p.x1 = x - COL;
        x += PGAP;
      });
      rw.spine = spine;
      rw.top = y;
      rw.bottom = spine + (maxSat ? SAT0 + (maxSat - 1) * SATH + 14 : 50);
      maxRight = Math.max(maxRight, rw.stages[rw.stages.length - 1].x + RIGHT);
      rw.phases.forEach((p) => regions.push({ ph: p.ph, index: p.index, x: p.x0 - 30, y: spine - ARC + 6, w: p.x1 - p.x0 + RIGHT + 30, h: rw.bottom + 12 - (spine - ARC + 6), lx: p.x0 - 6, ly: spine - 48 }));
      y = rw.bottom + ROWGAP;
    });

    // ── satellites: positions + tree edges ──
    const satNodes = [];
    nodes.filter((n) => n.kind === 'stage').forEach((n) => {
      const s = n.stage;
      let i = 0;
      const parents = [];
      const place = (item, extra = {}) => {
        const yy = n.y + SAT0 + i * SATH;
        const depth = item.depth || 0;
        const ax = n.x + 2 + depth * 15;
        const lw = RIGHT - (ax - n.x) - 14;
        const label = shorten(item.label || baseName(item.path), lw, AF);
        const id = (item.report ? 'r:' + s.id + ':' : 'a:') + item.path;
        const a = byId.get(id) || add(Object.assign({ id, kind: item.kind, path: item.path, x: ax, y: yy, label, labels: item.labels, exists: item.exists, owner: s.id, input: !!item.input, report: !!item.report, depth, count: item.kind === 'folder' ? fileCount(item.path) : 0, time: lastTime(item.path, item.kind === 'file') }, extra));
        satNodes.push(a);
        parents[depth] = a;
        const from = depth ? parents[depth - 1] : null;
        const tx = from ? from.x : n.x - 12;
        const ty0 = from ? from.y + 6 : n.y + 6;
        const rr = 6;
        // a tendril: leaves the node down-left, bends softly into the file (each one a slightly different bow)
        const x0 = from ? tx : n.x - 6, y0 = from ? ty0 : n.y + 7;
        const bow = (hash(a.id) % 5) - 2;
        edges.push({ id: `e:${(from || n).id}>${a.id}`, a: (from || n).id, b: a.id, cls: `e-sat${a.exists ? ' is-real' : ' is-plan'}${a.input ? ' e-in' : ''}`,
          d: `M${r1(x0)} ${r1(y0)} C${r1(tx - 1 + bow * 0.4)} ${r1(y0 + (yy - y0) * 0.55)} ${r1(tx + 1 + bow * 0.6)} ${r1(yy - rr * 0.2)} ${r1(Math.min(ax - 10, tx + 12 + bow))} ${r1(yy)} H${r1(ax - 8)}` });
        i++;
        return a;
      };
      n.sats.forEach((item) => place(item));
      // the per-piece folders (one tree under the first step that writes into them)
      if (s === sliceHost && sl.length) {
        const sp = `specs/${feature}/slices/`;
        const host = place({ path: sp, kind: 'folder', depth: 0, labels: ['One folder per piece: to-do list, research, test results, reviews, handoff'], exists: folderExists(sp) });
        sl.forEach((x) => {
          const p = `${sp}${x.id}/`;
          place({ path: p, kind: 'folder', depth: 1, label: `${x.id}/  ${x.title || ''}`.trim(), labels: [x.title ? `Piece: ${x.title}` : `Piece ${x.id}`], exists: folderExists(p) }, { piece: x.id, frac: pieceFrac(x) });
        });
        n.sliceFolder = host;
      }
    });
    // the other steps of the loop write into the piece folders too: one quiet bus line into slices/
    const sf = sliceHost && stageNode.get(sliceHost.id) && stageNode.get(sliceHost.id).sliceFolder;
    if (sf) {
      const lend = sf.x + 10 + measure(sf.label, AF) + 8;
      loopStages.filter((s) => s !== sliceHost && (s.outputs || []).some((o) => o.glob.includes('{slice}'))).forEach((s) => {
        const w = stageNode.get(s.id);
        const busY = sf.y;
        edges.push({ id: `e:${w.id}>${sf.id}`, a: w.id, b: sf.id, cls: `e-sat e-bus${sf.exists ? ' is-real' : ' is-plan'}`,
          d: `M${r1(w.x - 6)} ${r1(w.y + 7)} C${r1(w.x - 13)} ${r1(w.y + (busY - w.y) * 0.6)} ${r1(w.x - 22)} ${r1(busY)} ${r1(w.x - 48)} ${r1(busY)} H${r1(lend)}` });
      });
    }

    // ── your decisions: a small diamond on the line leaving the stage ──
    const gates = new Map();
    nodes.filter((n) => n.kind === 'stage' && (n.stage.gates || []).length).forEach((n) => {
      const g = n.stage.gates;
      const st = n.status === 'blocked' ? 'waiting' : PAST.has(n.status) ? 'done' : n.status === 'current' ? 'open' : 'idle';
      const optional = g.every((x) => x.optional);
      gates.set(n.sid, add({ id: 'g:' + n.sid, kind: 'gate', sid: n.sid, owner: n.sid, x: n.x + 50, y: n.y, status: st, optional, gates: g }));
    });

    // ── flow: stage → (your decision) → next stage ──
    const done = (st) => PAST.has(st);
    const reached = (st) => PAST.has(st) || st === 'current' || st === 'blocked';
    const stages = nodes.filter((n) => n.kind === 'stage');
    const rowOf = (n) => rows[n.row];
    stages.forEach((a, i) => {
      const b = stages[i + 1];
      const g = gates.get(a.sid);
      const trail = b ? done(a.status) && reached(b.status) : false;
      let sx = a.x + 10;
      if (g) {
        edges.push({ id: `e:${a.id}>${g.id}`, a: a.id, b: g.id, cls: `e-flow${done(a.status) ? ' is-trail' : ''}`, d: `M${r1(a.x + 10)} ${a.y} H${r1(g.x - 9)}` });
        sx = g.x + 9;
      }
      if (!b) return;
      const from = g || a;
      if (a.row === b.row) {
        const sag = ((hash(a.sid) % 5) - 2) * 1.5;      // a calm, slightly uneven S; never near a label
        const x0 = sx, x1 = b.x - 12, L = x1 - x0;
        edges.push({ id: `e:${from.id}>${b.id}`, a: from.id, b: b.id, cls: `e-flow${trail ? ' is-trail' : ''}`, arrow: true,
          d: `M${r1(x0)} ${a.y} C${r1(x0 + L * 0.35)} ${r1(a.y + sag)} ${r1(x0 + L * 0.65)} ${r1(b.y - sag)} ${r1(x1)} ${b.y}` });
      } else {
        // carriage return: right past this row's files, back along the gap, down into the next row
        const ra = rowOf(a), rb = rowOf(b);
        const xr = a.x + RIGHT + 14, xl = b.x - 52, lane = (ra.bottom + 12 + rb.spine - ARC + 6) / 2, R = 26;
        edges.push({ id: `e:${from.id}>${b.id}`, a: from.id, b: b.id, cls: `e-flow e-cr${trail ? ' is-trail' : ''}`, arrow: true,
          d: `M${r1(sx)} ${a.y} H${r1(xr - R)} C${r1(xr - R * 0.35)} ${a.y} ${r1(xr)} ${r1(a.y + R * 0.35)} ${r1(xr)} ${r1(a.y + R)} V${r1(lane - R)} C${r1(xr)} ${r1(lane - R * 0.3)} ${r1(xr - R * 0.3)} ${r1(lane)} ${r1(xr - R)} ${r1(lane)} H${r1(xl + R)} C${r1(xl + R * 0.3)} ${r1(lane)} ${r1(xl)} ${r1(lane + R * 0.3)} ${r1(xl)} ${r1(lane + R)} V${r1(b.y - R)} C${r1(xl)} ${r1(b.y - R * 0.35)} ${r1(xl + R * 0.35)} ${b.y} ${r1(xl + R)} ${b.y} H${r1(b.x - 12)}` });
      }
    });

    // ── loops ──
    // per piece: an arc over the row with the repeating steps (last → first)
    const loopNodes = loopStages.map((s) => stageNode.get(s.id)).filter(Boolean);
    if (loopNodes.length > 1) {
      const a = loopNodes[loopNodes.length - 1], b = loopNodes[0];
      const h = 38, piecesDone = sl.filter((x) => x.done).length;
      const ph = CAT.phases.find((p) => p.id === b.stage.phase) || {};
      edges.push({ id: `e:loop:${a.id}>${b.id}`, a: a.id, b: b.id, cls: `e-loop${piecesDone ? ' is-trail' : ''}`, arrow: true,
        d: `M${a.x} ${a.y - 12} C${r1(a.x - 10)} ${r1(a.y - h - 8)} ${r1(b.x + 24)} ${r1(b.y - h - 6)} ${b.x} ${b.y - 13}`,
        label: sl.length ? `every piece · ${piecesDone} of ${sl.length} done` : 'every piece', lx: (a.x + b.x) / 2, ly: a.y - h - 2, always: true, tip: ph.loop || 'Repeats for every piece' });
    }
    // the iteration loop: from the last step back to where a new feature starts, along the right edge
    const last = stages[stages.length - 1];
    const xR = maxRight + 44;
    (last.stage.returns || []).forEach((r, k) => {
      const b = stageNode.get(r.to);
      if (!b) return;
      const g = gates.get(last.sid);
      const from = g || last;
      const sx = (g ? g.x : last.x) + 10;
      if (k === 0) {
        const top = b.y - 40, R = 34;
        edges.push({ id: `e:iter:${last.id}>${b.id}`, a: from.id, b: b.id, cls: 'e-loop e-iter', arrow: true,
          d: `M${r1(sx)} ${last.y} H${r1(xR - R)} C${r1(xR - R * 0.3)} ${last.y} ${xR} ${r1(last.y - R * 0.3)} ${xR} ${r1(last.y - R)} V${r1(top + R)} C${xR} ${r1(top + R * 0.3)} ${r1(xR - R * 0.3)} ${top} ${r1(xR - R)} ${top} H${r1(b.x + R)} C${r1(b.x + R * 0.35)} ${top} ${b.x} ${r1(top + R * 0.35)} ${b.x} ${r1(top + R * 0.75)} V${b.y - 13}`,
          label: `next change: ${r.when}`, lx: (xR + b.x) / 2 + 20, ly: top - 7, always: true, tip: `Back to “${b.stage.title}” for ${r.when}` });
      } else {
        edges.push(returnEdge(from, b, r.when, 'e-ret'));
      }
    });
    // other ways back (only while you point at one of the two ends)
    stages.forEach((a) => (a.stage.returns || []).forEach((r) => {
      if (a === last) return;
      const b = stageNode.get(r.to);
      if (b) edges.push(returnEdge(a, b, r.when, 'e-ret'));
    }));
    function returnEdge(a, b, when, cls) {
      let dd;
      if (a.y === b.y) {
        const h = Math.min(46, 18 + Math.abs(a.x - b.x) / 22);
        dd = `M${a.x} ${a.y - 12} C${a.x} ${r1(a.y - h - 6)} ${b.x} ${r1(b.y - h - 6)} ${b.x} ${b.y - 13}`;
        return { id: `e:ret:${a.id}>${b.id}`, a: a.id, b: b.id, cls, arrow: true, d: dd, label: `if ${when}`, lx: (a.x + b.x) / 2, ly: a.y - h - 4, hover: true };
      }
      const xl = MX - 70;
      dd = `M${a.x - 9} ${a.y} C${r1(xl)} ${a.y} ${r1(xl)} ${b.y} ${b.x - 12} ${b.y}`;
      return { id: `e:ret:${a.id}>${b.id}`, a: a.id, b: b.id, cls, arrow: true, d: dd, label: `if ${when}`, lx: xl + 40, ly: (a.y + b.y) / 2, hover: true };
    }

    // neighbourhoods
    const adj = new Map(nodes.map((n) => [n.id, new Set([n.id])]));
    edges.forEach((e) => { if (adj.has(e.a) && adj.has(e.b)) { adj.get(e.a).add(e.b); adj.get(e.b).add(e.a); } });
    // a gate belongs to its stage's neighbourhood and the other way round
    gates.forEach((g, sid) => { const s = stageNode.get(sid); adj.get(s.id).forEach((x) => adj.get(g.id).add(x)); adj.get(g.id).forEach((x) => adj.get(s.id).add(x)); });

    const bottom = rows.length ? rows[rows.length - 1].bottom + 30 : 400;
    const bounds = { x: MX - 80, y: MY - 6, w: xR + 70 - (MX - 80), h: bottom - MY + 16 };
    return { nodes, edges, regions, adj, byId, stageNode, bounds, rows };
  }

  // ───────── drawing ─────────
  const MARK_ARC = (f, r) => {
    if (f >= 0.999) return `<circle class="prog" r="${r}"/>`;
    if (f <= 0) return '';
    const a = f * 2 * Math.PI;
    const x = r1(r * Math.sin(a)), y = r1(-r * Math.cos(a));
    return `<path class="prog" d="M0 ${-r} A${r} ${r} 0 ${f > 0.5 ? 1 : 0} 1 ${x} ${y}"/>`;
  };
  const FOLDER = 'M-5.6 -2.9 Q-5.6 -4.2 -4.3 -4.2 H-1.6 L-0.3 -2.8 H4.4 Q5.6 -2.8 5.6 -1.6 V3.3 Q5.6 4.5 4.4 4.5 H-4.4 Q-5.6 4.5 -5.6 3.3 Z';

  function nodeSvg(n, api) {
    const st = n.status;
    if (n.kind === 'stage') {
      const lines = n.lines.map((l, i) => `<text class="slabel" x="-6" y="${25 + i * 16}">${esc(l)}</text>`).join('');
      const f = n.frac;
      const seed = hash(n.id);
      const partial = f !== null && f !== undefined && f > 0 && f < 1;
      const r = st === 'done' || st === 'blocked' || st === 'current' || partial ? 8 : st === 'next' ? 7 : 6.2;
      const shape = blob(r, seed);
      const live = st === 'current' && !reduced();
      // the current blob breathes: its outline slowly morphs between two shapes (static with reduced motion)
      const morph = live ? `<animate attributeName="d" dur="5.5s" repeatCount="indefinite" calcMode="spline" keySplines=".45 0 .55 1;.45 0 .55 1" values="${shape};${blob(r, seed + 11, 0.15)};${shape}"/>` : '';
      let h = '';
      if (st === 'current' || st === 'blocked') h += `<path class="halo" d="${blob(17, seed + 5, 0.1, 8)}"/>`;
      if (st === 'done' || f === 1) h += `<path class="bloom" d="${blob(12, seed + 3, 0.09, 8)}"/>`;
      if (partial) h += `<clipPath id="lq-${esc(n.sid)}"><path d="${liquid(f, r)}"/></clipPath>`;
      h += `<path class="core" d="${shape}">${morph}</path>`;
      if (partial) h += `<path class="liquid" d="${shape}" clip-path="url(#lq-${esc(n.sid)})"/><path class="rim" d="${shape}">${morph}</path>`;
      if (st === 'current' && !partial) h += `<path class="dot" d="${blob(3, seed + 7, 0.12, 5)}"/>`;
      const lw = Math.max(...n.lines.map((l) => measure(l, `500 13px ${FONT()}`)), 20);
      return `<g class="gn gs st-${esc(st)}${partial ? ' is-partial' : ''}" data-id="${esc(n.id)}" transform="translate(${n.x} ${n.y})" tabindex="0" role="button" aria-label="${esc(api.aria(n))}">
        <rect class="hit" x="-16" y="-16" width="${r1(Math.max(32, lw + 12))}" height="${16 + 10 + n.lines.length * 16}" rx="8"/>
        <circle class="fr" r="16"/>${h}${lines}</g>`;
    }
    if (n.kind === 'gate') {
      return `<g class="gn gg gt-${esc(st)}${n.optional ? ' is-optional' : ''}" data-id="${esc(n.id)}" transform="translate(${n.x} ${n.y})" tabindex="0" role="button" aria-label="${esc(api.aria(n))}">
        <rect class="hit" x="-12" y="-22" width="24" height="34" rx="6"/>
        <rect class="fr" x="-11" y="-11" width="22" height="22" rx="7" transform="rotate(45)"/>
        ${st === 'waiting' ? '<circle class="halo" r="15"/>' : ''}<rect class="core" x="-4.6" y="-4.6" width="9.2" height="9.2" rx="2.2" transform="rotate(45)"/>
        <text class="glabel" x="0" y="-12">You</text></g>`;
    }
    // a file or folder
    const w = measure(n.label, `400 11.5px ${FONT()}`);
    let glyph;
    if (n.kind === 'folder') {
      glyph = `<path class="glyph" d="${FOLDER}"/>`;
      if (n.piece && n.frac > 0) glyph = `<clipPath id="clip-${esc(n.piece)}"><rect x="-6" y="${r1(4.6 - 9 * n.frac)}" width="12" height="${r1(9 * n.frac + 0.2)}"/></clipPath>${glyph}<path class="fill" d="${FOLDER}" clip-path="url(#clip-${esc(n.piece)})"/>`;
    } else glyph = '<rect class="glyph" x="-4" y="-4.8" width="8" height="9.6" rx="1.8"/>';
    return `<g class="gn ga ${n.exists ? 'is-real' : 'is-plan'}${n.piece ? ' is-piece' : ''}${n.input ? ' is-input' : ''}" data-id="${esc(n.id)}" transform="translate(${n.x} ${n.y})" tabindex="0" role="button" aria-label="${esc(api.aria(n))}">
      <rect class="hit" x="-9" y="-10" width="${r1(w + 24)}" height="20" rx="5"/>
      <rect class="fr" x="-9" y="-10" width="${r1(w + 24)}" height="20" rx="6"/>${glyph}
      <text class="alabel" x="10" y="4">${esc(n.label)}</text></g>`;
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

    host.innerHTML = `<svg class="g-svg" xmlns="http://www.w3.org/2000/svg" aria-labelledby="g-title" role="group">
        <title id="g-title">The pipeline as a map: steps, your decisions and the files they make</title>
        <defs>
          <marker id="g-arr" viewBox="0 0 8 8" refX="6.4" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M1.2 1.4 L6.4 4 L1.2 6.6" fill="none" stroke="context-stroke" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></marker>
        </defs>
        <g class="g-vp"><g class="g-regions"></g><g class="g-edges"></g><g class="g-nodes"></g></g>
      </svg>
      <div class="g-tip" role="tooltip" id="g-tip" hidden></div>
      <div class="g-pop" id="g-pop" hidden></div>
      <div class="g-legend" aria-hidden="true">
        <span><svg viewBox="-13 -13 26 26"><path class="lg-bloom" d="${blob(11, 3, 0.09, 8)}"/><path class="lg-done" d="${blob(7.5, 4)}"/></svg>Done</span>
        <span><svg viewBox="-13 -13 26 26"><clipPath id="lg-lq"><path d="${liquid(0.4, 7.5)}"/></clipPath><path class="lg-seed" d="${blob(7.5, 9)}"/><path class="lg-done" d="${blob(7.5, 9)}" clip-path="url(#lg-lq)"/></svg>Partly done</span>
        <span><svg viewBox="-13 -13 26 26"><path class="lg-cur" d="${blob(7.5, 21)}"/><path class="lg-dot" d="${blob(2.8, 2, 0.1, 5)}"/></svg>Now</span>
        <span><svg viewBox="-13 -13 26 26"><rect class="lg-you" x="-4.4" y="-4.4" width="8.8" height="8.8" rx="2.2" transform="rotate(45)"/></svg>Your decision</span>
        <span><svg viewBox="-13 -13 26 26"><path class="lg-later" d="${blob(6.2, 31)}"/></svg>Later</span>
        <span><svg viewBox="-8 -8 16 16"><path class="lg-file" d="${FOLDER}"/></svg>Made</span>
        <span><svg viewBox="-8 -8 16 16"><path class="lg-plan" d="${FOLDER}"/></svg>Not made yet</span>
      </div>
      <div class="g-ctrl" role="group" aria-label="Zoom">
        <button type="button" data-z="out" aria-label="Zoom out" title="Zoom out (−)"><svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg></button>
        <button type="button" data-z="in" aria-label="Zoom in" title="Zoom in (+)"><svg viewBox="0 0 24 24"><path d="M6 12h12M12 6v12"/></svg></button>
        <button type="button" data-z="now" aria-label="Centre on the current step" title="Centre on the current step"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8"/></svg></button>
        <button type="button" data-z="fit" class="g-fit" aria-label="Fit the whole map" title="Fit the whole map (0)">Fit</button>
      </div>`;
    const svg = host.querySelector('.g-svg');
    const vp = host.querySelector('.g-vp');
    const gR = host.querySelector('.g-regions'), gE = host.querySelector('.g-edges'), gN = host.querySelector('.g-nodes');
    const tip = host.querySelector('.g-tip'), pop = host.querySelector('.g-pop');

    // ── view transform ──
    function apply() {
      vp.setAttribute('transform', `translate(${r1(view.x)} ${r1(view.y)}) scale(${Math.round(view.k * 1000) / 1000})`);
      svg.classList.toggle('lod-1', view.k >= LOD);
      svg.classList.toggle('lod-0', view.k < 0.5);
      const s = 22 * view.k;
      host.style.backgroundSize = `${r1(s)}px ${r1(s)}px`;
      host.style.backgroundPosition = `${r1(view.x)}px ${r1(view.y)}px`;
      if (tipFor) placeTip(tipFor);
      if (popId) placePop();
    }
    const clampK = (k) => Math.min(K_MAX, Math.max(K_MIN, k));
    function animateTo(target, ms = 420) {
      if (anim) cancelAnimationFrame(anim);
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
    const visW = () => Math.max(120, W - inset);
    function fitView() {
      if (!G) return view;
      const b = G.bounds, pad = 28;
      const k = clampK(Math.min((visW() - pad * 2) / b.w, (H - pad * 2 - 34) / b.h));
      return { k, x: (visW() - b.w * k) / 2 - b.x * k, y: (H - 34 - b.h * k) / 2 - b.y * k };
    }
    function centreOn(n, k, dx = 70, dy = 40) {
      return { k, x: visW() / 2 - (n.x + dx) * k, y: (H - 34) / 2 - (n.y + dy) * k };
    }
    const nowNode = () => {
      const c = api.currentStage();
      return (c && G && G.stageNode.get(c)) || (G && G.nodes[0]);
    };
    // first look: the whole map, then a gentle glide to where the project is now
    function initialView() {
      if (!G || !W || !H) return;
      fitted = true;
      const f = fitView();
      view = f; apply();
      const n = nowNode();
      if (!n) return;
      if (f.k < 0.86) setTimeout(() => animateTo(centreOn(n, Math.min(1, Math.max(f.k * 1.75, 0.92))), 900), reduced() ? 0 : 650);
    }

    // ── render ──
    function render() {
      G = buildGraph(api.data());
      const sel = api.selected();
      gR.innerHTML = G.regions.map((r) => {
        const st = api.phaseStatus(r.ph.id);
        return `<g class="g-region ph-${esc(st)}"><rect x="${r1(r.x)}" y="${r1(r.y)}" width="${r1(r.w)}" height="${r1(r.h)}" rx="18"/>
          <text class="plabel" x="${r1(r.lx)}" y="${r1(r.ly)}"><tspan class="pnum">${r.index + 1}</tspan><tspan dx="7">${esc(r.ph.title)}</tspan></text></g>`;
      }).join('');
      gE.innerHTML = G.edges.map((e) => `<g class="ge ${e.cls}${e.hover ? ' is-hover' : ''}" data-a="${esc(e.a)}" data-b="${esc(e.b)}"><path d="${e.d}"${e.arrow ? ' marker-end="url(#g-arr)"' : ''}/>${e.label ? `<text class="elabel${e.always ? ' is-always' : ''}" x="${r1(e.lx)}" y="${r1(e.ly)}" text-anchor="middle">${esc(e.label)}</text>` : ''}</g>`).join('');
      gN.innerHTML = G.nodes.map((n) => nodeSvg(n, api)).join('');
      if (sel) { const el = gN.querySelector(`[data-id="${CSS.escape('s:' + sel)}"]`); if (el) el.classList.add('is-sel'); }
      if (!fitted && W && H) initialView();
      if (focusId && host.contains(document.activeElement) === false && document.activeElement === document.body) { /* keep */ }
      const f = focusId && gN.querySelector(`[data-id="${CSS.escape(focusId)}"]`);
      if (f && document.activeElement && document.activeElement.closest && document.activeElement.closest('.g-nodes') === null && host.dataset.refocus) f.focus({ preventScroll: true });
      if (hoverId) highlight(hoverId);
      if (popId && !G.byId.get(popId)) closePop();
      apply();
    }

    // ── neighbourhood highlight + tooltip ──
    function highlight(id) {
      const nb = G && G.adj.get(id);
      svg.classList.toggle('is-hl', !!nb);
      gN.querySelectorAll('.gn').forEach((el) => el.classList.toggle('on', !!nb && nb.has(el.dataset.id)));
      gE.querySelectorAll('.ge').forEach((el) => el.classList.toggle('on', !!nb && (el.dataset.a === id || el.dataset.b === id || (G.byId.get(id) && G.byId.get(id).kind === 'gate' && (el.dataset.a === 's:' + G.byId.get(id).sid || el.dataset.b === 's:' + G.byId.get(id).sid)))));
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
      let x = p.x - 18, y = below ? p.y + 18 : p.y - h - 16;
      if (y < 6) y = p.y + 20;
      if (y + h > H - 6) y = Math.max(6, p.y - h - 16);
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
      if (!g || drag && moved) return;
      hoverId = g.dataset.id; highlight(hoverId); showTip(hoverId);
    });
    svg.addEventListener('pointerout', (e) => {
      const g = e.target.closest('.gn');
      if (!g || (e.relatedTarget && g.contains(e.relatedTarget))) return;
      hoverId = null;
      const f = document.activeElement && document.activeElement.closest && document.activeElement.closest('.gn');
      if (f && gN.contains(f)) { highlight(f.dataset.id); } else highlight(null);
      hideTip();
    });

    // ── keyboard ──
    host.addEventListener('focusin', (e) => {
      const g = e.target.closest && e.target.closest('.gn');
      if (!g) return;
      focusId = g.dataset.id;
      highlight(focusId);
      ensureVisible(G.byId.get(focusId));
      if (e.target.matches(':focus-visible')) showTip(focusId, 0);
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
      const c = { x: visW() / 2, y: H / 2 };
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
      const c = { x: visW() / 2, y: (H - 34) / 2 };
      if (b.dataset.z === 'in') zoomAt(c.x, c.y, 1.35, true);
      else if (b.dataset.z === 'out') zoomAt(c.x, c.y, 1 / 1.35, true);
      else if (b.dataset.z === 'fit') animateTo(fitView());
      else if (b.dataset.z === 'now') { const n = nowNode(); if (n) animateTo(centreOn(n, Math.max(view.k, 0.95))); }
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
    document.addEventListener('pointerdown', (e) => { if (popId && !pop.contains(e.target) && !e.target.closest('.ga')) closePop(); });

    function ensureVisible(n) {
      if (!n) return;
      const p = screenOf(n), m = 60;
      if (p.x < m || p.x > visW() - m - 120 || p.y < m || p.y > H - m - 40) animateTo(centreOn(n, Math.max(view.k, 0.8)), 300);
    }

    // ── size ──
    const ro = new ResizeObserver(() => {
      const r = host.getBoundingClientRect();
      W = r.width; H = r.height;
      if (W && H && G && !fitted) initialView();
    });
    ro.observe(host);

    return {
      render,
      // the detail panel covers the right part (wide screens): keep the chosen node in the visible part
      panel(open, px, nodeId) {
        if (open) {
          if (!saved) saved = Object.assign({}, view);
          inset = px || 0;
          const n = nodeId && G && G.byId.get(nodeId);
          if (n && inset) {
            const p = screenOf(n);
            if (p.x > visW() - 80 || p.x < 40) animateTo({ k: view.k, x: view.x + (visW() * 0.45 - p.x), y: view.y }, 320);
          }
        } else {
          inset = 0;
          if (saved) { const s = saved; saved = null; animateTo(s, 300); }
        }
        hideTip();
      },
      focusNode(id) { const el = gN.querySelector(`[data-id="${CSS.escape(id)}"]`); if (el) { focusId = id; el.focus({ preventScroll: true }); } },
      closePop,
      get popOpen() { return !!popId; },
    };
  }

  window.ItineraryGraph = { create };
})();
