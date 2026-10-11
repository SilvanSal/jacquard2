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
  assert.equal(S.coils.length, 2); assert.equal(S.coils[0].done, true);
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

test('tilting moves the track, planes and coils together and stays bounded', () => {
  const d = pipelineData(), a = HG.scene(d), b = HG.scene(d, 1, HG.DEFAULT_ANGLE, .6);
  assert.notEqual(a.K.at(600).y, b.K.at(600).y);
  assert.notEqual(a.turns[0].plane, b.turns[0].plane);
  assert.notEqual(a.coils[0].d, b.coils[0].d);
  assert.equal(a.K.at(600).x, b.K.at(600).x);
  for (const tilt of [-10, -.65, 0, .6, 10]) {
    const s = HG.scene(d, 1, 1.2, tilt), wide = HG.scene(d, 2, 1.2, tilt);
    assert.ok(s.tilt >= -.65 && s.tilt <= .75);
    assert.equal(s.K.at(900).y, wide.K.at(900).y);
    for (const turn of s.turns) for (const p of turn.points) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
    assert.ok(Math.abs(s.turns[0].points.at(-1).y - s.turns[1].points[0].y) < 1e-9);
  }
});

// the oval's relations for every step of a layout (helix.js ovalRoutes, with what graph.js gives it at zoom k)
function ovalHovers(G, k, naive = false) {
  return G.stages.map((m) => {
    const L = GX.relLinesOf(G, m), input = GX.ovalRouteInput(G, L.near.concat(L.far), k);
    return { m, input, R: HG.ovalRoutes(naive ? { ...input, naive } : input) };
  });
}
// the fitted views: 600 px (sx 0.5, k ≈ 0.5), 1280 px (sx 1, k ≈ 0.65), 2560 px (sx 2.5, k ≈ 1.2)
const FITTED = [[0.5, 0.5], [1, 0.65], [2.5, 1.2]];

