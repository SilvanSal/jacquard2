/* Synthetic notation fixtures: these test BPMN symbols and semantics, not project behavior. */
const test = require('node:test');
const assert = require('node:assert/strict');

class Node {
  constructor(tag) { this.tagName = tag; this.attributes = {}; this.children = []; this.textContent = ''; this.listeners = {}; }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  append(...nodes) { this.children.push(...nodes); }
  addEventListener(name, fn) { this.listeners[name] = fn; }
}
global.document = {createElementNS(ns, tag) { assert.equal(ns, 'http://www.w3.org/2000/svg'); return new Node(tag); }};
require('./bpmn.js');

const ev = [{path: 'src/process.py', line: 3, snippet: 'evidenced()'}];
const node = (id, kind, extra = {}) => ({id, kind, label: id, evidence: ev, ...extra});
const edge = (id, kind, from, to, extra = {}) => ({id, kind, from, to, evidence: ev, ...extra});
function all(n) { return [n, ...n.children.flatMap(all)]; }
function simple() {
  return {question: 'How does this process work?', notation: 'bpmn.process',
    elements: [node('p', 'pool', {label: 'Applicant'}), node('l', 'lane', {parent: 'p', label: 'Requester'}),
      node('start', 'start_event', {parent: 'l', trigger: 'none'}), node('work', 'task', {parent: 'l', type: 'user', label: 'Complete form'}),
      node('end', 'end_event', {parent: 'l', trigger: 'none'})],
    edges: [edge('s1', 'sequence_flow', 'start', 'work'), edge('s2', 'sequence_flow', 'work', 'end')]};
}

test('simple process draws participant/lane, start/end events and filled sequence arrows', () => {
  const result = ItineraryBPMN.render(simple());
  const tree = all(result.svg);
  assert.ok(tree.some(n => n.attributes['data-view-item'] === 'p'));
  assert.ok(tree.some(n => n.attributes['data-view-item'] === 'l'));
  for (const id of ['start', 'end']) {
    const event = tree.find(n => n.attributes['data-view-item'] === id);
    assert.ok(event.children.some(n => n.tagName === 'circle'));
  }
  assert.equal(tree.filter(n => n.tagName === 'path' && / Z$/.test(n.attributes.d || '')).length, 2); // two closed flow heads
  const flow = tree.find(n => n.attributes['data-view-item'] === 's1');
  const route = flow.children.find(n => n.tagName === 'path' && /H/.test(n.attributes.d || '')).attributes.d;
  assert.match(route, /^M338 147 H430$/); // circle port to task border, not layout-box edge
  const task = tree.find(n => n.attributes['data-view-item'] === 'work');
  const taskBox = result.boxes.find(b => b.id === 'work');
  assert.ok(task.children.some(n => n.tagName === 'circle' && Number(n.attributes.cx) === taskBox.x + 18)); // user icon upper-left
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.width > 400 && result.height > 200);
});

test('supported task types draw their BPMN markers and unknown task types fail', () => {
  const v = simple();
  const taskTypes = ['user', 'service', 'manual', 'send', 'receive', 'script'];
  const flow = v.elements.find(n => n.id === 'work');
  flow.type = taskTypes[0];
  const extra = taskTypes.slice(1).map((type, i) => node('t' + i, 'task', {parent: 'l', type}));
  v.elements.splice(3, 0, ...extra);
  v.edges = [];
  let previous = 'start';
  for (const n of [...extra, flow, v.elements.find(n => n.id === 'end')]) {
    v.edges.push(edge('f' + v.edges.length, 'sequence_flow', previous, n.id)); previous = n.id;
  }
  const result = ItineraryBPMN.render(v);
  assert.equal(result.boxes.filter(b => /^t\d+$/.test(b.id) || b.id === 'work').length, 6);
  assert.ok(all(result.svg).some(n => n.tagName === 'polygon')); // standard gear/tooth marker
  const bad = simple(); bad.elements.find(n => n.id === 'work').type = 'business_rule';
  assert.throws(() => ItineraryBPMN.render(bad), /unsupported task type/);
});

