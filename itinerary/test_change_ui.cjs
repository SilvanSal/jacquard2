/* The change loop's pure page logic (change-logic.js) without a browser: the scope's roles on the code map and their
 * region aggregates, the review's one-level moves, the progress summary against the budget, the suggested checks and
 * the reader's Markdown line jump. Run: node test_change_ui.cjs */
const test = require('node:test'), assert = require('node:assert/strict');
const L = require('./change-logic.js');

test('a reached turn budget warns, including exactly the limit', () => {
  assert.equal(L.summarize({budget:{lines:100,turns:20}, progress:[{turn:20,step:1,checks:[],diff:{lines:1,files:1}}]}).overTurns, true);
});

const files = [
  { path: 'src/billing/invoice.py', region: 'src' }, { path: 'src/billing/round.py', region: 'src' },
  { path: 'src/api/routes.py', region: 'src' }, { path: 'tests/test_invoice.py', region: 'tests' },
  { path: 'tests/test_round.py', region: 'tests' }, { path: 'docs/billing.md', region: 'docs' }, { path: 'README.md', region: '.' },
];
const scope = {
  touch: [{ id: 'file:src/billing/round.py', why: 'the rounding rule', evidence: [{ path: 'src/billing/round.py', line: 12, snippet: 'ROUND_HALF_UP' }] }],
  verify: [{ path: 'src/billing/invoice.py', why: 'calls round()' }, { path: 'tests/test_invoice.py', why: 'covers totals' }],
  frozen: [{ path: 'src/api/', why: 'public API' }],
  untested: ['file:src/billing/round.py'],
  estimate: { lines: 40, files: 2 },
  plan: [
    { step: 2, kind: 'change', title: 'round half to even', check: { kind: 'test', value: 'tests/test_round.py' }, targets: ['file:src/billing/round.py'] },
    { step: 1, kind: 'cover', title: 'pin today’s rounding', check: { kind: 'test', value: 'tests/test_round.py' }, targets: ['file:src/billing/round.py'] },
  ],
};

test('classify: one role per file, folders expanded, the brief frozen added, untested marked', () => {
  const c = L.classify(scope, { files, frozen: ['docs/'] });
  assert.equal(c.files.get('src/billing/round.py').role, 'touch');
  assert.equal(c.files.get('src/billing/round.py').untested, true);
  assert.equal(c.files.get('src/billing/round.py').evidence[0].line, 12);
  assert.equal(c.files.get('src/billing/invoice.py').role, 'verify');
  assert.equal(c.files.get('src/api/routes.py').role, 'frozen', 'a folder entry reaches its files');
  assert.equal(c.files.get('docs/billing.md').role, 'frozen', 'the brief freezes too');
  assert.equal(c.files.has('README.md'), false);
  assert.deepEqual({ ...c.counts }, { touch: 1, verify: 2, frozen: 2, untested: 1 });
});

test('classify: region aggregates for the overview — counts, the strongest role, the worst status', () => {
  const c = L.classify(scope, { files, status: { 'file:src/billing/round.py': 'green', 'src/billing/invoice.py': 'regressed' } });
  const src = c.regions.get('src');
  assert.equal(src.touch, 1); assert.equal(src.verify, 1); assert.equal(src.frozen, 1); assert.equal(src.n, 3);
  assert.equal(src.role, 'frozen');
  assert.equal(src.status, 'regressed', 'regressed outranks green');
  assert.equal(c.regions.get('tests').role, 'verify');
  assert.equal(c.regions.has('docs'), false);
});

test('classify: the person\'s overrides win, also "none"; a frozen path the loop touched turns red', () => {
  const c = L.classify(scope, { files, overrides: { 'src/billing/invoice.py': 'touch', 'tests/test_invoice.py': 'none' }, frozenTouched: ['src/api/routes.py'] });
  assert.equal(c.files.get('src/billing/invoice.py').role, 'touch');
  assert.equal(c.files.has('tests/test_invoice.py'), false);
  assert.equal(c.files.get('src/api/routes.py').status, 'red');
});

