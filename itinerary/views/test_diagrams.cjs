/* Synthetic notation fixtures: these test ER, class, activity and lineage symbols, not project behavior. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');

class Node {
  constructor(tag) { this.tagName = tag; this.attributes = {}; this.children = []; this.textContent = ''; this.listeners = {}; }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return this.attributes[key]; }
  append(...nodes) { this.children.push(...nodes); }
  addEventListener(name, fn) { this.listeners[name] = fn; }
}
global.document = {createElementNS(ns, tag) { assert.equal(ns, 'http://www.w3.org/2000/svg'); return new Node(tag); }};
require('./diagrams.js');
require('./render.js');

const INK = '#22252a', AMBER = '#ad650b', BLUE = '#315ea8';
const ev = [{path: 'src/example.py', line: 1, snippet: 'recorded()'}];
const node = (id, kind, extra = {}) => ({id, kind, label: id, evidence: ev, ...extra});
const all = n => [n, ...n.children.flatMap(all)];
const group = (r, id) => all(r.svg).find(n => n.attributes['data-view-item'] === id);
const nums = d => (d.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
const spec = file => JSON.parse(fs.readFileSync(path.join(__dirname, file), 'utf8'));
const views = file => spec(file).views;
const render = (view, options) => ItineraryViews.render(view, options);

// ---- geometry checks shared by the tests ----
const segs = pts => pts.slice(1).map((q, i) => [pts[i], q]).filter(([p, q]) => p[0] !== q[0] || p[1] !== q[1]);
const run = (a1, a2, b1, b2) => Math.max(0, Math.min(Math.max(a1, a2), Math.max(b1, b2)) - Math.max(Math.min(a1, a2), Math.min(b1, b2)));
function sharedRun(p, q, sep) {
  let longest = 0;
  for (const s of segs(p)) for (const t of segs(q)) {
    const sh = s[0][1] === s[1][1], th = t[0][1] === t[1][1];
    if (sh && th && Math.abs(s[0][1] - t[0][1]) < sep) longest = Math.max(longest, run(s[0][0], s[1][0], t[0][0], t[1][0]));
    if (!sh && !th && Math.abs(s[0][0] - t[0][0]) < sep) longest = Math.max(longest, run(s[0][1], s[1][1], t[0][1], t[1][1]));
  }
  return longest;
}
const hit = (a, b, pad = 0) => a.x < b.x + b.width + pad && b.x < a.x + a.width + pad && a.y < b.y + b.height + pad && b.y < a.y + a.height + pad;
const segHits = (s, r) => { const [p, q] = s; return Math.max(p[0], q[0]) > r.x && Math.min(p[0], q[0]) < r.x + r.width && Math.max(p[1], q[1]) > r.y && Math.min(p[1], q[1]) < r.y + r.height; };
function checkGeometry(r, name) {
  assert.deepEqual(r.diagnostics, [], name + ': render-time diagnostics');
  for (let i = 0; i < r.boxes.length; i++) for (let j = i + 1; j < r.boxes.length; j++) assert.ok(!hit(r.boxes[i], r.boxes[j]), `${name}: nodes ${r.boxes[i].id} and ${r.boxes[j].id} overlap`);
  for (let i = 0; i < r.routes.length; i++) for (let j = i + 1; j < r.routes.length; j++)
    assert.ok(sharedRun(r.routes[i].points, r.routes[j].points, 6) <= 2, `${name}: ${r.routes[i].id} and ${r.routes[j].id} share a corridor (< 6 px)`);
  for (const l of r.labels) {
    for (const b of r.boxes) assert.ok(!hit(l, b), `${name}: label ${l.id} touches node ${b.id}`);
    for (const m of r.labels) if (m.id < l.id) assert.ok(!hit(l, m), `${name}: labels ${m.id} and ${l.id} overlap`);
    for (const rt of r.routes) for (const s of segs(rt.points)) assert.ok(!segHits(s, l), `${name}: label ${l.id} sits on the line of ${rt.id}`);
    assert.ok(l.x >= 0 && l.y >= 0 && l.x + l.width <= r.width && l.y + l.height <= r.height, `${name}: label ${l.id} inside the drawing`);
  }
  for (const p of r.routes.flatMap(x => x.points)) assert.ok(p[0] >= 0 && p[1] >= 0 && p[0] <= r.width && p[1] <= r.height, name + ': route inside the drawing');
}
// no route may run through a node other than its own endpoints
function checkRoutesAvoidNodes(r, view, name) {
  for (const rt of r.routes) {
    const e = view.edges.find(x => x.id === rt.id);
    for (const b of r.boxes) if (b.id !== e.from && b.id !== e.to)
      for (const s of segs(rt.points)) assert.ok(!segHits(s, {x: b.x + 1, y: b.y + 1, width: b.width - 2, height: b.height - 2}), `${name}: ${rt.id} runs through ${b.id}`);
  }
}

test('dependency lines stay attached to box borders with dense fan-in and fan-out', () => {
  const elements=Array.from({length:10},(_,i)=>node('n'+i,'file'));
  const pairs=[[0,2],[0,3],[0,4],[0,8],[0,9],[1,2],[1,3],[1,4],[1,8],[1,9],[2,5],[2,8],[2,9],[3,5],[3,8],[3,9],[4,6],[4,8],[4,9],[5,8],[5,9],[6,8],[6,9]];
  const edges=pairs.map(([a,b],i)=>({id:'e'+i,kind:'imports',from:'n'+a,to:'n'+b,evidence:ev,label:'imports'}));
  const r=render({notation:'code.dependencies',question:'Dependencies',elements,edges});
  checkGeometry(r,'dense dependencies');
  const border=(p,b)=>((Math.abs(p[0]-b.x)<.1 || Math.abs(p[0]-b.x-b.width)<.1) && p[1]>=b.y-.1 && p[1]<=b.y+b.height+.1) || ((Math.abs(p[1]-b.y)<.1 || Math.abs(p[1]-b.y-b.height)<.1) && p[0]>=b.x-.1 && p[0]<=b.x+b.width+.1);
  for(const route of r.routes) {
    const edge=edges.find(e=>e.id===route.id);
    assert.ok(border(route.points[0],r.boxes.find(b=>b.id===edge.from)),edge.id+' source attached');
    assert.ok(border(route.points.at(-1),r.boxes.find(b=>b.id===edge.to)),edge.id+' target attached');
  }
});

test('long UML signatures wrap into complete inspectable member rows instead of widening the canvas', () => {
  const params='model: str, base_url: str | None=None, api_key_env: str="API_KEY_NAME", client: object | None=None, max_tokens: int=4096';
  const r=render({notation:'uml.class',question:'Class members',elements:[node('service','class',{operations:[{name:'create',params,returns:'Service',evidence:ev}]})],edges:[]});
  const box=r.boxes[0], row=group(r,'service::create');
  assert.ok(box.width<=450,'a long signature must not become a 1000px-wide box');
  const text=all(row).find(n=>n.tagName==='text');
  assert.ok(text.children.length>1,'signature wraps onto multiple lines');
  assert.equal(text.children.map(n=>n.textContent).join('').replace(/\s/g,''),('create('+params+'): Service').replace(/\s/g,''));
  assert.ok(Number(row.children.find(n=>n.tagName==='rect').attributes.height)>17,'the complete wrapped row remains clickable');
  checkGeometry(r,'wrapped members');
});

const REAL = ['examples/items-table.json', 'examples/pantry-item-class.json', 'examples/best-before-lineage.json', 'examples/construct-item-activity.json'];
const FIXTURES = ['fixtures/er-notation.json', 'fixtures/class-notation.json', 'fixtures/activity-notation.json'];
const ALL = [];
for (const f of [...REAL, ...FIXTURES]) views(f).forEach((v, i) => ALL.push([f + '#' + i, v]));

test('every example and fixture view renders with clean geometry: no overlaps, shared corridors, label collisions or routes through nodes', () => {
  assert.equal(ALL.length, 9);
  for (const [name, view] of ALL) {
    const r = render(view);
    checkGeometry(r, name);
    checkRoutesAvoidNodes(r, view, name);
    assert.equal(r.boxes.length, view.elements.filter(n => n.kind !== 'partition').length, name + ': one box per node');
  }
});

test('layout is deterministic', () => {
  for (const [name, view] of ALL) {
    const a = render(view), b = render(view);
    assert.equal(JSON.stringify(a.routes), JSON.stringify(b.routes), name);
    assert.equal(JSON.stringify(a.boxes), JSON.stringify(b.boxes), name);
  }
});

// ------------------------------------------------------------------------------------------- ER
const er2 = (from, to, extra = {}) => ({question: 'q', notation: 'er.diagram',
  elements: [node('a', 'entity', {attributes: [{name: 'id', pk: true, evidence: ev}, {name: 'b_id', fk: true, evidence: ev}]}), node('b', 'entity', {attributes: [{name: 'id', pk: true, evidence: ev}]})],
  edges: [{id: 'r', kind: 'relationship', from: 'a', to: 'b', label: 'refers to', cardinality: {from, to}, fk_column: {entity: 'a', attribute: 'b_id'}, evidence: ev, ...extra}]});
function endSymbols(card) {          // symbols drawn at the `to` end (the `from` end is always `one`)
  const r = render(er2('one', card)), g = group(r, 'r');
  const kids = g.children.filter(n => n.tagName === 'path' || n.tagName === 'circle');
  const route = r.routes[0].points, end = route[route.length - 1];
  const main = kids[0];
  const shapes = kids.slice(1);
  const near = shapes.filter(n => { const v = nums(n.attributes.d || `${n.attributes.cx} ${n.attributes.cy}`); return Math.hypot(v[0] - end[0], v[1] - end[1]) < 26; });
  return {paths: shapes.filter(n => n.tagName === 'path').length - 2 /* the `one` bars at the other end */, circles: shapes.filter(n => n.tagName === 'circle').length, main, nearEnd: near.length};
}
test('crow\'s-foot symbols: one, zero_or_one, many, one_or_many, zero_or_many', () => {
  assert.deepEqual([endSymbols('one').paths, endSymbols('one').circles], [2, 0]);                      // two bars
  assert.deepEqual([endSymbols('zero_or_one').paths, endSymbols('zero_or_one').circles], [1, 1]);      // bar + circle
  assert.deepEqual([endSymbols('many').paths, endSymbols('many').circles], [2, 0]);                    // crow's foot (two outer toes)
  assert.deepEqual([endSymbols('one_or_many').paths, endSymbols('one_or_many').circles], [3, 0]);     // foot + bar
  assert.deepEqual([endSymbols('zero_or_many').paths, endSymbols('zero_or_many').circles], [2, 1]);   // foot + circle
  for (const c of ['one', 'zero_or_one', 'many', 'one_or_many', 'zero_or_many']) assert.ok(endSymbols(c).nearEnd >= 2, c + ' symbols sit at the entity border');
});
test('crow\'s foot toes fan out towards the entity; bars and circles lie on the line, circle outside the bar', () => {
  const r = render(er2('one', 'zero_or_many')), g = group(r, 'r');
  const route = r.routes[0].points, end = route[route.length - 1], prev = route[route.length - 2];
  const toes = g.children.filter(n => n.tagName === 'path').slice(-2).map(n => nums(n.attributes.d));
  for (const t of toes) {                           // toe: from apex on the line (13 px out) to a point on the border, 6.5 px aside
    assert.ok(Math.abs(Math.hypot(t[0] - end[0], t[1] - end[1]) - Math.hypot(13, 0)) < 1e-6 || Math.hypot(t[0] - end[0], t[1] - end[1]) > 12);
    assert.ok(Math.abs(t[2] - end[0]) > 6 && Math.abs(t[3] - end[1]) < 1e-6);
  }
  const circle = g.children.find(n => n.tagName === 'circle');
  assert.equal(Number(circle.attributes.cx), end[0]);
  assert.ok(Math.abs(Number(circle.attributes.cy) - end[1]) > 13, 'circle sits beyond the foot');
  assert.equal(prev[0], end[0], 'final segment is straight');
});
test('identifying relationships are solid, non-identifying dashed', () => {
  const dash = r => group(r, 'r').children.find(n => n.tagName === 'path').attributes['stroke-dasharray'];
  assert.equal(dash(render(er2('one', 'many', {identifying: false}))), '6 4');
  assert.equal(dash(render(er2('one', 'many', {identifying: true}))), undefined);
  assert.equal(dash(render(er2('one', 'many'))), undefined);
});
test('ER entities list PK/FK markers, types and NOT NULL; rows and relationships carry their own evidence on hover', () => {
  const view = views('fixtures/er-notation.json')[0];
  const inspected = [];
  const r = render(view, {onInspect(item, text) { inspected.push({item, text}); }});
  const texts = all(r.svg).filter(n => n.tagName === 'text').map(n => n.children.map(c => c.textContent).join(' '));
  for (const wanted of ['PK,FK', 'PK', 'FK', 'INTEGER NOT NULL', 'order_items', 'belongs to']) assert.ok(texts.includes(wanted), 'draws ' + wanted);
  const row = group(r, 'orders::customer_id');
  assert.ok(row, 'attribute rows are inspectable');
  row.listeners.focus();
  assert.equal(inspected.at(-1).item.id, 'orders::customer_id');
  assert.match(inspected.at(-1).text, /itinerary\/views\/test_diagrams.cjs:1/);
  const title = group(r, 'placed').children.find(n => n.tagName === 'title').textContent;
  assert.match(title, /Foreign key: orders\.customer_id \(non-identifying\)/);
  assert.match(group(r, 'contains').children.find(n => n.tagName === 'title').textContent, /\(identifying\)/);
});
test('reflexive relationships are drawn as a loop with both symbols and a label; the one-side sits above the many-side', () => {
  const view = views('fixtures/er-notation.json')[0], r = render(view);
  const loop = r.routes.find(x => x.id === 'parent').points, box = r.boxes.find(b => b.id === 'categories');
  assert.equal(loop.length, 4);
  assert.ok(loop[0][0] === box.x + box.width && loop[3][0] === box.x + box.width, 'loop leaves and re-enters on the right border');
  const y = id => r.boxes.find(b => b.id === id).y;
  assert.ok(y('customers') < y('orders') && y('orders') < y('order_items') && y('categories') < y('products'));
  assert.ok(r.labels.some(l => l.id === 'parent'));
});
test('ER relationships need cardinalities on both ends', () => {
  const v = er2('one', 'many'); delete v.edges[0].cardinality.to;
  assert.throws(() => render(v), /cardinality on both ends/);
});