test('event definitions use standard message, timer, error and signal marks', () => {
  const v = simple();
  const event = v.elements.find(n => n.id === 'work');
  event.kind = 'intermediate_event'; event.trigger = 'timer';
  v.elements.splice(3, 0, node('msg', 'intermediate_event', {parent: 'l', trigger: 'message'}));
  v.elements.splice(4, 0, node('sig', 'intermediate_event', {parent: 'l', trigger: 'signal'}));
  v.edges = [edge('a', 'sequence_flow', 'start', 'msg'), edge('b', 'sequence_flow', 'msg', 'sig'),
    edge('c', 'sequence_flow', 'sig', 'work'), edge('d', 'sequence_flow', 'work', 'end')];
  const tree = all(ItineraryBPMN.render(v).svg);
  assert.ok(tree.some(n => n.tagName === 'rect')); // message envelope
  assert.ok(tree.some(n => n.tagName === 'path' && /L/.test(n.attributes.d || ''))); // signal triangle
  assert.ok(tree.filter(n => n.tagName === 'circle').length >= 10); // double-ring events and timer clock
  const error = simple(); error.elements.find(n => n.id === 'end').trigger = 'error';
  assert.ok(all(ItineraryBPMN.render(error).svg).some(n => n.tagName === 'path' && /L/.test(n.attributes.d || '')));
});

test('exclusive and parallel gateways use BPMN diamonds and markers with branch labels', () => {
  const p = node('p', 'pool'), lane = node('l', 'lane', {parent: 'p'});
  const elements = [p, lane, node('s', 'start_event', {parent: 'l'}), node('x', 'exclusive_gateway', {parent: 'l'}),
    node('a', 'task', {parent: 'l', type: 'service'}), node('b', 'task', {parent: 'l', type: 'script'}),
    node('j', 'parallel_gateway', {parent: 'l'}), node('e', 'end_event', {parent: 'l'})];
  const edges = [edge('1', 'sequence_flow', 's', 'x'), edge('2', 'sequence_flow', 'x', 'a', {guard: 'approved'}),
    edge('3', 'sequence_flow', 'x', 'b', {default: true}), edge('4', 'sequence_flow', 'a', 'j'),
    edge('5', 'sequence_flow', 'b', 'j'), edge('6', 'sequence_flow', 'j', 'e')];
  const rendered = ItineraryBPMN.render({notation: 'bpmn.process', elements, edges});
  const tree = all(rendered.svg);
  assert.ok(tree.some(n => n.tagName === 'path' && /Z/.test(n.attributes.d || '')));
  assert.ok(tree.some(n => n.tagName === 'text' && n.children.some(t => t.textContent === 'approved')));
  assert.ok(tree.some(n => n.tagName === 'text' && n.children.some(t => t.textContent === 'default')));
  const gatewayBox = rendered.boxes.find(b => b.id === 'x');
  const guardedPath = tree.find(n => n.attributes['data-view-item'] === '2').children.find(n => n.tagName === 'path' && /H/.test(n.attributes.d || ''));
  const defaultGroup = tree.find(n => n.attributes['data-view-item'] === '3');
  const defaultPath = defaultGroup.children.find(n => n.tagName === 'path' && /V/.test(n.attributes.d || ''));
  const defaultSlash = defaultGroup.children.find(n => n.tagName === 'path' && /L/.test(n.attributes.d || '') && !/Z/.test(n.attributes.d || ''));
  const defaultCaption = defaultGroup.children.find(n => n.tagName === 'text' && n.children.some(t => t.textContent === 'default'));
  const gatewayLabel = tree.find(n => n.attributes['data-view-item'] === 'x').children.find(n => n.tagName === 'text');
  assert.match(guardedPath.attributes.d, new RegExp(`^M${gatewayBox.cx + 31} ${gatewayBox.cy} `));
  assert.match(defaultPath.attributes.d, new RegExp(`^M${gatewayBox.cx} ${gatewayBox.cy + 31} V`));
  assert.match(defaultSlash.attributes.d, new RegExp(`^M${gatewayBox.cx - 4} ${gatewayBox.cy + 50} L${gatewayBox.cx + 4} ${gatewayBox.cy + 36}$`));
  assert.equal(Number(defaultCaption.attributes.y), gatewayBox.cy + 61); // above lower channel, clear of target task label
  assert.equal(Number(gatewayLabel.attributes.y), gatewayBox.y - 8); // above the gateway, clear of default vertical segment
  const invalid = {notation: 'bpmn.process', elements, edges: edges.map(e => e.id === '3' ? {...e, default: false} : e)};
  assert.throws(() => ItineraryBPMN.render(invalid), /guards on all branches/);
  elements.find(n => n.id === 'j').kind = 'inclusive_gateway';
  assert.ok(all(ItineraryBPMN.render({notation: 'bpmn.process', elements, edges}).svg).some(n => n.tagName === 'circle' && n.attributes.r === '10'));
});

