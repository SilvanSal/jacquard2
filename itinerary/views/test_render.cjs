/* Minimal DOM fixture: test SVG semantics without downloading browser libraries. */
const test = require('node:test');
const assert = require('node:assert/strict');
class Node {
  constructor(tag){this.tagName=tag;this.attributes={};this.children=[];this.textContent='';this.listeners={};}
  setAttribute(key,value){this.attributes[key]=String(value);}
  append(...nodes){this.children.push(...nodes);}
  addEventListener(name,fn){this.listeners[name]=fn;}
}
global.document={createElementNS(ns,tag){assert.equal(ns,'http://www.w3.org/2000/svg');return new Node(tag);}};
require('./render.js');
require('./deployment.js');
const ev=[{path:'src/example.py',line:1,snippet:'recorded()'}];
const node=(id,kind,extra={})=>({id,kind,label:id,evidence:ev,...extra});
const edge=(id,from,to,extra={})=>({id,from,to,evidence:ev,...extra});
function all(n){return [n,...n.children.flatMap(all)];}
function seq(messages,elements){return {question:'What happens?',notation:'uml.sequence',elements:elements||[node('a','lifeline'),node('b','lifeline')],edges:messages};}
const message=(i,sort='synch',from='a',to='b')=>edge('m'+i,from,to,{kind:'message',order:i,sort,label:'work()'});
test('sequence preserves UML message arrow and dash meanings, including inference',()=>{
  const v=seq([message(1),message(2,'asynch'),{...message(3,'reply','b','a'),inferred:true,reason:'Static receiver annotation',confidence:'med'}]);
  const result=ItineraryViews.render(v);const paths=all(result.svg).filter(n=>n.tagName==='path'&&n.attributes['marker-end']);
  assert.equal(paths.length,3);assert.match(paths[0].attributes['marker-end'],/filled/);assert.match(paths[1].attributes['marker-end'],/open/);
  assert.equal(paths[2].attributes['stroke-dasharray'],'6 4');assert.match(paths[2].attributes['marker-end'],/open/);
  assert.equal(result.diagnostics.length,0);
});
test('create starts lifeline at message; delete terminates with an X',()=>{
  const r=ItineraryViews.render(seq([message(1,'create'),message(2,'delete')]));
  const group=all(r.svg).find(n=>n.attributes['data-view-item']==='b');
  const head=group.children.find(n=>n.tagName==='rect');const line=group.children.find(n=>n.tagName==='line');
  assert.ok(Number(head.attributes.y)>36);assert.ok(Number(line.attributes.y2)<r.height-25);
  assert.ok(all(r.svg).some(n=>n.tagName==='path'&&/M.* L.* M.* L/.test(n.attributes.d||'')));
});
test('fragments draw standard interaction frame and operand separator',()=>{
  for(const operator of ['alt','opt','loop','par','break']){
    const ops=operator==='alt'||operator==='par'?[{guard:'ok',from_order:1,to_order:1},{guard:'else',from_order:2,to_order:2}]:[{guard:'ready',from_order:1,to_order:2}];
    const result=ItineraryViews.render(seq([message(1),message(2,'reply','b','a')],[node('a','lifeline'),node('b','lifeline'),node('f','fragment',{operator,operands:ops})]));
    const frame=all(result.svg).find(n=>n.attributes['data-view-item']==='f');assert.ok(frame.children.some(n=>n.tagName==='rect'));
    if(ops.length===2)assert.ok(frame.children.some(n=>n.tagName==='line'&&n.attributes['stroke-dasharray']));
  }
});
test('state machine renders initial, rounded state, final bullseye and transition syntax',()=>{
  const result=ItineraryViews.render({question:'Which states?',notation:'uml.state_machine',elements:[node('i','initial'),node('s','state',{entry:'validate()'}),node('f','final')],edges:[edge('t1','i','s',{kind:'transition'}),edge('t2','s','f',{kind:'transition',trigger:'save',guard:'valid',effect:'persist()'})]});
  const nodes=all(result.svg);assert.ok(nodes.some(n=>n.tagName==='rect'&&n.attributes.rx==='13'));assert.equal(nodes.filter(n=>n.tagName==='circle').length,3);
  assert.ok(nodes.filter(n=>n.tagName==='text').some(n=>n.children.map(c=>c.textContent).join(' ')==='save [valid] / persist()'));assert.deepEqual(result.diagnostics,[]);
});
test('composite state packs nested region without node overlaps',()=>{
  const result=ItineraryViews.render({question:'Nested?',notation:'uml.state_machine',elements:[node('i','initial'),node('outer','state'),node('ci','initial',{parent:'outer'}),node('inner','state',{parent:'outer'}),node('cf','final',{parent:'outer'})],edges:[edge('a','i','outer',{kind:'transition'}),edge('b','ci','inner',{kind:'transition'}),edge('c','inner','cf',{kind:'transition'})]});
  assert.deepEqual(result.diagnostics,[]);
});
test('C4 shows type, technology and described relationship',()=>{
  const r=ItineraryViews.render({question:'Where?',notation:'c4.component',elements:[node('s','software_system'),node('c','component',{parent:'s',technology:'Python'})],edges:[edge('r','c','s',{kind:'relationship',description:'Stores records'})]});
  assert.ok(all(r.svg).some(n=>n.tagName==='tspan'&&n.textContent.includes('Python')));assert.deepEqual(r.diagnostics,[]);
});
test('C4 and UML deployment render nested nodes, instances, artifacts and evidenced links',()=>{
  const elements=[
    node('region','deployment_node',{label:'EU region',technology:'Cloud provider',environment:'Production'}),
    node('cluster','deployment_node',{parent:'region',label:'App cluster',technology:'Kubernetes',environment:'Production'}),
    node('db','deployment_node',{parent:'region',label:'Database service',technology:'Managed SQL',environment:'Production'}),
    node('api','container_instance',{parent:'cluster',label:'Pantry API',technology:'Python'}),
    node('image','artifact',{parent:'cluster',label:'pantry-api:1.4'}),
    node('volume','artifact',{parent:'db',label:'pantry-data'}),
  ];
  for(const notation of ['c4.deployment','uml.deployment']) {
    const kind=notation==='c4.deployment'?'relationship':'communication_path'; let selected=null, inspected=null;
    const r=ItineraryViews.render({question:'Where does it run?',notation,elements,edges:[edge('serves','api','db',{kind,label:'TLS / SQL',protocol:'TLS'})]},
      {onSelect(item){selected=item;},onInspect(item,text){inspected={item,text};}});
    const nodes=all(r.svg), ids=nodes.filter(n=>n.attributes['data-view-item']).map(n=>n.attributes['data-view-item']);
    for(const id of ['region','cluster','db','api','image','volume','serves']) assert.ok(ids.includes(id),id+' is accessible');
    assert.ok(nodes.some(n=>n.tagName==='tspan'&&n.textContent==='Kubernetes'));
    assert.ok(nodes.some(n=>n.tagName==='text'&&n.textContent==='ARTIFACT'));
    const relationship=nodes.find(n=>n.attributes['data-view-item']==='serves');
    relationship.listeners.keydown({key:'Enter',preventDefault(){}});
    assert.equal(selected.id,'serves');assert.equal(inspected.item.id,'serves');assert.match(inspected.text,/src\/example.py:1/);
    assert.equal(r.diagnostics.length,0);assert.ok(r.routes.some(route=>route.id==='serves'));
  }
});
test('deployment renderer rejects validator-incompatible forms instead of drawing empty output',()=>{
  const base={question:'q',notation:'c4.deployment',elements:[node('server','deployment_node',{technology:'VM',environment:'prod'})],edges:[]};
  const clone=()=>JSON.parse(JSON.stringify(base));
  let v=clone();v.elements[0].technology='';assert.throws(()=>ItineraryViews.render(v),/technology/);
  v=clone();v.elements.push(node('artifact','artifact'));assert.throws(()=>ItineraryViews.render(v),/belong to a deployment_node/);
  v=clone();v.edges.push(edge('bad','server','missing',{kind:'relationship'}));assert.throws(()=>ItineraryViews.render(v),/Unknown edge endpoint/);
  v=clone();v.edges.push(edge('wrong','server','server',{kind:'communication_path',label:'x'}));assert.throws(()=>ItineraryViews.render(v),/Invalid deployment edge kind/);
  v=clone();v.notation='uml.deployment';v.edges.push(edge('path','server','server',{kind:'communication_path'}));assert.throws(()=>ItineraryViews.render(v),/label or protocol/);
  v=clone();v.elements[0].parent='child';v.elements.push(node('child','deployment_node',{parent:'server',technology:'VM',environment:'prod'}));assert.throws(()=>ItineraryViews.render(v),/Containment cycle/);
});
test('shared viewer deployment fixture renders parent-after-child, nested-host and self links without hidden truncation',()=>{
  const spec=JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname,'fixtures','deployment-notation.json'),'utf8'));
  assert.equal(spec.views.length,2);
  for(const view of spec.views){
    const r=ItineraryViews.render(view); assert.deepEqual(r.diagnostics,[]); assert.deepEqual(r.verify(),[]);
    assert.equal(Number(r.svg.attributes.width),r.width); assert.equal(Number(r.svg.attributes.height),r.height);
    assert.equal(r.svg.attributes.viewBox,`0 0 ${r.width} ${r.height}`);
    assert.ok(r.routes.every(route=>route.points.length>=4));
    const renderedText=all(r.svg).filter(n=>n.tagName==='tspan').map(n=>n.textContent).join(' ');
    if(view.notation==='uml.deployment'){
      assert.ok(all(r.svg).some(n=>n.attributes['data-uml-node-glyph']==='node'));
      assert.match(renderedText,/sample artifact/); assert.match(renderedText,/rather than truncation/);
      const host=r.boxes.find(b=>b.id==='host');
      assert.ok(r.routes.find(route=>route.id==='self-path').points.some(p=>p[0]>host.x+host.width));
    }
    const parent=r.boxes.find(b=>b.id=== (view.notation==='c4.deployment'?'region':'site'));
    const child=r.boxes.find(b=>b.id=== (view.notation==='c4.deployment'?'runtime':'host'));
    assert.ok(parent.x<=child.x&&parent.y<=child.y&&parent.x+parent.width>=child.x+child.width&&parent.y+parent.height>=child.y+child.height);
  }
});
test('spec strings stay text, evidence inspection is accessible, and IDs are unique per render',()=>{
  let inspected=null;const v=seq([message(1)]);v.elements[0].label='<script>alert(1)</script>';
  const a=ItineraryViews.render(v,{onInspect(item,text){inspected={item,text};}}),b=ItineraryViews.render(v);
  assert.ok(all(a.svg).some(n=>n.tagName==='tspan'&&n.textContent.includes('<script>')));assert.equal(all(a.svg).filter(n=>n.tagName==='script').length,0);
  const group=all(a.svg).find(n=>n.attributes['data-view-item']==='a');group.listeners.focus();assert.equal(inspected.item.id,'a');assert.match(inspected.text,/src\/example.py:1/);
  const aIDs=all(a.svg).filter(n=>n.attributes.id).map(n=>n.attributes.id);const bIDs=all(b.svg).filter(n=>n.attributes.id).map(n=>n.attributes.id);assert.ok(!aIDs.some(id=>bIDs.includes(id)));
});
test('invalid or unsupported diagrams fail before drawing',()=>{
  assert.throws(()=>ItineraryViews.render({notation:'unknown.notation',elements:[],edges:[]}),/supports/);
  const v=seq([message(2)]);assert.throws(()=>ItineraryViews.render(v),/ascending/);
  v.edges=[message(1)];v.elements[0].evidence=[];assert.throws(()=>ItineraryViews.render(v),/evidence/);
  v.elements[0].evidence=ev;v.elements[1].id='a';assert.throws(()=>ItineraryViews.render(v),/unique/);
});
test('canonical numbered sequence labels work without extra order fields',()=>{
  const m=message(1);delete m.order;m.label='1: work()';const v=seq([m]);const before=JSON.stringify(v);
  assert.equal(ItineraryViews.render(v).diagnostics.length,0);assert.equal(JSON.stringify(v),before);
  assert.ok(all(ItineraryViews.render(v).svg).some(n=>n.tagName==='tspan'&&n.textContent==='1: work()'));
});

