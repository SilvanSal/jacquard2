const test = require('node:test'), assert = require('node:assert/strict');
const HG = require('./helix.js'), { create } = require('./routing-client.js');
const { Worker } = require('node:worker_threads');
const fs = require('node:fs'), vm = require('node:vm');

// Exercise the production event handlers, not just the mapping helper. Pointer-move reports button=-1;
// the handlers must retain the button pressed at the start and re-read modifiers throughout the gesture.
function pointerHarness(options = {}) {
  const handlers = {}, frames = new Map(); let frameId = 0;
  const target = { closest(selector) { return selector === '.gn, .ga' ? { dataset: { id: 'stage' } } : null; } };
  const surface = (name) => ({ addEventListener(type, fn) { (handlers[name + ':' + type] ||= []).push(fn); },
    setPointerCapture() {}, classList: { add() {}, remove() {} }, getBoundingClientRect() { return { left: 0, top: 0 }; } });
  const context = vm.createContext({ HG, window: { ItineraryHelix: HG }, host: surface('host'), svg: surface('svg'),
    document: { activeElement: null }, requestAnimationFrame(fn) { const id = ++frameId; frames.set(id, fn); return id; },
    cancelAnimationFrame(id) { frames.delete(id); } });
  vm.runInContext(`
    const W=1000, H=600, TAU=Math.PI*2, r1=x=>Math.round(x*10)/10;
    const isHelix=()=>true, visW=()=>W, bandB=()=>40, hideTip=()=>{}, apply=()=>{}, clampK=k=>k;
    const routeClient={cancel(){}}, highlight=()=>{}, orbitOf=(...args)=>typeof satPositions==='function'?satPositions(...args):[];
    let view={x:40,y:20,k:.8}, rotation=HG.DEFAULT_ANGLE, tilt=HG.DEFAULT_TILT, fitSnap={}, camMoved=false;
    let cellPhase=null, cellId=null, cellGeo=null, lensFrom=null, relFor=null, pendingRoute=null, anim=null;
    let hoverId=null, focusId=null, popId=null, tipFor=null, renderCount=0, activationCount=0;
    const n={id:'stage',kind:'stage',s:300,...HG.project(.3,0,1,rotation,tilt,.5)}, G={sx:1,K:{L:1000},scene:{current:0},nodes:[n],byId:new Map([['stage',n]])};
    function activate(){activationCount++;}
    function closePop(){} function closeCell(){} function showTip(){} function zoomAt(){}
  `, context);
  const source = fs.readFileSync(require.resolve('./graph.js'), 'utf8');
  const start = source.indexOf('    // ── pointer: pan, pinch, click ──');
  const end = source.indexOf('    // ── keyboard ──', start);
  assert.ok(start >= 0 && end > start, 'production pointer section exists');
  const anchorStart = source.indexOf('      if (camMoved && orbitAnchor) {');
  const anchorEnd = source.indexOf('      if (hadFocus)', anchorStart);
  // Use the production anchor correction too; incorrect pivots must fail screen-position assertions.
  vm.runInContext(`function render(){renderCount++; Object.assign(n,HG.project(.3,0,1,rotation,tilt,.5));
    ${source.slice(anchorStart, anchorEnd)}
  }`, context);
  vm.runInContext(source.slice(start, end) + '\nfunction snapshot(){return {view:{...view},rotation,tilt,mode:drag?.mode,anchor:orbitAnchor,renderCount,activationCount};}', context);
  if (options.tilt != null) vm.runInContext(`tilt=${Number(options.tilt)}; Object.assign(n,HG.project(.3,0,1,rotation,tilt,.5));`, context);
  return { snapshot: () => context.snapshot(), setup: code => vm.runInContext(code, context), set: values => Object.assign(context, values), event(type, changes={}) {
    const e={pointerId:1,pointerType:'mouse',button:type==='pointerdown'?0:-1,clientX:300,clientY:210,target,
      shiftKey:false,ctrlKey:false,metaKey:false,altKey:false,preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;},...changes};
    for (const fn of handlers['host:'+type] || []) { fn(e); if (e.stopped) break; }
    return e;
  }, flush() { const next=[...frames.values()]; frames.clear(); next.forEach(fn=>fn()); } };
}

