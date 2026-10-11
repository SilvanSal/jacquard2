/* The code map's layout (graph.js buildStructure) without a browser: deterministic, bounded, nothing overlapping,
 * and the window rule — the stretch moves things sideways only, heights and sizes stay. Run: node test_structure_map.cjs */
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');

function load() {
  // text is measured at ~0.56 em per character (the layout only needs a stable, plausible width)
  const ctx2d = { font: '10px x', measureText(t) { const px = parseFloat((/(\d+(?:\.\d+)?)px/.exec(this.font) || [0, 10])[1]); return { width: String(t).length * px * 0.56 }; } };
  const window = {};
  const context = vm.createContext({
    window, location: { search: '' }, localStorage: { getItem: () => null, setItem() {} },
    document: { createElement: () => ({ getContext: () => ctx2d }), body: {} },
    getComputedStyle: () => ({ getPropertyValue: () => 'Inter' }),
    matchMedia: () => ({ matches: false }),
  });
  window.matchMedia = context.matchMedia;
  vm.runInContext(fs.readFileSync(require.resolve('./helix.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('./graph.js'), 'utf8'), context);
  return window.ItineraryGraph;
}
const GX = load();
const HG = require('./helix.js');
function pipelineData(file = './demo/state.json') {
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  return {
    CAT: JSON.parse(fs.readFileSync('./stages.json', 'utf8')), feature: state.project.feature,
    files: new Map([...Object.values(state.stages).flatMap((s) => s.files || []), ...(state.other_files || [])].map((f) => [f.path, f])),
    folders: new Set(state.folders || []), slices: state.slices || [], changes: state.changes || [],
    status: (id) => state.stages[id]?.status || 'later', stageFiles: (id) => state.stages[id]?.files || [],
    decisions: (id) => state.stages[id]?.decisions || [],
  };
}

test('the organic pipeline is a closed clockwise oval with an attached piece ring and a return arrow', () => {
  const d = pipelineData(), K = HG.track();
  assert.ok(Math.hypot(K.at(0).x - K.at(K.L).x, K.at(0).y - K.at(K.L).y) < 1e-6);
  const G = GX.pipelineLayout(d, 'organic', null, null, 1);
  assert.equal(G.stages.length, d.CAT.stages.length);
  assert.equal(snap(G), snap(GX.pipelineLayout(d, 'organic', null, null, 1)));
  const piece = G.edges.find((e) => e.id.startsWith('e:loop:'));
  assert.match(piece.d, / Z$/); assert.match(piece.label, /1 of 3 done/);
  assert.ok(G.edges.find((e) => e.id === 'e:piece-attach').d);
  const again = G.edges.find((e) => e.id === 'e:iter-label');
  assert.ok(again.d && again.arrow); assert.equal(again.b, G.stages[0].id);
  // Clockwise orientation in screen coordinates (positive signed area).
  const P = K.samples(20);
  assert.ok(P.slice(1).reduce((a, p, i) => a + P[i].x * p.y - p.x * P[i].y, 0) > 0);
});

test('oval and helix keep node heights and sizes when only the window width changes', () => {
  const d = pipelineData();
  for (const dim of ['oval', 'helix']) {
    const make = (sx) => GX.pipelineLayout(d, 'organic', null, null, sx, dim === 'helix' ? HG.scene(d, sx) : null);
    const A = make(1), B = make(2);
    A.stages.forEach((n, i) => { assert.equal(n.y, B.stages[i].y); assert.equal(n.R, B.stages[i].R); });
    assert.ok(B.bounds.w > A.bounds.w);
  }
});

test('passes are ordered from real change records, with drafts excluded and retries deduplicated', () => {
  const data = { changes: [
    { record: { id: 'b', created: '2026-10-11', status: 'running', title: 'Second' } },
    { record: { id: 'draft', status: 'draft' } },
    { record: { id: 'a', created: '2026-10-10', status: 'done', title: 'First' } },
    { record: { id: 'b', created: '2026-10-11', status: 'stopped', title: 'Second' } },
    { error: 'unreadable', record: { id: 'bad', status: 'running' } },
  ] };
  assert.deepEqual(HG.passes(data).map((p) => p.id), ['first-build', 'a', 'b']);
  const S = HG.scene({ ...data, slices: [{ id: 'S01', done: true }, { id: 'S02' }] });
  assert.equal(S.current, 2); assert.equal(S.turns.length, 4); assert.equal(S.turns[3].status, 'future');
  assert.ok(!('coils' in S), 'piece counts are shown by the build loop, without decorative paths');
  assert.equal(JSON.stringify(S), JSON.stringify(HG.scene({ ...data, slices: [{ id: 'S01', done: true }, { id: 'S02' }] })));
});

test('the projection keeps time rising, rotation changes depth and x, and all angles stay finite', () => {
  for (const angle of [0, 0.5, 1.5, 3, 5]) {
    let y = Infinity;
    for (let i = 0; i <= 100; i++) {
      const p = HG.project(i / 100, 2, 0.5, angle);
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
      assert.ok(p.y < y); y = p.y;
      assert.ok(p.scale > .9 && p.scale < 1.1);
    }
  }
  assert.notEqual(HG.project(.4, 0, 1, 0).x, HG.project(.4, 0, 1, 1).x);
  assert.equal(HG.project(1, 0).y, HG.project(0, 1).y);
});

test('free elevation moves the track, planes and far-side grid together, including over the poles', () => {
  const d = pipelineData(), a = HG.scene(d), b = HG.scene(d, 1, HG.DEFAULT_ANGLE, .6);
  assert.notEqual(a.K.at(600).y, b.K.at(600).y);
  assert.notEqual(a.turns[0].plane, b.turns[0].plane);
  assert.notEqual(a.grid.rings[0].d, b.grid.rings[0].d);
  assert.equal(a.K.at(600).x, b.K.at(600).x);
  for (const tilt of [-10, -.65, 0, .6, Math.PI / 2, 2.5, 10]) {
    const s = HG.scene(d, 1, 1.2, tilt), wide = HG.scene(d, 2, 1.2, tilt);
    assert.ok(s.tilt >= -Math.PI && s.tilt <= Math.PI);
    assert.equal(s.K.at(900).y, wide.K.at(900).y);
    s.grid.rings.forEach((ring, i) => {
      ring.points.forEach((p, j) => {
        assert.equal(p.y, wide.grid.rings[i].points[j].y);
        assert.ok(p.facing <= 1e-10, 'all ring samples face away from the camera');
      });
    });
    s.grid.meridians.forEach((line) => assert.ok(line.depth <= 1e-10, 'no front-facing meridians'));
    for (const turn of s.turns) for (const p of turn.points) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
    assert.ok(Math.abs(s.turns[0].points.at(-1).y - s.turns[1].points[0].y) < 1e-9);
  }
});

test('3D cell: the files sit on a sphere that turns with the camera; names clear of each other and of the body', () => {
  const widths = [64, 120, 38, 150, 90, 72, 180, 55, 110, 140, 47, 96, 130, 60];
  for (const m of [1, 4, 9, 14]) for (const angle of [HG.DEFAULT_ANGLE, 0.5, 1.7, 3.1, 4.4]) for (const tilt of [-0.65, HG.DEFAULT_TILT, 0.75]) {
    const items = widths.slice(0, m).map((w) => ({ w })), o = { radius: 160, body: 60, angle, tilt };
    const P = HG.cellOrbit(items, o);
    assert.equal(JSON.stringify(P), JSON.stringify(HG.cellOrbit(items, o)), 'deterministic');
    assert.deepEqual(P.map((p) => [p.x, p.y].map((v) => Math.round(v * 1e6))), HG.cellOrbit(items, { ...o, angle: angle + 2 * Math.PI }).map((p) => [p.x, p.y].map((v) => Math.round(v * 1e6))), 'a full turn is the same');
    P.forEach((p, i) => {
      assert.ok(Math.hypot(p.x, p.y) >= o.body + 10 - 1e-6, 'dots clear of the body');
      const b = p.box, near = Math.hypot(Math.max(b.x0, 0, -b.x1), Math.max(b.y0, 0, -b.y1));
      assert.ok(near >= o.body + 6 - 1e-6, `name ${i} clear of the body (${m}, ${angle}, ${tilt})`);
      P.slice(i + 1).forEach((q, j) => assert.ok(!overlap(b, q.box), `names ${i} and ${i + j + 1} (${m}, ${angle}, ${tilt})`));
      P.forEach((q) => { if (p.depth > q.depth) assert.ok(p.opacity >= q.opacity && p.scale >= q.scale && p.z >= q.z, 'nearer: stronger, larger, on top'); });
    });
    // before the screen clearances, a point of the sphere: x² + y² + depth² = 1 (orthographic, same camera as the helix)
    for (let i = 0; i < m; i++) { const q = HG.orbitPoint(i, m, angle - HG.DEFAULT_ANGLE, HG.clampTilt(tilt)); assert.ok(Math.abs(q.x * q.x + q.y * q.y + q.depth * q.depth - 1) < 1e-9); }
  }
  // turning the camera turns them
  const items = widths.slice(0, 6).map((w) => ({ w }));
  const a = HG.cellOrbit(items, { radius: 160, body: 60, angle: 0, tilt: HG.DEFAULT_TILT }), b = HG.cellOrbit(items, { radius: 160, body: 60, angle: 0.8, tilt: HG.DEFAULT_TILT });
  assert.ok(a.some((p, i) => Math.abs(p.x - b[i].x) > 5));
  const c = HG.cellOrbit(items, { radius: 160, body: 60, angle: 0, tilt: 0.6 });
  assert.ok(a.some((p, i) => Math.abs(p.y - c[i].y) > 5));
});

test('orbiting a file keeps its label clear of the stationary detail card', () => {
  const card = { x0: 230, x1: 620, y0: -210, y1: 250 };
  const items = [{ w: 190 }, { w: 180 }];
  for (const angle of [0, 0.8, 1.6, 3.2, 4.8]) {
    const options = { radius: 160, body: 90, angle, tilt: 0.3 };
    const original = HG.cellOrbit(items, options);
    const placed = HG.cellOrbit(items, { ...options, obstacles: [card] });
    placed.forEach((p, i) => {
      assert.ok(!overlap(p.box, card), 'label stays outside the card');
      assert.deepEqual([p.x, p.y], [original[i].x, original[i].y], 'label placement does not move the grabbed file');
    });
  }
});

test('the far-side cylinder is dense enough for orientation and stays bounded with long history', () => {
  const d = pipelineData(), a = HG.scene(d), b = HG.scene(d, 1, HG.DEFAULT_ANGLE + .8);
  assert.notEqual(a.grid.meridians[0].points[0].x, b.grid.meridians[0].points[0].x);
  assert.notEqual(a.grid.meridians[0].depth, b.grid.meridians[0].depth);
  assert.equal(a.grid.rings.length, 17, 'eight rings per displayed turn');
  assert.equal(a.grid.meridians.length, 24, 'half of 48 meridians face away');
  a.grid.meridians.forEach((line) => assert.equal(line.points[0].x, line.points[1].x));
  const many = HG.scene({ changes: Array.from({ length: 100 }, (_, i) => ({ id: `c${i}`, status: 'done' })) });
  assert.ok(many.grid.rings.length <= 257, 'long history keeps scenery bounded');
  assert.equal(many.grid.rings.at(-1).time, many.turns.length, 'the last ring still closes the cylinder');
});

test('halos move by transform and opacity only, continuing from the shared clock (no SMIL)', () => {
  const now = GX.stateIcon({ id: 'n', vis: 'current', R: 6 });
  assert.ok(!/<animate/.test(now) && /class="halo hv-current is-live" style="--t:[\d.]+"/.test(now) && /class="hl/.test(now));
  const shaky = GX.stateIcon({ id: 'w', vis: 'partial', frac: 0.5, R: 6, alert: { kind: 'block', level: 0.75, live: true } });
  assert.ok(!/<animate/.test(shaky) && (shaky.match(/class="htr[^"]* trf"/g) || []).length === 8 && /--td:[\d.]+s/.test(shaky));
  const still = GX.stateIcon({ id: 'q', vis: 'partial', frac: 0.5, R: 6, alert: { kind: 'block', level: 0.75, live: false } });
  assert.ok(!/trf/.test(still));
});

test('pipeline labels clear other labels and stage bodies at narrow and wide widths', () => {
  const d = pipelineData();
  for (const sx of [.5, 1, 2.5]) for (const [angle, tilt] of [[null], [HG.DEFAULT_ANGLE], [1.7], [3.2], [HG.DEFAULT_ANGLE, -.65], [1.7, .6], [3.2, .75]]) {
    const G = GX.pipelineLayout(d, 'organic', null, null, sx, angle == null ? null : HG.scene(d, sx, angle, tilt));
    const note = G.edges.find((e) => e.labelBox);
    G.stages.forEach((n) => assert.ok(!overlap(n.lab, note.labelBox), `piece count covers ${n.sid} at ${sx}, ${angle}`));
    G.regions.forEach((r, i) => {
      G.stages.forEach((n) => assert.ok(!overlap(r.box, n.lab), `phase ${r.ph.id} covers ${n.sid} name at ${sx}, ${angle}`));
      G.regions.slice(i + 1).forEach((q) => assert.ok(!overlap(r.box, q.box), `phase ${r.ph.id} covers ${q.ph.id} at ${sx}, ${angle}`));
    });
    for (let i = 0; i < G.stages.length; i++) {
      const n = G.stages[i];
      // Check the text at intermediate zooms too: a box measured only at maximum scale can miss drifting text.
      const L = n.lab, w = Math.max(...n.lines.map((t) => t.length * 12 * .56)), h = n.lines.length * 14 + 2;
      const x0 = L.anchor === 'start' ? L.tx : L.anchor === 'end' ? L.tx - w : L.tx - w / 2;
      for (const scale of [1, 1.5, angle == null ? 1.5 : 2.4]) {
        const box = { x0: L.ox + (x0 - L.ox) * scale, x1: L.ox + (x0 + w - L.ox) * scale,
          y0: L.oy + (L.ty - L.oy) * scale, y1: L.oy + (L.ty + h - L.oy) * scale };
        assert.ok(box.x0 >= L.x0 - 1e-7 && box.x1 <= L.x1 + 1e-7 && box.y0 >= L.y0 - 1e-7 && box.y1 <= L.y1 + 1e-7,
          `${n.sid} escapes its reserved box at zoom label scale ${scale}`);
      }
      for (const m of G.stages) {
        const size = [1, 1.5, 1.5, 1.95, 2.55, 3][m.level];
        const k = m.vis === 'future' || m.vis === 'skipped' ? .7 : m.vis === 'next' ? .82 : 1;
        const distance = Math.hypot(Math.max(n.lab.x0 - m.x, 0, m.x - n.lab.x1), Math.max(n.lab.y0 - m.y, 0, m.y - n.lab.y1));
        assert.ok(distance >= size * m.R * k, `${n.sid} name covers ${m.sid} body at ${sx}, ${angle}`);
      }
      for (const m of G.stages.slice(i + 1)) assert.ok(!overlap(n.lab, m.lab), `${n.sid} and ${m.sid} names at ${sx}, ${angle}`);
    }
  }
});

test('the real repository pipeline renders deterministically and history expands the pan extent', () => {
  const d = pipelineData('./state.json');
  const A = GX.pipelineLayout(d, 'organic', null, null, 1);
  assert.equal(snap(A), snap(GX.pipelineLayout(d, 'organic', null, null, 1)));
  d.changes = [{record: {id:'one', status:'done', created:'2026-10-01'}}, {record: {id:'two', status:'running', created:'2026-10-02'}}];
  const scene = HG.scene(d);
  const G = GX.pipelineLayout(d, 'organic', null, null, 1, scene);
  assert.equal(G.scene.turns.length, 4);
  assert.ok(G.extent.h > G.bounds.h * 2);
  assert.ok(G.edges.filter((e) => e.cls.includes('e-flow')).some((e) => e.opacity < .6));
});

// a synthetic project: 13 regions (one of them large), 330 files, imports and calls between them (seeded, stable)
function project() {
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const regions = ['api', 'cli', 'core', 'db', 'docs', 'jobs', 'lib', 'scripts', 'src/auth', 'src/ui', 'tests', 'web', '.'];
  const sizes = [30, 6, 120, 18, 9, 12, 25, 7, 14, 40, 35, 10, 4];
  const elements = [], relations = [], files = [];
  regions.forEach((r, i) => {
    for (let k = 0; k < sizes[i]; k++) {
      const path = (r === '.' ? '' : r + '/') + `f${String(k).padStart(3, '0')}.js`;
      files.push(path);
      elements.push({ id: 'file:' + path, kind: 'file', label: path.split('/').pop(), parent: 'region:' + r, path, centrality: 0, recent: rnd() < 0.3, time: { finished: '2026-10-0' + (1 + (k % 9)) + 'T10:00:00Z' } });
    }
  });
  const seen = new Set();
  for (let i = 0; i < 700; i++) {
    const a = files[Math.floor(rnd() * files.length)], b = files[Math.floor(Math.pow(rnd(), 2) * files.length)];
    if (a === b || seen.has(a + b)) continue;
    seen.add(a + b);
    relations.push({ from: 'file:' + a, to: 'file:' + b, type: rnd() < 0.6 ? 'imports' : 'calls', evidence: [{ path: a, line: 1, snippet: 'x', via: 'x' }], weight: 1 + Math.floor(rnd() * 4) });
  }
  const deg = new Map();
  relations.forEach((r) => { deg.set(r.from, (deg.get(r.from) || 0) + 1); deg.set(r.to, (deg.get(r.to) || 0) + 1); });
  elements.forEach((e) => { e.centrality = deg.get(e.id) || 0; });
  regions.forEach((r, i) => elements.push({ id: 'region:' + r, kind: 'region', label: r === '.' ? 'top level' : r, parent: null, path: r === '.' ? null : r, file_count: sizes[i], centrality: i % 5, recent: i % 3 === 0, time: { finished: '2026-10-0' + (1 + i % 9) + 'T12:00:00Z' } }));
  return { version: 1, elements, relations };
}
const S = project();
const circles = (G) => G.nodes.filter((n) => n.R);
const overlap = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const snap = (G) => JSON.stringify(G.nodes.map((n) => [n.id, n.x, n.y, n.R]).concat(G.edges.map((e) => [e.a, e.b, e.d])));

// ── relation lines: a star from the pointed step, one cubic each, NEVER crossing (independent check below) ──
// the fitted views: 600 px (sx 0.5, k ≈ 0.5), 1280 px (sx 1, k ≈ 0.65), 2560 px (sx 2.5, k ≈ 1.2)
const FITTED = [[0.5, 0.5], [1, 0.65], [2.5, 1.2]];
const CAMERAS = [[HG.DEFAULT_ANGLE, HG.DEFAULT_TILT], [1.7, 0.5], [3.6, -0.4]];
// a drawn path, sampled finely: "M x y C x y x y x y" (2D) or "M x y L …" (3D, already a polyline)
function samplePath(d, n = 200) {
  const v = d.match(/-?[\d.]+/g).map(Number);
  if (/C/.test(d)) {
    const [ax, ay, c1x, c1y, c2x, c2y, bx, by] = v;
    return Array.from({ length: n + 1 }, (_, i) => { const t = i / n, u = 1 - t; return { x: u * u * u * ax + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * bx, y: u * u * u * ay + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * by }; });
  }
  const P = [];
  for (let i = 0; i < v.length; i += 2) P.push({ x: v[i], y: v[i + 1] });
  return P;
}
// do two drawn lines meet — cross, overlap, or come within `touch` — outside the shared ends' discs? (written apart
// from helix.js curvesMeet on purpose)
function linesMeet(P, Q, discs, touch) {
  const free = (p) => discs.every((c) => Math.hypot(p.x - c.x, p.y - c.y) > c.r);
  const dist = (p, a, b) => { const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)); return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y); };
  const cross = (p1, p2, p3, p4) => { const d = (p2.x - p1.x) * (p4.y - p3.y) - (p2.y - p1.y) * (p4.x - p3.x); if (!d) return false; const u = ((p3.x - p1.x) * (p4.y - p3.y) - (p3.y - p1.y) * (p4.x - p3.x)) / d, w = ((p3.x - p1.x) * (p2.y - p1.y) - (p3.y - p1.y) * (p2.x - p1.x)) / d; return u >= 0 && u <= 1 && w >= 0 && w <= 1; };
  const fP = P.map(free), fQ = Q.map(free);
  for (let i = 1; i < P.length; i++) {
    const a0 = P[i - 1], a1 = P[i], ax0 = Math.min(a0.x, a1.x) - touch, ax1 = Math.max(a0.x, a1.x) + touch, ay0 = Math.min(a0.y, a1.y) - touch, ay1 = Math.max(a0.y, a1.y) + touch;
    for (let j = 1; j < Q.length; j++) {
      const b0 = Q[j - 1], b1 = Q[j];
      if (Math.max(b0.x, b1.x) < ax0 || Math.min(b0.x, b1.x) > ax1 || Math.max(b0.y, b1.y) < ay0 || Math.min(b0.y, b1.y) > ay1) continue;
      if (fP[i - 1] && fP[i] && fQ[j - 1] && fQ[j] && cross(a0, a1, b0, b1)) return true;
      if ((fP[i] && dist(a1, b0, b1) < touch) || (fQ[j] && dist(b1, a0, a1) < touch)) return true;
    }
  }
  return false;
}
// every pair of one hover's drawn lines; returns the number that meet
function hoverMeets(R, k) {
  const d = R.routes.map((r, i) => (R.drawn && R.drawn[i] && R.drawn[i].length && !/C/.test(r.d) ? R.drawn[i] : samplePath(r.d)));
  const drawn = R.routes.map((r, i) => (r.w !== undefined && R.view3d ? R.drawn[i] : d[i]));
  const s = R.rim(R.src.id), other = (r) => (r.a === R.src.id ? r.b : r.a);
  let n = 0;
  for (let i = 0; i < drawn.length; i++) for (let j = i + 1; j < drawn.length; j++) {
    const discs = [{ x: s.x, y: s.y, r: s.r + 2 / k }];
    if (other(R.routes[i]) === other(R.routes[j])) { const t = R.rim(other(R.routes[i])); discs.push({ x: t.x, y: t.y, r: t.r + 2 / k }); }
    if (linesMeet(drawn[i], drawn[j], discs, 1 / k)) n++;
  }
  return n;
}

test('relation lines never meet: every step, demo and this repository, 2D at 600/1280/2560 px and 3D at 3 cameras', () => {
  let max = 0, sets = 0, lines = 0;
  for (const file of ['./demo/state.json', './state.json']) {
    const d = pipelineData(file);
    for (const [sx, k] of FITTED) {
      const P = GX.pipelineLayout(d, 'organic', null, null, sx);
      for (const cam of [null, ...CAMERAS]) {
        const G = cam ? GX.pipelineLayout(d, 'organic', null, null, sx, HG.scene(d, sx, cam[0], cam[1])) : P;
        for (const m of G.stages) {
          const R = Object.assign(GX.relationSet(G, m, k, P), { view3d: !!cam });
          if (!R.routes.length) continue;
          const n = hoverMeets(R, k);
          sets++; lines += R.routes.length; max = Math.max(max, n, R.crossings);
          assert.equal(n, 0, `${file} ${sx} ${cam ? 'camera ' + cam.map((v) => v.toFixed(2)).join('/') : '2D'}: pointing at ${m.sid}, ${n} pair(s) of lines meet`);
          assert.equal(R.crossings, 0);
        }
      }
    }
  }
  console.log(`# relation lines: ${sets} hover sets, ${lines} lines, max meeting pairs in one set: ${max}`);
  assert.equal(max, 0);
});

test('relation lines: one cubic each from the pointed step\'s rim, tangent to its end directions, deterministic', () => {
  for (const file of ['./demo/state.json', './state.json']) for (const [sx, k] of FITTED) {
    const G = GX.pipelineLayout(pipelineData(file), 'organic', null, null, sx);
    for (const m of G.stages) {
      const R = GX.relationSet(G, m, k);
      assert.equal(JSON.stringify(R.routes), JSON.stringify(GX.relationSet(G, m, k).routes), `deterministic for ${m.sid}`);
      for (const r of R.routes) {
        assert.ok(r.a === R.src.id || r.b === R.src.id, 'a star: every line has the pointed step as one end');
        assert.match(r.d, /^M-?[\d.]+ -?[\d.]+ C-?[\d.]+ -?[\d.]+ -?[\d.]+ -?[\d.]+ -?[\d.]+ -?[\d.]+$/, `${r.a} > ${r.b}: ${r.d}`);
        for (const [e, c] of [[r.A, r.c1], [r.B, r.c2]]) {
          const dx = c.x - e.pt.x, dy = c.y - e.pt.y;
          assert.ok(Math.abs(dx * e.u[1] - dy * e.u[0]) < 1e-6 && dx * e.u[0] + dy * e.u[1] > 0, 'tangent to its end direction');
        }
        // the bow is small, and every line of a set bows to the same side (or not at all)
        assert.ok(Math.abs(r.beta) <= 0.2 * 3.4 + 1e-9);
      }
      const signs = new Set(R.routes.map((r) => Math.sign(r.beta)).filter(Boolean));
      assert.ok(signs.size <= 1, `${m.sid}: one bow side`);
    }
  }
});

test('3D lines attach to visible centres; interiors keep the lifted plan and monotonic height (bends reported)', () => {
  const d = pipelineData();
  let bent = 0, all = 0;
  for (const [angle, tilt] of CAMERAS) for (const sx of [0.5, 1]) {
    const S = HG.scene(d, sx, angle, tilt), G3 = GX.pipelineLayout(d, 'organic', null, null, sx, S), G2 = GX.pipelineLayout(d, 'organic', null, null, sx);
    G3.stages.forEach((n) => { const p = G2.K.at(n.s), q = G2.byId.get(n.id); assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 1e-6); });
    const o = { sx, angle: S.angle, tilt: S.tilt, pivot: S.current + 0.5 }, e = HG.clampTilt(tilt);
    for (const m of G3.stages) {
      const R = GX.relationSet(G3, m, 0.65, G2);
      R.routes.forEach((r, i) => {
        all++;
        const Q = R.drawn[i], a = G3.byId.get(r.a), b = G3.byId.get(r.b);
        assert.ok(Math.hypot(Q[0].x - a.x, Q[0].y - a.y) < 1e-9, 'starts at the actual billboard centre');
        assert.ok(Math.hypot(Q.at(-1).x - b.x, Q.at(-1).y - b.y) < 1e-9, 'ends at the actual billboard centre');
        for (const [poly, end] of [[Q, R.rim(r.b)], [Q.slice().reverse(), R.rim(r.a)]]) {
          const arrow = HG.rimArrow(poly, end);
          assert.ok(Math.abs(Math.hypot(arrow.pt.x - end.x, arrow.pt.y - end.y) - end.r) < 1e-6, 'arrow remains visible on the rim');
          assert.ok((end.x - arrow.pt.x) * arrow.u[0] + (end.y - arrow.pt.y) * arrow.u[1] > 0, 'arrow points into its own node');
        }
        if (r.w) { bent++; return; }     // bent on screen to keep apart from another line (see helix.js starRoutes)
        const tA = S.current + G2.byId.get(r.a).s / G2.K.L, tB = S.current + G2.byId.get(r.b).s / G2.K.L;
        const P = HG.routePath(r, Q.length - 3);
        let prev = null;
        Q.slice(2, -2).forEach((q, j) => { // two screen-attachment samples at each end lie under the billboard body
          const X = q.x / sx - 720, Zw = q.depth * 560;
          const time = o.pivot + (580 - o.pivot * 1100 + Zw * Math.sin(e) - q.y) / (1100 * Math.cos(e) / Math.cos(HG.DEFAULT_TILT));
          const xp = X * Math.cos(o.angle) + Zw * Math.sin(o.angle), zp = -X * Math.sin(o.angle) + Zw * Math.cos(o.angle);
          assert.ok(Math.abs(xp * sx + 720 * sx - P[j + 1].x) < 1e-6 && Math.abs(zp * 330 / 560 + 370 - P[j + 1].y) < 1e-6, 'plan view = the 2D line');
          if (prev != null) assert.ok(tB >= tA ? time >= prev - 1e-9 : time <= prev + 1e-9, 'height runs one way');
          prev = time;
        });
      });
    }
  }
  console.log(`# 3D: ${bent} of ${all} lines bent on screen to stay apart`);
  assert.ok(bent <= all * 0.15);
});

test('the 3D pipeline track has an exact vertex at every node centre after rotation and tilt', () => {
  const d = pipelineData();
  for (const [angle, tilt] of CAMERAS) {
    const G = GX.pipelineLayout(d, 'organic', null, null, 1, HG.scene(d, 1, angle, tilt));
    const vertices = G.edges.filter((e) => e.cls.includes('e-stroke')).flatMap((e) => samplePath(e.d));
    for (const n of G.stages) assert.ok(vertices.some((p) => Math.hypot(p.x - n.x, p.y - n.y) < .08), `track must pass through ${n.id}`);
  }
});

test('the code map\'s relation lines never meet either (overview and a region)', () => {
  let sets = 0;
  for (const open of [null, 'core', 'src/ui']) {
    const G = GX.structureLayout({ structure: S }, 1, open);
    for (const m of G.nodes.filter((n) => n.kind === 'sfile' || (open && n.kind === 'region'))) {
      const R = GX.relationSet(G, m, 0.8);
      if (!R.routes.length) continue;
      sets++;
      assert.equal(hoverMeets(R, 0.8), 0, `code map ${open || 'overview'}: pointing at ${m.id}`);
      assert.equal(R.crossings, 0, `router reports an unresolved crossing at ${m.id}`);
    }
  }
  assert.ok(sets > 10);
});

test('the same structure gives the same map (overview and a region)', () => {
  assert.equal(snap(GX.structureLayout({ structure: S }, 1)), snap(GX.structureLayout({ structure: S }, 1)));
  assert.equal(snap(GX.structureLayout({ structure: S }, 1.4, 'core')), snap(GX.structureLayout({ structure: S }, 1.4, 'core')));
});

test('the overview: every region, at most 22 files of each, one link per connected pair, placed by how they connect', () => {
  const G = GX.structureLayout({ structure: S }, 1);
  assert.equal(G.level, 'overview');
  assert.equal(G.nodes.filter((n) => n.kind === 'region').length, 13);
  const per = new Map();
  G.nodes.filter((n) => n.kind === 'sfile').forEach((n) => per.set(n.region, (per.get(n.region) || 0) + 1));
  per.forEach((v) => assert.ok(v <= 22, `${v} files in one region`));
  assert.ok(G.nodes.length <= 13 * 23);
  const pairs = G.edges.map((e) => [e.a, e.b].sort().join('|'));
  assert.equal(new Set(pairs).size, pairs.length);
  G.edges.forEach((e) => assert.ok(e.sw >= 0.8 && e.sw <= 4.4));
  const core = G.nodes.find((n) => n.id === 'r:core');
  assert.equal(core.drawn, 22); assert.equal(core.count, 120);
  // linked regions sit nearer each other than unlinked ones, on the whole
  const R = G.nodes.filter((n) => n.kind === 'region'), linked = new Set(G.edges.map((e) => [e.a, e.b].sort().join('|')));
  let dl = 0, nl = 0, du = 0, nu = 0;
  R.forEach((a, i) => R.slice(i + 1).forEach((b) => { const d = Math.hypot(a.x - b.x, a.y - b.y); if (linked.has([a.id, b.id].sort().join('|'))) { dl += d; nl++; } else { du += d; nu++; } }));
  assert.ok(nl > 0 && (nu === 0 || dl / nl < du / nu));
});

test('nothing overlaps: circles keep apart, names keep clear of circles and of each other', () => {
  for (const [sx, open] of [[0.5, null], [1, null], [2.5, null], [0.5, 'core'], [1, 'core'], [1, 'src/ui'], [2, '.']]) {
    const G = GX.structureLayout({ structure: S }, sx, open), cs = circles(G);
    assert.ok(G.labs.length > 0);
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
      const a = cs[i], b = cs[j], d = Math.hypot(a.x - b.x, a.y - b.y);
      assert.ok(d >= a.R + b.R + 6, `${a.id} and ${b.id} are ${d.toFixed(1)} apart (sx ${sx}, ${open || 'overview'})`);
    }
    G.labs.forEach((L, i) => {
      G.labs.slice(i + 1).forEach((M) => assert.ok(!overlap(L, M), `names ${L.id} and ${M.id} overlap (sx ${sx}, ${open || 'overview'})`));
      cs.forEach((c) => { if (c.id !== L.id) assert.ok(!overlap(L, { x0: c.x - c.R, x1: c.x + c.R, y0: c.y - c.R, y1: c.y + c.R }), `name ${L.id} covers ${c.id}`); });
    });
  }
});

test('a region level is the whole region as a network: every file, its links, stubs to the regions it links with, names on demand', () => {
  const G = GX.structureLayout({ structure: S }, 1, 'core');
  assert.equal(G.level, 'region');
  const fs1 = G.nodes.filter((n) => n.kind === 'sfile');
  assert.equal(fs1.length, 120);                                     // nothing dropped
  fs1.forEach((n) => { assert.ok(n.lab && n.lab.text); assert.equal(n.region, 'core'); });
  const shown = fs1.filter((n) => n.lab.shown);
  assert.ok(shown.length >= 8 && shown.length <= 24, `${shown.length} names shown`);
  const inner = G.edges.filter((e) => e.cls === 'e-fl'), stubs = G.edges.filter((e) => e.cls === 'e-stub');
  assert.ok(inner.length > 20, 'its own links are drawn');
  inner.forEach((e) => { assert.equal(G.byId.get(e.a).region, 'core'); assert.equal(G.byId.get(e.b).region, 'core'); });
  const lms = G.nodes.filter((n) => n.landmark);
  assert.ok(lms.length > 0 && lms.every((n) => n.key !== 'core' && n.links > 0));
  assert.ok(stubs.length > 0 && stubs.every((e) => G.byId.get(e.b).landmark));
  // every link of the region's files is drawn, as a line or a stub (none dropped silently)
  const ids = new Set(fs1.map((n) => n.el.id)), want = new Set();
  S.relations.forEach((r) => { if (r.from === r.to || !(ids.has(r.from) || ids.has(r.to))) return; want.add(ids.has(r.from) && ids.has(r.to) ? [r.from, r.to].sort().join('|') : (ids.has(r.from) ? r.from : r.to) + '>' + (ids.has(r.from) ? r.to : r.from).split('/')[0]); });
  const have = new Set(inner.map((e) => [G.byId.get(e.a).el.id, G.byId.get(e.b).el.id].sort().join('|')));
  stubs.forEach((e) => have.add(G.byId.get(e.a).el.id + '>file:' + G.byId.get(e.b).key.split('/')[0]));
  want.forEach((k) => { if (!k.includes('>')) assert.ok(have.has(k), `line ${k}`); });
});

test('"now" is the latest working session: at most 10 files, regions only when they hold one', () => {
  const G = GX.structureLayout({ structure: S }, 1);
  const X = G.X;
  assert.ok(X.now.size > 0 && X.now.size <= 10);
  G.nodes.filter((n) => n.kind === 'region').forEach((n) => assert.equal(n.vis === 'current', [...X.now].some((id) => X.fileReg.get(id) === n.key)));
  assert.equal(G.nodes.filter((n) => n.live).length, 1);
});

test('the window rule: a wider window spreads things sideways; heights and sizes never change', () => {
  for (const open of [null, 'core']) {
    const A = GX.structureLayout({ structure: S }, 1, open), B = GX.structureLayout({ structure: S }, 2, open);
    assert.equal(A.nodes.length, B.nodes.length);
    A.nodes.forEach((n, i) => { const m = B.nodes[i]; assert.equal(m.id, n.id); assert.equal(m.y, n.y); assert.equal(m.R, n.R); });
    assert.equal(A.bounds.h, B.bounds.h);
    assert.ok(B.bounds.w > A.bounds.w * 1.2, 'wider');
    assert.ok(A.vfit.y1 - A.vfit.y0 >= 560);
  }
});

test('the planet body is the header phase body (levels and kinds)', () => {
  const p0 = GX.planetSvg('done', 0, 0, 10, 0), p5 = GX.planetSvg('current', 0, 0, 10, 5);
  assert.match(p0, /class="pl pl-done" cx="0" cy="0" r="10"/);
  assert.doesNotMatch(p0, /pl-orn/);
  assert.match(p5, /pl-now/);
  // every phase keeps the earlier layers and adds one: scope ring, structure spokes, pieces, tested ticks, sealed rim
  for (const cls of ['pl-orn"', 'pl-orn-spoke', 'pl-orn-dots', 'pl-orn-tick', 'pl-orn-fine']) assert.ok(p5.includes(cls), cls);
  assert.match(p5, /r="30"/); assert.match(p5, /r="28"/); assert.doesNotMatch(p5, /pl-kiln/);
  const p2 = GX.planetSvg('done', 0, 0, 10, 2);
  assert.match(p2, /pl-orn-spoke/); assert.doesNotMatch(p2, /pl-orn-dots/);
  assert.match(p5, /data-adds="checked and sealed"/);
});