// ---- Layout-quality checks (label clearance, edge corridors, quiet inference marking) ----
const fs = require('node:fs'), path = require('node:path');
const example = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'examples', name), 'utf8')).views[0];
const pathPoints = d => { const nums = d.match(/-?\d+(?:\.\d+)?/g).map(Number); const pts = []; for (let i = 0; i < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]); return pts; };
const segments = pts => pts.slice(1).map((q, i) => [pts[i], q]).filter(([p, q]) => p[0] !== q[0] || p[1] !== q[1]);
const run = (a1, a2, b1, b2) => Math.max(0, Math.min(Math.max(a1, a2), Math.max(b1, b2)) - Math.max(Math.min(a1, a2), Math.min(b1, b2)));
// Longest stretch over which two orthogonal paths run parallel closer than `sep` px.
function sharedRun(p, q, sep) {
  let longest = 0;
  for (const s of segments(p)) for (const t of segments(q)) {
    const sh = s[0][1] === s[1][1], th = t[0][1] === t[1][1];
    if (sh && th && Math.abs(s[0][1] - t[0][1]) < sep) longest = Math.max(longest, run(s[0][0], s[1][0], t[0][0], t[1][0]));
    if (!sh && !th && Math.abs(s[0][0] - t[0][0]) < sep) longest = Math.max(longest, run(s[0][1], s[1][1], t[0][1], t[1][1]));
  }
  return longest;
}
const edgePaths = svg => all(svg).filter(n => n.tagName === 'g' && n.attributes['data-view-item']).map(g => ({id: g.attributes['data-view-item'], path: g.children.find(c => c.tagName === 'path' && c.attributes['marker-end'])})).filter(e => e.path).map(e => ({id: e.id, pts: pathPoints(e.path.attributes.d)}));
const clear = (r, label) => r.lifelines.every(l => label.x >= l.x + 5 || label.x + label.width <= l.x - 5);