test('left travels around and along the cylinder; right tilts about the grabbed object', () => {
  const left = pointerHarness(), before = left.snapshot();
  left.event('pointerdown', {button:0}); left.event('pointermove', {clientX:360,clientY:250}); left.flush();
  const travel = left.snapshot();
  assert.equal(travel.mode, 'cylinder');
  assert.equal(travel.anchor.world.x, 0); assert.equal(travel.anchor.world.z, 0);
  assert.notEqual(travel.rotation, before.rotation); assert.equal(travel.tilt, before.tilt);
  assert.equal(travel.view.k, before.view.k); assert.equal(travel.renderCount, 1);
  assert.ok(Math.abs(travel.view.x-before.view.x)<.05, 'yaw holds the cylinder axis, not the grabbed node');
  assert.ok(Math.abs(travel.view.y-before.view.y-40*Math.cos(before.tilt))<.05, 'vertical motion follows the world axis');
  left.event('pointerup'); assert.equal(left.event('click').prevented, true, 'drag must not open a node');
  const right = pointerHarness();
  right.event('pointerdown', {button:2}); right.event('pointermove', {clientX:360,clientY:250}); right.flush();
  const orbit = right.snapshot();
  assert.equal(orbit.mode, 'orbit-object'); assert.equal(orbit.anchor.id, 'stage');
  const p=HG.project(.3,0,1,orbit.rotation,orbit.tilt,.5);
  assert.ok(Math.abs(orbit.view.x+p.x*orbit.view.k-orbit.anchor.x)<.05);
  assert.ok(Math.abs(orbit.view.y+p.y*orbit.view.k-orbit.anchor.y)<.05);
  assert.equal(orbit.view.k,before.view.k);
  assert.notEqual(orbit.rotation, before.rotation); assert.notEqual(orbit.tilt, before.tilt); assert.equal(orbit.renderCount, 1);
  right.event('pointerup'); assert.equal(right.event('contextmenu').prevented, true);
});

test('right-drag object pivot and live modifier changes use the production handlers without jumping', () => {
  const h = pointerHarness(); h.event('pointerdown', {button:2});
  assert.equal(h.snapshot().anchor.id, 'stage'); assert.equal(h.snapshot().mode, 'orbit-object');
  h.event('pointermove', {clientX:340,clientY:230}); h.flush();
  const beforePan = h.snapshot();
  h.event('pointermove', {clientX:340,clientY:230,shiftKey:true});
  assert.equal(h.snapshot().mode, 'pan'); assert.deepEqual(h.snapshot().view, beforePan.view);
  h.event('pointermove', {clientX:360,clientY:240,shiftKey:true});
  assert.equal(h.snapshot().rotation, beforePan.rotation);
  assert.equal(h.snapshot().view.x, beforePan.view.x+20); assert.equal(h.snapshot().view.y, beforePan.view.y+10);
  const beforeOrbit = h.snapshot(); h.event('pointermove', {clientX:360,clientY:240});
  assert.equal(h.snapshot().mode, 'orbit-object'); assert.equal(h.snapshot().rotation, beforeOrbit.rotation);
  h.event('pointermove', {clientX:380,clientY:260}); h.flush();
  assert.notEqual(h.snapshot().rotation, beforeOrbit.rotation);
});

test('plain left and right gestures have distinct cylinder and object mappings; 2D still pans', () => {
  assert.equal(HG.gestureMode({ button: 2 }), 'orbit-object');
  assert.equal(HG.gestureMode({ button: 2, shiftKey: true }), 'pan');
  assert.equal(HG.gestureMode({ button: 2, ctrlKey: true }), 'zoom');
  assert.equal(HG.gestureMode({ button: 2, ctrlKey: true, shiftKey: true }), 'orbit-object');
  assert.equal(HG.gestureMode({ button: 2, metaKey: true }), 'zoom');
  assert.equal(HG.gestureMode({ button: 2, helix: false }), 'pan');
  assert.equal(HG.gestureMode({ button: 0 }), 'cylinder');
  assert.equal(HG.gestureMode({ button: 0, helix: false }), 'pan');
  assert.equal(HG.gestureMode({ button: 0, shiftKey: true }), 'pan');
  assert.equal(HG.gestureMode({ button: 1 }), 'pan');
  assert.equal(HG.gestureMode({ button: 1, shiftKey: true }), 'orbit');
  assert.equal(HG.gestureMode({ button: 1, altKey: true }), 'orbit');
  assert.equal(HG.gestureMode({ button: 1, ctrlKey: true }), 'zoom');
});

test('cylinder travel is along the axis at every elevation, including the poles', () => {
  for (const tilt of [-2.5, -.4, 0, Math.PI/2, Math.PI, -Math.PI/2]) {
    const h=pointerHarness({tilt}); h.event('pointerdown');
    const start=h.snapshot(), startTime=start.anchor.world.time;
    h.event('pointermove',{clientX:420,clientY:300}); h.flush();
    const end=h.snapshot(), expected=90*Math.cos(HG.DEFAULT_TILT)/(1100*start.view.k);
    assert.equal(end.tilt,tilt); assert.equal(end.view.k,start.view.k);
    assert.ok(Math.abs(end.anchor.world.time-startTime-expected)<1e-12);
    assert.equal(end.anchor.world.x,0); assert.equal(end.anchor.world.z,0);
    assert.ok(Math.abs(end.view.y-start.view.y-90*Math.cos(tilt))<.08);
    assert.ok(Number.isFinite(end.view.y));
  }
});