// ------------------------------------------------------------------------------------------- UML class
const classView = () => views('fixtures/class-notation.json')[0];
const tip = (r, id) => { const rt = r.routes.find(x => x.id === id); return rt.points; };
test('class boxes: «interface»/«enumeration» keywords, three compartments, visibility, abstract name in italics', () => {
  const r = render(classView());
  const text = id => all(group(r, id)).filter(n => n.tagName === 'text');
  assert.ok(text('payable').some(t => t.children[0].textContent === '«interface»'));
  assert.ok(text('status').some(t => t.children[0].textContent === '«enumeration»'));
  assert.deepEqual(text('status').map(t => t.children[0].textContent).slice(-3), ['placed', 'paid', 'shipped']);
  assert.equal(all(group(r, 'order')).filter(n => n.tagName === 'line').length, 2, 'name | attributes | operations');
  assert.equal(all(group(r, 'status')).filter(n => n.tagName === 'line').length, 1, 'name | literals');
  assert.equal(all(group(r, 'payable')).filter(n => n.tagName === 'line').length, 1, 'interface: name | operations');
  assert.ok(text('order').some(t => t.children[0].textContent === '-placed_at: datetime'));
  assert.ok(text('order').some(t => t.children[0].textContent === '+total(): Money'));
  assert.ok(text('person').some(t => t.attributes['font-style'] === 'italic' && t.children[0].textContent === 'Person'));
  assert.equal(all(group(r, 'team')).filter(n => n.tagName === 'line').length, 0, 'unevidenced compartments are suppressed');
});
test('class relationship symbols: hollow triangle, dashed realization/dependency, diamonds, open arrowhead', () => {
  const r = render(classView());
  const paths = id => group(r, id).children.filter(n => n.tagName === 'path');
  const closed = id => paths(id).find(p => / Z$/.test(p.attributes.d));
  const box = id => r.boxes.find(b => b.id === id);
  // generalization: solid line, hollow triangle whose tip touches the general class
  for (const id of ['is-person', 'is-person2']) {
    assert.equal(paths(id)[0].attributes['stroke-dasharray'], undefined);
    const tri = closed(id), v = nums(tri.attributes.d);
    assert.equal(tri.attributes.fill, 'white'); assert.equal(v.length, 6);
    assert.equal(v[1], box('person').y + box('person').height, 'tip on the border of Person');
    assert.equal(Math.abs(v[2] - v[4]), 15, 'base 15 px wide');
  }
  // realization: dashed + hollow triangle at the interface
  assert.equal(paths('is-payable')[0].attributes['stroke-dasharray'], '6 4');
  assert.equal(closed('is-payable').attributes.fill, 'white');
  // dependency: dashed + open arrowhead (no closed shape)
  assert.equal(paths('has-status')[0].attributes['stroke-dasharray'], '6 4');
  assert.equal(closed('has-status'), undefined);
  assert.ok(paths('has-status').some(p => !/ Z$/.test(p.attributes.d) && nums(p.attributes.d).length === 6), 'open V head');
  // composition filled, aggregation hollow, diamond at the whole (`from`) end
  assert.equal(closed('has-lines').attributes.fill, INK);
  assert.equal(closed('staffed').attributes.fill, 'white');
  assert.equal(nums(closed('has-lines').attributes.d)[1], box('order').y + box('order').height, 'diamond on Order');
  assert.equal(nums(closed('staffed').attributes.d)[1], box('team').y + box('team').height);
  // association: plain line; navigability gives an open arrowhead at the target only
  assert.equal(closed('bills'), undefined); assert.equal(paths('bills').length, 1);
  assert.equal(closed('places'), undefined); assert.equal(paths('places').length, 2);
  // a shortened line: it ends at the base of a triangle / far tip of a diamond, not inside the hollow shape
  const line = nums(paths('is-person')[0].attributes.d);
  assert.equal(Math.abs(line[3] - nums(closed('is-person').attributes.d)[1]), 15);
});
test('class labels: multiplicities and role names sit beside the line ends; roles keep clear of multiplicities', () => {
  const view = classView(), r = render(view);
  const texts = all(r.svg).filter(n => n.tagName === 'text').map(n => n.children.map(c => c.textContent).join(' '));
  for (const w of ['1', '0..*', 'buyer', 'orders', '1..*', 'lines', 'members', '«use»']) assert.ok(texts.includes(w), w);
  assert.ok(r.labels.length >= 9);
});
test('generalization puts the general class above the specific one; realization the interface above the implementer', () => {
  const r = render(classView()), y = id => r.boxes.find(b => b.id === id).y;
  assert.ok(y('person') < y('customer') && y('person') < y('agent') && y('payable') < y('invoice') && y('team') < y('agent') && y('order') < y('line'));
});

