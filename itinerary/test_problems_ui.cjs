/* Exercise the small preference surface without starting a browser or provider. */
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
function harness({enabled = false, response = {status: 200, body: {ok: true, enabled: true}}} = {}) {
  const box = {innerHTML: ''}, status = {textContent: ''};
  const checkbox = {checked: enabled, disabled: false, closest() { return this; }};
  const draft = {value: 'Unsent research note'};
  const p = {id: 'research-s02', kind: 'stage', views: [], research_checks: {available: true, enabled}};
  const v = {id: 'view:research-s02/research', notation: 'research.network', file: 'views/research.json', spec: {perspective: 'research', elements: [], edges: []}};
  p.views.push(v);
  const state = {design_views: [p]}, calls = [], reloads = [];
  let resolveFetch;
  const fetchResult = new Promise(resolve => { resolveFetch = resolve; });
  const api = {state: () => state, stateParam: () => 'demo/state.json', config: () => ({token: 'test-token'}), reloadState: async () => { reloads.push(true); }, reloadConfig: async () => {}};
  const sheet = {querySelector(selector) { return selector === '.pv-scope-b' ? box : selector === '#pv-research-checks-status' ? status : selector === '[data-pv-research-checks]' ? checkbox : null; }};
  const context = vm.createContext({window: {}, fetch: async (route, options) => { calls.push({route, options}); return fetchResult; }});
  // Test-only access to the closure keeps implementation helpers out of the production API.
  const source = fs.readFileSync(require.resolve('./problems-ui.js'), 'utf8').replace(/\}\)\(\);\s*$/, `window.testSurface = {renderScope, onResearchChecksChange, bind(a, s, p, v) { api = a; el.sheet = s; active = p.id; activeKind = 'stage'; viewId = v.id; }}; })();`);
  vm.runInContext(source, context);
  const surface = context.window.testSurface;
  surface.bind(api, sheet, p, v);
  const finish = () => resolveFetch({status: response.status, json: async () => response.body});
  return {surface, p, v, box, status, checkbox, draft, calls, reloads, finish};
}

test('Caramel preference is a default-off scoped control, and refresh only displays saved results', () => {
  const h = harness();
  h.surface.renderScope(h.p, h.v, null);
  assert.match(h.box.innerHTML, /Use Caramel checks for this research/);
  assert.match(h.box.innerHTML, /Off by default/); assert.match(h.box.innerHTML, /next research pass/);
  assert.match(h.box.innerHTML, /does not launch models/); assert.match(h.box.innerHTML, /role="status"/);
  assert.doesNotMatch(h.box.innerHTML, / checked/);
  h.p.research_checks.enabled = true; h.surface.renderScope(h.p, h.v, null);
  assert.match(h.box.innerHTML, / checked/); assert.match(h.box.innerHTML, /No bound results yet/);
  assert.equal(h.calls.length, 0, 'refresh does not submit or launch checks');
  for (const altered of [{...h.v, notation: 'uml.sequence'}, {...h.v, spec: {...h.v.spec, perspective: 'planned'}}]) {
    h.surface.renderScope(h.p, altered, null); assert.doesNotMatch(h.box.innerHTML, /data-pv-research-checks/);
  }
  h.surface.renderScope({...h.p, kind: 'problem'}, h.v, null); assert.doesNotMatch(h.box.innerHTML, /data-pv-research-checks/);
});

test('preference saves current state and collection using server token, then reloads state without changing drafts', async () => {
  const h = harness(); h.checkbox.checked = true;
  const saving = h.surface.onResearchChecksChange({target: h.checkbox});
  assert.equal(h.checkbox.disabled, true); assert.match(h.status.textContent, /Saving/);
  h.surface.renderScope(h.p, h.v, null); assert.match(h.box.innerHTML, / checked disabled/);
  assert.equal(h.calls[0].route, '/__research_checks');
  assert.equal(h.calls[0].options.headers['X-Itinerary-Token'], 'test-token');
  assert.deepEqual(JSON.parse(h.calls[0].options.body), {state: 'demo/state.json', collection: 'research-s02', enabled: true});
  h.finish(); await saving;
  assert.equal(h.p.research_checks.enabled, true); assert.equal(h.checkbox.disabled, false);
  assert.match(h.status.textContent, /Saved.*next research pass/); assert.equal(h.reloads.length, 1);
  assert.equal(h.draft.value, 'Unsent research note');
});