test('right pivot comes from the hit object rather than the open detail or a stale hover', () => {
  const h=pointerHarness(); h.setup("cellId='other';"); h.event('pointerdown',{button:2});
  assert.equal(h.snapshot().anchor.id,'stage');
  const empty={closest(){return null;}};
  h.event('pointerup'); h.event('pointerdown',{button:2,target:empty});
  assert.ok(h.snapshot().anchor.world); assert.equal(h.snapshot().anchor.id,undefined);
  // Pointer capture sends moves to the host; it must retain the original object for the full gesture.
  h.event('pointerup'); h.event('pointerdown',{button:2});
  h.event('pointermove',{clientX:410,clientY:310,target:empty}); h.flush();
  assert.equal(h.snapshot().anchor.id,'stage');
  const detail=pointerHarness(); detail.setup("cellId='stage';");
  detail.event('pointerdown',{button:2,target:{closest(s){return s==='.g-cellgrow'?{}:null;}}});
  assert.equal(detail.snapshot().anchor.id,'stage');
});

test('right-drag targets a file dot in the map and a satellite dot in the 3D detail', () => {
  const h=pointerHarness();
  h.setup("n.sid='build'; const file={id:'file',kind:'file',owner:'build',x:500,y:310}; G.nodes.push(file); G.byId.set('file',file);");
  h.event('pointerdown',{button:2,target:{closest(s){return s==='.gn, .ga'?{dataset:{id:'file'}}:null;}}});
  assert.equal(h.snapshot().anchor.id,'file');
  assert.equal(h.snapshot().anchor.x,40+500*.8); assert.equal(h.snapshot().anchor.y,20+310*.8);
  const detail=pointerHarness();
  detail.set({satPositions:()=>[{x:70,y:-40}]});
  detail.setup("n.sid='build'; cellId='stage'; cellGeo={three:true}; G.nodes.push({id:'sat',owner:'build'});");
  detail.event('pointerdown',{button:2,target:{closest(s){return s==='[data-sat]'?{dataset:{sat:'sat'}}:null;}}});
  assert.equal(detail.snapshot().anchor.satId,'sat');
  const p=HG.project(.3,0,1,HG.DEFAULT_ANGLE,HG.DEFAULT_TILT,.5);
  assert.ok(Math.abs(detail.snapshot().anchor.x-(40+Math.round(p.x*10)/10*.8+70))<1e-9);
});

test('orthographic object orbit is a rigid rotation at a constant camera radius', () => {
  const focus={x:320,z:-410,time:2.7}, radius=1600, view={k:.8,x:120,y:-50}, screen={x:520,y:330};
  for(const angle of [-3,.2,1.7,5]) for(const tilt of [-2.4,0,Math.PI/2,2.5]) {
    const o={angle,tilt,sx:1,pivot:2.5}, p=HG.projectWorld(focus,o), v=HG.anchorView(view,screen,p);
    // The orthographic camera lies on the focus ray at a fixed distance, with no dolly or scale change.
    const camera=HG.unprojectWorld({x:(screen.x-v.x)/v.k,y:(screen.y-v.y)/v.k},p.depth+radius,o);
    const distance=Math.hypot(camera.x-focus.x,camera.z-focus.z,(camera.time-focus.time)*1100/Math.cos(HG.DEFAULT_TILT));
    assert.ok(Math.abs(distance-radius)<1e-9); assert.equal(v.k,view.k);
  }
});

test('view targets unproject at any angle; pan moves the target and orbit preserves its screen position', () => {
  for (const tilt of [-2.5, -.4, 0, Math.PI / 2, 2.4]) for (const sx of [.5, 2]) {
    const o = { angle: 1.1, tilt, sx, pivot: 2.5 }, original = { x: 320, z: -410, time: 2.7 };
    const P = HG.projectWorld(original, o), Q = HG.unprojectWorld(P, P.depth, o);
    assert.ok(Math.hypot(Q.x - original.x, Q.z - original.z) < 1e-9);
    assert.ok(Math.abs(Q.time - original.time) < 1e-9);
    const view = { x: 130, y: -55, k: .8 }, screen = { x: 650, y: 330 };
    const target = HG.unprojectWorld({ x: (screen.x - view.x) / view.k, y: (screen.y - view.y) / view.k }, P.depth, o);
    const after = HG.projectWorld(target, { ...o, angle: 2.1, tilt: tilt + .8 });
    const next = HG.anchorView(view, screen, after);
    assert.ok(Math.abs(next.x + after.x * next.k - screen.x) < 1e-9);
    assert.ok(Math.abs(next.y + after.y * next.k - screen.y) < 1e-9);
    const panTarget = HG.unprojectWorld({ x: (screen.x - view.x - 70) / view.k, y: (screen.y - view.y + 50) / view.k }, P.depth, o);
    assert.notDeepEqual(panTarget, target, 'panning moves the view target through the scene');
  }
});