test('oval relations: one cubic each, leaving inwards along its fanned end direction, clear of bodies and names', () => {
  const report = [];
  for (const file of ['./demo/state.json', './state.json']) for (const [sx, k] of FITTED) {
    const G = GX.pipelineLayout(pipelineData(file), 'organic', null, null, sx);
    let lines = 0, foreign = 0;
    for (const { m, input, R } of ovalHovers(G, k)) {
      assert.equal(JSON.stringify(R), JSON.stringify(HG.ovalRoutes(input)), `deterministic for ${m.sid}`);
      const ends = new Map();
      for (const r of R.routes) {
        lines++;
        // one path command per relation: a single "M … C …", no stub, no dot, no corner
        assert.match(r.d, /^M-?[\d.]+ -?[\d.]+ C-?[\d.]+ -?[\d.]+ -?[\d.]+ -?[\d.]+ -?[\d.]+ -?[\d.]+$/, `${r.a} > ${r.b}: ${r.d}`);
        // tangent continuity with the end directions: P1 = A + dirA·h, P2 = B + dirB·h (h within its bounds)
        for (const [e, c] of [[r.A, r.c1], [r.B, r.c2]]) {
          const dx = c.x - e.pt.x, dy = c.y - e.pt.y;
          assert.ok(Math.abs(dx * e.u[1] - dy * e.u[0]) < 1e-6 && dx * e.u[0] + dy * e.u[1] > 0, 'leaves along its end direction');
          assert.ok(Math.abs(Math.hypot(dx, dy) - r.h) < 1e-6 && r.h >= input.Z.hMin - 1e-9 && r.h <= input.Z.hMax + 1e-9);
        }
        const P = HG.routePath(r);
        for (let i = 1; i < P.length - 1; i++) {
          const t0 = Math.atan2(P[i].y - P[i - 1].y, P[i].x - P[i - 1].x), t1 = Math.atan2(P[i + 1].y - P[i].y, P[i + 1].x - P[i].x);
          assert.ok(Math.abs(((t1 - t0 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) < 0.6, `${r.a} > ${r.b}: no sharp bend`);
        }
        for (const p of P.slice(1, -1)) for (const n of input.nodes) if (n.id !== r.a && n.id !== r.b) assert.ok(Math.hypot(p.x - n.x, p.y - n.y) >= n.r - 3, `${m.sid}: ${r.a} > ${r.b} crosses the body of ${n.id} (${file}, ${sx})`);
        // names: the lit names of the other steps (those this hover shows at full strength)
        const own = new Set([G.byId.get(r.a).lab, G.byId.get(r.b).lab].map((b) => input.labels[G.stages.indexOf(G.stages.find((n) => n.lab === b))]));
        if (P.some((p) => input.labels.some((b) => b.lit && !own.has(b) && p.x > b.x0 && p.x < b.x1 && p.y > b.y0 && p.y < b.y1))) foreign++;
        [['A', r.a], ['B', r.b]].forEach(([e, id]) => {
          const q = input.nodes.find((n) => n.id === id), end = r[e], F = G.K.at(q.s), f = [Math.cos(F.th), Math.sin(F.th)];
          let nrm = [-f[1], f[0]];
          if (nrm[0] * (input.centre.x - q.x) + nrm[1] * (input.centre.y - q.y) < 0) nrm = [-nrm[0], -nrm[1]];
          // inwards: within 72° of straight into the oval, and on the step's rim
          assert.ok(end.u[0] * nrm[0] + end.u[1] * nrm[1] > Math.cos(Math.PI * 0.4) - 1e-9, `${id} end points inwards`);
          assert.ok(Math.abs(Math.hypot(end.pt.x - q.x, end.pt.y - q.y) - q.r) < 1e-6);
          if (!ends.has(id)) ends.set(id, []);
          ends.get(id).push(Math.atan2(end.u[1], end.u[0]));
        });
      }
      // the ends at one step stay apart (the fan's minimum gap at hMin past the rim) where its room allows
      ends.forEach((angles, id) => {
        const q = input.nodes.find((n) => n.id === id), reach = q.r + input.Z.hMin, need = 2 * Math.asin(Math.min(1, input.Z.gap / (2 * reach)));
        const a = angles.slice().sort((x, y) => x - y);
        if ((a.length - 1) * need > Math.PI * 0.8 * 0.5) return;       // a crowded fan spreads evenly instead
        for (let i = 1; i < a.length; i++) assert.ok(a[i] - a[i - 1] >= need - Math.PI / 180 - 1e-9 || a[i] - a[i - 1] > Math.PI, `${m.sid}: ends at ${id} too close`);
      });
    }
    // a single cubic can only bow and turn its ends: where a lit name sits right on the track between two steps a few
    // lines still touch it — kept rare (≤ 10 %, reported; none crosses a body; the names sit over the lines with their white halo)
    assert.ok(foreign <= Math.ceil(lines * 0.1), `${foreign} of ${lines} lines through another step's lit name (${file}, ${sx})`);
    report.push(`${file} ${sx}: ${foreign}/${lines}`);
  }
  console.log('# lines touching another lit name:', report.join(' · '));
});

test('ordering each step\'s stubs by where their lines lead crosses fewer lines than the naive order', () => {
  for (const [sx, k] of FITTED) {
    const G = GX.pipelineLayout(pipelineData(), 'organic', null, null, sx);
    const ordered = ovalHovers(G, k).reduce((a, h) => a + h.R.crossings, 0), naive = ovalHovers(G, k, true).reduce((a, h) => a + h.R.crossings, 0);
    assert.ok(ordered < naive, `ordered ${ordered} vs naive ${naive} at ${sx}`);
  }
});

test('3D lines are the 2D lines lifted: the same plan, height monotonic between the two steps', () => {
  const d = pipelineData();
  for (const [angle, tilt] of [[HG.DEFAULT_ANGLE, HG.DEFAULT_TILT], [1.3, 0.6], [3.4, -0.5]]) for (const sx of [0.5, 1.4]) {
    const S = HG.scene(d, sx, angle, tilt), G3 = GX.pipelineLayout(d, 'organic', null, null, sx, S), G2 = GX.pipelineLayout(d, 'organic', null, null, sx);
    // the 3D steps stand over the 2D steps (same place on the track)
    G3.stages.forEach((n) => { const p = G2.K.at(n.s), q = G2.byId.get(n.id); assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 1e-6); });
    const o = { sx, angle: S.angle, tilt: S.tilt, pivot: S.current + 0.5 }, e = HG.clampTilt(tilt);
    for (const { R } of ovalHovers(G2, 0.65).slice(0, 8)) for (const r of R.routes) {
      const tA = S.current + G2.byId.get(r.a).s / G2.K.L, tB = S.current + G2.byId.get(r.b).s / G2.K.L;
      const Q = HG.liftRoute(r, tA, tB, o), P = HG.routePath(r);
      assert.equal(Q.length, P.length);
      let prev = null;
      Q.forEach((q, i) => {
        // undo the camera: plan point and height
        const X = q.x / sx - 720, Zw = q.depth * 560;
        const time = o.pivot + (580 - o.pivot * 1100 + Zw * Math.sin(e) - q.y) / (1100 * Math.cos(e) / Math.cos(HG.DEFAULT_TILT));
        const xp = X * Math.cos(o.angle) + Zw * Math.sin(o.angle), zp = -X * Math.sin(o.angle) + Zw * Math.cos(o.angle);
        assert.ok(Math.abs(xp * sx + 720 * sx - P[i].x) < 1e-6 && Math.abs(zp * 330 / 560 + 370 - P[i].y) < 1e-6, 'plan view = the 2D line');
        if (prev != null) assert.ok(tB >= tA ? time >= prev - 1e-9 : time <= prev + 1e-9, 'height runs one way');
        prev = time;
      });
      const first = Q[0], last = Q[Q.length - 1];
      const tOf = (q) => o.pivot + (580 - o.pivot * 1100 + q.depth * 560 * Math.sin(e) - q.y) / (1100 * Math.cos(e) / Math.cos(HG.DEFAULT_TILT));
      assert.ok(Math.abs(tOf(first) - tA) < 1e-6 && Math.abs(tOf(last) - tB) < 1e-6, 'from the origin step\'s height to the target\'s');
    }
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