test('task label is below the icon row and tallens the box when it wraps', () => {
  const v = simple();
  v.elements.find(n => n.id === 'work').label = 'Complete request and verify supporting information';
  const rendered = ItineraryBPMN.render(v);
  const tree = all(rendered.svg), task = tree.find(n => n.attributes['data-view-item'] === 'work');
  const box = rendered.boxes.find(b => b.id === 'work');
  const icon = task.children.find(n => n.tagName === 'circle');
  const text = task.children.find(n => n.tagName === 'text');
  assert.ok(box.height > 68);
  assert.ok(Number(text.attributes.y) > Number(icon.attributes.cy) + 20);
  assert.ok(Number(text.attributes.x) > Number(icon.attributes.cx));
});

test('event-based gateways lead only to catching message/timer/signal events', () => {
  const elements = [node('p', 'pool'), node('l', 'lane', {parent: 'p'}), node('s', 'start_event', {parent: 'l'}),
    node('g', 'event_based_gateway', {parent: 'l'}), node('timer', 'intermediate_event', {parent: 'l', trigger: 'timer'}),
    node('signal', 'intermediate_event', {parent: 'l', trigger: 'signal'}), node('a', 'task', {parent: 'l', type: 'service'}),
    node('b', 'task', {parent: 'l', type: 'user'}), node('end', 'end_event', {parent: 'l'})];
  const edges = [edge('0', 'sequence_flow', 's', 'g'), edge('1', 'sequence_flow', 'g', 'timer'),
    edge('2', 'sequence_flow', 'g', 'signal'), edge('3', 'sequence_flow', 'timer', 'a'),
    edge('4', 'sequence_flow', 'signal', 'b'), edge('5', 'sequence_flow', 'a', 'end'), edge('6', 'sequence_flow', 'b', 'end')];
  const tree = all(ItineraryBPMN.render({notation: 'bpmn.process', elements, edges}).svg);
  const gateway = tree.find(n => n.attributes['data-view-item'] === 'g');
  assert.equal(gateway.children.filter(n => n.tagName === 'circle').length, 2); // double-ring event gateway
  const gatewayFlow = tree.find(n => n.attributes['data-view-item'] === '0').children.find(n => n.tagName === 'path' && /H/.test(n.attributes.d || ''));
  assert.match(gatewayFlow.attributes.d, /^M338 147 H465$/); // event circle and gateway diamond ports
  elements.find(n => n.id === 'signal').trigger = 'none';
  assert.throws(() => ItineraryBPMN.render({notation: 'bpmn.process', elements, edges}), /event-based gateways must lead/);
});