test('a grabbed object stays at the same screen point through yaw and tilt at every zoom', () => {
  for (const k of [.2, .8, 2.5]) for (const t of [.1, .48, .83]) {
    const before = HG.project(t, 1, 1.3), view = { k, x: 42, y: -100 };
    const screen = { x: before.x * k + view.x, y: before.y * k + view.y };
    const after = HG.project(t, 1, 1.3, 2.7, -.5), next = HG.anchorView(view, screen, after);
    assert.ok(Math.abs(after.x * next.k + next.x - screen.x) < 1e-9);
    assert.ok(Math.abs(after.y * next.k + next.y - screen.y) < 1e-9);
    assert.equal(next.k, k);
  }
});

test('new camera requests terminate old work; late replies cannot change the view', () => {
  const workers = [], got = [];
  const client = create(() => { const w = { terminate() { this.stopped = true; }, postMessage(input) { this.input = input; } }; workers.push(w); return w; });
  client.request({ camera: 1 }, (r) => got.push(r));
  client.request({ camera: 2 }, (r) => got.push(r));
  assert.ok(workers[0].stopped);
  workers[0].onmessage({ data: { result: 'old' } });
  workers[1].onmessage({ data: { result: 'new' } });
  assert.deepEqual(got, ['new']);
  assert.ok(workers[1].stopped);
  client.cancel();
});

test('worker errors finish the request and release the worker', () => {
  let w, got = 'pending';
  const client = create(() => (w = { terminate() { this.stopped = true; }, postMessage() {} }));
  client.request({}, (r) => { got = r; }); w.onerror();
  assert.equal(got, null); assert.ok(w.stopped);
});

test('an unresponsive worker is terminated at the deadline instead of occupying the UI', async () => {
  let w;
  const client = create(() => (w = { terminate() { this.stopped = true; }, postMessage() {} }), 10);
  const result = await new Promise((resolve) => client.request({}, resolve));
  assert.equal(result, null); assert.ok(w.stopped);
});

test('a rejected worker message releases the worker without throwing into input handlers', () => {
  let w, result = 'pending';
  const client = create(() => (w = { terminate() { this.stopped = true; }, postMessage() { throw new Error('Cannot clone'); } }));
  assert.doesNotThrow(() => client.request({}, (r) => { result = r; }));
  assert.equal(result, null); assert.ok(w.stopped);
});

test('the worker executes real geometry and returns cloneable centre-attached paths', async () => {
  const entry = require.resolve('./routing-worker.js'), helix = require.resolve('./helix.js');
  const worker = new Worker(`const {parentPort}=require('node:worker_threads'); global.self=global;
    global.importScripts=()=>require(${JSON.stringify(helix)}); self.postMessage=(v)=>parentPort.postMessage(v);
    require(${JSON.stringify(entry)}); parentPort.on('message',data=>self.onmessage({data}));`, { eval: true });
  try {
    const a = { id: 'a', x: 100, y: 50, r: 12, body: 8 }, b = { id: 'b', x: 280, y: -200, r: 16, body: 10 };
    const projection = { camera:{sx:1,angle:.8,tilt:.3,pivot:.5}, times:[['a',.1],['b',.6]], ends:[a,b] };
    const result = await new Promise((resolve, reject) => {
      worker.once('message', resolve); worker.once('error', reject);
      worker.postMessage({ src: 'a', nodes: [{id:'a',x:500,y:250,r:12},{id:'b',x:900,y:460,r:16}],
        rels: [{a:'a',b:'b',cls:'out'}], Z:{hMin:20,hMax:160,touch:1.5,clr:6},
        projection });
    });
    assert.ok(!result.error, result.error);
    const Q = result.result.drawn[0];
    assert.deepEqual([Q[0].x,Q[0].y], [a.x,a.y]);
    assert.deepEqual([Q.at(-1).x,Q.at(-1).y], [b.x,b.y]);
    assert.ok(Math.hypot(Q[1].x-a.x,Q[1].y-a.y) < a.body);
    assert.ok(Math.hypot(Q.at(-2).x-b.x,Q.at(-2).y-b.y) < b.body);
    assert.ok(!('rim' in result.result));
    assert.deepEqual(HG.projectRoutes(result.result.routes, projection), result.result.drawn, 'live preview uses exactly the worker projection');
    const bent = HG.projectRoutes(result.result.routes.map((r) => ({ ...r, w: .16 })), projection)[0];
    assert.deepEqual([bent[0].x, bent[0].y, bent.at(-1).x, bent.at(-1).y], [a.x, a.y, b.x, b.y], 'a preview bend cannot move the attachment centres');
  } finally { await worker.terminate(); }
});