test('sequence labels never cross another lifeline; gaps widen for long labels', () => {
  const r = ItineraryViews.render(example('add-item.json'));
  assert.ok(r.labels.length >= 4);
  for (const l of r.labels) assert.ok(clear(r, l), l.id + ' label touches a lifeline');
  assert.deepEqual(r.diagnostics, []);
  // A very long label is wrapped and its gap widened rather than run through the next lifeline.
  const long = seq([{...message(1, 'synch', 'a', 'c'), label: '1: doTheVeryLongOperation(withSeveralArguments, andMore, andEvenMoreText)'}, message(2, 'reply', 'c', 'a')],
    [node('a', 'lifeline'), node('b', 'lifeline'), node('c', 'lifeline')]);
  const lr = ItineraryViews.render(long);
  for (const l of lr.labels) assert.ok(clear(lr, l), l.id + ' label touches a lifeline');
  const [x0, x1] = lr.lifelines.map(l => l.x);
  assert.ok(x1 - x0 > 205, 'first gap widened');
  assert.ok(all(lr.svg).filter(n => n.tagName === 'text').some(n => n.attributes['paint-order'] === 'stroke'), 'label halo fallback');
  assert.deepEqual(lr.diagnostics, []);
});

test('the label checker flags a label that would sit on a lifeline', () => {
  const r = ItineraryViews.render(seq([message(1)]));
  const probe = {x: r.lifelines[1].x - 20, width: 40};
  assert.equal(clear(r, probe), false);
});

