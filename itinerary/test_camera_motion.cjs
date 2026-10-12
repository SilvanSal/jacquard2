/* Camera frames keep the drawings alive and move labels continuously; idle frames still solve collisions. */
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const HG = require('./helix.js');
const source = fs.readFileSync(require.resolve('./graph.js'), 'utf8');
const canvas = { font: '', measureText(t) { return { width: String(t).length * parseFloat(/([\d.]+)px/.exec(this.font)?.[1] || 10) * .56 }; } };
const window = { matchMedia: () => ({ matches: false }) };
const context = vm.createContext({ window, location: { search: '' }, localStorage: { getItem: () => null },
  document: { createElement: () => ({ getContext: () => canvas }), body: {} },
  getComputedStyle: () => ({ getPropertyValue: () => 'Inter' }) });
vm.runInContext(fs.readFileSync(require.resolve('./helix.js'), 'utf8'), context);
vm.runInContext(source, context);
const GX = window.ItineraryGraph, state = JSON.parse(fs.readFileSync('./demo/state.json', 'utf8'));
const data = { CAT: JSON.parse(fs.readFileSync('./stages.json', 'utf8')), feature: state.project.feature,
  files: new Map([...Object.values(state.stages).flatMap(s => s.files || []), ...(state.other_files || [])].map(f => [f.path, f])),
  folders: new Set(state.folders || []), slices: state.slices || [], changes: state.changes || [],
  status: id => state.stages[id]?.status || 'later', stageFiles: id => state.stages[id]?.files || [],
  decisions: id => state.stages[id]?.decisions || [] };
const layout = (angle, tilt, motion = null) => GX.pipelineLayout(data, 'organic', null, null, 1,
  Object.assign(HG.scene(data, 1, angle, tilt), { motion }));
const start = layout(HG.DEFAULT_ANGLE, HG.DEFAULT_TILT);
const positionSnapshot = g => JSON.stringify(g.nodes.map(n => ({ id: n.id, x: n.x, y: n.y, R: n.R, lab: n.lab, tree: n.tree })));
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} should equal ${b}`);

test('camera frames retain glyph sizes and billboard offsets while projecting exact stage positions', () => {
  const before = positionSnapshot(start);
  for (const [angle, tilt] of [[-.46, .2], [.1, .6], [1.4, Math.PI / 2], [2.1, 2.7], [4, -1.2]]) {
    const next = layout(angle, tilt, start);
    for (const n of next.stages) {
      const old = start.byId.get(n.id), p = next.K.at(n.s);
      close(n.x, p.x); close(n.y, p.y); assert.equal(n.R, old.R);
      for (const key of ['x0', 'x1', 'tx', 'ox']) close(n.lab[key] - n.x, old.lab[key] - old.x);
      for (const key of ['y0', 'y1', 'ty', 'oy']) close(n.lab[key] - n.y, old.lab[key] - old.y);
      assert.equal(n.lab.anchor, old.lab.anchor);
      if (old.tree) { close(n.tree.sx - n.x, old.tree.sx - old.x); close(n.tree.y0 - n.y, old.tree.y0 - old.y); }
    }
    for (const n of next.nodes.filter(n => n.owner)) {
      const old = start.byId.get(n.id), owner = next.stageNode.get(n.owner), oldOwner = start.stageNode.get(n.owner);
      close(n.x - owner.x, old.x - oldOwner.x); close(n.y - owner.y, old.y - oldOwner.y);
    }
  }
  assert.equal(positionSnapshot(start), before, 'camera frames must not mutate the drag-start snapshot');
  const stopped = layout(1.4, .6);
  assert.ok(stopped.stages.some(n => Math.abs(n.lab.tx - n.x - (start.byId.get(n.id).lab.tx - start.byId.get(n.id).x)) > 1));
});

test('the production camera render preserves SVG node identities and halo children across frames', () => {
  const from = source.indexOf('      const preserveNodes =');
  const to = source.indexOf('      select(api.selected());', from);
  assert.ok(from > 0 && to > from);
  let replacements = 0;
  const drawings = start.nodes.map(n => ({ dataset: { id: n.id }, halo: { running: true }, attrs: {},
    setAttribute(name, value) { this.attrs[name] = value; } }));
  const gN = { querySelectorAll: () => drawings, set innerHTML(value) { replacements++; } };
  const ctx = vm.createContext({ G: layout(.4, .8, start), previous: start, camMoved: true, drag: { rotate: true },
    gN, api: {}, nodeSvg: () => '<g/>', r1: x => Math.round(x * 10) / 10 });
  vm.runInContext(source.slice(from, to), ctx);
  assert.equal(replacements, 0);
  for (const el of drawings) {
    const n = ctx.G.byId.get(el.dataset.id);
    assert.equal(el.attrs.transform, `translate(${Math.round(n.x * 10) / 10} ${Math.round(n.y * 10) / 10})`);
    assert.equal(el.halo.running, true);
  }
  // When project state changes a glyph, it must receive the real update rather than retain stale graphics.
  ctx.G.nodes[0].vis = 'waiting';
  vm.runInContext(`(() => { ${source.slice(from, to)} })()`, ctx);
  assert.equal(replacements, 1);
});