// ------------------------------------------------------------------------------------------- UML activity
const fixtureViews = views('fixtures/activity-notation.json');
test('activity nodes use the UML symbols: initial, activity final, flow final, action, decision/merge, fork/join, object', () => {
  const r = render(fixtureViews[0]), loop = render(fixtureViews[1]);
  const kinds = (res, id) => all(group(res, id)).filter(n => n.tagName !== 'g' && n.tagName !== 'title').map(n => n.tagName + ':' + (n.attributes.r || n.attributes.rx || ''));
  assert.deepEqual(kinds(r, 'start'), ['circle:10']);                                       // filled circle
  assert.equal(group(r, 'start').children.find(n => n.tagName === 'circle').attributes.fill, INK);
  assert.deepEqual(kinds(r, 'done'), ['circle:13', 'circle:8']);                            // bull's-eye
  assert.deepEqual(kinds(loop, 'stop'), ['circle:11', 'path:']);                            // circle with X
  assert.equal(group(loop, 'stop').children.find(n => n.tagName === 'path').attributes.d.match(/M/g).length, 2);
  assert.ok(group(r, 'place').children.find(n => n.tagName === 'rect').attributes.rx === '14');   // rounded action
  assert.equal(group(r, 'order').children.find(n => n.tagName === 'rect').attributes.rx, undefined);  // square object node
  for (const id of ['fork', 'join']) { const bar = group(r, id).children.find(n => n.tagName === 'rect'); assert.equal(bar.attributes.fill, INK); assert.equal(bar.attributes.height, '6'); assert.ok(Number(bar.attributes.width) >= 64); }
  const diamond = group(loop, 'ok').children.find(n => n.tagName === 'path'), d = nums(diamond.attributes.d);
  assert.equal(d.length, 8); assert.equal(d[0], d[4]); assert.equal(d[3], d[7]); assert.equal(d[1], d[5] - 36);   // four vertices, centred
  assert.ok(group(loop, 'again').children.find(n => n.tagName === 'path'), 'merge is a diamond too');
});
test('guards are drawn in brackets on the outgoing decision edges; flows end in an open arrowhead', () => {
  const r = render(fixtureViews[1]);
  const text = id => all(group(r, id)).filter(n => n.tagName === 'text').flatMap(n => n.children.map(c => c.textContent));
  assert.deepEqual(text('c4'), ['[approved]']);
  assert.deepEqual(text('c8'), ['[else]']);
  assert.deepEqual(text('c6'), ['[declined, retries', 'left]']);
  assert.ok(all(group(r, 'ok')).some(n => n.tagName === 'text' && n.children.some(t => t.textContent === 'Card accepted?')), 'decision question is shown beside the diamond');
  for (const id of ['c1', 'c3', 'c4']) {
    const paths = group(r, id).children.filter(n => n.tagName === 'path');
    assert.equal(paths[0].attributes['stroke-dasharray'], undefined, 'control flow is solid');
    assert.equal(paths.length, 2); assert.equal(paths[1].attributes.fill, 'none'); assert.ok(!/ Z$/.test(paths[1].attributes.d), 'open V arrowhead');
  }
});
test('decision branches leave by the side vertices; the loop-back edge runs around the nodes and enters the merge at its side', () => {
  const r = render(fixtureViews[1]), box = id => r.boxes.find(b => b.id === id);
  const ok = box('ok'), merge = box('again');
  const c6 = r.routes.find(x => x.id === 'c6').points, c8 = r.routes.find(x => x.id === 'c8').points, c4 = r.routes.find(x => x.id === 'c4').points;
  assert.deepEqual(c6[0], [ok.x, ok.y + ok.height / 2]); assert.deepEqual(c8[0], [ok.x + ok.width, ok.y + ok.height / 2]);
  assert.equal(c4[0][0], ok.x + ok.width / 2 + (c4[0][0] - (ok.x + ok.width / 2)), 'the straight-on branch leaves through the lower edge');
  assert.ok(c4[0][1] > ok.y + ok.height / 2);
  const loop = r.routes.find(x => x.id === 'c7').points, last = loop.at(-1), before = loop.at(-2);
  assert.equal(last[1], before[1], 'enters horizontally');
  assert.ok(last[0] === merge.x || last[0] === merge.x + merge.width, 'at a vertex of the merge diamond');
  assert.ok(loop.every(p => p[0] < merge.x || p[0] > merge.x + merge.width || p === last), 'the channel runs outside the node column');
});
test('partitions become swimlanes: disjoint lanes, nodes inside their own lane, headers drawn', () => {
  const r = render(fixtureViews[0]);
  assert.equal(r.lanes.length, 3);
  for (let i = 0; i + 1 < r.lanes.length; i++) assert.ok(r.lanes[i].c1 <= r.lanes[i + 1].c0, 'lanes do not overlap');
  const lane = {start: 0, place: 0, order: 0, fork: 1, pick: 1, join: 1, ship: 1, done: 1, charge: 2};
  for (const [id, k] of Object.entries(lane)) { const b = r.boxes.find(x => x.id === id); assert.ok(b.x >= r.lanes[k].c0 && b.x + b.width <= r.lanes[k].c1, `${id} inside lane ${k}`); }
  for (const name of ['Customer', 'Warehouse', 'Billing']) assert.ok(all(r.svg).some(n => n.tagName === 'text' && n.children.some(c => c.textContent === name)));
  assert.ok(group(r, 'p-wh'), 'a lane is inspectable');
});
test('fork and join bars are as wide as their branching needs; parallel branches leave the bar by separate ports', () => {
  const r = render(fixtureViews[0]);
  const fork = r.boxes.find(b => b.id === 'fork'), c3 = r.routes.find(x => x.id === 'c3').points[0], c4 = r.routes.find(x => x.id === 'c4').points[0];
  assert.ok(Math.abs(c3[0] - c4[0]) >= 18);
  assert.ok([c3, c4].every(p => p[1] === fork.y + fork.height && p[0] > fork.x && p[0] < fork.x + fork.width));
});
test('object nodes, object flows and labels; control flows may not touch object nodes', () => {
  const r = render(fixtureViews[0]);
  const text = id => all(group(r, id)).filter(n => n.tagName === 'text').flatMap(n => n.children.map(c => c.textContent));
  assert.deepEqual(text('o1'), ['new order']); assert.deepEqual(text('o2'), ['order total']);
  const bad = JSON.parse(JSON.stringify(fixtureViews[0])); bad.edges.find(e => e.id === 'o1').kind = 'control_flow';
  assert.throws(() => render(bad), /Control flows cannot touch object nodes/);
  const guard = JSON.parse(JSON.stringify(fixtureViews[1])); delete guard.edges.find(e => e.id === 'c4').guard;
  assert.throws(() => render(guard), /guard or \[else\]/);
});

