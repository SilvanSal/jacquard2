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
  vm.runInContext(fs.readFileSync(require.resolve('./graph.js'), 'utf8'), context);
  return window.ItineraryGraph;
}
const GX = load();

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