test('classify: non-file entries are kept apart; a file the loop reported outside the scope still shows', () => {
  const c = L.classify({ touch: [{ id: 'decision:A-03', why: 'the rule' }], verify: [], frozen: [] }, { files, status: { 'file:README.md': 'red' } });
  assert.equal(c.others.length, 1);
  assert.equal(c.others[0].key, 'decision:A-03');
  assert.equal(c.files.get('README.md').status, 'red');
  assert.equal(L.classify(null, { files }).files.size, 0, 'no scope yet: nothing drawn');
});

test('classify: region ids and globs', () => {
  const c = L.classify({ touch: [], verify: [{ id: 'region:tests', why: 'all tests' }], frozen: [{ path: 'src/**/*.py', why: 'x' }] }, { files });
  assert.equal(c.files.get('tests/test_round.py').role, 'verify');
  assert.equal(c.files.get('src/billing/round.py').role, 'frozen');
});

test('review moves one level at a time (frozen < verify < touch), as changes.py review takes them', () => {
  assert.deepEqual(L.roleOptions('touch'), ['touch', 'verify']);
  assert.deepEqual(L.roleOptions('none'), ['none', 'touch', 'frozen']);
  assert.equal(L.cycleRole('touch', 'touch'), 'verify');
  assert.equal(L.cycleRole('verify', 'touch'), 'touch', 'back to the scope role');
  assert.equal(L.cycleRole('verify', 'verify'), 'touch');
  assert.equal(L.cycleRole('touch', 'verify'), 'frozen');
  assert.equal(L.cycleRole('none', 'none'), 'touch');
  const base = { 'a.py': 'touch', 'b.py': 'verify', 'c.py': 'frozen' };
  const d = L.reviewDelta((k) => base[k] || 'none', { 'a.py': 'verify', 'b.py': 'touch', 'c.py': 'verify', 'd.py': 'frozen', 'e.py': 'touch' });
  assert.deepEqual(d.promote.sort(), ['b.py', 'c.py', 'e.py']);
  assert.deepEqual(d.demote.sort(), ['a.py', 'd.py']);
  const bad = L.reviewDelta((k) => base[k] || 'none', { 'a.py': 'frozen', 'b.py': 'none' });
  assert.deepEqual(bad.promote, []); assert.deepEqual(bad.demote, []);
  assert.deepEqual(bad.skipped.sort(), ['a.py', 'b.py'], 'two levels, or out of the scope: not expressible');
});

test('summarize: changes.py progress summary against the budget, the plan and the violations', () => {
  const change = {
    budget: { lines: 100, turns: 20 }, plan: scope.plan.slice().sort((a, b) => a.step - b.step),
    progress: { count: 3, turns: 7, diff: { lines: 140, files: 3 }, budget: { lines: 100, turns: 20 },
      last: { step: 2, turn: 7, status: 'red', checks: { pass: 2, fail: 1, error: 0 }, failing: ['tests/test_round.py'], note: 'one case left' },
      over_budget: { lines: true, turns: false }, violations: [{ step: 2, turn: 6, paths: ['src/api/routes.py'] }], regressions: [] },
  };
  const s = L.summarize(change);
  assert.equal(s.known, true);
  assert.equal(s.turn, 7); assert.equal(s.turns, 20);
  assert.equal(s.lines, 140); assert.equal(s.linesBudget, 100); assert.equal(s.files, 3);
  assert.equal(s.step, 2); assert.equal(s.steps, 2); assert.equal(s.stepTitle, 'round half to even');
  assert.deepEqual(s.checks, { pass: 2, fail: 1, error: 0 });
  assert.deepEqual(s.frozenTouched, ['src/api/routes.py']);
  assert.equal(s.overLines, true); assert.equal(s.overTurns, false);
  assert.equal(L.statusText(s), 'change · reported · step 2 of 2 · turn 7 of 20');
  assert.equal(L.fraction(s.lines, s.linesBudget), 1.4);
});

test('summarize: progress lines as a list, and nothing reported yet', () => {
  const lines = [{ step: 1, turn: 1, checks: [{ check: 'a', status: 'pass' }], diff: { lines: 10, files: 1 }, frozen_touched: [] },
    { step: 1, turn: 2, checks: [{ check: 'a', status: 'fail' }, { check: 'b', status: 'error' }], diff: { lines: 12, files: 1 }, frozen_touched: ['x.py'] }];
  const s = L.summarize({ budget: { lines: 50, turns: 5 }, progress: lines });
  assert.equal(s.turn, 2); assert.equal(s.lines, 12);
  assert.deepEqual(s.checks, { pass: 0, fail: 1, error: 1 });
  assert.deepEqual(s.frozenTouched, ['x.py']);
  const none = L.summarize({ budget: { lines: 100, turns: 20 }, progress: { count: 0, turns: 0, diff: null, last: null, violations: [] } });
  assert.equal(none.known, false);
  assert.equal(none.turn, null);
  assert.equal(L.statusText(none), 'change · starting');
});