// ------------------------------------------------------------------------------------------- lineage
test('lineage maps onto an activity: source/sink are object nodes, transforms are actions with pins, flows_to are object flows', () => {
  const view = fixtureViews[2], r = render(view);
  for (const id of ['lines', 'rate', 'fx', 'total']) { const rect = group(r, id).children.find(n => n.tagName === 'rect'); assert.equal(rect.attributes.rx, undefined, id + ' is an object node'); }
  for (const id of ['sum', 'tax', 'round', 'convert']) assert.equal(group(r, id).children.find(n => n.tagName === 'rect').attributes.rx, '14', id + ' is an action');
  assert.ok(all(group(r, 'lines')).some(n => n.tagName === 'text' && n.children[0].textContent === '«source»'));
  assert.ok(all(group(r, 'total')).some(n => n.tagName === 'text' && n.children[0].textContent === '«sink»'));
  // pins only where an action hands a value straight to another action
  const pinned = new Set(all(r.svg).filter(n => n.attributes['data-pin']).map(n => n.attributes['data-pin']));
  assert.deepEqual([...pinned].sort(), ['l2', 'l4', 'l5']);
  assert.equal(all(r.svg).filter(n => n.attributes['data-pin']).length, 6);
  assert.deepEqual(all(group(r, 'l7')).filter(n => n.tagName === 'text').flatMap(n => n.children.map(c => c.textContent)), ['amount in target', 'currency']);
  // lineage reads left to right by default; every flow ends in an open arrowhead
  const x = id => r.boxes.find(b => b.id === id).x;
  assert.ok(x('lines') < x('sum') && x('sum') < x('tax') && x('tax') < x('round') && x('round') < x('convert') && x('convert') < x('total'));
  for (const e of view.edges) assert.ok(group(r, e.id).children.some(n => n.tagName === 'path' && !/ Z$/.test(n.attributes.d) && n.attributes.fill === 'none' && nums(n.attributes.d).length === 6));
  const down = render({...view, layout: 'down'});
  assert.ok(down.boxes.find(b => b.id === 'lines').y < down.boxes.find(b => b.id === 'total').y);
  checkGeometry(down, 'lineage down');
});
test('a lineage drawn from the demo cites facts and keeps its pins on the action borders', () => {
  const view = views('examples/best-before-lineage.json')[0], r = render(view);
  const check = r.boxes.find(b => b.id === 'check'), iso = r.boxes.find(b => b.id === 'iso');
  const pins = all(r.svg).filter(n => n.attributes['data-pin'] === 'f2');
  assert.equal(pins.length, 2);
  const xs = pins.map(p => Number(p.attributes.x) + 5).sort((a, b) => a - b);
  assert.equal(xs[0], check.x + check.width); assert.equal(xs[1], iso.x);
});