test('failed preference save restores persisted checkbox and exposes an inline accessible error', async () => {
  const h = harness({response: {status: 400, body: {ok: false, error: 'Invalid research collection'}}});
  h.checkbox.checked = true;
  const saving = h.surface.onResearchChecksChange({target: h.checkbox}); h.finish(); await saving;
  assert.equal(h.checkbox.checked, false); assert.equal(h.checkbox.disabled, false);
  assert.equal(h.p.research_checks.enabled, false); assert.equal(h.reloads.length, 0);
  assert.match(h.status.textContent, /Could not save.*Invalid research collection/);
  h.surface.renderScope(h.p, h.v, null); assert.match(h.box.innerHTML, /role="status"/); assert.match(h.box.innerHTML, /Invalid research collection/);
});

function navigationHarness(search = '?state=demo/state.json&view=graph&design=research-s02&pview=research') {
  const location = {pathname: '/index.html', search, hash: ''}, saved = new Map(), urls = [], focused = [];
  const evidence = {hidden: true}, scope = {open: true}, mapViewport = {panX: 120, panY: -45, zoom: 1.4};
  const mapButton = {focus(options) { focused.push(options); }};
  const sheet = {hidden: false, querySelector(selector) { return selector === '.pv-ev' ? evidence : selector === '.pv-scope' ? scope : null; }, querySelectorAll() { return []; }};
  const row = {querySelector(selector) { return selector === '[data-pv=""]' ? mapButton : null; }};
  let blocker = null;
  const context = vm.createContext({window: {}, URLSearchParams, location,
    sessionStorage: {setItem(k, value) { saved.set(k, value); }, getItem(k) { return saved.get(k); }},
    history: {state: null, replaceState(state, unused, url) { urls.push(url); location.search = url.includes('?') ? '?' + url.split('?')[1].split('#')[0] : ''; }},
    document: {querySelector() { return blocker; }}
  });
  const source = fs.readFileSync(require.resolve('./problems-ui.js'), 'utf8').replace(/\}\)\(\);\s*$/, `window.testNavigation = {load, showView, closeDiagram, onDiagramKey, bind(a, sheet, row) { api = a; el.sheet = sheet; el.row = row; renderRow = () => {}; renderSheet = () => { el.sheet.hidden = !viewId; }; }, get view() { return viewId; }, get kind() { return activeKind; }, get active() { return active; }}; })();`);
  vm.runInContext(source, context);
  const surface = context.window.testNavigation;
  surface.bind({stateParam: () => 'demo/state.json'}, sheet, row);
  surface.load();
  const key = () => ({key: 'Escape', defaultPrevented: false, target: {closest() { return null; }}, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; }});
  return {surface, location, sheet, evidence, saved, urls, focused, mapViewport, key, block(value) { blocker = value; }};
}

test('closing a deep-linked diagram returns to Map, preserves collection and viewport, and reload stays closed', () => {
  const h = navigationHarness();
  assert.equal(h.surface.view, 'view:research-s02/research');
  h.surface.closeDiagram();
  assert.equal(h.surface.view, null); assert.equal(h.sheet.hidden, true);
  assert.equal(new URLSearchParams(h.location.search).get('design'), 'research-s02');
  assert.equal(new URLSearchParams(h.location.search).has('pview'), false);
  assert.equal(new URLSearchParams(h.location.search).get('view'), 'graph');
  assert.equal(new URLSearchParams(h.location.search).get('state'), 'demo/state.json');
  assert.equal(h.focused.length, 1); assert.equal(h.focused[0].preventScroll, true);
  assert.deepEqual(h.mapViewport, {panX: 120, panY: -45, zoom: 1.4});
  h.surface.load(); assert.equal(h.surface.view, null, 'saved selection remains closed');
  h.surface.showView('view:research-s02/research');
  assert.equal(h.sheet.hidden, false); assert.equal(new URLSearchParams(h.location.search).get('pview'), 'research');
  h.surface.load(); assert.equal(h.surface.view, 'view:research-s02/research', 'opening and reload preserve the diagram deep link');
});

test('Escape closes the diagram and leaves modal or reader Escape handling alone', () => {
  const h = navigationHarness();
  h.block({modal: true}); const blocked = h.key(); h.surface.onDiagramKey(blocked);
  assert.equal(h.surface.view, 'view:research-s02/research'); assert.equal(blocked.prevented, undefined);
  h.block(null); const close = h.key(); h.surface.onDiagramKey(close);
  assert.equal(h.surface.view, null); assert.equal(close.prevented, true); assert.equal(close.stopped, true);
});

test('Escape dismisses evidence before closing its diagram', () => {
  const h = navigationHarness(); h.evidence.hidden = false;
  h.surface.onDiagramKey(h.key());
  assert.equal(h.evidence.hidden, true); assert.equal(h.surface.view, 'view:research-s02/research');
  h.surface.onDiagramKey(h.key()); assert.equal(h.surface.view, null);
});