test('collapsed subprocess uses the BPMN plus marker; unsupported event contexts fail clearly', () => {
  let v = simple(); v.elements.find(n => n.id === 'work').kind = 'subprocess';
  const tree = all(ItineraryBPMN.render(v).svg);
  assert.ok(tree.some(n => n.tagName === 'rect' && n.attributes.width === '16'));
  v.elements.find(n => n.id === 'start').trigger = 'error';
  assert.throws(() => ItineraryBPMN.render(v), /event-subprocess context/);
  v = simple(); v.elements.find(n => n.id === 'end').trigger = 'timer';
  assert.throws(() => ItineraryBPMN.render(v), /timer end events/);
});

test('message flows cross pools with dashed line, open source circle and open arrowhead', () => {
  const elements = [node('p1', 'pool'), node('l1', 'lane', {parent: 'p1'}), node('s1', 'start_event', {parent: 'l1'}),
    node('a', 'task', {parent: 'l1', type: 'send'}), node('e1', 'end_event', {parent: 'l1'}),
    node('p2', 'pool'), node('l2', 'lane', {parent: 'p2'}), node('s2', 'start_event', {parent: 'l2'}),
    node('b', 'task', {parent: 'l2', type: 'receive'}), node('e2', 'end_event', {parent: 'l2'})];
  const edges = [edge('a1', 'sequence_flow', 's1', 'a'), edge('a2', 'sequence_flow', 'a', 'e1'),
    edge('b1', 'sequence_flow', 's2', 'b'), edge('b2', 'sequence_flow', 'b', 'e2'),
    edge('msg', 'message_flow', 'a', 'b', {label: 'Request'})];
  const tree = all(ItineraryBPMN.render({notation: 'bpmn.process', elements, edges}).svg);
  const msg = tree.find(n => n.attributes['data-view-item'] === 'msg');
  assert.ok(msg.children.some(n => n.tagName === 'path' && n.attributes['stroke-dasharray'] === '7 5'));
  assert.ok(msg.children.some(n => n.tagName === 'circle' && n.attributes.r === '4'));
  assert.ok(msg.children.some(n => n.tagName === 'path' && (n.attributes.d || '').includes('L')));
  const samePool = {...edges[4], to: 'e1'};
  assert.throws(() => ItineraryBPMN.render({notation: 'bpmn.process', elements, edges: [...edges.slice(0, 4), samePool]}), /different pools/);
});

test('same-lane skip flows route through a margin channel and default slash follows source port', () => {
  const v = simple();
  v.edges.push(edge('skip', 'sequence_flow', 'start', 'end', {default: true}));
  const tree = all(ItineraryBPMN.render(v).svg);
  const skip = tree.find(n => n.attributes['data-view-item'] === 'skip');
  const route = skip.children.find(n => n.tagName === 'path' && /V/.test(n.attributes.d || '')).attributes.d;
  assert.match(route, /V76 H/); // laneTop margin, above all flow symbols
  const slash = skip.children.find(n => n.tagName === 'path' && /L/.test(n.attributes.d || '') && !/Z/.test(n.attributes.d || '') && n.attributes.d !== route);
  assert.ok(slash);
  assert.match(slash.attributes.d, /M346 154 L354 140/); // 12 px beyond event port
});

test('throwing message/signal event markers are filled while catching markers remain hollow', () => {
  const v = simple();
  v.elements.find(n => n.id === 'work').kind = 'intermediate_event';
  v.elements.find(n => n.id === 'work').trigger = 'message';
  v.elements.find(n => n.id === 'end').trigger = 'signal';
  v.edges = [edge('a', 'sequence_flow', 'start', 'work'), edge('b', 'sequence_flow', 'work', 'end')];
  const tree = all(ItineraryBPMN.render(v).svg);
  const catching = tree.find(n => n.attributes['data-view-item'] === 'work');
  const throwing = tree.find(n => n.attributes['data-view-item'] === 'end');
  assert.equal(catching.children.find(n => n.tagName === 'rect').attributes.fill, 'white');
  assert.equal(throwing.children.find(n => n.tagName === 'path' && /Z/.test(n.attributes.d || '')).attributes.fill, '#22252a');
  v.elements.find(n => n.id === 'work').throwing = true;
  const explicit = all(ItineraryBPMN.render(v).svg).find(n => n.attributes['data-view-item'] === 'work');
  assert.equal(explicit.children.find(n => n.tagName === 'rect').attributes.fill, '#22252a');
});