test('state machine: parallel edges into one state keep separate corridors and labels', () => {
  const r = ItineraryViews.render(example('construct-item.json'));
  const paths = edgePaths(r.svg); assert.equal(paths.length, 6);
  for (let i = 0; i < paths.length; i++) for (let j = i + 1; j < paths.length; j++)
    assert.ok(sharedRun(paths[i].pts, paths[j].pts, 6) <= 2, paths[i].id + ' and ' + paths[j].id + ' share a corridor');
  const ends = ['name-bad', 'date-bad'].map(id => paths.find(p => p.id === id).pts.at(-1));
  assert.ok(Math.abs(ends[0][0] - ends[1][0]) >= 20 && ends[0][1] === ends[1][1], 'distinct ports on the same side of "Construction rejected"');
  const [a, b] = ['name-bad', 'date-bad'].map(id => r.labels.find(l => l.id === id));
  assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, 'labels do not overlap');
  assert.deepEqual(r.diagnostics, []);
});

test('state machine routing separates a forced shared corridor (two edges, same two states)', () => {
  const v = {question: 'Q', notation: 'uml.state_machine', elements: [node('i', 'initial'), node('a', 'state'), node('b', 'state'), node('c', 'state'), node('d', 'state')],
    edges: [edge('t0', 'i', 'a', {kind: 'transition'}), edge('t1', 'a', 'b', {kind: 'transition', trigger: 'go'}), edge('t2', 'b', 'a', {kind: 'transition', trigger: 'back'}),
      edge('t3', 'a', 'd', {kind: 'transition', trigger: 'skip'}), edge('t4', 'c', 'd', {kind: 'transition', trigger: 'next'}), edge('t5', 'a', 'd', {kind: 'transition', trigger: 'again'})]};
  const r = ItineraryViews.render(v), paths = edgePaths(r.svg);
  for (let i = 0; i < paths.length; i++) for (let j = i + 1; j < paths.length; j++)
    assert.ok(sharedRun(paths[i].pts, paths[j].pts, 6) <= 2, paths[i].id + ' and ' + paths[j].id + ' share a corridor');
  assert.deepEqual(r.diagnostics, []);
});