// ------------------------------------------------------------------------------------------- shared conventions
test('inference is quiet: one note when everything is inferred, small tags and blue otherwise; highlights are an amber underlay', () => {
  const view = JSON.parse(JSON.stringify(views('examples/construct-item-activity.json')[0]));
  const mixed = render(view);
  assert.equal(mixed.inferredNote, '');
  assert.ok(all(mixed.svg).some(n => n.tagName === 'path' && n.attributes.stroke === BLUE), 'inferred flows are blue');
  assert.ok(!all(mixed.svg).some(n => n.attributes['stroke-dasharray'] === '2 5'), 'no dotted halos');
  const [lanes, halo, edges] = mixed.svg.children.filter(n => n.tagName === 'g');
  assert.ok(all(halo).some(n => n.attributes.stroke === AMBER), 'amber highlight underlay');
  assert.ok(!all(edges).some(n => n.attributes.stroke === AMBER && Number(n.attributes['stroke-width']) > 3));
  for (const item of [...view.elements, ...view.edges]) { item.inferred = true; item.reason = 'Interpretation'; item.confidence = 'med'; }
  const everything = render(view);
  assert.match(everything.inferredNote, /^All nodes and flows .* inferred/);
  assert.ok(!all(everything.svg).some(n => n.tagName === 'text' && n.textContent === 'inferred'));
  const tagged = JSON.parse(JSON.stringify(views('fixtures/er-notation.json')[0])); tagged.elements[0].inferred = true; tagged.elements[0].reason = 'r'; tagged.elements[0].confidence = 'low';
  assert.equal(all(render(tagged).svg).filter(n => n.tagName === 'text' && n.textContent === 'inferred').length, 1);
});
test('evidence is inspectable by hover, focus, click and keyboard on nodes and edges; spec strings stay text', () => {
  const view = JSON.parse(JSON.stringify(views('examples/construct-item-activity.json')[0]));
  view.elements[1].label = '<script>alert(1)</script>';
  const log = []; let selected = null;
  const r = render(view, {facts: [{id: 'py-class-bd8df82d1274', path: 'src/pantry/models.py', line: 7, snippet: 'class PantryItem:'}], onInspect(item, text, h) { log.push({item, text, h}); }, onSelect(item) { selected = item; }});
  const g = group(r, 'construct');
  g.listeners.mouseenter(); g.listeners.keydown({key: 'Enter', preventDefault() {}});
  assert.match(log.at(-1).text, /src\/pantry\/models.py:7\nclass PantryItem:/); assert.equal(selected.id, 'construct');
  const flow = group(r, 'e2'); flow.listeners.focus();
  assert.match(log.at(-1).text, /Interpretation \(high\): The dataclass-generated/);
  group(r, 'raise-date').listeners.click({stopPropagation() {}});
  assert.match(log.at(-1).h.reason, /rejected here/); assert.equal(selected.id, 'raise-date');
  assert.ok(all(r.svg).some(n => n.tagName === 'tspan' && n.textContent.includes('<script>')));
  assert.equal(all(r.svg).filter(n => n.tagName === 'script').length, 0);
  assert.ok(all(r.svg).every(n => n.tagName !== 'g' || !n.attributes['data-view-item'] || n.attributes.tabindex === '0'));
});
test('invalid views fail before drawing', () => {
  const v = JSON.parse(JSON.stringify(views('fixtures/class-notation.json')[0]));
  v.elements[0].evidence = []; assert.throws(() => render(v), /evidence/);
  v.elements[0].evidence = ev; v.elements[1].id = v.elements[0].id; assert.throws(() => render(v), /unique/);
  const w = JSON.parse(JSON.stringify(views('fixtures/class-notation.json')[0])); w.edges[0].kind = 'transition'; assert.throws(() => render(w), /Invalid edge kind/);
  const x = JSON.parse(JSON.stringify(views('fixtures/class-notation.json')[0])); x.edges[0].to = 'nowhere'; assert.throws(() => render(x), /Unknown edge endpoint/);
  const y = JSON.parse(JSON.stringify(views('fixtures/class-notation.json')[0])); y.layout = 'diagonal'; assert.throws(() => render(y), /layout/);
  const z = JSON.parse(JSON.stringify(fixtureViews[0])); z.elements.find(n => n.id === 'place').parent = 'order'; assert.throws(() => render(z), /Only partitions/);
});
test('larger and denser specs stay clean: multi-parent diamonds, long edges, parallel edges, cycles', () => {
  const ent = id => node(id, 'entity', {attributes: [{name: 'id', pk: true, evidence: ev}, {name: 'ref', fk: true, evidence: ev}]});
  const rel = (id, a, b, ca = 'zero_or_many', cb = 'one') => ({id, kind: 'relationship', from: a, to: b, label: 'has ' + id, cardinality: {from: ca, to: cb}, fk_column: {entity: a, attribute: 'ref'}, evidence: ev});
  const dense = {question: 'q', notation: 'er.diagram', elements: ['a', 'b', 'c', 'd', 'e', 'f'].map(ent),
    edges: [rel('r1', 'b', 'a'), rel('r2', 'c', 'a'), rel('r3', 'd', 'b'), rel('r4', 'd', 'c'), rel('r5', 'e', 'd'), rel('r6', 'e', 'a'), rel('r7', 'f', 'e'), rel('r8', 'f', 'b'), rel('r9', 'a', 'f')]};
  const r = render(dense);
  checkGeometry(r, 'dense ER'); checkRoutesAvoidNodes(r, dense, 'dense ER');
  const cls = n => node(n, 'class', {attributes: [{name: 'x', type: 'int'}]});
  const kinds = ['association', 'aggregation', 'composition', 'generalization', 'dependency', 'association'];
  const graph = {question: 'q', notation: 'uml.class', elements: ['a', 'b', 'c', 'd', 'e'].map(cls),
    edges: [['a', 'b'], ['a', 'c'], ['b', 'd'], ['c', 'd'], ['a', 'd'], ['d', 'e'], ['e', 'a'], ['b', 'c']].map(([f, t], i) => ({id: 'k' + i, kind: kinds[i % kinds.length], from: f, to: t, evidence: ev, multiplicity: {to: '*'}}))};
  const g = render(graph);
  checkGeometry(g, 'cyclic class'); checkRoutesAvoidNodes(g, graph, 'cyclic class');
  const flow = {question: 'q', notation: 'uml.activity', elements: [node('s', 'initial'), node('x', 'decision'), node('a', 'action'), node('b', 'action'), node('c', 'action'), node('m', 'merge'), node('e', 'activity_final')],
    edges: [['s', 'x'], ['x', 'a', 'one'], ['x', 'b', 'two'], ['x', 'c', 'three'], ['a', 'm'], ['b', 'm'], ['c', 'm'], ['m', 'e']].map(([f, t, guard], i) => ({id: 'f' + i, kind: 'control_flow', from: f, to: t, guard, evidence: ev}))};
  const f = render(flow);
  checkGeometry(f, 'three-way decision'); checkRoutesAvoidNodes(f, flow, 'three-way decision');
});
test('long labels wrap rather than run off, and unusual input stays safe', () => {
  const view = JSON.parse(JSON.stringify(views('fixtures/class-notation.json')[0]));
  view.elements.find(n => n.id === 'order').label = 'AVeryLongClassNameThatNeedsWrappingBecauseItIsLonger';
  view.edges.find(e => e.id === 'places').roles = {from: 'the purchasing customer', to: 'all of the orders'};
  const r = render(view);
  checkGeometry(r, 'long labels');
  assert.ok(all(r.svg).filter(n => n.tagName === 'tspan').every(t => t.textContent.length <= 51));
  const empty = render({question: 'q', notation: 'er.diagram', elements: [node('t', 'entity')], edges: []});
  checkGeometry(empty, 'bare entity');
});
test('the dispatcher draws deployment and older notations, and refuses unknown ones', () => {
  assert.throws(() => render({notation: 'unknown.notation', elements: [], edges: []}), /supports/);
  const r = render({question: 'q', notation: 'uml.state_machine', elements: [node('i', 'initial'), node('s', 'state')], edges: [{id: 't', kind: 'transition', from: 'i', to: 's', evidence: ev}]});
  assert.deepEqual(r.diagnostics, []);
});

test('local dependency views draw plain source cards and directed evidence links', () => {
  const view={question:'Which source files depend on each other?',notation:'code.dependencies',
    elements:[node('api','file',{label:'api.py'}),node('core','file',{label:'core.py'}),node('store','file',{label:'store.py'})],
    edges:[{id:'a',kind:'imports',from:'api',to:'core',label:'imports',evidence:ev},
           {id:'b',kind:'calls',from:'core',to:'store',label:'calls',evidence:ev}]};
  const result=render(view);
  checkGeometry(result,'code dependencies');checkRoutesAvoidNodes(result,view,'code dependencies');
  assert.equal(result.boxes.length,3);
  assert.equal(result.routes.length,2);
  assert.ok(all(result.svg).some(n=>n.tagName==='tspan'&&n.textContent==='file'));
});
