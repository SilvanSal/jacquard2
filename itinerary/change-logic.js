/* change-logic.js — the pure part of the change loop's page side (CHANGE-LOOP.md): no DOM, no fetch. changes-ui.js
 * draws with it; test_change_ui.cjs checks it in node.
 *
 *   classify   — a scope (touch / verify / frozen, untested) + the person's role overrides + the per-node status of a
 *                running loop → one role per file of the code map, and the regions' aggregates for the overview
 *   summarize  — a change's progress (state.json `changes[].progress`, a summary or the progress lines) → turn, diff,
 *                step, checks and frozen paths touched, against the budget
 *   suggestChecks — test files linked to the pointers by the code map's relations (a starting suggestion only)
 *   blockForLine  — a Markdown source line → the rendered block that holds it (marked's top-level tokens)
 *
 * Everything is tolerant: state.json's `changes` is written by another module, so absent fields read as "not known
 * yet", never as an error. */
(() => {
  'use strict';

  const ROLES = ['touch', 'verify', 'frozen'];
  const RANK = { frozen: 3, touch: 2, verify: 1 };          // one file, two roles: the stronger one shows
  const STATUS = ['unknown', 'red', 'green', 'regressed'];
  const SEVERITY = { regressed: 4, red: 3, unknown: 2, green: 1 };

  // an entry of a scope / a frozen list / a status map → its key on the map: a repo path, or a model id
  function keyOf(x) {
    if (x == null) return null;
    if (typeof x === 'string') return x.startsWith('file:') ? x.slice(5) : x;
    if (typeof x !== 'object') return null;
    if (typeof x.path === 'string' && x.path) return x.path;
    if (typeof x.id === 'string' && x.id) return keyOf(x.id);
    return null;
  }
  /* The review moves a node one level at a time (changes.py review: frozen < verify < touch; a node outside the scope
   * can be promoted to touch or demoted to frozen). The roles a node can take from its role in the scope, its own first. */
  const LEVEL = { frozen: 0, verify: 1, touch: 2 };
  function roleOptions(base) {
    if (base === 'touch') return ['touch', 'verify'];
    if (base === 'verify') return ['verify', 'touch', 'frozen'];
    if (base === 'frozen') return ['frozen', 'verify'];
    return ['none', 'touch', 'frozen'];
  }
  // a click on the map: the next role this node can take (back to its scope role after the last)
  function cycleRole(role, base) {
    const o = roleOptions(base === undefined ? role : base || 'none');
    const i = o.indexOf(role || 'none');
    return o[(i + 1) % o.length];
  }
  const normStatus = (s) => {
    const t = String(s || '').toLowerCase();
    if (t === 'pass' || t === 'passed' || t === 'ok') return 'green';
    if (t === 'fail' || t === 'failed' || t === 'error') return 'red';
    return STATUS.includes(t) ? t : 'unknown';
  };
  // a key that stands for several files: a folder ("src/auth/"), a glob ("src/*.py"), a region ("region:src")
  function matcher(key, files) {
    if (!key) return () => false;
    if (key.startsWith('region:')) { const r = key.slice(7).replace(/\/$/, ''); return (f) => f.region === r || (r !== '.' && f.path.startsWith(r + '/')); }
    if (/[*?]/.test(key)) {
      const re = new RegExp('^' + key.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*') + '$');
      return (f) => re.test(f.path);
    }
    const dir = key.endsWith('/') ? key : files.some((f) => f.path === key) ? null : key + '/';
    return dir ? (f) => f.path.startsWith(dir) : (f) => f.path === key;
  }
  const list = (v) => (Array.isArray(v) ? v : []);
  // a status map in either shape: { key: status } or [{ id|path, status }]
  function statusMap(raw) {
    const m = new Map();
    if (Array.isArray(raw)) raw.forEach((r) => { const k = keyOf(r); if (k) m.set(k, normStatus(r.status || r.state)); });
    else if (raw && typeof raw === 'object') Object.keys(raw).forEach((k) => { const v = raw[k]; m.set(keyOf(k), normStatus(v && typeof v === 'object' ? v.status || v.state : v)); });
    return m;
  }

  /* scope: { touch, verify, frozen: [{id|path, why, evidence}], untested: [ids] } (or null: nothing proposed yet)
   * opts: { files: [{ path, region }] (the code map's files), frozen: the record's own frozen list, overrides:
   *         { key: 'touch'|'verify'|'frozen'|'none' } (the person's review), status: per-node status (a running loop),
   *         frozenTouched: [paths] }
   * → { files: Map path → { role, status, untested, why, evidence, sources }, others: [{ key, role, … }] (entries that
   *     are not files on the map: a decision, a missing path), regions: Map region → { touch, verify, frozen, untested,
   *     red, green, regressed, unknown, n, role, status }, counts: { touch, verify, frozen, untested } } */
  function classify(scope, opts = {}) {
    const files = list(opts.files).filter((f) => f && typeof f.path === 'string');
    const byPath = new Map(files.map((f) => [f.path, f]));
    const status = statusMap(opts.status);
    const touchedFrozen = new Set(list(opts.frozenTouched).map(keyOf));
    const want = new Map();            // key → { role, why, evidence, from }
    const put = (entry, role, from) => {
      const key = keyOf(entry);
      if (!key) return;
      const cur = want.get(key);
      if (cur && RANK[cur.role] >= RANK[role]) return;
      const o = entry && typeof entry === 'object' ? entry : {};
      want.set(key, { role, why: o.why || o.reason || '', evidence: list(o.evidence).length ? o.evidence : o.evidence && typeof o.evidence === 'object' ? [o.evidence] : [], from, new: o.new === true });
    };
    const s = scope && typeof scope === 'object' ? scope : {};
    list(s.verify).forEach((e) => put(e, 'verify', 'scope'));
    list(s.touch).forEach((e) => put(e, 'touch', 'scope'));
    list(s.frozen).forEach((e) => put(e, 'frozen', 'scope'));
    list(opts.frozen).forEach((e) => put(e, 'frozen', 'brief'));
    const untested = new Set(list(s.untested).map(keyOf).filter(Boolean));
    const out = new Map(), others = new Map();
    // the region a path not on the map would live in: the longest region whose files share its folder, else the top level
    const regionKeys = [...new Set(files.map((f) => f.region).filter((r) => r != null))];
    const regionOfPath = (path) => {
      const hit = regionKeys.filter((r) => r !== '.' && String(path).startsWith(r + '/')).sort((a, b) => b.length - a.length)[0];
      return hit || (regionKeys.includes('.') && !String(path).includes('/') ? '.' : hit || null);
    };
    const expand = (key) => (byPath.has(key) ? [byPath.get(key)] : files.filter(matcher(key, files)));
    want.forEach((w, key) => {
      const hit = expand(key);
      if (!hit.length) { others.set(key, Object.assign({ key, status: status.get(key) || null, untested: untested.has(key), region: w.new ? regionOfPath(key) : null }, w)); return; }
      hit.forEach((f) => {
        const cur = out.get(f.path), exact = f.path === key;
        // an exact entry wins over a folder / glob; else the stronger role
        if (cur && ((cur.exact && !exact) || (cur.exact === exact && RANK[cur.role] >= RANK[w.role]))) return;
        out.set(f.path, { role: w.role, why: w.why, evidence: w.evidence, from: w.from, exact, key });
      });
    });
    // the person's review last: it overrides whatever the scope said, file by file (a folder override reaches its files)
    const ov = opts.overrides && typeof opts.overrides === 'object' ? opts.overrides : {};
    Object.keys(ov).forEach((k) => {
      const key = keyOf(k), role = ov[k];
      if (!key || (role !== 'none' && !ROLES.includes(role))) return;
      const hit = expand(key);
      if (!hit.length) {
        if (role === 'none') others.delete(key);
        else others.set(key, Object.assign({ key, why: '', evidence: [], status: status.get(key) || null, untested: untested.has(key) }, others.get(key) || {}, { role, from: 'review' }));
        return;
      }
      hit.forEach((f) => {
        if (role === 'none') { out.delete(f.path); return; }
        const cur = out.get(f.path) || { why: '', evidence: [], key: f.path };
        out.set(f.path, Object.assign({}, cur, { role, from: 'review', exact: true }));
      });
    });
    // a file named by its model id in `untested` / status ("file:a.py") resolved with keyOf already; untested and status
    // also reach the files a folder entry covered
    out.forEach((v, path) => {
      v.untested = untested.has(path) || untested.has(v.key);
      v.status = status.get(path) || status.get(v.key) || null;
      if (v.role === 'frozen' && touchedFrozen.has(path)) v.status = 'red';
      v.region = (byPath.get(path) || {}).region || null;
    });
    // a status for a file outside the scope (the loop touched it anyway): shown as verify, so it is visible
    status.forEach((st, key) => {
      if (out.has(key) || !byPath.has(key)) return;
      out.set(key, { role: 'verify', why: 'reported by the loop', evidence: [], from: 'progress', exact: true, key, untested: untested.has(key), status: st, region: byPath.get(key).region || null });
    });
    const regions = new Map(), counts = { touch: 0, verify: 0, frozen: 0, untested: 0 };
    out.forEach((v) => {
      counts[v.role]++;
      if (v.untested) counts.untested++;
      if (v.region == null) return;
      if (!regions.has(v.region)) regions.set(v.region, { touch: 0, verify: 0, frozen: 0, untested: 0, red: 0, green: 0, regressed: 0, unknown: 0, n: 0, role: null, status: null });
      const g = regions.get(v.region);
      g[v.role]++; g.n++;
      if (v.untested) g.untested++;
      if (v.status) g[v.status]++;
      if (!g.role || RANK[v.role] > RANK[g.role]) g.role = v.role;
      if (v.status && (!g.status || SEVERITY[v.status] > SEVERITY[g.status])) g.status = v.status;
    });
    others.forEach((o) => {
      if (counts[o.role] != null) counts[o.role]++;
      if (o.untested) counts.untested++;
      // a file the change creates ("new": true): not on the map yet, counted on the region it will live in
      if (o.new) {
        counts.new = (counts.new || 0) + 1;
        if (o.region == null) return;
        if (!regions.has(o.region)) regions.set(o.region, { touch: 0, verify: 0, frozen: 0, untested: 0, red: 0, green: 0, regressed: 0, unknown: 0, n: 0, role: null, status: null });
        const g = regions.get(o.region);
        g.new = (g.new || 0) + 1;
        if (!g.role) g.role = o.role;
      }
    });
    return { files: out, others: [...others.values()], regions, counts };
  }

  /* the person's review as changes.py takes it: { promote, demote } — each a one-level move from the node's role in
   * the scope (baseOf(key) → 'touch' | 'verify' | 'frozen' | 'none'); a move the review cannot express is left out */
  function reviewDelta(baseOf, overrides) {
    const promote = [], demote = [], skipped = [];
    Object.keys(overrides || {}).forEach((k) => {
      const to = overrides[k], from = (typeof baseOf === 'function' ? baseOf(k) : null) || 'none';
      if (!to || to === from) return;
      if (!roleOptions(from).includes(to)) { skipped.push(k); return; }
      if (from === 'none') (to === 'touch' ? promote : demote).push(k);
      else if (to === 'none') skipped.push(k);
      else (LEVEL[to] > LEVEL[from] ? promote : demote).push(k);
    });
    return { promote, demote, skipped };
  }

  /* progress: state.json `changes[].progress` — a summary ({ turn, diff, step, steps, checks, frozen_touched, last,
   * lines|entries }) or the progress lines themselves ([{ at, step, turn, checks, diff, touched, frozen_touched, note }])
   * → one summary against the budget and the plan */
  function summarize(change) {
    const c = change || {};
    const rec = c.record || c;
    const budget = Object.assign({ lines: null, turns: null }, (c.review && c.review.budget) || rec.budget || {});
    const p = c.progress;
    const lines = Array.isArray(p) ? p : p && Array.isArray(p.entries) ? p.entries : p && Array.isArray(p.lines) ? p.lines : [];
    const last = (p && !Array.isArray(p) && p.last) || lines[lines.length - 1] || null;
    const S = p && !Array.isArray(p) ? p : {};
    const num = (...v) => { for (const x of v) { const n = Number(x); if (x != null && x !== '' && isFinite(n)) return n; } return null; };
    const turn = num(S.turn, S.turns_used, last && last.turn, typeof S.turns === 'number' && (S.count || last) ? S.turns : null, lines.length ? lines.length : null);
    const diff = S.diff || (last && last.diff) || {};
    if (S.budget && typeof S.budget === 'object') Object.assign(budget, S.budget);
    const diffLines = num(diff.lines, S.diff_lines);
    const diffFiles = num(diff.files, S.diff_files);
    const plan = list(c.plan).length ? list(c.plan) : list(c.scope && (c.scope.scope ? c.scope.scope.plan : c.scope.plan));
    const steps = num(S.steps, S.steps_total, plan.length || null);
    const step = num(S.step, last && last.step);
    let stepIndex = null, stepTitle = S.step_title || null;
    if (step != null && plan.length) {
      const i = plan.findIndex((x) => Number(x.step) === step);
      stepIndex = i >= 0 ? i + 1 : step;
      if (!stepTitle && i >= 0) stepTitle = plan[i].title || null;
    } else if (step != null) stepIndex = step;
    const checks = { pass: 0, fail: 0, error: 0 };
    const rawChecks = S.checks || (last && last.checks);
    if (rawChecks && !Array.isArray(rawChecks) && typeof rawChecks === 'object') Object.keys(checks).forEach((k) => { checks[k] = num(rawChecks[k]) || 0; });
    else list(rawChecks).forEach((x) => { const s = String((x && x.status) || x || '').toLowerCase(); if (checks[s] != null) checks[s]++; });
    const ft = new Set();
    list(S.frozen_touched).forEach((x) => ft.add(keyOf(x)));
    list(S.violations).forEach((v) => list(v && v.paths).forEach((x) => ft.add(keyOf(x))));
    lines.forEach((l) => list(l && l.frozen_touched).forEach((x) => ft.add(keyOf(x))));
    const frozenTouched = [...ft].filter(Boolean);
    const known = !!(lines.length || last || S.count || diffLines != null);
    const over = S.over_budget && typeof S.over_budget === 'object' ? S.over_budget : {};
    return {
      known, turn, turns: num(budget.turns), lines: diffLines, linesBudget: num(budget.lines), files: diffFiles,
      step: stepIndex, stepNo: step, steps, stepTitle, checks, frozenTouched, note: (last && last.note) || S.note || '',
      at: (last && last.at) || S.at || null,
      source: (last && last.source) || 'reported',
      overLines: !!over.lines || (diffLines != null && num(budget.lines) != null && diffLines > num(budget.lines)),
      overTurns: !!over.turns || (turn != null && num(budget.turns) != null && turn >= num(budget.turns)),
      failing: list(last && last.failing), regressions: list(S.regressions), errors: list(S.errors),
      entries: lines.length,
    };
  }
  // "change · step 2 of 4 · turn 7 of 20" — only what is known
  function statusText(sum) {
    if (!sum) return 'change';
    const parts = ['change'];
    if (sum.known && sum.source) parts.push(sum.source);
    if (sum.step != null) parts.push(sum.steps ? `step ${sum.step} of ${sum.steps}` : `step ${sum.step}`);
    if (sum.turn != null) parts.push(sum.turns ? `turn ${sum.turn} of ${sum.turns}` : `turn ${sum.turn}`);
    if (sum.step == null && sum.turn == null) parts.push('starting');
    return parts.join(' · ');
  }
  // the bar: diff lines against the budget, 0..1 (and over)
  function fraction(n, of) { if (n == null || !of) return null; return Math.max(0, n / of); }

  // the plan in its order (cover → tidy → change); "cover first" dropped leaves the cover steps out
  function planOf(scope, coverKept = true) {
    const order = { cover: 0, tidy: 1, change: 2 };
    return list(scope && scope.plan).map((x, i) => Object.assign({ i }, x))
      .sort((a, b) => (Number(a.step) || a.i) - (Number(b.step) || b.i) || (order[a.kind] ?? 3) - (order[b.kind] ?? 3))
      .map((x) => Object.assign({}, x, { dropped: !coverKept && x.kind === 'cover' }));
  }

  // ── done when: test files the pointers are linked with ──
  // a test: code (not a document) in a test folder or named like one (test_x.py, x_test.go, x.test.ts, x.spec.js, XTest.java)
  const TEST_RE = /(^|\/)(tests?|__tests__|spec)\/|(^|\/)test_[^/]+$|_(test|spec)\.[a-z0-9]+$|\.(test|spec)\.[a-z0-9]+$|Tests?\.(java|kt|cs)$/i;
  const CODE_RE = /\.(py|[cm]?js|jsx|tsx?|go|rb|java|kt|cs|rs|php|swift|sh|ps1|scala|ex|exs|c|cc|cpp|h)$/i;
  const isTest = (path) => CODE_RE.test(String(path || '')) && TEST_RE.test(String(path || ''));
  /* structure: state.json `structure` ({ elements, relations }); pointers: paths (or `file:` ids) → [{ path, why }] —
   * test files that import / call / name a pointer or are named by it, then tests beside it whose name carries its stem */
  function suggestChecks(structure, pointers, max = 6) {
    const S = structure || {};
    const els = list(S.elements).filter((e) => e && e.kind === 'file' && e.path);
    const paths = new Set(list(pointers).map(keyOf).filter(Boolean));
    const out = new Map();
    const add = (path, why) => { if (!out.has(path) && isTest(path) && !paths.has(path)) out.set(path, { path, why }); };
    list(S.relations).forEach((r) => {
      const a = keyOf(r.from), b = keyOf(r.to);
      if (paths.has(b) && isTest(a)) add(a, `${r.type || 'linked'} ${b.split('/').pop()}`);
      if (paths.has(a) && isTest(b)) add(b, `named by ${a.split('/').pop()}`);
    });
    paths.forEach((p) => {
      const stem = p.split('/').pop().replace(/\.[^.]+$/, '').replace(/^test_/, '');
      if (stem.length < 3) return;
      els.forEach((e) => { if (isTest(e.path) && e.path.split('/').pop().toLowerCase().includes(stem.toLowerCase())) add(e.path, `name matches ${stem}`); });
    });
    return [...out.values()].sort((a, b) => a.path.localeCompare(b.path)).slice(0, max);
  }

  // ── the reader's line jump ──
  /* tokens: marked.lexer(text) (top level: { type, raw, items? }) → { index, item } — the index among the rendered
   * blocks (space and link definitions render nothing) and, for a list, the item that holds the line; null past the end */
  function blockForLine(tokens, line) {
    const n = Number(line);
    if (!(n >= 1)) return null;
    let at = 1, index = -1;
    const lines = (s) => (String(s || '').match(/\n/g) || []).length;
    for (const t of list(tokens)) {
      const renders = t.type !== 'space' && t.type !== 'def';
      if (renders) index++;
      const end = at + lines(t.raw) - (String(t.raw || '').endsWith('\n') ? 1 : 0);
      if (n >= at && n <= Math.max(at, end)) {
        if (!renders) return { index: index + 1, item: null, near: true };       // a blank line: the block after it
        let item = null;
        if (t.type === 'list' && Array.isArray(t.items)) {
          let ia = at;
          t.items.forEach((it, k) => { const e = ia + lines(it.raw) - (String(it.raw || '').endsWith('\n') ? 1 : 0); if (item == null && n >= ia && n <= Math.max(ia, e)) item = k; ia += lines(it.raw); });
        }
        return { index, item, near: false };
      }
      at += lines(t.raw);
    }
    return null;
  }
  // a snippet as a search needle: whitespace collapsed, Markdown marks and the start of a list item left out
  function needle(snippet) {
    return String(snippet || '').replace(/^\s*(?:[-*+]|\d+[.)]|#+|>)\s+/, '').replace(/[*_`#>]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 80);
  }
  // "path:line" (and "path#L12") → { path, line }
  function parseRef(s) {
    const m = /^(.+?)(?::(\d+)(?::\d+)?|#L(\d+))$/.exec(String(s || '').trim());
    return m ? { path: m[1], line: Number(m[2] || m[3]) } : { path: String(s || '').trim(), line: null };
  }

  const api = { ROLES, keyOf, roleOptions, cycleRole, normStatus, classify, reviewDelta, summarize, statusText, fraction, planOf, isTest, suggestChecks, blockForLine, needle, parseRef };
  if (typeof window !== 'undefined') window.ItineraryChangeLogic = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