test('black-box pool can be the other participant in a message flow', () => {
  const elements = [node('p1', 'pool'), node('l1', 'lane', {parent: 'p1'}), node('s', 'start_event', {parent: 'l1'}),
    node('work', 'task', {parent: 'l1', type: 'send'}), node('end', 'end_event', {parent: 'l1'}), node('external', 'pool', {label: 'External participant'})];
  const edges = [edge('a', 'sequence_flow', 's', 'work'), edge('b', 'sequence_flow', 'work', 'end'),
    edge('message', 'message_flow', 'work', 'external')];
  const result = ItineraryBPMN.render({notation: 'bpmn.process', elements, edges});
  assert.ok(result.boxes.some(b => b.id === 'external'));
});

test('data association stays dotted and has no arrowhead', () => {
  const v = simple();
  v.elements.push(node('data', 'data_object', {parent: 'l', label: 'Form'}));
  v.edges.push(edge('assoc', 'association', 'work', 'data'));
  const tree = all(ItineraryBPMN.render(v).svg), g = tree.find(n => n.attributes['data-view-item'] === 'assoc');
  const path = g.children.find(n => n.tagName === 'path');
  assert.equal(path.attributes['stroke-dasharray'], '2 4');
  assert.equal(path.attributes['marker-end'], undefined);
});

test('inference, highlight, evidence inspection and keyboard selection stay accessible', () => {
  const v = simple();
  v.edges[0].inferred = true; v.edges[0].reason = 'Static role interpretation'; v.edges[0].confidence = 'med';
  v.highlight = [{ref: 's2', reason: 'Focus this transition', evidence: ev}];
  let inspected = null, selected = null;
  const result = ItineraryBPMN.render(v, {onInspect(item, detail, highlight) { inspected = {item, detail, highlight}; }, onSelect(item) { selected = item; }});
  const first = all(result.svg).find(n => n.attributes['data-view-item'] === 's1');
  first.listeners.focus(); first.listeners.keydown({key: 'Enter', preventDefault() {}});
  assert.equal(inspected.item.id, 's1'); assert.match(inspected.detail, /src\/process.py:3/); assert.equal(selected.id, 's1');
  assert.ok(first.children.some(n => n.tagName === 'path' && n.attributes['stroke-dasharray'] === '2 5'));
  const highlighted = all(result.svg).find(n => n.attributes['data-view-item'] === 's2');
  assert.match(highlighted.children[0].textContent, /Highlighted: Focus this transition/);
});

test('invalid boundary events, expanded subprocesses, disconnected flow and invalid edge scope fail', () => {
  let v = simple(); v.elements.push(node('boundary', 'boundary_event', {parent: 'work'}));
  assert.throws(() => ItineraryBPMN.render(v), /boundary events are unsupported/);
  v = simple(); v.elements.find(n => n.id === 'work').kind = 'subprocess';
  v.elements.push(node('inside', 'task', {parent: 'work', type: 'script'}));
  assert.throws(() => ItineraryBPMN.render(v), /expanded subprocess contents are unsupported/);
  v = simple(); v.edges.pop();
  assert.throws(() => ItineraryBPMN.render(v), /not reachable from the pool start|cannot reach an end event|no outgoing sequence flow/);
  v = simple(); v.edges[1] = edge('s2', 'message_flow', 'work', 'end');
  assert.throws(() => ItineraryBPMN.render(v), /different pools/);
  v = simple(); v.elements.find(n => n.id === 'l').parent = 'work';
  v.elements.find(n => n.id === 'work').parent = 'l';
  assert.throws(() => ItineraryBPMN.render(v), /containment cycle/);
});
