/* Layered diagram renderers: ER (crow's foot), UML class, UML activity and lineage (drawn as a UML activity with
 * object flows). One deterministic layered layout (cycle breaking, longest-path layers, dummy nodes for long edges,
 * barycentre ordering, isotonic coordinate assignment) with orthogonal edge routing on per-gap tracks. No evaluation
 * of spec text, no provider calls. Geometry is checked at render time (diagnostics) and in test_diagrams.cjs. */
(function (scope) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const INK = '#22252a', BLUE = '#315ea8', AMBER = '#ad650b', GRAY = '#6a6c70', TINT = '#f6f6f4';
  const textOf = v => typeof v === 'string' ? v : '';
  const SANS = 'Geist,sans-serif', MONO = 'Geist Mono,monospace';

  function el(tag, attrs = {}, text) {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) if (value !== undefined && value !== null) node.setAttribute(key, String(value));
    if (text !== undefined) node.textContent = String(text);
    return node;
  }
  function wrapped(value, limit = 24) {
    const result = [];
    for (const paragraph of textOf(value).split('\n')) {
      let line = '';
      for (const word of paragraph.split(/\s+/)) {
        if (line && line.length + word.length + 1 > limit) { result.push(line); line = ''; }
        let rest = word;
        while (rest.length > limit) { if (line) { result.push(line); line = ''; } result.push(rest.slice(0, limit)); rest = rest.slice(limit); }
        line += (line ? ' ' : '') + rest;
      }
      result.push(line);
    }
    return result;
  }
  // Conservative advance-width estimate; re-checked against real glyph extents (getBBox) in the browser.
  const tw = (text, size, mono) => textOf(text).length * size * (mono ? 0.6 : 0.56) + 4;
  const lw = (lines, size, mono) => Math.max(0, ...lines.map(l => tw(l, size, mono)));
  function put(parent, lines, x, y, o = {}) {
    const halo = o.halo ? {stroke: 'white', 'stroke-width': 3, 'stroke-linejoin': 'round', 'paint-order': 'stroke'} : {};
    const node = el('text', {x, y, 'text-anchor': o.anchor || 'middle', fill: o.color || INK, 'font-size': o.size || 12,
      'font-family': o.mono ? MONO : SANS, 'font-weight': o.bold ? 600 : undefined, 'font-style': o.italic ? 'italic' : undefined,
      'pointer-events': o.plain ? 'none' : undefined, 'data-label': o.key, ...halo});
    lines.forEach((line, i) => node.append(el('tspan', {x, dy: i ? (o.lh || 16) : 0}, line)));
    parent.append(node);
    return node;
  }
  function evidenceText(item, facts) {
    const lines = [];
    for (const entry of item.evidence || []) {
      const id = typeof entry === 'string' ? entry : entry.fact_id || entry.fact;
      const fact = id && facts.get(id);
      if (id && !fact) lines.push('Unresolved fact reference: ' + id);
      else { const record = fact || entry; lines.push(record.path + ':' + record.line + (record.snippet ? '\n' + record.snippet : '')); }
    }
    if (item.inferred) lines.push('Interpretation (' + item.confidence + '): ' + item.reason);
    return lines.join('\n\n');
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Notation profiles and validation of the drawing shape (semantic checks stay in viewspec.py).
  const PROFILES = {
    'code.dependencies': {nodes: ['file', 'folder'], edges: ['imports','calls','references'], direction: 'down', noun: 'files and static dependencies'},
    'er.diagram': {nodes: ['entity'], edges: ['relationship'], direction: 'down', noun: 'tables and relationships'},
    'uml.class': {nodes: ['class', 'interface', 'enumeration'], edges: ['association', 'aggregation', 'composition', 'generalization', 'realization', 'dependency'], direction: 'down', noun: 'classes and relationships'},
    'uml.activity': {nodes: ['initial', 'activity_final', 'flow_final', 'action', 'decision', 'merge', 'fork', 'join', 'object', 'partition'], edges: ['control_flow', 'object_flow'], direction: 'down', noun: 'nodes and flows'},
    'lineage': {nodes: ['source', 'transform', 'sink'], edges: ['flows_to'], direction: 'right', noun: 'sources, steps and flows'}
  };
  const CARD = ['one', 'zero_or_one', 'many', 'one_or_many', 'zero_or_many'];
  function fail(message) { throw new Error(message); }
  function validate(view) {
    const profile = view && PROFILES[view.notation];
    if (!profile) fail('The layered renderer supports ER, class, activity and lineage views.');
    if (!Array.isArray(view.elements) || !Array.isArray(view.edges)) fail('A view needs elements and edges.');
    if (view.elements.length > 12 || view.edges.length > 40) fail('The view exceeds the standalone renderer limits.');
    const items = new Map();
    for (const item of [...view.elements, ...view.edges]) {
      if (!item || typeof item.id !== 'string' || items.has(item.id)) fail('Items need unique string IDs.');
      if (!Array.isArray(item.evidence) || !item.evidence.length) fail('Diagram items need evidence. Put unevidenced ideas in uncertainties.');
      if (item.inferred && (!textOf(item.reason).trim() || !['low', 'med', 'high'].includes(item.confidence))) fail('Interpretations need a reason and confidence.');
      items.set(item.id, item);
    }
    if (view.layout !== undefined && !['down', 'right'].includes(view.layout)) fail('layout must be down or right.');
    const nodes = new Map(view.elements.map(n => [n.id, n]));
    for (const n of view.elements) {
      if (!profile.nodes.includes(n.kind)) fail('Invalid element kind for this notation: ' + n.kind);
      if (n.parent !== undefined && n.parent !== null) {
        if (view.notation !== 'uml.activity') fail('Containment is only drawn for activity partitions.');
        const parent = nodes.get(n.parent);
        if (!parent || parent.kind !== 'partition' || n.kind === 'partition') fail('Only partitions contain activity nodes.');
      }
    }
    for (const e of view.edges) {
      if (!profile.edges.includes(e.kind)) fail('Invalid edge kind for this notation.');
      if (!nodes.has(e.from) || !nodes.has(e.to)) fail('Unknown edge endpoint.');
      if (nodes.get(e.from).kind === 'partition' || nodes.get(e.to).kind === 'partition') fail('Partitions cannot be connected by flows.');
      if (view.notation === 'er.diagram') {
        const c = e.cardinality;
        if (!c || !CARD.includes(c.from) || !CARD.includes(c.to)) fail('ER relationships need a crow\'s-foot cardinality on both ends.');
      }
      if (view.notation === 'uml.activity') {
        const kinds = [nodes.get(e.from).kind, nodes.get(e.to).kind];
        if (e.kind === 'control_flow' && kinds.includes('object')) fail('Control flows cannot touch object nodes; use an object flow.');
        if (nodes.get(e.from).kind === 'activity_final' || nodes.get(e.from).kind === 'flow_final') fail('A final node has no outgoing flow.');
        if (nodes.get(e.to).kind === 'initial') fail('An initial node has no incoming flow.');
        if (nodes.get(e.from).kind === 'decision' && e.kind === 'control_flow' && !textOf(e.guard).trim() && !/\[[^\[\]]+\]/.test(textOf(e.label))) fail('Every outgoing decision branch needs a guard or [else].');
      }
    }
    return nodes;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Geometry helpers
  const segsOf = pts => pts.slice(1).map((q, k) => [pts[k], q]).filter(([p, q]) => p[0] !== q[0] || p[1] !== q[1]);
  const overlap1 = (a1, a2, b1, b2) => Math.max(0, Math.min(Math.max(a1, a2), Math.max(b1, b2)) - Math.max(Math.min(a1, a2), Math.min(b1, b2)));
  function hitsRect(seg, r, pad = 0) {
    const [p, q] = seg, x1 = Math.min(p[0], q[0]), x2 = Math.max(p[0], q[0]), y1 = Math.min(p[1], q[1]), y2 = Math.max(p[1], q[1]);
    return x2 > r.x - pad && x1 < r.x + r.w + pad && y2 > r.y - pad && y1 < r.y + r.h + pad;
  }
  const rectsHit = (a, b, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
  // Longest stretch over which two orthogonal polylines run parallel closer than `sep` px.
  function sharedRun(p, q, sep) {
    let longest = 0;
    for (const s of segsOf(p)) for (const t of segsOf(q)) {
      const sh = s[0][1] === s[1][1], th = t[0][1] === t[1][1];
      if (sh && th && Math.abs(s[0][1] - t[0][1]) < sep) longest = Math.max(longest, overlap1(s[0][0], s[1][0], t[0][0], t[1][0]));
      if (!sh && !th && Math.abs(s[0][0] - t[0][0]) < sep) longest = Math.max(longest, overlap1(s[0][1], s[1][1], t[0][1], t[1][1]));
    }
    return longest;
  }
  function simplify(pts) {
    const out = [];
    for (const p of pts) { const last = out[out.length - 1]; if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p); }
    for (let i = out.length - 2; i > 0; i--) {
      const a = out[i - 1], b = out[i], c = out[i + 1];
      if ((a[0] === b[0] && b[0] === c[0]) || (a[1] === b[1] && b[1] === c[1])) out.splice(i, 1);
    }
    return out;
  }
  // Least-squares positions with minimum separations (pool adjacent violators): p[i+1]-p[i] >= s[i].
  function isotonic(d, s, w) {
    const n = d.length; if (!n) return [];
    const off = [0]; for (let i = 0; i < n - 1; i++) off.push(off[i] + s[i]);
    const blocks = [];
    for (let i = 0; i < n; i++) {
      blocks.push({sum: (d[i] - off[i]) * w[i], wt: w[i], n: 1});
      while (blocks.length > 1) {
        const b = blocks[blocks.length - 1], a = blocks[blocks.length - 2];
        if (a.sum / a.wt > b.sum / b.wt) { a.sum += b.sum; a.wt += b.wt; a.n += b.n; blocks.pop(); } else break;
      }
    }
    const out = []; for (const b of blocks) for (let k = 0; k < b.n; k++) out.push(b.sum / b.wt);
    return out.map((v, i) => v + off[i]);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Layered layout in abstract coordinates: c = cross axis, l = layer axis. 'down': (x, y) = (c, l); 'right': (l, c).
  function compute(model, P, noSide) {
    const down = model.direction !== 'right';
    const N = model.nodes.map(n => ({...n}));
    const byId = new Map(N.map(n => [n.id, n]));
    const E = model.edges.map(e => ({...e}));
    const laneCount = model.lanes.length;
    const failedSide = [];
    for (const n of N) {
      n.w = Math.ceil(n.w); n.h = Math.ceil(n.h); n.padR = Math.ceil(n.padR || 0); n.padB = Math.ceil(n.padB || 0);
      n.cs = down ? n.w : n.h; n.ls = down ? n.h : n.w;
      n.before = 0; n.after = (down ? n.padR : n.padB) || 0; n.lane = n.lane || 0;
    }
    for (const e of E) e.self = e.a === e.b;
    for (const e of E) if (e.self) byId.get(e.a).after += 64;
    const live = E.filter(e => !e.self);
    const outEdges = new Map(N.map(n => [n.id, []])), indeg = new Map(N.map(n => [n.id, 0]));
    for (const e of live) { outEdges.get(e.a).push(e); indeg.set(e.b, indeg.get(e.b) + 1); }
    if(model.expandPorts) for(const n of N) {
      const ports=Math.max(outEdges.get(n.id).length,indeg.get(n.id));
      n.cs=Math.max(n.cs,(ports-1)*P.portSep+24);
    }
    for (const n of N) if (n.bar) n.cs = Math.max(64, 20 * Math.max(live.filter(e => e.a === n.id).length, live.filter(e => e.b === n.id).length, 1) + 28);
    // 1. cycle breaking: depth-first from the nodes without incoming edges, in input order
    const mark = new Map();
    const visit = id => { mark.set(id, 1); for (const e of outEdges.get(id)) { const s = mark.get(e.b) || 0; if (s === 1) e.feedback = true; else if (!s) visit(e.b); } mark.set(id, 2); };
    for (const n of [...N.filter(n => !indeg.get(n.id)), ...N]) if (!mark.get(n.id)) visit(n.id);
    // 2. longest-path layers
    for (const n of N) n.layer = 0;
    const fwd = live.filter(e => !e.feedback);
    for (let i = 0; i <= N.length; i++) {
      let changed = false;
      for (const e of fwd) { const need = byId.get(e.a).layer + 1; if (byId.get(e.b).layer < need) { byId.get(e.b).layer = need; changed = true; } }
      if (!changed) break;
    }
    for (const n of N) if (!fwd.some(e => e.b === n.id)) {
      const succ = fwd.filter(e => e.a === n.id).map(e => byId.get(e.b).layer);
      if (succ.length) n.layer = Math.min(...succ) - 1;       // a source sits directly above its nearest successor
    }
    for (const e of live) {
      e.side = !!(e.feedback && model.sideFeedback && !noSide.has(e.id));
      if (e.feedback) { e.ga = e.b; e.gb = e.a; } else { e.ga = e.a; e.gb = e.b; }
    }
    // lanes for nodes that belong to no partition: follow a neighbour
    if (laneCount) for (let i = 0; i < N.length; i++) for (const n of N) if (!n.laned) for (const e of live) {
      const other = e.a === n.id ? byId.get(e.b) : e.b === n.id ? byId.get(e.a) : null;
      if (other && other.laned) { n.lane = other.lane; n.laned = true; break; }
    }
    const L = Math.max(...N.map(n => n.layer)) + 1;
    const layers = Array.from({length: L}, () => []);
    N.forEach((n, i) => { n.idx = i; });
    for (const e of live) if (e.side) byId.get(e.a).idx -= 100;      // the source of a loop-back edge goes to the outside of its layer
    for (const n of N) layers[n.layer].push(n);
    // 3. dummy nodes for edges that span several layers
    const chained = live.filter(e => !e.side);
    for (const e of chained) {
      const A = byId.get(e.ga), B = byId.get(e.gb);
      e.chain = [A];
      for (let l = A.layer + 1; l < B.layer; l++) { const d = {dummy: true, edge: e, layer: l, cs: 0, ls: 0, before: 0, after: 0, lane: A.lane, idx: A.idx + 0.5}; e.chain.push(d); layers[l].push(d); }
      e.chain.push(B);
    }
    const succ = new Map(), pred = new Map();
    for (const arr of layers) for (const x of arr) { succ.set(x, []); pred.set(x, []); }
    for (const e of chained) for (let m = 0; m + 1 < e.chain.length; m++) { succ.get(e.chain[m]).push(e.chain[m + 1]); pred.get(e.chain[m + 1]).push(e.chain[m]); }
    // 4. ordering: barycentre sweeps, keep the arrangement with the fewest crossings
    const sortLayer = (arr, key) => {
      const index = new Map(arr.map((x, i) => [x, i]));
      return arr.map(x => ({x, k: key(x), i: index.get(x)})).sort((p, q) => (p.x.lane - q.x.lane) || (p.k - q.k) || (p.i - q.i)).map(p => p.x);
    };
    for (let l = 0; l < L; l++) layers[l] = sortLayer(layers[l], x => x.idx);
    const posMap = () => { const m = new Map(); for (const arr of layers) arr.forEach((x, i) => m.set(x, i)); return m; };
    const crossings = () => {
      const pos = posMap(); let total = 0;
      for (let l = 0; l + 1 < L; l++) {
        const pieces = [];
        for (const x of layers[l]) for (const y of succ.get(x)) pieces.push([pos.get(x), pos.get(y)]);
        for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) if ((pieces[i][0] - pieces[j][0]) * (pieces[i][1] - pieces[j][1]) < 0) total++;
      }
      return total;
    };
    let best = {score: crossings(), layers: layers.map(a => a.slice())};
    for (let it = 0; it < 10; it++) {
      const downSweep = it % 2 === 0, order = downSweep ? [...Array(L).keys()].slice(1) : [...Array(L).keys()].slice(0, -1).reverse();
      for (const l of order) {
        const ref = layers[downSweep ? l - 1 : l + 1], refPos = new Map(ref.map((x, i) => [x, i])), own = new Map(layers[l].map((x, i) => [x, i]));
        layers[l] = sortLayer(layers[l], x => {
          const nb = (downSweep ? pred : succ).get(x).map(y => refPos.get(y)).filter(v => v !== undefined);
          return nb.length ? nb.reduce((s, v) => s + v, 0) / nb.length : own.get(x);
        });
      }
      const score = crossings();
      if (score < best.score) best = {score, layers: layers.map(a => a.slice())};
    }
    for (let l = 0; l < L; l++) layers[l] = best.layers[l];
    // 5. cross-axis coordinates
    const slotW = x => x.dummy ? 0 : x.cs + x.before + x.after;
    const gapOf = (a, b) => a.dummy && b.dummy ? P.dummyGap : (a.dummy || b.dummy) ? P.nodeDummyGap : P.nodeGap;
    const sepOf = (a, b) => (slotW(a) + slotW(b)) / 2 + gapOf(a, b);
    const core = x => x.sc + (x.before - x.after) / 2;
    const groupsOf = arr => { const g = new Map(); for (const x of arr) { if (!g.has(x.lane)) g.set(x.lane, []); g.get(x.lane).push(x); } return [...g.entries()].sort((p, q) => p[0] - q[0]); };
    const rowWidth = grp => grp.length ? grp.reduce((s, x, i) => s + slotW(x) + (i ? gapOf(grp[i - 1], x) : 0), 0) : 0;
    const laneX = [], laneW = [];
    const laneN = Math.max(1, laneCount);
    if (laneCount) {
      for (let k = 0; k < laneN; k++) {
        let w = P.laneMin;
        for (const arr of layers) for (const [lane, grp] of groupsOf(arr)) if (lane === k) w = Math.max(w, rowWidth(grp) + 2 * P.lanePad);
        laneW.push(w);
      }
      let acc = P.margin; for (let k = 0; k < laneN; k++) { laneX.push(acc); acc += laneW[k]; }
    }
    const place = (grp, desired, weights) => {
      const sep = grp.slice(1).map((x, i) => sepOf(grp[i], x));
      const p = isotonic(desired, sep, weights);
      if (laneCount) {
        const k = grp[0].lane, lo = laneX[k] + P.lanePad, hi = laneX[k] + laneW[k] - P.lanePad;
        const left = p[0] - slotW(grp[0]) / 2, right = p[p.length - 1] + slotW(grp[grp.length - 1]) / 2;
        let shift = 0; if (left < lo) shift = lo - left; if (right + shift > hi) shift = hi - right;
        grp.forEach((x, i) => { x.sc = p[i] + shift; });
      } else grp.forEach((x, i) => { x.sc = p[i]; });
    };
    for (const arr of layers) for (const [lane, grp] of groupsOf(arr)) {
      let cur = laneCount ? laneX[lane] + P.lanePad + slotW(grp[0]) / 2 : P.margin + slotW(grp[0]) / 2;
      const desired = grp.map((x, i) => { if (i) cur += sepOf(grp[i - 1], x); return cur; });
      place(grp, desired, grp.map(() => 1));
    }
    const weightOf = x => x.dummy ? 6 : 1;
    for (let it = 0; it < 10; it++) {
      const downSweep = it % 2 === 0;
      const order = downSweep ? [...Array(L).keys()].slice(1) : [...Array(L).keys()].slice(0, -1).reverse();
      for (const l of order) for (const [, grp] of groupsOf(layers[l])) {
        const desired = grp.map(x => {
          const nb = (downSweep ? pred : succ).get(x);
          const c = nb.length ? nb.reduce((s, y) => s + core(y), 0) / nb.length : core(x);
          return c - (x.before - x.after) / 2;
        });
        place(grp, desired, grp.map(weightOf));
      }
    }
    if (!laneCount) {
      let minLeft = Infinity; for (const arr of layers) for (const x of arr) minLeft = Math.min(minLeft, x.sc - slotW(x) / 2);
      const shift = P.margin - minLeft; for (const arr of layers) for (const x of arr) x.sc += shift;
    }
    // 6. ports: edge ends sharing a node side are spread along it, ordered by where the other end lies
    const outline = (n, side, a) => {
      const mid = n.l0 + n.ls / 2, sgn = side === 'out' ? 1 : -1;
      if (n.shape === 'circle') { const r = n.cs / 2; return mid + sgn * Math.sqrt(Math.max(0, r * r - a * a)); }
      if (n.shape === 'diamond') return mid + sgn * (n.ls / 2) * (1 - Math.min(1, Math.abs(a) / (n.cs / 2)));
      return n.l0 + (side === 'out' ? n.ls : 0);
    };
    const halfRange = n => n.shape === 'circle' ? n.cs / 2 * 0.8 : n.shape === 'diamond' ? n.cs / 2 * 0.5 : Math.max(0, n.cs / 2 - 12);
    // Decision and merge diamonds: the outermost branches leave/enter by the left and right vertex when the way is clear.
    const boxC = n => ({lo: core(n) - n.cs / 2, hi: core(n) + n.cs / 2});
    const rowClear = (n, from, to) => { const lo = Math.min(from, to) - 6, hi = Math.max(from, to) + 6; return layers[n.layer].every(m => m === n || (m.dummy ? Math.abs(core(m) - to) >= 12 : boxC(m).hi < lo || boxC(m).lo > hi)); };
    const vertexUsed = new Set(), drops = [];
    const pickSides = (n, list, end, nbOf) => {
      if (!(n.shape === 'diamond' || n.shape === 'circle') || list.length < 2) return;
      if (n.shape === 'circle' && list.length <= Math.floor(1 + 2 * halfRange(n) / 7)) return;   // small symbols only need the sides when crowded
      const items = list.map(e => ({e, x: core(nbOf(e))})).sort((p, q) => p.x - q.x), c = core(n), half = n.cs / 2;
      const tryEnd = (it, dir) => {
        if ((it.x - c) * dir < half + 14 || !rowClear(n, c + dir * half, it.x) || vertexUsed.has(n.id + '|' + dir) || drops.some(d => d.layer === n.layer && Math.abs(d.x - it.x) < 14)) return;
        vertexUsed.add(n.id + '|' + dir); drops.push({layer: n.layer, x: it.x});
        it.e[end] = it.x; it.e[end === 'pa' ? 'exitA' : 'exitB'] = dir;
      };
      tryEnd(items[0], -1); tryEnd(items[items.length - 1], 1);
    };
    for (const n of N) {
      pickSides(n, chained.filter(e => e.chain[0] === n), 'pa', e => e.chain[1]);
      pickSides(n, chained.filter(e => e.chain[e.chain.length - 1] === n), 'pb', e => e.chain[e.chain.length - 2]);
    }
    const ends = new Map();
    for (const e of chained) {
      const A = e.chain[0], B = e.chain[e.chain.length - 1];
      for (const [node, side, end] of [[A, 'out', 'pa'], [B, 'in', 'pb']]) {
        if (end === 'pa' ? e.exitA : e.exitB) continue;
        const key = node.id + '|' + side; if (!ends.has(key)) ends.set(key, {node, side, list: []});
        ends.get(key).list.push({e, end});
      }
    }
    const neighbourC = (e, end) => {
      const nb = end === 'pa' ? e.chain[1] : e.chain[e.chain.length - 2];
      if (!nb.dummy && e.chain.length === 2) { const other = end === 'pa' ? e.pb : e.pa; if (other !== undefined) return other; }
      return core(nb);
    };
    for (let pass = 0; pass < 3; pass++) for (const {node, list} of ends.values()) {
      const c = core(node), half = halfRange(node);
      const items = list.map(u => ({u, d: Math.max(c - half, Math.min(c + half, neighbourC(u.e, u.end)))})).sort((p, q) => p.d - q.d);
      const k = items.length, sep = k > 1 ? Math.min(P.portSep, 2 * half / (k - 1)) : 0;
      const p = isotonic(items.map(i => i.d), Array(Math.max(0, k - 1)).fill(sep), items.map(() => 1));
      // Bound the isotonic solution in separation-adjusted coordinates. A single
      // translation cannot fit a solution whose span exceeds the node's side.
      const low = c - half, high = c + half - Math.max(0, k - 1) * sep;
      items.forEach((it, i) => { it.u.e[it.u.end] = Math.max(low, Math.min(high, p[i] - i * sep)) + i * sep; });
    }
    // dummies within a few px of the port run straight from it (no tiny jogs); stop at the first one that is further away
    const canMove = (x, to) => {
      const arr = layers[x.layer], i = arr.indexOf(x);
      return [arr[i - 1], arr[i + 1]].every(m => !m || Math.abs(to - core(m)) >= (slotW(x) + slotW(m)) / 2 + (m.dummy ? 14 : 24));
    };
    for (const e of chained) {
      const d = e.chain.slice(1, -1);
      for (const x of d) { if (Math.abs(core(x) - e.pa) < 6 && canMove(x, e.pa)) x.sc += e.pa - core(x); else break; }
      for (const x of d.slice().reverse()) { if (Math.abs(core(x) - e.pb) < 6 && canMove(x, e.pb)) x.sc += e.pb - core(x); else break; }
    }
    // 7. layer coordinates: one horizontal track per edge piece that changes cross position within a gap
    for (const n of N) { const loops = E.filter(e => e.self && e.a === n.id).length; n.bandExtra = loops ? Math.max(0, 30 + loops * 58 - 12 - n.ls) : 0; }
    const band = layers.map(arr => Math.max(0, ...arr.filter(x => !x.dummy).map(x => x.ls + x.bandExtra)));
    const pieces = Array.from({length: Math.max(0, L - 1)}, () => []);
    for (const e of chained) for (let m = 0; m + 1 < e.chain.length; m++) {
      const xa = m === 0 ? e.pa : core(e.chain[m]), xb = m + 2 === e.chain.length ? e.pb : core(e.chain[m + 1]);
      const piece = {e, m, xa, xb, lo: Math.min(xa, xb), hi: Math.max(xa, xb), needs: Math.abs(xa - xb) > 0.5};
      pieces[e.chain[m].layer].push(piece); (e.pieces = e.pieces || []).push(piece);
    }
    const gapSize = [];
    for (let g = 0; g + 1 < L; g++) {
      const pcs = pieces[g].filter(p => p.needs);
      const preds = pcs.map(() => []);
      for (let i = 0; i < pcs.length; i++) for (let j = 0; j < pcs.length; j++) if (i !== j && Math.abs(pcs[i].xa - pcs[j].xb) < 8) preds[j].push(i);
      const track = Array(pcs.length).fill(-1), rows = [];
      let remaining = pcs.map((_, i) => i).sort((p, q) => pcs[p].lo - pcs[q].lo || pcs[p].hi - pcs[q].hi);
      while (remaining.length) {
        let idx = remaining.findIndex(i => preds[i].every(p => track[p] >= 0)); if (idx < 0) idx = 0;
        const i = remaining.splice(idx, 1)[0];
        let t = Math.max(-1, ...preds[i].map(p => track[p])) + 1;
        for (;; t++) { rows[t] = rows[t] || []; if (rows[t].every(r => pcs[i].hi + 10 < r.lo || r.hi + 10 < pcs[i].lo)) break; }
        track[i] = t; rows[t].push(pcs[i]);
      }
      pcs.forEach((p, i) => { p.track = track[i]; });
      gapSize.push(2 * P.stub + P.track * Math.max(0, rows.length - 1));
    }
    const bs = []; let cur = P.margin + (laneCount ? P.laneHead : 0);
    for (let l = 0; l < L; l++) { bs.push(cur); cur += band[l] + (gapSize[l] || 0); }
    const layerEnd = bs[L - 1] + band[L - 1];
    for (const n of N) n.l0 = bs[n.layer] + (model.align === 'start' || n.bandExtra ? 0 : (band[n.layer] - n.ls) / 2);
    // 8. route the chained edges
    for (const e of chained) {
      const A = e.chain[0], B = e.chain[e.chain.length - 1];
      const pinA = e.ga === e.from ? e.pinFrom : e.pinTo, pinB = e.gb === e.from ? e.pinFrom : e.pinTo;
      e.pinGA = !!pinA; e.pinGB = !!pinB;
      const pts = e.exitA ? [[core(A) + e.exitA * A.cs / 2, A.l0 + A.ls / 2], [e.pa, A.l0 + A.ls / 2]] : [[e.pa, outline(A, 'out', e.pa - core(A)) + (pinA ? 5 : 0)]];
      for (const p of e.pieces) if (p.needs) {
        const ty = bs[e.chain[p.m].layer] + band[e.chain[p.m].layer] + P.stub + P.track * p.track;
        pts.push([p.xa, ty], [p.xb, ty]);
      }
      if (e.exitB) pts.push([e.pb, B.l0 + B.ls / 2], [core(B) + e.exitB * B.cs / 2, B.l0 + B.ls / 2]);
      else pts.push([e.pb, outline(B, 'in', e.pb - core(B)) - (pinB ? 5 : 0)]);
      e.gpts = simplify(pts);
    }
    // 9. feedback edges that leave and re-enter by the side (loops); fall back to ordinary routing when blocked
    const sideUse = new Map(), channelUse = {1: 0, '-1': 0};
    const sideEdges = live.filter(e => e.side).sort((p, q) => Math.abs(byId.get(p.a).layer - byId.get(p.b).layer) - Math.abs(byId.get(q.a).layer - byId.get(q.b).layer));
    const clearSide = (n, s) => layers[n.layer].every(m => m === n || m.dummy || (s > 0 ? boxC(m).hi <= boxC(n).lo : boxC(m).lo >= boxC(n).hi));
    for (const e of sideEdges) {
      const D = byId.get(e.a), S = byId.get(e.b);
      const s = [1, -1].find(v => clearSide(D, v) && clearSide(S, v));
      if (!s) { failedSide.push(e.id); continue; }
      const key = id => id + '|' + s;
      for (const id of [D.id, S.id]) sideUse.set(key(id), (sideUse.get(key(id)) || 0) + 1);
      e.sideDir = s; e.sideIndex = {[D.id]: sideUse.get(key(D.id)) - 1, [S.id]: sideUse.get(key(S.id)) - 1};
    }
    if (failedSide.length) return {failedSide};
    const vertexTaken = (n, s) => chained.some(e => (e.chain[0] === n && e.exitA === s) || (e.chain[e.chain.length - 1] === n && e.exitB === s));
    const sideOff = (n, s, idx) => vertexTaken(n, s) ? (idx % 2 ? -1 : 1) * 12 * (Math.floor(idx / 2) + 1) : (idx - (sideUse.get(n.id + '|' + s) - 1) / 2) * 12;
    for (const e of sideEdges) {
      const D = byId.get(e.a), S = byId.get(e.b), s = e.sideDir;
      let extreme = s > 0 ? -Infinity : Infinity;
      for (let l = S.layer; l <= D.layer; l++) for (const x of layers[l]) extreme = s > 0 ? Math.max(extreme, x.dummy ? core(x) : boxC(x).hi) : Math.min(extreme, x.dummy ? core(x) : boxC(x).lo);
      const chan = extreme + s * (24 + 14 * channelUse[s]++);
      const edgeC = (n, off) => {
        const mid = n.l0 + n.ls / 2 + off;
        if (n.shape === 'diamond') return core(n) + s * (n.cs / 2) * (1 - Math.min(1, Math.abs(off) / (n.ls / 2)));
        if (n.shape === 'circle') return core(n) + s * Math.sqrt(Math.max(0, (n.cs / 2) ** 2 - off * off));
        return core(n) + s * n.cs / 2;
      };
      const offD = sideOff(D, s, e.sideIndex[D.id]), offS = sideOff(S, s, e.sideIndex[S.id]);
      const lD = D.l0 + D.ls / 2 + offD, lS = S.l0 + S.ls / 2 + offS;
      e.gpts = simplify([[edgeC(D, offD), lD], [chan, lD], [chan, lS], [edgeC(S, offS), lS]]);
      e.ga = D.id; e.gb = S.id; e.pinGA = false; e.pinGB = false;
    }
    // self loops (reflexive relationships) on the cross-axis side of the node
    const loopCount = new Map();
    for (const e of E) if (e.self) {
      const n = byId.get(e.a), k = loopCount.get(n.id) || 0; loopCount.set(n.id, k + 1);
      const start = n.l0 + Math.min(n.ls * 0.25, 30) + k * 58, right = core(n) + n.cs / 2;
      e.gpts = [[right, start], [right + 46, start], [right + 46, start + 46], [right, start + 46]];
      e.ga = e.gb = n.id; e.pinGA = e.pinGB = false;
    }
    // 10. map to real coordinates
    const R = (c, l) => down ? [c, l] : [l, c];
    for (const n of N) {
      const c = core(n);
      n.box = down ? {x: c - n.cs / 2, y: n.l0, w: n.cs, h: n.ls} : {x: n.l0, y: c - n.cs / 2, w: n.ls, h: n.cs};
    }
    for (const e of E) {
      let pts = e.gpts.map(([c, l]) => R(c, l));
      if (!e.self && e.ga !== e.from) pts = pts.slice().reverse();
      e.pts = pts;
    }
    let maxC = 0, maxL = layerEnd;
    for (const n of N) { maxC = Math.max(maxC, core(n) + n.cs / 2 + n.after); }
    for (const e of E) for (const [c, l] of e.gpts) { maxC = Math.max(maxC, c); maxL = Math.max(maxL, l); }
    let minC = Infinity; for (const e of E) for (const [c] of e.gpts) minC = Math.min(minC, c);
    if (laneCount) maxC = Math.max(maxC, laneX[laneN - 1] + laneW[laneN - 1]);
    const shiftC = minC < 8 ? 8 - minC : 0;           // a left-hand feedback channel can run past the margin
    if (shiftC) {
      const move = ([x, y]) => down ? [x + shiftC, y] : [x, y + shiftC];
      for (const n of N) { n.box = down ? {...n.box, x: n.box.x + shiftC} : {...n.box, y: n.box.y + shiftC}; }
      for (const e of E) e.pts = e.pts.map(move);
      for (let k = 0; k < laneX.length; k++) laneX[k] += shiftC;
    }
    const lanes = laneCount ? model.lanes.map((lane, k) => ({...lane, c0: laneX[k], c1: laneX[k] + laneW[k]})) : [];
    const total = {c: maxC + shiftC + P.margin, l: maxL + P.margin};
    // A declaration-only class view often has no inheritance links. Lay these
    // independent boxes on a compact shelf grid instead of one unreadable row.
    if (!E.length && N.length > 2 && !laneCount) {
      const columns = Math.min(3, Math.ceil(Math.sqrt(N.length)));
      const widths = Array.from({length:columns}, (_,c)=>Math.max(...N.filter((_,i)=>i%columns===c).map(n=>n.box.w)));
      let y=P.margin;
      for(let start=0;start<N.length;start+=columns) {
        let x=P.margin;
        const row=N.slice(start,start+columns);
        row.forEach((n,c)=>{n.box={...n.box,x,y};x+=widths[c]+P.nodeGap;});
        y+=Math.max(...row.map(n=>n.box.h))+P.nodeGap;
      }
      const width=widths.reduce((a,b)=>a+b,0)+(columns-1)*P.nodeGap+2*P.margin;
      return {nodes:N,edges:E,lanes,width,height:y-P.nodeGap+P.margin,down,failedSide};
    }
    return {nodes: N, edges: E, lanes, width: down ? total.c : total.l, height: down ? total.l : total.c, down, failedSide};
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Label placement (after routing): candidates beside the lines, scored against nodes, labels and lines.
  function placeLabels(lay, requests) {
    const placed = [], problems = [];
    const nodeRects = lay.nodes.map(n => ({id: n.id, ...n.box})).concat(lay.nodes.filter(n => n.extra).map(n => ({id: n.id, ...n.extra(n.box)})));
    const segsAll = lay.edges.map(e => ({id: e.id, segs: segsOf(e.pts)}));
    const order = requests.slice().sort((a, b) => (a.where === 'mid') - (b.where === 'mid'));
    for (const rq of order) {
      const e = lay.edges.find(x => x.id === rq.edge);
      const lines = wrapped(rq.text, rq.limit || 26), size = rq.size || 11, w = lw(lines, size, rq.mono), h = lines.length * 15 + 4;
      const cands = [];
      const around = (q, vertical, pen, off = 7) => {
        if (vertical) { cands.push({x: q[0] + off, y: q[1] - h / 2, anchor: 'start', pen}, {x: q[0] - off - w, y: q[1] - h / 2, anchor: 'end', pen: pen + 1}); }
        else { cands.push({x: q[0] - w / 2, y: q[1] - 5 - h, anchor: 'middle', pen}, {x: q[0] - w / 2, y: q[1] + 5, anchor: 'middle', pen: pen + 1}); }
      };
      const endCands = atStart => {
        const pts = e.pts, p = atStart ? pts[0] : pts[pts.length - 1], nb = atStart ? pts[1] : pts[pts.length - 2];
        const dx = Math.sign(nb[0] - p[0]), dy = Math.sign(nb[1] - p[1]);
        [(rq.gap || 4), (rq.gap || 4) + 12, (rq.gap || 4) + 24, (rq.gap || 4) + 36].forEach((s, i) => {
          if (dy) around([p[0], p[1] + dy * (s + h / 2)], true, i * 2, 10);
          else { const cx = p[0] + dx * (s + w / 2); cands.push({x: cx - w / 2, y: p[1] - 5 - h, anchor: 'middle', pen: i * 2}, {x: cx - w / 2, y: p[1] + 5, anchor: 'middle', pen: i * 2 + 1}); }
        });
      };
      const midCands = base => {
        segsOf(e.pts).map(s => ({s, len: Math.abs(s[0][0] - s[1][0]) + Math.abs(s[0][1] - s[1][1])})).sort((p, q) => q.len - p.len).forEach(({s, len}, rank) => {
          if (len < 18) return;
          const vertical = s[0][0] === s[1][0];
          for (const t of [0.5, 0.3, 0.7]) around([s[0][0] + (s[1][0] - s[0][0]) * t, s[0][1] + (s[1][1] - s[0][1]) * t], vertical, base + rank * 2 + Math.abs(t - 0.5) * 10);
        });
      };
      if (rq.where === 'from') { endCands(true); midCands(12); }
      else if (rq.where === 'to') { endCands(false); midCands(12); }
      else midCands(0);
      let best = null;
      for (const c of cands) {
        const rect = {x: c.x, y: c.y, w, h};
        let cost = c.pen;
        for (const r of nodeRects) if (rectsHit(rect, r, 2)) cost += 1000;
        for (const l of placed) if (rectsHit(rect, l, 1)) cost += 1000;
        for (const o of segsAll) for (const sg of o.segs) if (hitsRect(sg, rect, 1)) cost += o.id === rq.edge ? 300 : 400;
        if (!best || cost < best.cost) best = {...c, cost, rect};
      }
      if (!best) continue;
      placed.push({id: rq.key, ...best.rect, anchor: best.anchor, lines, size, rq});
      if (best.cost >= 300) problems.push('Label of ' + rq.key + ' overlaps another element');
    }
    return {placed, problems};
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Model builders: real-size nodes, layout hints and label requests for each notation.
  const vis = v => ({public: '+', private: '-', protected: '#', package: '~'}[v] || '');
  function builders(view, ctx) {
    const marked = ctx.marked;
    const tagRoom = item => marked(item) ? 12 : 0;
    const profile = PROFILES[view.notation];
    const model = {nodes: [], edges: [], lanes: [], direction: view.layout || profile.direction, align: 'center', sideFeedback: false, labels: [], notation: view.notation};
    const edgeText = e => textOf(e.label);
    if (view.notation === 'er.diagram') {
      model.align = 'start';
      for (const e of view.elements) {
        const attrs = Array.isArray(e.attributes) ? e.attributes : [];
        const title = wrapped(e.label, 26);
        const rows = attrs.map(a => ({a, marker: [a.pk && 'PK', a.fk && 'FK'].filter(Boolean).join(','), type: [textOf(a.type), a.nullable === false ? 'NOT NULL' : ''].filter(Boolean).join(' ')}));
        const head = title.length * 17 + 18 + tagRoom(e);
        const w = Math.max(172, lw(title, 13) + 32, ...rows.map(r => 48 + tw(r.a.name, 12) + 28 + tw(r.type, 11, true) + 14));
        model.nodes.push({id: e.id, item: e, kind: 'entity', shape: 'rect', w, h: head + (rows.length ? rows.length * 22 + 8 : 14), rows, title, head});
      }
      // The 'one' side of a relationship sits above its 'many' side (layout hint only; symbols follow the cardinalities).
      const parentSide = c => c === 'one' || c === 'zero_or_one';
      for (const e of view.edges) {
        const c = e.cardinality, swap = parentSide(c.to) && !parentSide(c.from);
        model.edges.push({id: e.id, item: e, from: e.from, to: e.to, a: swap ? e.to : e.from, b: swap ? e.from : e.to});
        if (edgeText(e)) model.labels.push({edge: e.id, key: e.id, text: edgeText(e), where: 'mid', limit: 22});
      }
      return model;
    }
    if (view.notation === 'uml.class' || view.notation === 'code.dependencies') {
      model.align = 'start';
      model.expandPorts = true;
      for (const e of view.elements) {
        const stereo = view.notation === 'code.dependencies' ? e.kind : e.kind === 'interface' ? '«' + 'interface' + '»' : e.kind === 'enumeration' ? '«' + 'enumeration' + '»' : (e.stereotype ? '«' + e.stereotype + '»' : '');
        const title = wrapped(e.label, 24);
        const member = (m, op) => {
          if (typeof m === 'string') return {text: m};
          if (!m || typeof m !== 'object') return {text: ''};
          const v = vis(m.visibility);
          const text = op ? v + m.name + '(' + textOf(m.params) + ')' + (m.returns ? ': ' + m.returns : '') : v + m.name + (m.type ? ': ' + m.type : '') + (m.default ? ' = ' + m.default : '');
          return {text, item: m.evidence ? m : null, name: m.name};
        };
        const literal = m => typeof m === 'string' ? {text: m} : {text: textOf(m && m.name), item: m && m.evidence ? m : null, name: m && m.name};
        const attrs = e.kind === 'enumeration' ? (e.literals || []).map(literal) : (e.attributes || []).map(m => member(m, false));
        const ops = e.kind === 'enumeration' ? [] : (e.operations || []).map(m => member(m, true));
        for(const m of [...attrs,...ops]) m.lines=wrapped(m.text,60);
        const showMembers = attrs.length || ops.length;
        const head = (stereo ? 16 : 0) + title.length * 17 + 14 + tagRoom(e);
        const rows=list=>list.reduce((n,m)=>n+m.lines.length,0);
        const attrH = showMembers && !(e.kind === 'interface' && !attrs.length) ? Math.max(rows(attrs) * 17 + 12, 20) : 0, opH = showMembers && e.kind !== 'enumeration' ? Math.max(rows(ops) * 17 + 12, 20) : 0;
        const w = Math.max(150, lw(title, 13) + 30, stereo ? tw(stereo, 11) + 30 : 0, ...[...attrs, ...ops].map(m => lw(m.lines, 12) + 26));
        model.nodes.push({id: e.id, item: e, kind: e.kind, shape: 'rect', w, h: head + attrH + opH, stereo, title, attrs, ops, head, attrH, opH});
      }
      for (const e of view.edges) {
        const upward = e.kind === 'generalization' || e.kind === 'realization';
        const m = {id: e.id, item: e, from: e.from, to: e.to, a: upward ? e.to : e.from, b: upward ? e.from : e.to};
        model.edges.push(m);
        if (edgeText(e)) model.labels.push({edge: e.id, key: e.id, text: edgeText(e), where: 'mid', limit: 22});
        const mult = e.multiplicity || {}, roles = e.roles || {};
        const shape = side => (side === 'from' ? (e.kind === 'aggregation' || e.kind === 'composition' ? 20 : e.navigable === 'from' || e.navigable === 'both' ? 10 : 0) :
          (e.kind === 'generalization' || e.kind === 'realization' ? 15 : e.kind === 'dependency' || e.navigable === 'to' || e.navigable === 'both' ? 10 : 0));
        for (const side of ['from', 'to']) {
          if (textOf(mult[side])) model.labels.push({edge: e.id, key: e.id + '#m' + side, text: mult[side], where: side, gap: 3 + shape(side), size: 11});
          if (textOf(roles[side])) model.labels.push({edge: e.id, key: e.id + '#r' + side, text: roles[side], where: side, gap: 3 + shape(side) + 14, size: 11});
        }
      }
      return model;
    }
    // activity and lineage share the activity vocabulary (lineage: source/sink are object nodes, transforms are actions)
    model.sideFeedback = true;
    const lineage = view.notation === 'lineage';
    const partitions = view.elements.filter(n => n.kind === 'partition');
    model.lanes = partitions.map(p => ({id: p.id, item: p, label: p.label}));
    const laneIndex = new Map(partitions.map((p, i) => [p.id, i]));
    const degree = new Map();
    for (const e of view.edges) { degree.set(e.from + '>', (degree.get(e.from + '>') || 0) + 1); degree.set('>' + e.to, (degree.get('>' + e.to) || 0) + 1); }
    for (const e of view.elements) {
      if (e.kind === 'partition') continue;
      const base = {id: e.id, item: e, kind: e.kind, lane: e.parent !== undefined && e.parent !== null ? laneIndex.get(e.parent) : 0, laned: e.parent !== undefined && e.parent !== null};
      let kind = e.kind;
      if (lineage) kind = e.kind === 'transform' ? 'action' : 'object';
      base.draw = kind;
      const longest = Math.max(...textOf(e.label).split(/\s+/).map(w => w.length));   // identifiers are never split mid-word below 36 characters
      const lines = wrapped(e.label, Math.max(22, Math.min(36, longest + 1)));
      if (kind === 'initial') model.nodes.push({...base, shape: 'circle', w: 20, h: 20});
      else if (kind === 'activity_final') model.nodes.push({...base, shape: 'circle', w: 28, h: 28});
      else if (kind === 'flow_final') model.nodes.push({...base, shape: 'circle', w: 24, h: 24});
      else if (kind === 'fork' || kind === 'join') model.nodes.push({...base, shape: 'rect', bar: true, w: 64, h: 6, ...(model.direction === 'right' ? {w: 6, h: 64} : {})});
      else if (kind === 'decision' || kind === 'merge') {
        const q = kind === 'decision' ? wrapped(e.label, 20) : [];
        const room = q.length ? (model.direction === 'right' ? q.length * 15 + 8 : lw(q, 11) + 10) : 0;
        model.nodes.push({...base, shape: 'diamond', w: 52, h: 36, ask: q, padR: model.direction === 'right' ? 0 : room, padB: model.direction === 'right' ? room : 0,
          extra: q.length ? (b => model.direction === 'right' ? {x: b.x + b.w / 2 - lw(q, 11) / 2, y: b.y + b.h + 3, w: lw(q, 11), h: q.length * 15 + 4} : {x: b.x + b.w + 4, y: b.y + b.h / 2 - (q.length * 15 + 4) - 4, w: lw(q, 11), h: q.length * 15 + 4}) : null});
      } else if (kind === 'object') {
        const stereo = lineage ? '«' + e.kind + '»' : '';
        const h = lines.length * 17 + 22 + (stereo ? 14 : 0) + tagRoom(e);
        model.nodes.push({...base, shape: 'rect', w: Math.max(116, lw(lines, 12) + 28, stereo ? tw(stereo, 10) + 20 : 0), h, lines, stereo});
      } else model.nodes.push({...base, shape: 'rect', w: Math.max(116, lw(lines, 12) + 30), h: Math.max(44, lines.length * 17 + 24 + tagRoom(e)), lines});
    }
    for (const e of view.edges) {
      const from = view.elements.find(n => n.id === e.from), to = view.elements.find(n => n.id === e.to);
      const isAction = n => lineage ? n.kind === 'transform' : n.kind === 'action';
      const pin = (e.kind === 'object_flow' || e.kind === 'flows_to') && isAction(from) && isAction(to);
      const m = {id: e.id, item: e, from: e.from, to: e.to, a: e.from, b: e.to, pinFrom: pin, pinTo: pin};
      model.edges.push(m);
      const text = textOf(e.guard).trim() ? '[' + e.guard.replace(/^\[|\]$/g, '') + ']' : edgeText(e);
      if (text) model.labels.push({edge: e.id, key: e.id, text, where: from.kind === 'decision' ? 'from' : 'mid', limit: 22, gap: 3});
    }
    return model;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // End decorations. p: point on the node outline; d: unit vector leaving the node along the edge; n: its normal.
  function endShape(g, kind, p, d, color, haloLayer) {
    const n = [-d[1], d[0]], at = (s, t = 0) => [p[0] + d[0] * s + n[0] * t, p[1] + d[1] * s + n[1] * t];
    const pt = q => q[0].toFixed(1) + ' ' + q[1].toFixed(1);
    const line = (a, b, w = 1.4) => g.append(el('path', {d: 'M' + pt(a) + ' L' + pt(b), fill: 'none', stroke: color, 'stroke-width': w}));
    const circle = s => { const c = at(s); g.append(el('circle', {cx: c[0], cy: c[1], r: 4.5, fill: 'white', stroke: color, 'stroke-width': 1.3})); };
    const foot = () => { line(at(13), at(0, 6.5)); line(at(13), at(0, -6.5)); };
    switch (kind) {
      case 'open': g.append(el('path', {d: 'M' + pt(at(10, 5.5)) + ' L' + pt(at(0)) + ' L' + pt(at(10, -5.5)), fill: 'none', stroke: color, 'stroke-width': 1.4, 'stroke-linejoin': 'miter'})); break;
      case 'triangle': g.append(el('path', {d: 'M' + pt(at(0)) + ' L' + pt(at(15, 7.5)) + ' L' + pt(at(15, -7.5)) + ' Z', fill: 'white', stroke: color, 'stroke-width': 1.4, 'stroke-linejoin': 'miter'})); break;
      case 'diamond-hollow': case 'diamond-filled': g.append(el('path', {d: 'M' + pt(at(0)) + ' L' + pt(at(10, 6)) + ' L' + pt(at(20)) + ' L' + pt(at(10, -6)) + ' Z', fill: kind === 'diamond-filled' ? color : 'white', stroke: color, 'stroke-width': 1.4, 'stroke-linejoin': 'miter'})); break;
      case 'one': line(at(8, 6), at(8, -6)); line(at(14, 6), at(14, -6)); break;
      case 'zero_or_one': line(at(8, 6), at(8, -6)); circle(17); break;
      case 'many': foot(); break;
      case 'one_or_many': foot(); line(at(18, 6), at(18, -6)); break;
      case 'zero_or_many': foot(); circle(20); break;
      default: break;
    }
  }
  const CUT = {triangle: 15, 'diamond-hollow': 20, 'diamond-filled': 20};

  // ---------------------------------------------------------------------------------------------------------------
  function render(view, options = {}) {
    validate(view);
    const facts = new Map((options.facts || []).map(f => [f.id, f]));
    const selected = new Map((view.highlight || []).map(h => [h.ref, h]));
    const everything = [...view.elements, ...view.edges];
    const allInferred = everything.length > 0 && everything.every(i => i.inferred);
    const marked = item => !!item.inferred && !allInferred;
    const profile = PROFILES[view.notation];
    let inferredNote = '';
    if (allInferred) inferredNote = 'All ' + profile.noun + ' in this view are inferred from the cited code (confidence: ' + [...new Set(everything.map(i => i.confidence))].join('/') +
      '). They are interpretations, not recorded behaviour; the reasons are under Scope and open questions.';
    const ctx = {marked};
    const model = builders(view, ctx);
    const base = ['er.diagram','uml.class','code.dependencies'].includes(view.notation)
      ? {stub: 36, track: 12, nodeGap: 56, nodeDummyGap: 30, dummyGap: 18, portSep: 22, margin: 32, laneMin: 0, lanePad: 0, laneHead: 0}
      : {stub: 28, track: 12, nodeGap: 46, nodeDummyGap: 26, dummyGap: 18, portSep: 18, margin: 32, laneMin: 200, lanePad: 28, laneHead: model.direction === 'right' ? 130 : 38};
    let chosen = null;
    const attempts = ['uml.class','code.dependencies'].includes(view.notation) ? 12 : 4;
    for (let attempt = 0; attempt < attempts; attempt++) {  // wider ports and gaps until every label has clear space
      const P = {...base, stub: base.stub + attempt * 12, nodeGap: base.nodeGap + attempt * 18, portSep: base.portSep + attempt * 14};
      const noSide = new Set();
      let lay = compute(model, P, noSide);
      for (let tries = 0; lay.failedSide.length && tries < 6; tries++) { lay.failedSide.forEach(id => noSide.add(id)); lay = compute(model, P, noSide); }
      const labels = placeLabels(lay, model.labels);
      chosen = {lay, labels};
      if (!labels.problems.length) break;
    }
    const {lay, labels} = chosen;
    return draw(view, model, lay, labels, {facts, selected, marked, inferredNote, options, profile});
  }

  function draw(view, model, lay, labels, k) {
    const {facts, selected, marked, inferredNote, options} = k;
    const svg = el('svg', {xmlns: NS, role: 'group', 'aria-label': textOf(view.question), class: 'view-svg'});
    svg.append(el('title', {}, view.question));
    svg.append(el('desc', {}, 'Schematic ' + view.notation + '. Focus or select an item to inspect its evidence. Blue items marked inferred are interpretations.'));
    const laneLayer = el('g'), haloLayer = el('g', {'pointer-events': 'none'}), edgesLayer = el('g'), nodeLayer = el('g'), topLayer = el('g');
    svg.append(laneLayer, haloLayer, edgesLayer, nodeLayer, topLayer);
    const colorOf = item => selected.has(item.id) ? AMBER : marked(item) ? BLUE : INK;
    function itemGroup(item, parent, extraTitle) {
      const spoken = item.label || item.id;
      const g = el('g', {'data-view-item': item.id, tabindex: 0, role: 'button', 'aria-label': spoken + (item.inferred ? ' (inferred)' : '') + '. Inspect evidence.', class: 'view-item'});
      const h = selected.get(item.id);
      const title = evidenceText(item, facts) + (extraTitle ? '\n\n' + extraTitle : '') + (h ? '\n\nHighlighted: ' + h.reason : '');
      g.append(el('title', {}, title));
      const show = () => options.onInspect && options.onInspect(item, title, h);
      g.addEventListener('mouseenter', show); g.addEventListener('focus', show);
      g.addEventListener('click', event => { if (event && event.stopPropagation) event.stopPropagation(); show(); options.onSelect && options.onSelect(item); });
      g.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); show(); options.onSelect && options.onSelect(item); } });
      parent.append(g); return g;
    }
    const tag = (g, x, y, anchor) => g.append(el('text', {x, y, 'text-anchor': anchor, fill: BLUE, 'font-size': 10, 'font-style': 'italic', 'font-family': SANS, 'pointer-events': 'none'}, 'inferred'));
    const diagnostics = [], boxes = [], labelOut = [], routes = [];
    // swimlanes
    for (const lane of lay.lanes) {
      const g = itemGroup(lane.item, laneLayer), c = colorOf(lane.item);
      if (lay.down) {
        g.append(el('rect', {x: lane.c0, y: 8, width: lane.c1 - lane.c0, height: lay.height - 16, fill: 'none', stroke: c, 'stroke-width': 1}));
        g.append(el('rect', {x: lane.c0, y: 8, width: lane.c1 - lane.c0, height: 30, fill: TINT, stroke: c, 'stroke-width': 1}));
        put(g, wrapped(lane.label, 30).slice(0, 1), (lane.c0 + lane.c1) / 2, 28, {size: 12, bold: true, color: c});
      } else {
        g.append(el('rect', {x: 8, y: lane.c0, width: lay.width - 16, height: lane.c1 - lane.c0, fill: 'none', stroke: c, 'stroke-width': 1}));
        g.append(el('rect', {x: 8, y: lane.c0, width: 118, height: lane.c1 - lane.c0, fill: TINT, stroke: c, 'stroke-width': 1}));
        put(g, wrapped(lane.label, 14), 67, (lane.c0 + lane.c1) / 2 - 4, {size: 12, bold: true, color: c});
      }
      if (marked(lane.item)) tag(g, lay.down ? lane.c1 - 8 : 118, lay.down ? 34 : lane.c1 - 8, 'end');
    }
    // edges
    const edgeById = new Map(lay.edges.map(e => [e.id, e])), edgeGroups = new Map();
    for (const e of lay.edges) {
      const item = e.item, c = colorOf(item);
      const pts = e.pts.map(p => p.slice());
      const ends = {from: null, to: null};
      const kind = item.kind;
      if (view.notation === 'er.diagram') ends.from = item.cardinality.from, ends.to = item.cardinality.to;
      else if (kind === 'aggregation') ends.from = 'diamond-hollow';
      else if (kind === 'composition') ends.from = 'diamond-filled';
      else if (kind === 'generalization' || kind === 'realization') ends.to = 'triangle';
      else if (kind === 'dependency') ends.to = 'open';
      else if (kind === 'association') { if (item.navigable === 'to' || item.navigable === 'both') ends.to = 'open'; if (item.navigable === 'from' || item.navigable === 'both') ends.from = 'open'; }
      else if (['uml.activity','lineage','code.dependencies'].includes(view.notation)) ends.to = 'open';
      const dir = (p, q) => { const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy) || 1; return [dx / len, dy / len]; };
      const shapes = [];
      const drawn = pts.map(p => p.slice());
      if (ends.from) { const d = dir(pts[0], pts[1]), cut = CUT[ends.from] || 0; shapes.push([ends.from, pts[0].slice(), d]); drawn[0] = [pts[0][0] + d[0] * cut, pts[0][1] + d[1] * cut]; }
      if (ends.to) { const n = pts.length, d = dir(pts[n - 1], pts[n - 2]), cut = CUT[ends.to] || 0; shapes.push([ends.to, pts[n - 1].slice(), d]); drawn[n - 1] = [pts[n - 1][0] + d[0] * cut, pts[n - 1][1] + d[1] * cut]; }
      const dpath = 'M' + drawn.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L');
      let extraTitle = '';
      if (view.notation === 'er.diagram' && item.fk_column) {
        const owner = view.elements.find(x => x.id === item.fk_column.entity), attr = owner && (owner.attributes || []).find(a => a.name === item.fk_column.attribute);
        extraTitle = 'Foreign key: ' + (owner ? owner.label : item.fk_column.entity) + '.' + item.fk_column.attribute + (item.identifying === true ? ' (identifying)' : item.identifying === false ? ' (non-identifying)' : '') +
          (attr && attr.evidence ? '\n' + evidenceText({evidence: attr.evidence}, facts) : '');
      }
      const g = itemGroup(item, edgesLayer, extraTitle);
      edgeGroups.set(item.id, g);
      if (selected.has(item.id)) haloLayer.append(el('path', {d: dpath, fill: 'none', stroke: AMBER, 'stroke-width': 8, 'stroke-opacity': .13}));
      const dashed = kind === 'realization' || kind === 'dependency' || (view.notation === 'er.diagram' && item.identifying === false);
      g.append(el('path', {d: dpath, fill: 'none', stroke: c, 'stroke-width': 1.4, 'stroke-dasharray': dashed ? '6 4' : undefined, 'data-edge': item.id}));
      for (const [shape, p, d] of shapes) endShape(g, shape, p, d, c);
      // pins for object flows between two actions
      for (const [on, gp, atStart] of [[e.pinGA, e.gpts[0], true], [e.pinGB, e.gpts[e.gpts.length - 1], false]]) if (on) {
        const center = lay.down ? [gp[0], gp[1] + (atStart ? -5 : 5)] : [gp[1] + (atStart ? -5 : 5), gp[0]];
        topLayer.append(el('rect', {x: center[0] - 5, y: center[1] - 5, width: 10, height: 10, fill: 'white', stroke: c, 'stroke-width': 1.3, 'pointer-events': 'none', 'data-pin': item.id}));
      }
      routes.push({id: item.id, points: e.pts});
    }
    // labels
    for (const l of labels.placed) {
      const e = edgeById.get(l.rq.edge), g = edgeGroups.get(e.id) || edgesLayer;
      const tx = l.anchor === 'middle' ? l.x + l.w / 2 : l.anchor === 'start' ? l.x : l.x + l.w;
      put(g, l.lines, tx, l.y + l.size + 1, {anchor: l.anchor, size: l.size, color: colorOf(e.item), halo: true, key: l.rq.key, lh: 15, italic: l.rq.italic});
      labelOut.push({id: l.id, x: l.x, y: l.y, width: l.w, height: l.h});
    }
    // nodes
    const nodeRects = [];
    for (const n of lay.nodes) {
      const b = n.box, item = n.item, c = colorOf(item), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      const g = itemGroup(item, nodeLayer);
      if (selected.has(item.id)) haloLayer.append(el('rect', {x: b.x - 8, y: b.y - 8, width: b.w + 16, height: b.h + 16, rx: 8, fill: 'none', stroke: AMBER, 'stroke-width': 3, 'stroke-opacity': .45}));
      drawNode(g, n, b, c, cx, cy, view, marked, tag, nodeLayer, itemGroup, lay.down);
      boxes.push({id: item.id, x: b.x, y: b.y, width: b.w, height: b.h});
      nodeRects.push({id: item.id, ...b});
      if (n.extra) nodeRects.push({id: item.id + '#note', ...n.extra(b)});
    }
    // pins sit on top of the nodes
    // ---- geometry checks ----
    const rectsOnly = lay.nodes.map(n => ({id: n.id, ...n.box}));
    for (let i = 0; i < rectsOnly.length; i++) for (let j = i + 1; j < rectsOnly.length; j++)
      if (rectsHit(rectsOnly[i], rectsOnly[j], 0)) diagnostics.push('Overlapping nodes: ' + rectsOnly[i].id + ', ' + rectsOnly[j].id);
    for (const e of lay.edges) for (const r of rectsOnly) {
      if (r.id === e.from || r.id === e.to) continue;
      if (segsOf(e.pts).some(s => hitsRect(s, r, -1))) diagnostics.push('Edge ' + e.id + ' crosses node ' + r.id);
    }
    for (let i = 0; i < routes.length; i++) for (let j = i + 1; j < routes.length; j++)
      if (sharedRun(routes[i].points, routes[j].points, 6) > 2) diagnostics.push('Edges share a corridor: ' + routes[i].id + ', ' + routes[j].id);
    diagnostics.push(...labels.problems);
    for (const l of labelOut) for (const r of nodeRects) if (rectsHit({x: l.x, y: l.y, w: l.width, h: l.height}, r, 0)) diagnostics.push('Label ' + l.id + ' overlaps node ' + r.id);
    for (let i = 0; i < labelOut.length; i++) for (let j = i + 1; j < labelOut.length; j++) {
      const a = labelOut[i], b = labelOut[j];
      if (rectsHit({x: a.x, y: a.y, w: a.width, h: a.height}, {x: b.x, y: b.y, w: b.width, h: b.height}, 0)) diagnostics.push('Labels ' + a.id + ' and ' + b.id + ' overlap');
    }
    let width = lay.width, height = lay.height;
    for (const l of labelOut) { width = Math.max(width, Math.ceil(l.x + l.width + 24)); height = Math.max(height, Math.ceil(l.y + l.height + 24)); }
    width = Math.max(width, 320); height = Math.max(height, 160);
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`); svg.setAttribute('width', width); svg.setAttribute('height', height);
    // In the browser, re-check the estimated label boxes against real glyph extents (getBBox).
    const verify = () => {
      const found = [], measured = [];
      for (const t of svg.querySelectorAll ? svg.querySelectorAll('text[data-label]') : []) {
        if (!t.getBBox) continue;
        const b = t.getBBox(); measured.push({id: t.getAttribute('data-label'), x: b.x, y: b.y, w: b.width, h: b.height});
      }
      for (const m of measured) {
        const own = lay.edges.find(e => m.id === e.id || m.id.startsWith(e.id + '#'));
        for (const r of nodeRects) if (rectsHit(m, r, -1)) found.push('Label of ' + m.id + ' overlaps node ' + r.id + ' (measured)');
        for (const o of measured) if (o.id < m.id && rectsHit(m, o, -1)) found.push('Labels of ' + o.id + ' and ' + m.id + ' overlap (measured)');
        for (const e of lay.edges) if (e !== own && segsOf(e.pts).some(s => hitsRect(s, m, -1))) found.push('Label of ' + m.id + ' touches the line of ' + e.id + ' (measured)');
      }
      // text inside nodes must fit its box (decision questions sit beside the diamond by design)
      for (const n of lay.nodes) {
        if (n.shape === 'diamond' || n.shape === 'circle') continue;
        const g = svg.querySelectorAll ? [...svg.querySelectorAll('[data-view-item]')].find(x => x.getAttribute('data-view-item') === n.id) : null;
        for (const t of g ? g.querySelectorAll('text') : []) {
          if (!t.getBBox || t.getAttribute('font-style') === 'italic' && t.textContent === 'inferred') continue;
          const b = t.getBBox();
          if (b.x < n.box.x - 0.5 || b.x + b.width > n.box.x + n.box.w + 0.5) found.push('Text of ' + n.id + ' is wider than its box (measured)');
        }
      }
      return found;
    };
    return {svg, diagnostics: [...new Set(diagnostics)], boxes, width, height, labels: labelOut, routes, inferredNote, verify, lanes: lay.lanes.map(l => ({id: l.id, c0: l.c0, c1: l.c1}))};
  }

  function drawNode(g, n, b, c, cx, cy, view, marked, tag, nodeLayer, itemGroup, down) {
    const item = n.item, kind = n.draw || n.kind, mk = marked(item);
    const white = {fill: 'white', stroke: c, 'stroke-width': 1.4};
    if (view.notation === 'er.diagram') {
      g.append(el('rect', {x: b.x, y: b.y, width: b.w, height: b.h, ...white}));
      g.append(el('rect', {x: b.x, y: b.y, width: b.w, height: n.head, fill: TINT, stroke: c, 'stroke-width': 1.4}));
      put(g, n.title, cx, b.y + 21, {size: 13, bold: true, color: c});
      if (mk) tag(g, b.x + b.w - 8, b.y + n.head - 6, 'end');
      n.rows.forEach((r, i) => {
        const y = b.y + n.head + 6 + i * 22, row = {id: item.id + '::' + r.a.name, label: item.label + '.' + r.a.name, evidence: r.a.evidence || item.evidence, inferred: r.a.inferred, reason: r.a.reason, confidence: r.a.confidence};
        const rg = itemGroup(row, nodeLayer);
        rg.append(el('rect', {x: b.x + 1, y: y - 1, width: b.w - 2, height: 22, fill: 'white', 'fill-opacity': 0.001}));
        if (r.marker) put(rg, [r.marker], b.x + 10, y + 14, {anchor: 'start', size: 10, bold: true, color: GRAY, plain: true});
        put(rg, [r.a.name], b.x + 46, y + 14, {anchor: 'start', size: 12, bold: !!r.a.pk, color: c, plain: true});
        if (r.type) put(rg, [r.type], b.x + b.w - 10, y + 14, {anchor: 'end', size: 11, mono: true, color: GRAY, plain: true});
      });
      return;
    }
    if (view.notation === 'uml.class' || view.notation === 'code.dependencies') {
      g.append(el('rect', {x: b.x, y: b.y, width: b.w, height: b.h, ...white}));
      let y = b.y + 6;
      if (n.stereo) { put(g, [n.stereo], cx, y + 11, {size: 11, color: GRAY}); y += 16; }
      put(g, n.title, cx, y + 14, {size: 13, bold: true, italic: !!item.abstract, color: c});
      if (mk) tag(g, b.x + b.w - 8, b.y + n.head - 5, 'end');
      const members = (list, top, height) => {
        g.append(el('line', {x1: b.x, x2: b.x + b.w, y1: top, y2: top, stroke: c, 'stroke-width': 1.2}));
        let offset=0;
        list.forEach((m, i) => {
          const text = m.text; const target = m.item ? itemGroup({id: item.id + '::' + (m.name || i), label: item.label + '.' + (m.name || text), evidence: m.item.evidence, inferred: m.item.inferred, reason: m.item.reason, confidence: m.item.confidence}, nodeLayer) : g;
          const rowHeight=m.lines.length*17;
          if (m.item) target.append(el('rect', {x: b.x + 1, y: top + 4 + offset, width: b.w - 2, height: rowHeight, fill: 'white', 'fill-opacity': 0.001}));
          put(target, m.lines, b.x + 12, top + 17 + offset, {anchor: 'start', size: 12, color: c, plain: !!m.item,lh:17});
          offset+=rowHeight;
        });
      };
      if (n.attrH) members(n.attrs, b.y + n.head, n.attrH);
      if (n.opH) members(n.ops, b.y + n.head + n.attrH, n.opH);
      return;
    }
    // activity / lineage
    if (kind === 'initial') g.append(el('circle', {cx, cy, r: 10, fill: c, stroke: c, 'stroke-width': 1.2}));
    else if (kind === 'activity_final') g.append(el('circle', {cx, cy, r: 13, fill: 'white', stroke: c, 'stroke-width': 1.6}), el('circle', {cx, cy, r: 8, fill: c}));
    else if (kind === 'flow_final') g.append(el('circle', {cx, cy, r: 11, fill: 'white', stroke: c, 'stroke-width': 1.6}), el('path', {d: `M${cx - 7} ${cy - 7} L${cx + 7} ${cy + 7} M${cx + 7} ${cy - 7} L${cx - 7} ${cy + 7}`, stroke: c, 'stroke-width': 1.6, fill: 'none'}));
    else if (kind === 'fork' || kind === 'join') g.append(el('rect', {x: b.x, y: b.y, width: b.w, height: b.h, fill: c, stroke: c, rx: 1}));
    else if (kind === 'decision' || kind === 'merge') {
      g.append(el('path', {d: `M${cx} ${b.y} L${b.x + b.w} ${cy} L${cx} ${b.y + b.h} L${b.x} ${cy} Z`, ...white}));
      if (n.ask && n.ask.length) {
        if (!down) put(g, n.ask, cx, b.y + b.h + 16, {size: 11, color: c});
        else put(g, n.ask, b.x + b.w + 4, n.extra(b).y + 12, {anchor: 'start', size: 11, color: c, lh: 15});
      }
    } else if (kind === 'object') {
      g.append(el('rect', {x: b.x, y: b.y, width: b.w, height: b.h, ...white}));
      let y = b.y + 6;
      if (n.stereo) { put(g, [n.stereo], cx, y + 10, {size: 10, color: GRAY}); y += 14; }
      put(g, n.lines, cx, y + 15, {size: 12, color: c, lh: 17});
      if (mk) tag(g, b.x + b.w - 8, b.y + b.h - 6, 'end');
    } else {
      g.append(el('rect', {x: b.x, y: b.y, width: b.w, height: b.h, rx: 14, ...white}));
      put(g, n.lines, cx, cy - (n.lines.length - 1) * 8.5 + 4 - (mk ? 4 : 0), {size: 12, color: c, lh: 17});
      if (mk) tag(g, b.x + b.w - 12, b.y + b.h - 6, 'end');
    }
  }

  scope.ItineraryDiagrams = {render, validate, notations: Object.keys(PROFILES)};
})(typeof window !== 'undefined' ? window : globalThis);