test('plan: in order cover → tidy → change; dropping "cover first" marks the cover steps', () => {
  const p = L.planOf(scope, true);
  assert.deepEqual(p.map((x) => x.kind), ['cover', 'change']);
  assert.equal(L.planOf(scope, false)[0].dropped, true);
  assert.deepEqual(L.planOf(null), []);
});

test('suggestChecks: tests linked to the pointers by relations, then by name', () => {
  const structure = {
    elements: files.map((f) => ({ id: 'file:' + f.path, kind: 'file', path: f.path })),
    relations: [{ from: 'file:tests/test_invoice.py', to: 'file:src/billing/invoice.py', type: 'imports' },
      { from: 'file:src/api/routes.py', to: 'file:src/billing/invoice.py', type: 'calls' }],
  };
  const s = L.suggestChecks(structure, ['file:src/billing/invoice.py', 'src/billing/round.py']);
  assert.deepEqual(s.map((x) => x.path), ['tests/test_invoice.py', 'tests/test_round.py']);
  assert.match(s[0].why, /imports invoice\.py/);
  assert.equal(L.isTest('docs/test_plan.md'), false);
  assert.equal(L.isTest('web/app.spec.ts'), true);
  assert.deepEqual(L.suggestChecks(null, []), []);
});

test('blockForLine: a Markdown source line → the rendered block (and list item) that holds it', () => {
  // marked.lexer's top-level tokens for:
  //  1 # Title / 2 (blank) / 3 para line one / 4 para line two / 5 (blank) / 6 - a / 7 - b / 8 - c / 9 (blank) / 10 [x]: http://x / 11 final
  const tokens = [
    { type: 'heading', raw: '# Title\n' }, { type: 'space', raw: '\n' },
    { type: 'paragraph', raw: 'para line one\npara line two\n' }, { type: 'space', raw: '\n' },
    { type: 'list', raw: '- a\n- b\n- c\n', items: [{ raw: '- a\n' }, { raw: '- b\n' }, { raw: '- c\n' }] }, { type: 'space', raw: '\n' },
    { type: 'def', raw: '[x]: http://x\n' }, { type: 'paragraph', raw: 'final' },
  ];
  assert.deepEqual(L.blockForLine(tokens, 1), { index: 0, item: null, near: false });
  assert.deepEqual(L.blockForLine(tokens, 4), { index: 1, item: null, near: false });
  assert.deepEqual(L.blockForLine(tokens, 7), { index: 2, item: 1, near: false });
  assert.equal(L.blockForLine(tokens, 2).index, 1, 'a blank line: the block after it');
  assert.deepEqual(L.blockForLine(tokens, 11), { index: 3, item: null, near: false }, 'definitions render nothing');
  assert.equal(L.blockForLine(tokens, 99), null);
  assert.equal(L.blockForLine(tokens, 0), null);
});

test('needle and parseRef: snippets as search text, path:line references', () => {
  assert.equal(L.needle('- **Round** half to [even](x.md)'), 'Round half to even');
  assert.deepEqual(L.parseRef('src/a.py:42'), { path: 'src/a.py', line: 42 });
  assert.deepEqual(L.parseRef('docs/b.md#L7'), { path: 'docs/b.md', line: 7 });
  assert.deepEqual(L.parseRef('README.md'), { path: 'README.md', line: null });
});

test('classify: a file the change creates ("new": true) is counted on the region it will live in', () => {
  const c = L.classify({ touch: [{ path: 'src/billing/refund.py', new: true, why: 'the new rule' }], verify: [], frozen: [] }, { files });
  assert.equal(c.files.size, 0);
  assert.equal(c.others[0].new, true);
  assert.equal(c.others[0].region, 'src');
  assert.equal(c.regions.get('src').new, 1);
  assert.equal(c.regions.get('src').role, 'touch');
  assert.equal(c.counts.new, 1);
});
