/* Synthetic research fixtures check the graphical contract, not the truth of research claims. */
const test = require('node:test'), assert = require('node:assert/strict');
class Node {
  constructor(tag) { this.tagName = tag; this.attributes = {}; this.children = []; this.listeners = {}; this.textContent = ''; }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  append(...nodes) { this.children.push(...nodes); }
  addEventListener(k, fn) { this.listeners[k] = fn; }
}
global.document = {createElementNS(ns, tag) { assert.equal(ns, 'http://www.w3.org/2000/svg'); return new Node(tag); }};
require('./research.js');
const ev = [{path: 'specs/architecture/landscape/example.md', line: 1, snippet: 'recorded claim'}];
const node = (id, kind, extra = {}) => ({id, kind, label: id, evidence: ev, ...extra});
const edge = (id, kind, from, to, extra = {}) => ({id, kind, from, to, evidence: ev, ...extra});
const all = n => [n, ...n.children.flatMap(all)];
const group = (r, id) => all(r.svg).find(n => n.attributes['data-view-item'] === id);
const text = r => all(r.svg).filter(n => n.tagName === 'text').map(n => n.children.map(n => n.textContent).join(' '));
const render = (v, o) => ItineraryResearch.render(v, o);
const hit = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const segments = pts => pts.slice(1).map((q, i) => [pts[i], q]);
const segHit = ([p, q], b) => Math.max(p[0], q[0]) > b.x && Math.min(p[0], q[0]) < b.x + b.width && Math.max(p[1], q[1]) > b.y && Math.min(p[1], q[1]) < b.y + b.height;
function fixture() {
  return {notation: 'research.network', question: 'Which option fits, and what is recorded about it?', elements: [
    node('q', 'question', {label: 'Which recipe service can search several ingredients?'}),
    node('a', 'option', {label: 'Recipe service A'}), node('b', 'option', {label: 'Recipe service B'}),
    node('fa', 'finding', {label: 'Several ingredients in one call', summary: 'Recorded in the saved research document.'}),
    node('fb', 'finding', {label: 'Rate limit not published', status: 'unverified'}),
    node('fc', 'finding', {label: 'A is the better fit', status: 'reasoning'}),
    node('s', 'source', {label: 'API reference', url: 'https://docs.example.org/path', accessed: '2026-10-02'}),
    node('d', 'decision', {label: 'Use service A', status: 'selected'})], edges: [
    edge('qa', 'investigates', 'q', 'a'), edge('qb', 'investigates', 'q', 'b'),
    edge('af', 'records', 'a', 'fa'), edge('bf', 'records', 'b', 'fb'), edge('acf', 'records', 'a', 'fc'),
    edge('as', 'cites', 'fa', 's'), edge('bs', 'cites', 'fb', 's'),
    edge('fd', 'informs', 'fc', 'd'), edge('da', 'selects', 'd', 'a')]};
}
function geometry(r, view) {
  assert.deepEqual(r.diagnostics, []);
  for (let i = 0; i < r.boxes.length; i++) for (let j = i + 1; j < r.boxes.length; j++) assert.ok(!hit(r.boxes[i], r.boxes[j]), 'no card overlap');
  for (const rt of r.routes) {
    const e = view.edges.find(e => e.id === rt.id);
    for (const b of r.boxes) if (b.id !== e.from && b.id !== e.to) for (const s of segments(rt.points)) assert.ok(!segHit(s, b), `${rt.id} avoids ${b.id}`);
    for (const p of rt.points) assert.ok(p[0] >= 0 && p[1] >= 0 && p[0] <= r.width && p[1] <= r.height, 'route within SVG');
  }
  for (const l of r.labels) {
    for (const b of r.boxes) assert.ok(!hit(l, b), 'edge label avoids cards');
    for (const rt of r.routes) for (const s of segments(rt.points)) assert.ok(!segHit(s, l), 'edge label avoids routes');
    for (const m of r.labels) if (l.id < m.id) assert.ok(!hit(l, m), 'edge labels do not overlap');
  }
}
test('research cards form a bounded deterministic network with routes around cards, including a choice pointing backwards', () => {
  const v = fixture(), a = render(v), b = render(v);
  geometry(a, v); assert.equal(a.boxes.length, 8); assert.equal(a.routes.length, 9);
  assert.deepEqual(a.boxes, b.boxes); assert.deepEqual(a.routes, b.routes);
});
test('cards expose recorded claim, unverified, reasoning, selection, source host and date without claiming verification', () => {
  const r = render(fixture()), t = text(r).join(' ');
  for (const value of ['Recorded claim', 'Unverified', 'Reasoning', 'Selected', 'docs.example.org', 'Accessed 2026-10-02']) assert.ok(t.includes(value), value);
  assert.equal(r.inferredNote, '', 'ordinary recorded items need no interpretation notice');
  assert.ok(!all(r.svg).some(n => n.tagName === 'a' || n.attributes.href), 'source click does not navigate');
});
test('all cards and relations inspect evidence through click, focus and keyboard, including resolved fact IDs', () => {
  const v = fixture(); v.elements[0].evidence = ['fact-q'];
  const calls = [], r = render(v, {facts: [{id: 'fact-q', path: 'specs/question.md', line: 7, snippet: 'question'}], onInspect(item, evidence) { calls.push({item, evidence}); }});
  group(r, 'q').listeners.focus(); assert.match(calls.at(-1).evidence, /specs\/question.md:7/);
  group(r, 'af').listeners.click(); assert.equal(calls.at(-1).item.id, 'af');
  let prevented = false; group(r, 's').listeners.keydown({key: ' ', preventDefault() { prevented = true; }});
  assert.ok(prevented); assert.equal(calls.at(-1).item.id, 's');
  assert.equal(group(r, 's').attributes.role, 'button');
});
test('research SVG keeps cards accessible and activates shared selection only on deliberate activation', () => {
  const events = [], r = render(fixture(), {onInspect(item) { events.push('inspect:' + item.id); }, onSelect(item) { events.push('select:' + item.id); }});
  assert.equal(r.svg.attributes.role, 'group'); assert.equal(r.svg.attributes.class, 'view-svg');
  const q = group(r, 'q'); assert.equal(q.attributes.class, 'view-item');
  q.listeners.focus(); assert.deepEqual(events, ['inspect:q']);
  let stopped = false; q.listeners.click({stopPropagation() { stopped = true; }});
  assert.ok(stopped); assert.deepEqual(events.slice(-2), ['inspect:q', 'select:q']);
  q.listeners.keydown({key: 'Enter', preventDefault() {}}); assert.deepEqual(events.slice(-2), ['inspect:q', 'select:q']);
  q.listeners.keydown({key: ' ', preventDefault() {}}); assert.deepEqual(events.slice(-2), ['inspect:q', 'select:q']);
});
test('interpretation notice appears only for inferred items and includes confidence without claiming verification', () => {
  const v = fixture(); v.elements[3].inferred = true; v.elements[3].reason = 'Documented API shape implies this interpretation'; v.elements[3].confidence = 'med';
  const r = render(v); assert.match(r.inferredNote, /1 research item is interpreted/); assert.match(r.inferredNote, /confidence: med/); assert.match(r.inferredNote, /does not verify a claim/);
});
test('long labels and summaries wrap completely and determine card height without clipping or evaluation', () => {
  const label = 'VeryLongIdentifier'.repeat(8), summary = 'Recorded context with <script>literal text</script> '.repeat(8);
  const v = {notation: 'research.network', elements: [node('f', 'finding', {label, summary})], edges: []}, r = render(v);
  const t = all(group(r, 'f')).filter(n => n.tagName === 'text').flatMap(n => n.children.map(n => n.textContent));
  assert.ok(t.join('').includes(label)); assert.ok(t.join(' ').includes('<script>literal'));
  assert.ok(r.boxes[0].height > 350); assert.ok(!all(r.svg).some(n => n.tagName === 'script'));
});
test('measured label verification catches real glyph overflow when browser measurements are available', () => {
  const r = render(fixture()), g = group(r, 'a'), title = g.children.find(n => n.tagName === 'text' && n.attributes['font-weight']);
  title.getBBox = () => ({x: -200, y: 0, width: 900, height: 20});
  assert.match(r.verify()[0], /exceeds card.*a/);
});
test('standalone renderer refuses invalid references, evidence, relation semantics and selection on claims', () => {
  const v = fixture(); v.edges[0].to = 'missing'; assert.throws(() => render(v), /Unknown edge endpoint/);
  const w = fixture(); delete w.elements[0].evidence; assert.throws(() => render(w), /need evidence/);
  const x = fixture(); x.edges[0].kind = 'selects'; assert.throws(() => render(x), /endpoint kinds/);
  const y = fixture(); y.elements[3].status = 'selected'; assert.throws(() => render(y), /Only a recorded decision/);
});
test('actual saved demo research facets render with clean geometry and retain source inspection', () => {
  const fs = require('node:fs'), path = require('node:path');
  const files = ['architecture/views/research-recipe-options.json', 'architecture/views/research-decision.json', 'pantry-tracker/slices/S02/views/research/s02-date-research.json'];
  for (const file of files) {
    const v = JSON.parse(fs.readFileSync(path.join(__dirname, '../demo/specs', file), 'utf8')), r = render(v);
    geometry(r, v);
    assert.equal(r.boxes.length, v.elements.length, file);
    assert.ok(!all(r.svg).some(n => n.tagName === 'a' || n.attributes.href), file + ': no direct external navigation');
  }
});
test('high fan-in and fan-out still avoid cards within the drawing bounds', () => {
  const v = {notation: 'research.network', elements: [node('q', 'question'), node('o', 'option'), ...Array.from({length: 9}, (_, i) => node('f' + i, 'finding')), node('s', 'source')],
    edges: [edge('qo', 'investigates', 'q', 'o'), ...Array.from({length: 9}, (_, i) => edge('of' + i, 'records', 'o', 'f' + i)), ...Array.from({length: 9}, (_, i) => edge('fs' + i, 'cites', 'f' + i, 's'))]};
  geometry(render(v), v);
});
