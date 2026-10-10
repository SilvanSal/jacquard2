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
test('spec strings stay text, evidence inspection is accessible, and IDs are unique per render',()=>{
  let inspected=null;const v=seq([message(1)]);v.elements[0].label='<script>alert(1)</script>';
  const a=ItineraryViews.render(v,{onInspect(item,text){inspected={item,text};}}),b=ItineraryViews.render(v);
  assert.ok(all(a.svg).some(n=>n.tagName==='tspan'&&n.textContent.includes('<script>')));assert.equal(all(a.svg).filter(n=>n.tagName==='script').length,0);
  const group=all(a.svg).find(n=>n.attributes['data-view-item']==='a');group.listeners.focus();assert.equal(inspected.item.id,'a');assert.match(inspected.text,/src\/example.py:1/);
  const aIDs=all(a.svg).filter(n=>n.attributes.id).map(n=>n.attributes.id);const bIDs=all(b.svg).filter(n=>n.attributes.id).map(n=>n.attributes.id);assert.ok(!aIDs.some(id=>bIDs.includes(id)));
});
test('invalid or unsupported diagrams fail before drawing',()=>{
  assert.throws(()=>ItineraryViews.render({notation:'uml.class',elements:[],edges:[]}),/supports/);
  const v=seq([message(2)]);assert.throws(()=>ItineraryViews.render(v),/ascending/);
  v.edges=[message(1)];v.elements[0].evidence=[];assert.throws(()=>ItineraryViews.render(v),/evidence/);
  v.elements[0].evidence=ev;v.elements[1].id='a';assert.throws(()=>ItineraryViews.render(v),/unique/);
});
test('canonical numbered sequence labels work without extra order fields',()=>{
  const m=message(1);delete m.order;m.label='1: work()';const v=seq([m]);const before=JSON.stringify(v);
  assert.equal(ItineraryViews.render(v).diagnostics.length,0);assert.equal(JSON.stringify(v),before);
  assert.ok(all(ItineraryViews.render(v).svg).some(n=>n.tagName==='tspan'&&n.textContent==='1: work()'));
});