test('highlight overlays sit beneath every edge line', () => {
  const v = example('construct-item.json');
  const r = ItineraryViews.render(v);
  const [halo, edges] = r.svg.children.filter(n => n.tagName === 'g');
  assert.ok(halo.children.some(n => n.attributes.stroke === '#ad650b'), 'amber overlay exists in the underlay');
  assert.ok(!all(edges).some(n => n.attributes.stroke === '#ad650b' && Number(n.attributes['stroke-width']) > 3));
});

test('inferred marking is quiet: one view note when everything is inferred, small tags when mixed', () => {
  const all1 = ItineraryViews.render(example('construct-item.json'));
  assert.match(all1.inferredNote, /^All states and transitions .* inferred/);
  assert.equal(all(all1.svg).filter(n => n.tagName === 'text' && n.textContent === 'inferred').length, 0);
  assert.ok(!all(all1.svg).some(n => n.attributes['stroke-dasharray'] === '2 5'), 'no dotted halo');
  assert.ok(!all1.svg.children.filter(n => n.tagName !== 'defs').flatMap(all).some(n => n.attributes.stroke === '#315ea8' || n.attributes.fill === '#315ea8'), 'nothing is recoloured when everything is inferred');
  const mixed = ItineraryViews.render(example('add-item.json'));
  assert.equal(mixed.inferredNote, '');
  assert.equal(all(mixed.svg).filter(n => n.tagName === 'text' && n.textContent === 'inferred').length, 2);
  assert.ok(!all(mixed.svg).some(n => n.attributes['stroke-dasharray'] === '2 5'), 'no dotted halo');
  const amber = all(mixed.svg).filter(n => n.attributes.stroke === '#ad650b');
  assert.ok(amber.length > 0, 'highlight stays amber');
});
