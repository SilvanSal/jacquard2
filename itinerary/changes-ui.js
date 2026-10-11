/* changes-ui.js — the change loop's page side (CHANGE-LOOP.md): point → brief → scout → review → loop → finish.
 *
 *   tray "Change…" (or "new change…" in the Problems menu) opens the brief: intent, done when, must not change,
 *   budget. The selection is a pointer, never a fence. Save keeps a draft (POST /__changes create / update); Scout
 *   shows the exact request (POST /__action {verb: "scout", preview}) and Send queues it for Claude's next chat
 *   message. Claude writes the scope; it arrives with state.json (`changes`), is painted on the code map (on demand:
 *   a level of its own, "change: <title>" in the trail) and listed here as a plan. The person cycles roles (a click on
 *   a file on the map, or the list), keeps or drops "cover first", edits the budget and approves (review); Start loop
 *   queues verb "loop" the same reviewed way. While it runs the map and this panel follow the polled progress; the
 *   header carries one quiet line. Abandon is always there, behind a confirm. The page never writes code or commits.
 *
 * The pure part (roles, aggregates, progress, suggestions) is change-logic.js. No framework. */
(() => {
  'use strict';

  const LG = () => window.ItineraryChangeLogic;
  const MAX_INTENT = 600, MAX_TEXT = 4000;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const STATUS = { draft: 'draft', scouting: 'scouting', proposed: 'scope proposed', approved: 'approved', running: 'running',
    stopped: 'stopped', done: 'done', abandoned: 'abandoned' };
  const KIND = { cover: 'cover', tidy: 'tidy', change: 'change' };
  const ROLE_WORD = { touch: 'touch', verify: 'verify', frozen: 'frozen', none: 'not in scope' };

  let api = null;
  const el = {};
  // the panel: one change at a time (id null = a new brief not saved yet)
  let P = { open: false, id: null, returnFocus: null, step: null, pv: null, busy: false, msg: '', err: '', confirm: false, sig: null };
  let D = null;                       // the brief being edited (see blankDraft)
  const overrides = {};               // change id → { key: role } — the person's review, until approved
  const coverKept = {};               // change id → bool
  const budgetEdit = {};              // change id → { lines, turns } edited in review
  const pending = {};                 // change id → { verb, action, at } queued from this page
  let OV = { on: false, id: null, ownsCode: false };
  let parked = null;                  // the change whose panel stepped aside for the reader

  // ───────── data ─────────
  function normalize(c) {
    if (!c || typeof c !== 'object') return null;
    const rec = c.record && typeof c.record === 'object' ? c.record : c.change && typeof c.change === 'object' ? c.change : c;
    const id = rec.id || c.id;
    if (!id) return null;
    // changes.py: `scope` is its validation ({exists, valid, errors, warnings, hash, scope}); a bare scope is taken as is
    const sv = c.scope && typeof c.scope === 'object' && !Array.isArray(c.scope) ? c.scope : null;
    const checked = !!sv && ('valid' in sv || 'exists' in sv);
    const scope = checked ? (sv.valid && sv.scope && typeof sv.scope === 'object' ? sv.scope : null) : sv;
    const errs = checked ? (sv.exists ? sv.errors || [] : []) : c.scope_errors || [];
    return {
      id, rec, scope, errors: Array.isArray(errs) ? errs : [String(errs)], warnings: checked && Array.isArray(sv.warnings) ? sv.warnings : [],
      scopeHash: checked ? sv.hash || null : null, errorCount: checked ? sv.error_count || 0 : 0,
      title: rec.title || rec.intent || id, status: rec.status || 'draft', revision: rec.revision,
      progress: c.progress || null, nodes: c.node_status || c.nodes || c.status_by_node || null,
      effective: c.effective && typeof c.effective === 'object' ? c.effective : null, plan: Array.isArray(c.plan) ? c.plan : null,
      review: c.review || null, active: !!c.active, error: c.error || null,
      reviewer: c.reviewer_note || c.reviewer || (c.finish && c.finish.note) || (c.review_result && c.review_result.note) || null,
      raw: c,
    };
  }
  const all = () => { const st = api && api.state(); return st && Array.isArray(st.changes) ? st.changes.map(normalize).filter((c) => c && !c.error) : []; };
  const guard = () => { const st = api && api.state(); return st && st.change_guard && typeof st.change_guard === 'object' ? st.change_guard : null; };
  const byId = (id) => all().find((c) => c.id === id) || null;
  const current = () => (P.id ? byId(P.id) : null);
  function structFiles() {
    const st = api && api.state();
    const els = st && st.structure && Array.isArray(st.structure.elements) ? st.structure.elements : [];
    const key = (id) => String(id || '').slice(String(id || '').indexOf(':') + 1);
    return els.filter((e) => e && e.kind === 'file' && e.path).map((e) => ({ path: e.path, region: e.parent ? key(e.parent) : null }));
  }
  const modelEl = (id) => { const st = api && api.state(); const m = st && st.model; return m && Array.isArray(m.elements) ? m.elements.find((e) => e.id === id) : null; };
  const labelOf = (id) => { const e = modelEl(id); if (e && e.label) return String(e.label).replace(/[*_`#]/g, ''); const k = String(id).slice(String(id).indexOf(':') + 1); return k.split('/').filter(Boolean).pop() || k; };
  const pathOfId = (id) => { const e = modelEl(id); return e && e.kind === 'file' ? e.path : String(id).startsWith('file:') ? String(id).slice(5) : null; };
  const reviewing = (c) => !!(c && c.scope && ['draft', 'scouting', 'proposed'].includes(c.status));
  // queued from this page, or recorded by the server (changes.py mark_queued: {requested, action_id})
  const queued = (c) => {
    if (!c) return null;
    if (pending[c.id]) return pending[c.id];
    if (c.status === 'scouting' && c.rec.scout) return { verb: 'scout', action: c.rec.scout.action_id || null };
    if (c.status === 'approved' && c.rec.loop) return { verb: 'loop', action: c.rec.loop.action_id || null };
    return null;
  };
  const active = (c) => !!c && !['done', 'abandoned'].includes(c.status);

  // ───────── the server ─────────
  async function postTo(route, body) {
    const cfg = api.config();
    if (!cfg) return { status: 0, j: { ok: false, error: 'this needs the page server: start the page with python itinerary/serve.py.' } };
    try {
      const r = await fetch(route, {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Itinerary-Token': cfg.token },
        body: JSON.stringify(Object.assign({ state: api.stateParam() }, body)),
      });
      const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
      if (r.status === 403 && /token/.test(j.error || '')) { await api.reloadConfig(); j.error = 'the page server was restarted — the page has reconnected. please try again.'; }
      return { status: r.status, j };
    } catch (e) { return { status: 0, j: { ok: false, error: 'could not reach the page server (is serve.py still running?)' } }; }
  }
  const recordOf = (j) => (j && (j.change && j.change.id ? j.change : j.record && j.record.id ? j.record : j.id ? j : null));
  // until the next poll brings the rebuilt state, show what the server confirmed
  function patchLocal(rec) {
    const st = api.state();
    if (!st || !rec || !rec.id) return;
    if (!Array.isArray(st.changes)) st.changes = [];
    const i = st.changes.findIndex((x) => (normalize(x) || {}).id === rec.id);
    if (i < 0) { st.changes.push({ record: rec }); return; }
    const x = st.changes[i];
    if (x.record) st.changes[i] = Object.assign({}, x, { record: Object.assign({}, x.record, rec) });
    else st.changes[i] = Object.assign({}, x, rec);
  }

  // ───────── the brief ─────────
  function blankDraft(pointers) {
    return { intent: '', pointers: (pointers || []).slice(), checks: [], proposed: false, frozen: [], testsRO: true, lines: 100, turns: 20, extra: '' };
  }
  function draftFrom(c) {
    const r = c.rec;
    const dw = Array.isArray(r.done_when) ? r.done_when : [];
    return {
      intent: r.intent || r.title || '', pointers: Array.isArray(r.pointers) ? r.pointers.slice() : [],
      checks: dw.filter((x) => x && x.kind !== 'proposed').map((x) => ({ kind: x.kind === 'command' ? 'command' : 'test', value: String(x.value || ''), on: true })),
      proposed: dw.some((x) => x && x.kind === 'proposed'),
      frozen: Array.isArray(r.frozen) ? r.frozen.map(String) : [], testsRO: r.tests_read_only !== false,
      lines: (r.budget && r.budget.lines) || 100, turns: (r.budget && r.budget.turns) || 20, extra: '',
    };
  }
  const titleOf = (intent) => { const t = String(intent || '').trim().split(/(?<=[.!?])\s/)[0]; return t.length > 80 ? t.slice(0, 78).trimEnd() + '…' : t; };
  function fieldsOf(d) {
    const done = d.checks.filter((x) => x.on && x.value.trim()).map((x) => ({ kind: x.kind, value: x.value.trim() }));
    if (d.proposed) done.push({ kind: 'proposed', value: 'Claude proposes checks' });
    return {
      title: titleOf(d.intent), intent: d.intent.trim(), done_when: done, frozen: d.frozen.slice(), tests_read_only: !!d.testsRO,
      budget: { lines: Math.max(1, Math.round(Number(d.lines) || 100)), turns: Math.max(1, Math.round(Number(d.turns) || 20)) }, pointers: d.pointers.slice(),
    };
  }
  const savedSig = (c) => (c ? JSON.stringify(fieldsOf(draftFrom(c))) : null);
  const dirty = () => !!D && (!P.id || JSON.stringify(fieldsOf(D)) !== savedSig(current()));
  function briefInvalid(forScout) {
    if (!api.config()) return 'saving needs the page server: start the page with python itinerary/serve.py.';
    if (!D.intent.trim()) return 'say what should change, and why.';
    if (D.intent.length > MAX_INTENT) return `at most ${MAX_INTENT} characters for the intent.`;
    if (forScout && !D.checks.some((x) => x.on && x.value.trim()) && !D.proposed) return 'for the scout: pick a check, add one, or let claude propose checks.';
    return null;
  }
  // test files linked to the pointers on the code map (relations), and tests beside them with their name
  function suggestions() {
    const st = api.state();
    const paths = D.pointers.map(pathOfId).filter(Boolean);
    const L = LG();
    return L ? L.suggestChecks(st && st.structure, paths) : [];
  }
  async function saveDraft() {
    const why = briefInvalid(false);
    if (why) { P.err = why; render(); return null; }
    P.busy = true; P.err = ''; P.msg = 'saving…'; render();
    const c = current();
    const body = Object.assign({ operation: c ? 'update' : 'create' }, c ? { id: c.id, revision: c.revision } : {}, fieldsOf(D));
    const { status, j } = await postTo('/__changes', body);
    P.busy = false;
    const rec = status === 200 && j && j.ok ? recordOf(j) : null;
    if (!rec) {
      P.msg = '';
      P.err = status === 409 ? 'this change was changed elsewhere. close and open it again to see the latest.' : `could not save: ${(j && j.error) || 'HTTP ' + status}`;
      render(); return null;
    }
    patchLocal(rec);
    P.id = rec.id; P.msg = 'draft saved.'; P.err = '';
    render();
    api.toast(`saved the change “${rec.title || titleOf(D.intent)}” as a draft`);
    if (api.changed) api.changed();
    return rec;
  }

  // ───────── reviewed requests: scout and loop (/__action preview, then Send) ─────────
  async function prepare(verb) {
    if (verb === 'scout' && D && modeOf(current()) === 'brief') {
      const why = briefInvalid(true);
      if (why) { P.err = why; render(); return; }
      if (dirty() || !P.id) { const rec = await saveDraft(); if (!rec) return; }
    }
    if (verb === 'loop' && reviewing(current())) { const ok = await approve(); if (!ok) return; }
    const c = current();
    if (!c) return;
    P.step = { verb, pv: null, err: '', busy: true };
    render();
    const { status, j } = await postTo('/__action', { verb, change: c.id, preview: true });
    if (!P.open || !P.step || P.step.verb !== verb) return;
    P.step.busy = false;
    if (status !== 200 || !j || !j.ok) P.step.err = `could not prepare it: ${(j && j.error) || 'HTTP ' + status}`;
    else P.step.pv = j;
    render();
    const send = el.panel.querySelector('[data-lp-send]');
    if (send && !send.disabled) send.focus({ preventScroll: true });
  }
  async function sendStep() {
    const s = P.step, c = current();
    if (!s || !s.pv || s.busy || !c) return;
    s.busy = true; render();
    const { status, j } = await postTo('/__action', { verb: s.verb, change: c.id, preview_hash: s.pv.delivery_hash, source_fingerprint: s.pv.source_fingerprint });
    if (!P.step || P.step !== s) return;
    s.busy = false;
    if (status === 200 && j && j.ok) {
      pending[c.id] = { verb: s.verb, action: j.id || null, at: Date.now() };
      P.step = null;
      P.msg = s.verb === 'scout' ? 'scout queued. it reaches claude with your next chat message — nothing runs until then.'
        : 'loop queued. it reaches claude with your next chat message; claude then works step by step in that session.';
      render();
      api.toast(`${j.summary || (s.verb === 'scout' ? 'scout' : 'loop')} — queued for claude; it reaches claude with your next chat message`);
      if (api.reloadState) api.reloadState();
      return;
    }
    if (status === 409 && j && j.delivery_hash) { s.pv = j; s.err = 'the project changed since this preview. review the refreshed request, then send again.'; render(); return; }
    s.err = `not sent: ${(j && j.error) || 'HTTP ' + status}`;
    render();
  }
  // review(approve): the person's roles, the budget and "cover first" become the review record
  async function approve() {
    const c = current();
    if (!c || !c.scope) return false;
    const L = LG();
    const delta = L.reviewDelta(baseRoleOf(c), overrides[c.id] || {});
    const b = budgetOf(c);
    const plan = Array.isArray(c.scope.plan) ? c.scope.plan : [];
    const hasCover = plan.some((x) => x && x.kind === 'cover');
    const body = { operation: 'review', id: c.id, revision: c.revision, promote: delta.promote, demote: delta.demote,
      budget: { lines: Math.max(1, Math.round(b.lines)), turns: Math.max(1, Math.round(b.turns)) }, cover: hasCover && coverKept[c.id] === false ? 'drop' : 'keep' };
    if (c.scopeHash) body.scope_hash = c.scopeHash;
    P.busy = true; P.err = ''; P.msg = 'approving…'; render();
    const { status, j } = await postTo('/__changes', body);
    P.busy = false;
    const rec = status === 200 && j && j.ok ? recordOf(j) : null;
    if (!rec) { P.msg = ''; P.err = `could not approve: ${(j && j.error) || 'HTTP ' + status}`; render(); return false; }
    patchLocal(Object.assign({ status: 'approved' }, rec));
    delete overrides[c.id];
    P.msg = 'approved. start the loop when you are ready.';
    render();
    return true;
  }
  async function abandon() {
    const c = current();
    if (!c) return;
    P.busy = true; P.confirm = false; render();
    const { status, j } = await postTo('/__changes', { operation: 'abandon', id: c.id, revision: c.revision });
    P.busy = false;
    const rec = status === 200 && j && j.ok ? recordOf(j) : null;
    if (!rec) { P.err = `could not abandon: ${(j && j.error) || 'HTTP ' + status}`; render(); return; }
    patchLocal(Object.assign({ status: 'abandoned' }, rec));
    delete pending[c.id];
    if (OV.on && OV.id === c.id) hideOverlay();
    P.msg = 'abandoned. nothing else happens to it.';
    render();
    api.toast(`abandoned the change “${c.title}”`);
  }

  async function runtimeAction(operation, extra = {}) {
    const c = current();
    if (!c || P.busy) return;
    P.busy = true; P.err = ''; P.msg = operation === 'run' ? 'checking your subscription and starting…' : 'working…'; render();
    const { status, j } = await postTo('/__changes', { operation, id: c.id, revision: c.revision, ...extra });
    P.busy = false;
    if (status !== 200 || !j.ok) { P.err = j.error || 'could not complete this action'; P.msg = ''; render(); return; }
    if (j.change) patchLocal(j.change);
    if (operation === 'evidence') P.evidence = j.text || '(no output)';
    P.msg = j.message || (operation === 'run' ? 'running with your Claude subscription.' : operation === 'approve-recipe' ? 'recipe approved.' : 'saved.');
    if (api.changed) api.changed();
    render(true);
  }

  function verificationHtml(c) {
    const v = c.raw.verification, recipe = c.raw.recipe;
    let h = '';
    if (recipe) h += `<details class="ab-advanced"><summary>repository commands ${c.raw.recipe_approved ? '· approved' : '· approval needed'}</summary><pre class="pb-pre">${esc(JSON.stringify(recipe.data, null, 2))}</pre>${c.raw.recipe_approved ? '' : '<button type="button" class="ab-btn" data-lp-recipe>approve these commands</button>'}</details>`;
    if (c.raw.recipe_error) h += `<p class="ab-f-h">${esc(c.raw.recipe_error)}</p>`;
    if (v) {
      h += `<details class="ab-advanced"${c.status === 'stopped' ? ' open' : ''}><summary>what the checks establish</summary><p>${esc(v.request)}</p>`;
      h += v.groups.map((g) => `<div class="ab-f"><strong>${esc(g.check)}</strong>${g.receipts.length ? g.receipts.map((r) => `<p class="ab-f-h">measured ${r.exit === 0 ? 'pass' : r.category} · ${esc(r.phase)} · ${esc(r.candidate.commit.slice(0, 8))} <button type="button" class="link" data-lp-log="${esc(r.id)}">output</button></p>`).join('') : '<p class="ab-f-h">no measurement for the current code</p>'}</div>`).join('');
      h += `<p>${v.open.length ? 'still open: ' + v.open.map(esc).join(' · ') : 'all final checks passed on this candidate'}</p><button type="button" class="link" data-lp-diff>what changed · diff</button>`;
      if (c.rec.feedback && c.rec.feedback.intermittent) h += c.rec.feedback.confirmed ? '<p class="ab-f-h">intermittent observation confirmed by you; this does not establish a deterministic reproduction.</p>' : '<p class="ab-f-h">This observation remains uncertain. After testing it yourself: <button type="button" class="link" data-lp-confirm-observation>confirm after testing</button></p>';
      if (v.receipts.length) h += `<details><summary>earlier measurements</summary>${v.receipts.map((r) => `<p class="ab-f-h">${esc(r.check)} · ${esc(r.category)} · ${esc(r.candidate.commit.slice(0, 8))} <button type="button" class="link" data-lp-log="${esc(r.id)}">output</button></p>`).join('')}</details>`;
      h += '</details>';
    }
    const resume = c.raw.resume;
    if (resume && resume.at) h += `<details class="ab-advanced"><summary>continue from here${resume.stop_reason ? ' · ' + esc(resume.stop_reason) : ''}</summary><p>${esc(resume.next_action || '')}</p>${resume.pivot ? `<p>${esc(resume.pivot)}</p>` : ''}<p class="ab-f-h">${esc(resume.remaining.turns)} turns remaining · ${esc(resume.hypothesis || '')}</p>${c.rec.run ? '<button type="button" class="link" data-lp-runlog>session output</button>' : ''}</details>`;
    if (P.evidence) h += `<details class="ab-advanced" open><summary>output or diff</summary><pre class="pb-pre">${esc(P.evidence)}</pre></details>`;
    return h;
  }
  const budgetOf = (c) => {
    const r = Object.assign({ lines: 100, turns: 20 }, (c.review && c.review.budget) || c.rec.budget || {}, budgetEdit[c.id] || {});
    return { lines: Number(r.lines) || 100, turns: Number(r.turns) || 20 };
  };

  // ───────── the map overlay ─────────
  // the scope's own roles (and the brief's frozen paths), before the person's review
  function baseOf(c) { return LG().classify(c.scope, { files: structFiles(), frozen: c.rec.frozen }); }
  const baseRoleOf = (c) => {
    const b = baseOf(c), L = LG();
    return (k) => {
      const key = L.keyOf(k); const f = b.files.get(key); if (f) return f.role;
      const o = b.others.find((x) => x.key === key); if (o) return o.role;
      for (const v of b.files.values()) if (v.key === key) return v.role;       // a folder entry
      return 'none';
    };
  };
  function overlayOf(c) {
    const L = LG();
    if (!L || !c) return null;
    const sum = L.summarize(c.raw);
    // approved and after: the server's effective scope (scope + brief + review, node ids) decides every role; the
    // scope's own entries lend their why and evidence
    if (!reviewing(c) && c.effective) {
      const same = (k) => String(L.keyOf(k) || '').replace(/^region:/, '').replace(/\/$/, '');
      const entries = ['touch', 'verify', 'frozen'].flatMap((r) => ((c.scope && c.scope[r]) || []));
      const eff = { untested: (c.scope && c.scope.untested) || [] };
      ['touch', 'verify', 'frozen'].forEach((r) => { eff[r] = (c.effective[r] || []).map((k) => Object.assign({}, entries.find((e) => same(e) === same(k)) || {}, { id: k, path: undefined })); });
      // statuses only once a loop has run (before it every node is "unknown": no colour then)
      const live = ['running', 'stopped', 'done'].includes(c.status) || sum.known;
      return L.classify(eff, { files: structFiles(), status: live ? c.nodes : null, frozenTouched: sum.frozenTouched });
    }
    return L.classify(c.scope, { files: structFiles(), frozen: c.rec.frozen, overrides: overrides[c.id] || {}, frozenTouched: sum.frozenTouched });
  }
  function showOverlay(id, opts = {}) {
    const c = byId(id);
    if (!c) return;
    const r = api.showCodeMap();
    if (!r || !r.graph) { api.toast('the scope is drawn on the code map: switch to the map view'); return; }
    OV = { on: true, id, ownsCode: !!r.switched || (OV.on && OV.ownsCode) };
    const cls = overlayOf(c);
    r.graph.setOverlay(cls, { frame: opts.frame !== false });
    render();
    api.navChange();
  }
  function hideOverlay(opts = {}) {
    if (!OV.on) return;
    const owns = OV.ownsCode;
    OV = { on: false, id: null, ownsCode: false };
    const g = api.graph();
    if (g) g.setOverlay(null);
    if (owns && opts.keepMap !== true) api.leaveCodeMap();
    render();
    api.navChange();
  }
  function refreshOverlay() {
    if (!OV.on) return;
    const c = byId(OV.id), g = api.graph();
    if (!c || c.status === 'abandoned') { hideOverlay(); return; }
    if (g) g.setOverlay(overlayOf(c));
  }
  // a click on a file on the map while the scope is under review: its next role (touch → verify → frozen → none)
  function cycleFile(path) {
    const c = current();
    if (!c || !reviewing(c)) return;
    const L = LG();
    const cls = overlayOf(c);
    const now = (cls.files.get(path) || {}).role || 'none';
    const next = L.cycleRole(now, baseRoleOf(c)(path));
    overrides[c.id] = Object.assign({}, overrides[c.id] || {}, { [path]: next });
    refreshOverlay();
    render();
    say(`${path.split('/').pop()}: ${ROLE_WORD[next]}`);
  }
  function setRole(key, role) {
    const c = current();
    if (!c) return;
    overrides[c.id] = Object.assign({}, overrides[c.id] || {}, { [key]: role });
    refreshOverlay();
    render();
  }

  // ───────── the panel ─────────
  function openPanel(id, from, pointers) {
    if (window.ItineraryActions && window.ItineraryActions.closeComposers) window.ItineraryActions.closeComposers();
    const was = P.open;
    P = { open: true, id: id || null, returnFocus: was ? P.returnFocus : from || document.activeElement, step: null, busy: false, msg: '', err: '', confirm: false, sig: null };
    const c = current();
    D = c ? draftFrom(c) : blankDraft(pointers);
    if (!c) D.checks = suggestions().map((s) => ({ kind: 'test', value: s.path, on: false, why: s.why }));
    el.panel.hidden = false;
    render(true);
    if (!was && !reduced()) { el.panel.classList.add('is-enter'); requestAnimationFrame(() => requestAnimationFrame(() => el.panel.classList.remove('is-enter'))); }
    const f = el.panel.querySelector('#lp-intent') || el.panel.querySelector('.ab-c-title');
    if (f) f.focus({ preventScroll: true });
    announce();
    if (api.changed) api.changed();
    // a scope that is there: offered on the map at once (the person can hide it again)
    if (c && c.scope && !(OV.on && OV.id === c.id) && api.graphMode()) showOverlay(c.id);
  }
  function closePanel(opts = {}) {
    if (!P.open) return;
    P.open = false;
    el.panel.hidden = true;
    announce();
    if (api.changed) api.changed();
    if (opts.focus !== false) { const b = P.returnFocus; if (b && b.isConnected && !b.closest('[hidden]')) b.focus({ preventScroll: true }); }
    P.returnFocus = null;
  }
  const announce = () => { try { window.dispatchEvent(new Event('itinerary:composer')); } catch (e) { /* fine */ } };
  async function copyText(t) { try { await navigator.clipboard.writeText(t); return true; } catch (e) { return false; } }
  function say(t) { if (!el.live) return; el.live.textContent = ''; requestAnimationFrame(() => { el.live.textContent = t; }); }

  // which part of the flow the change is in
  function modeOf(c) {
    if (!c) return 'brief';
    if (c.status === 'abandoned') return 'abandoned';
    if (c.status === 'done' || c.status === 'stopped') return 'finish';
    if (c.status === 'running') return 'run';
    if (c.status === 'approved') return 'approved';
    if (c.scope || (c.errors && c.errors.length)) return 'review';
    if (c.status === 'scouting' || (queued(c) && queued(c).verb === 'scout')) return 'scouting';
    return 'brief';
  }

  // the brief's fields (a new change, or a draft before the scout)
  function briefHtml(c) {
    const one = D.pointers.length === 1 && window.ItineraryActions && window.ItineraryActions.changeable(D.pointers[0]);
    const chips = D.pointers.map((id) => `<li class="ab-chip lp-chip" title="${esc(id)}"><span class="ab-chip-t">${esc(labelOf(id))}</span><button type="button" class="ab-chip-x" data-lp-unptr="${esc(id)}" aria-label="${esc(`remove “${labelOf(id)}” from the starting points`)}">×</button></li>`).join('');
    const checks = D.checks.map((x, i) => `<li><label class="ab-keep lp-check"><input type="checkbox" data-lp-check="${i}"${x.on ? ' checked' : ''}><code>${esc(x.value)}</code>${x.why ? `<span class="lp-why">${esc(x.why)}</span>` : x.kind === 'command' ? '<span class="lp-why">command</span>' : ''}</label></li>`).join('');
    const frozen = D.frozen.map((k) => `<li class="ab-chip lp-chip lp-frozen" title="${esc(k)}"><span class="ab-chip-t">${esc(k.includes(':') && !k.startsWith('file:') ? labelOf(k) : k)}</span><button type="button" class="ab-chip-x" data-lp-unfreeze="${esc(k)}" aria-label="${esc(`unfreeze ${k}`)}">×</button></li>`).join('');
    const basket = (api.basket() || []).filter((id) => !D.frozen.includes(pathOfId(id) || id));
    return `<div class="ab-f"><label class="ab-f-l" for="lp-intent">what should change, and why</label>
        <input id="lp-intent" class="pb-in lp-in" maxlength="${MAX_INTENT}" value="${esc(D.intent)}" placeholder="e.g. invoices round half to even, because the auditors expect it" autocomplete="off"></div>
      <div class="ab-f"><span class="ab-f-l">starting points <span class="ab-f-or">· a starting point, not a limit</span></span>
        ${chips ? `<ul class="ab-chips lp-chips">${chips}</ul>` : '<p class="ab-f-h">none — claude starts from your words and reads the whole project.</p>'}
        ${one ? '<p class="ab-f-h">this is one recorded intent field. <button type="button" class="link" data-lp-field>edit this field instead</button></p>' : ''}</div>
      <fieldset class="ab-f lp-set"><legend class="ab-f-l">done when</legend>
        ${checks ? `<ul class="lp-checks">${checks}</ul>` : '<p class="ab-f-h">no test is linked to the starting points on the code map.</p>'}
        <div class="lp-add"><input class="pb-in lp-in" data-lp-addcheck placeholder="a test file or a command" aria-label="add a test file or a command" autocomplete="off"><button type="button" class="ab-btn" data-lp-addcheck-go>add</button></div>
        <label class="ab-keep"><input type="checkbox" data-lp-proposed${D.proposed ? ' checked' : ''}> claude proposes checks</label></fieldset>
      <fieldset class="ab-f lp-set"><legend class="ab-f-l">must not change</legend>
        ${frozen ? `<ul class="ab-chips lp-chips">${frozen}</ul>` : ''}
        <p class="ab-f-h">shift+click files on the map while this is open, or type a path.${basket.length ? ` <button type="button" class="link" data-lp-freezesel>freeze the selection (${basket.length})</button>` : ''}</p>
        <div class="lp-add"><input class="pb-in lp-in" data-lp-addfrozen placeholder="a path, e.g. src/billing/" aria-label="add a path that must not change" autocomplete="off"><button type="button" class="ab-btn" data-lp-addfrozen-go>add</button></div>
        <label class="ab-keep"><input type="checkbox" data-lp-testsro${D.testsRO ? ' checked' : ''}> existing tests are read-only</label></fieldset>
      <fieldset class="ab-f lp-set lp-budget"><legend class="ab-f-l">budget</legend>
        <label>≈ <input type="number" min="1" max="100000" class="pb-in lp-num" data-lp-lines value="${esc(D.lines)}"> lines</label>
        <label><input type="number" min="1" max="1000" class="pb-in lp-num" data-lp-turns value="${esc(D.turns)}"> turns</label></fieldset>`;
  }
  function briefSummaryHtml(c) {
    const r = c.rec, dw = Array.isArray(r.done_when) ? r.done_when : [];
    const b = r.budget || {};
    return `<details class="ab-advanced lp-brief"><summary>the brief</summary><dl class="lp-dl">
      <dt>intent</dt><dd>${esc(r.intent || r.title || '')}</dd>
      ${r.feedback ? `<dt>reported while testing</dt><dd>${esc(r.feedback.page_url || '')}${r.feedback.intermittent ? ' · intermittent, confirmation needed' : ''}</dd>` : ''}
      ${Array.isArray(r.pointers) && r.pointers.length ? `<dt>starting points</dt><dd>${r.pointers.map((id) => esc(labelOf(id))).join(', ')}</dd>` : ''}
      <dt>done when</dt><dd>${dw.length ? dw.map((x) => (x.kind === 'proposed' ? 'claude proposes checks' : `<code>${esc(x.value)}</code>`)).join(', ') : '—'}</dd>
      <dt>must not change</dt><dd>${(r.frozen || []).length ? r.frozen.map((x) => `<code>${esc(x)}</code>`).join(', ') : '—'}${r.tests_read_only !== false ? ' · existing tests read-only' : ''}</dd>
      <dt>budget</dt><dd>≈ ${esc(b.lines || '—')} lines · ${esc(b.turns || '—')} turns</dd></dl></details>`;
  }
  const evLink = (ev) => {
    const e = Array.isArray(ev) ? ev[0] : ev;
    if (!e || !e.path) return '';
    return `<button type="button" class="link lp-ev" data-lp-read="${esc(e.path)}" data-lp-line="${esc(e.line || '')}" data-lp-snip="${esc(e.snippet || '')}" title="${esc(e.snippet || '')}">${esc(e.path)}${e.line ? ':' + esc(e.line) : ''}</button>`;
  };
  const KEY_SVG = `<span class="lp-key" aria-hidden="true"><svg viewBox="-8 -8 16 16"><circle class="co-ring co-touch" r="5"/></svg>touch<svg viewBox="-8 -8 16 16"><circle class="co-ring co-verify" r="5"/></svg>verify<svg viewBox="-8 -8 16 16"><circle class="co-hatch" r="4.6"/><circle class="co-ring co-frozen" r="6.3"/></svg>frozen<svg viewBox="-8 -8 16 16"><path class="co-untested" d="M-3.4 3l3.4 -6 3.4 6z"/></svg>untested<svg viewBox="-8 -8 16 16"><circle class="co-ring co-new" r="5.5"/></svg>new file</span>`;
  /* one row per scope entry: a file, or a folder / region / glob with the files it covers (their worst status) */
  const SEV = { regressed: 4, red: 3, unknown: 2, green: 1 };
  function scopeRows(cls) {
    const rows = new Map();
    cls.files.forEach((v, path) => {
      const key = v.exact ? path : v.key || path;
      const r = rows.get(key);
      if (!r) { rows.set(key, { key, role: v.role, why: v.why, evidence: v.evidence, untested: v.untested, status: v.status, file: key === path, n: 1 }); return; }
      r.n++; r.file = false;
      if (v.untested) r.untested = true;
      if (v.status && (!r.status || SEV[v.status] > SEV[r.status])) r.status = v.status;
    });
    cls.others.forEach((o) => rows.set(o.key, { key: o.key, role: o.role, why: o.why, evidence: o.evidence, untested: o.untested, status: o.status, file: !!o.new, isNew: !!o.new, n: 0 }));
    const order = { touch: 0, verify: 1, frozen: 2 };
    return [...rows.values()].sort((a, b) => order[a.role] - order[b.role] || a.key.localeCompare(b.key));
  }
  // one level from the scope's role (changes.py review), the current role first-class even when the scope had none
  const roleChoices = (base, r) => { const o = LG().roleOptions(base(r.key)); return o.includes(r.role) ? o : [r.role, ...o]; };
  function scopeListHtml(c, cls, editable) {
    const base = editable ? baseRoleOf(c) : null;
    const rows = scopeRows(cls);
    if (!rows.length) return '<p class="ab-f-h">the scope names no file.</p>';
    return `<ul class="lp-nodes">${rows.map((r) => `<li class="lp-node r-${esc(r.role)}${r.status ? ' st-' + esc(r.status) : ''}">
        ${editable ? `<select class="lp-role" data-lp-role="${esc(r.key)}" aria-label="${esc(`role of ${r.key}`)}">${roleChoices(base, r).map((x) => `<option value="${x}"${x === r.role ? ' selected' : ''}>${ROLE_WORD[x]}</option>`).join('')}</select>` : `<span class="lp-role-t">${esc(ROLE_WORD[r.role])}</span>`}
        <span class="lp-node-m"><code class="lp-path">${esc(r.file ? r.key : r.key.startsWith('region:') ? r.key.slice(7).replace(/\/$/, '') + '/' : r.key.includes(':') ? labelOf(r.key) : r.key)}</code>${r.n > 1 ? `<span class="lp-why">${r.n} files</span>` : ''}${r.isNew ? '<span class="lp-new">new file</span>' : ''}${r.untested ? '<span class="lp-untested">untested</span>' : ''}${r.status ? `<span class="lp-st st-${esc(r.status)}">${esc(r.status)}</span>` : ''}
        ${r.why ? `<span class="lp-why">${esc(r.why)}</span>` : ''}${evLink(r.evidence)}</span></li>`).join('')}</ul>`;
  }
  function planHtml(c, kept, nowStep) {
    const L = LG();
    const plan = L.planOf(c.scope, kept);
    if (!plan.length) return '<p class="ab-f-h">no plan in the scope.</p>';
    return `<ol class="lp-plan">${plan.map((x) => {
      const ck = x.check ? (typeof x.check === 'string' ? x.check : x.check.value || '') : '';
      const on = nowStep != null && Number(x.step) === Number(nowStep);
      return `<li class="k-${esc(x.kind)}${x.dropped ? ' is-dropped' : ''}${on ? ' is-now' : ''}"${on ? ' aria-current="step"' : ''}><span class="lp-kind">${esc(KIND[x.kind] || x.kind || 'step')}</span><span class="lp-step-t">${esc(x.title || '')}${x.dropped ? ' <span class="lp-why">(dropped)</span>' : ''}</span>${ck ? `<code class="lp-step-c">${esc(ck)}</code>` : ''}</li>`;
    }).join('')}</ol>`;
  }
  function meter(label, n, of, over) {
    const L = LG(), f = L.fraction(n, of);
    return `<div class="lp-meter${over ? ' is-over' : ''}"><span class="lp-meter-t">${label}</span>${f == null ? '' : `<span class="lp-bar" role="img" aria-label="${esc(label)}"><span style="width:${Math.min(100, Math.round(f * 100))}%"></span></span>`}</div>`;
  }
  function progressHtml(c) {
    const L = LG(), s = L.summarize(c.raw);
    let h = '';
    if (s.frozenTouched.length) h += `<p class="lp-banner" role="alert">a frozen path was touched: ${s.frozenTouched.map((x) => `<code>${esc(x)}</code>`).join(', ')}. stop and check before anything else.</p>`;
    if (!s.known) return h + '<p class="ab-f-h">no progress reported yet. the first line appears after claude finishes its first step.</p>';
    h += `<p class="lp-now">${esc(s.step != null ? `step ${s.step}${s.steps ? ` of ${s.steps}` : ''}${s.stepTitle ? ' · ' + s.stepTitle : ''}` : 'starting')}</p>`;
    h += meter(s.turn != null ? `turn ${s.turn}${s.turns ? ` of ${s.turns}` : ''}` : 'turns: not reported', s.turn, s.turns, s.overTurns);
    h += meter(s.lines != null ? `${s.lines} of ${s.linesBudget || '?'} lines${s.files != null ? ` · ${s.files} file${s.files === 1 ? '' : 's'}` : ''}` : 'diff: not reported', s.lines, s.linesBudget, s.overLines);
    const ck = s.checks;
    if (ck.pass + ck.fail + ck.error) h += `<p class="lp-checksum">${esc(s.source)} · <span class="st-green">${ck.pass} pass</span>${ck.fail ? ` · <span class="st-red">${ck.fail} fail</span>` : ''}${ck.error ? ` · <span class="st-regressed">${ck.error} error</span>` : ''}</p>`;
    if (s.note) h += `<p class="ab-f-h lp-note">“${esc(s.note)}”</p>`;
    return h;
  }

  function render(force) {
    if (!P.open || !el.panel) return;
    const c = current(), mode = modeOf(c);
    // the brief is edited in place: a poll must not rebuild it under the person's hands
    const sig = JSON.stringify([mode, c && c.raw, P.step && [P.step.verb, !!P.step.pv, P.step.err, P.step.busy], P.busy, P.msg, P.err, P.confirm, OV.on && OV.id, c && overrides[c.id], c && coverKept[c.id], c && budgetEdit[c.id]]);
    if (!force && sig === P.sig) return;
    // (only a poll's new state is held back; the person's own actions — save, scout, errors — always redraw)
    const meta = JSON.stringify([P.id, P.busy, P.msg, P.err, !!P.step, P.confirm]);
    if (!force && mode === 'brief' && P.sig && JSON.parse(P.sig)[0] === 'brief' && meta === P.meta && !P.step && el.panel.contains(document.activeElement) && document.activeElement.matches('input, textarea')) { renderFoot(c, mode); return; }
    P.sig = sig; P.meta = meta;
    const focusKey = el.panel.contains(document.activeElement) ? keyOf(document.activeElement) : null;
    const scroll = el.panel.scrollTop;
    const title = c ? c.title : 'new change';
    if (c && c.rec.run && c.rec.run.reset_at) P.msg = 'subscription limit · reset ' + new Date(Number(c.rec.run.reset_at) * 1000).toLocaleString();
    let body = '';
    const q = queued(c);
    const sub = c ? `${STATUS[c.status] || c.status}${q && ['draft', 'scouting', 'approved'].includes(c.status) ? ` · ${q.verb} queued for claude` : ''}` : 'not saved yet';
    if (mode === 'brief') body = briefHtml(c);
    else {
      body += briefSummaryHtml(c);
      if (mode === 'scouting') body += '<p class="lp-wait"><span class="pv-dot" aria-hidden="true"></span>claude scouts with your next chat message: it reads the whole project and proposes the scope. it appears here and on the code map.</p>';
      if (mode === 'review' && c.raw.tiny) body += `<p>${esc(c.scope.plan.map((s) => s.title).join('; '))} · about ${esc(c.scope.estimate.lines)} lines</p><details class="ab-advanced"><summary>scope and checks</summary>${scopeHtml(c, mode)}</details>`;
      else if (mode === 'review' || mode === 'approved' || mode === 'run' || mode === 'finish') body += scopeHtml(c, mode);
      if (mode === 'finish') body += finishHtml(c);
      body += verificationHtml(c);
      if (mode === 'abandoned') body += '<p class="ab-f-h">this change was abandoned. its records stay in specs/changes/ for reference.</p>';
    }
    if (P.step) body += stepHtml(P.step);
    el.panel.innerHTML = `<header class="ab-c-head"><h2 id="lp-title" class="ab-c-title" tabindex="-1">${esc(title)}</h2>
        <button type="button" class="ab-c-x" data-lp-close aria-label="close (esc)" title="close (esc)">×</button></header>
      <p class="ab-c-sub lp-sub">change · ${esc(sub)}</p>
      ${body}
      <div class="ab-err" role="alert" tabindex="-1"${P.err ? '' : ' hidden'}>${esc(P.err)}</div>
      <footer class="ab-c-foot lp-foot"></footer>
      <p class="ab-c-hint lp-msg" role="status" aria-live="polite">${esc(P.msg)}</p>
      <p class="ab-c-note">${c && c.rec.run && c.rec.run.owned ? 'Claude Code runs locally using your logged-in subscription. Subscription limits apply.' : 'Run starts local Claude Code with your subscription; send to chat uses your next message.'} <a href="https://code.claude.com/docs/en/authentication#authentication-precedence" target="_blank" rel="noopener">authentication</a></p>`;
    renderFoot(c, mode);
    el.panel.scrollTop = scroll;
    if (focusKey) { const t = [...el.panel.querySelectorAll('button, input, select, summary')].find((x) => keyOf(x) === focusKey); if (t) t.focus({ preventScroll: true }); }
  }
  const keyOf = (n) => (n && n.attributes ? [...n.attributes].filter((a) => a.name.startsWith('data-lp') || a.name === 'id').map((a) => a.name + '=' + a.value).join('&') || (n.tagName === 'SUMMARY' ? 'summary:' + n.textContent : null) : null);
  function scopeHtml(c, mode) {
    let h = '';
    if (c.errors && c.errors.length) {
      h += `<div class="lp-errs"><p class="ab-f-l">the scope did not validate, so it is not drawn</p><ul>${c.errors.slice(0, 8).map((x) => `<li>${esc(typeof x === 'string' ? x : JSON.stringify(x))}</li>`).join('')}</ul>${c.errors.length > 8 ? `<p class="ab-f-h">+${c.errors.length - 8} more</p>` : ''}<p class="ab-f-h">ask claude to scout again.</p></div>`;
    }
    if (!c.scope) return h;
    const L = LG(), cls = overlayOf(c), editable = mode === 'review';
    const rows = scopeRows(cls), n = { touch: 0, verify: 0, frozen: 0, untested: 0 };
    rows.forEach((r) => { n[r.role]++; if (r.untested) n.untested++; });
    const on = OV.on && OV.id === c.id;
    h += `<div class="lp-scope-h"><p class="lp-counts">${[n.touch && `${n.touch} to touch`, n.verify && `${n.verify} to verify`, n.frozen && `${n.frozen} frozen`, n.untested && `${n.untested} untested`].filter(Boolean).join(' · ') || 'an empty scope'}</p>
      <button type="button" class="ab-btn lp-mapbtn" data-lp-map aria-pressed="${on}">${on ? 'hide from the map' : 'show on the code map'}</button></div>`;
    if (on) h += `<p class="ab-f-h lp-keyline">${KEY_SVG}${editable ? ' · click a file on the map to cycle its role' : ''}</p>`;
    if (mode === 'run' || mode === 'finish') h += progressHtml(c);
    const est = c.scope.estimate || {}, b = budgetOf(c);
    if (editable) {
      h += `<div class="ab-f lp-est"><span class="ab-f-l">estimate and budget</span>
        <p class="lp-estline">${est.lines != null ? `≈ ${esc(est.lines)} lines${est.files != null ? ` in ${esc(est.files)} file${Number(est.files) === 1 ? '' : 's'}` : ''}` : 'no estimate'} · budget
        <input type="number" min="1" class="pb-in lp-num" data-lp-blines value="${esc(b.lines)}" aria-label="budget in lines"> lines,
        <input type="number" min="1" class="pb-in lp-num" data-lp-bturns value="${esc(b.turns)}" aria-label="budget in turns"> turns</p>
        ${est.lines != null && Number(est.lines) > b.lines ? '<p class="ab-f-h lp-over">the estimate is over the budget: raise it, or demote files.</p>' : ''}</div>`;
    } else if (mode === 'approved') h += `<p class="ab-f-h">${est.lines != null ? `estimate ≈ ${esc(est.lines)} lines · ` : ''}budget ${esc(b.lines)} lines, ${esc(b.turns)} turns</p>`;
    const plan = Array.isArray(c.scope.plan) ? c.scope.plan : [];
    const hasCover = plan.some((x) => x && x.kind === 'cover');
    const reviewCover = c.review && c.review.cover ? c.review.cover !== 'dropped' && c.review.cover !== false : true;
    const kept = editable ? coverKept[c.id] !== false : reviewCover;
    const s = L.summarize(c.raw);
    h += `<div class="ab-f"><span class="ab-f-l">plan <span class="ab-f-or">· cover → tidy → change, each with its check</span></span>${planHtml(c, kept, mode === 'run' ? s.stepNo : null)}
      ${editable && hasCover ? `<label class="ab-keep"><input type="checkbox" data-lp-cover${kept ? ' checked' : ''}> cover first — pin the current behaviour with tests before changing it</label>` : ''}</div>`;
    h += `<details class="ab-advanced lp-files"${editable ? ' open' : ''}><summary>files and items (${rows.length})</summary>${scopeListHtml(c, cls, editable)}</details>`;
    if (c.scope.notes) h += `<p class="ab-f-h lp-notes">${esc(c.scope.notes)}</p>`;
    // the guard (hooks/change-guard.sh): whether this project's Claude settings name it (state.json change_guard)
    const g = guard();
    if (g && g.installed === false && (mode === 'approved' || mode === 'run')) {
      h += `<details class="ab-advanced lp-guard"${mode === 'approved' ? ' open' : ''}><summary>the change guard is not installed: frozen paths are not enforced</summary><p class="ab-f-h">add this to .claude/settings.json in the project, then start the loop (the scout request also says so):</p><pre class="pb-pre">${esc(g.enable_snippet || '')}</pre>${g.enable_snippet ? '<button type="button" class="ab-btn" data-lp-copyguard>copy</button>' : ''}</details>`;
    } else if (g && g.active && g.active === c.id) h += '<p class="ab-f-h">the change guard is active for this change: writes to frozen paths and checks are refused.</p>';
    if (c.warnings && c.warnings.length && mode === 'review') h += `<details class="ab-advanced"><summary>notes from the scope check (${c.warnings.length})</summary><ul class="lp-warn">${c.warnings.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>`;
    return h;
  }
  function finishHtml(c) {
    const note = c.reviewer && (typeof c.reviewer === 'string' ? c.reviewer : c.reviewer.note || c.reviewer.text || '');
    const p = queued(c) || (c.rec.loop ? { action: c.rec.loop.action_id } : null);
    const why = c.rec.stopped && c.rec.stopped.reason;
    return `<div class="ab-f lp-finish"><span class="ab-f-l">${c.status === 'done' ? 'finished' : 'stopped'}</span>
      ${why ? `<p class="lp-note">${esc(why)}</p>` : ''}
      ${note ? `<p class="ab-f-h">the reviewer’s note</p><blockquote class="lp-review">${esc(note)}</blockquote>` : '<p class="ab-f-h">no reviewer note yet.</p>'}
      <p class="lp-yours">approve and commit is yours — this page never commits or pushes.</p>
      <p class="ab-f-h">review the measured checks below, then inspect the diff. reported progress alone does not verify the current code.</p>
      <button type="button" class="ab-btn" data-lp-history>messages</button></div>`;
  }
  function stepHtml(s) {
    const what = s.verb === 'scout' ? 'scout' : 'start the loop';
    let h = `<section class="lp-step" aria-label="${esc(what)}"><p class="ab-f-l">${s.verb === 'scout' ? 'scout with claude' : 'start the loop'}</p>`;
    h += `<p class="ab-f-h">${s.verb === 'scout'
      ? 'a read-only request: claude reads the whole project, starting from your pointers, and writes the scope proposal. it changes no code.'
      : 'claude works step by step until the checks pass, with frozen paths and checks guarded, and stops at the budget.'}</p>`;
    if (s.busy && !s.pv) h += '<p class="ab-f-h">preparing what claude will see…</p>';
    if (s.pv) h += `<p class="lp-pvsum">${esc(s.pv.summary || what)} · ${esc((s.pv.chars || (s.pv.context_md || '').length).toLocaleString())} characters${s.pv.delivery_mode === 'artifact' ? ' · handed over as a complete local attachment' : ''}. it is queued, and reaches claude with your next chat message.</p>
      <details class="ab-see"><summary class="ab-see-h">the request claude receives</summary><pre class="pb-pre">${esc(s.pv.delivery_md || s.pv.context_md || '')}</pre></details>`;
    if (s.err) h += `<p class="ab-err" role="alert">${esc(s.err)}</p>`;
    h += `<div class="pb-btns"><button type="button" class="ab-btn" data-lp-stepback>back</button><button type="button" class="ab-btn ab-primary" data-lp-send${s.pv && !s.busy ? '' : ' disabled'}>${s.busy && s.pv ? 'queuing…' : 'send to claude'}</button></div></section>`;
    return h;
  }
  function renderFoot(c, mode) {
    const f = el.panel.querySelector('.lp-foot');
    if (!f) return;
    const dis = P.busy ? ' disabled' : '';
    const ab = c && !['abandoned', 'done', 'running'].includes(c.status) ? (P.confirm
      ? `<span class="lp-confirm">abandon this change? <button type="button" class="ab-btn" data-lp-abandon-yes${dis}>yes, abandon</button><button type="button" class="ab-btn" data-lp-abandon-no>keep it</button></span>`
      : `<button type="button" class="ab-btn lp-abandon" data-lp-abandon${dis}>abandon…</button>`) : '';
    let acts = '';
    if (!P.step) {
      if (mode === 'brief') {
        const why = briefInvalid(), whyScout = briefInvalid(true);
        acts = `<button type="button" class="ab-btn" data-lp-save${dis}${why || !dirty() ? ' disabled' : ''}>${c ? 'save' : 'save as draft'}</button><button type="button" class="ab-btn ab-primary" data-lp-scout${dis}${whyScout ? ' disabled' : ''}>scout…</button>`;
        const hint = whyScout && D.intent ? whyScout : '';
        f.innerHTML = `${ab}<span class="ab-c-acts">${acts}</span>${hint ? `<p class="ab-c-hint lp-why-not">${esc(hint)}</p>` : ''}`;
        return;
      }
      if (mode === 'scouting') acts = '<button type="button" class="ab-btn" data-lp-scout>scout again…</button>';
      if (mode === 'review') acts = `${c.errors && c.errors.length ? '<button type="button" class="ab-btn" data-lp-scout>scout again…</button>' : ''}${c.scope ? `<button type="button" class="ab-btn ab-primary" ${c.raw.tiny ? 'data-lp-quick' : 'data-lp-approve'}${dis}>${c.raw.tiny ? 'use this small change' : 'approve'}</button>` : ''}`;
      if (mode === 'approved' || mode === 'finish' && c.status === 'stopped') acts = `<button type="button" class="ab-btn ab-primary" data-lp-run${dis}${c.raw.recipe_approved ? '' : ' disabled'}>${c.rec.run && c.rec.run.reason === 'provider limit' ? 'continue after the reset' : c.status === 'stopped' ? 'continue' : 'run'}</button><details class="ab-advanced"><summary>use your chat instead</summary><button type="button" class="ab-btn" data-lp-loop${dis}>send to chat…</button><label><input type="checkbox" data-lp-subscription> use my subscription · remove API billing variables for this run</label></details>`;
      if (mode === 'run') acts = `<button type="button" class="ab-btn" data-lp-stop${dis}>stop</button>`;
    }
    f.innerHTML = `${ab}<span class="ab-c-acts">${acts}</span>`;
  }

  // ───────── events ─────────
  function onPanelClick(e) {
    const t = e.target.closest('button, summary');
    if (!t || !el.panel.contains(t)) return;
    const d = t.dataset;
    if (d.lpClose !== undefined) { closePanel(); return; }
    if (d.lpField !== undefined) { const id = D.pointers[0]; closePanel({ focus: false }); if (window.ItineraryActions) window.ItineraryActions.change(id, P.returnFocus || document.activeElement); return; }
    if (d.lpUnptr) { D.pointers = D.pointers.filter((x) => x !== d.lpUnptr); render(true); return; }
    if (d.lpUnfreeze) { D.frozen = D.frozen.filter((x) => x !== d.lpUnfreeze); render(true); return; }
    if (d.lpFreezesel !== undefined) { (api.basket() || []).forEach((id) => freeze(pathOfId(id) || id, true)); render(true); return; }
    if (d.lpAddcheckGo !== undefined) { addCheck(); return; }
    if (d.lpAddfrozenGo !== undefined) { addFrozen(); return; }
    if (d.lpSave !== undefined) { saveDraft(); return; }
    if (d.lpScout !== undefined) { prepare('scout'); return; }
    if (d.lpLoop !== undefined) { prepare('loop'); return; }
    if (d.lpApprove !== undefined) { approve(); return; }
    if (d.lpRecipe !== undefined) { runtimeAction('approve-recipe'); return; }
    if (d.lpConfirmObservation !== undefined) { runtimeAction('confirm-observation'); return; }
    if (d.lpRun !== undefined) { runtimeAction('run', {use_subscription: !!el.panel.querySelector('[data-lp-subscription]:checked')}); return; }
    if (d.lpStop !== undefined) { runtimeAction('stop'); return; }
    if (d.lpQuick !== undefined) { runtimeAction('quick-review'); return; }
    if (d.lpLog) { runtimeAction('evidence', {receipt: d.lpLog}); return; }
    if (d.lpRunlog !== undefined) { runtimeAction('evidence', {kind: 'run'}); return; }
    if (d.lpDiff !== undefined) { runtimeAction('evidence'); return; }
    if (d.lpSend !== undefined) { sendStep(); return; }
    if (d.lpStepback !== undefined) { P.step = null; render(); return; }
    if (d.lpAbandon !== undefined) { P.confirm = true; render(); const y = el.panel.querySelector('[data-lp-abandon-no]'); if (y) y.focus(); return; }
    if (d.lpAbandonNo !== undefined) { P.confirm = false; render(); return; }
    if (d.lpAbandonYes !== undefined) { abandon(); return; }
    if (d.lpMap !== undefined) { if (OV.on && OV.id === P.id) hideOverlay(); else showOverlay(P.id); return; }
    if (d.lpCopyguard !== undefined) { const g = guard(); if (g && g.enable_snippet) copyText(g.enable_snippet).then((ok) => api.toast(ok ? 'copied the guard settings' : 'could not copy')); return; }
    if (d.lpHistory !== undefined) { const c = current(); const p = queued(c) || (c && c.rec.loop ? { action: c.rec.loop.action_id } : null); if (window.ItineraryActions && window.ItineraryActions.history) window.ItineraryActions.history(t, p && p.action); return; }
    // the reader takes the right of the pane: the panel steps aside and comes back when the reader is closed
    if (d.lpRead) { parked = P.id; closePanel({ focus: false }); api.readFile(d.lpRead, { line: Number(d.lpLine) || null, snippet: d.lpSnip || '' }); }
  }
  function onPanelInput(e) {
    const t = e.target;
    if (t.id === 'lp-intent') { D.intent = t.value; renderFoot(current(), 'brief'); return; }
    if (t.matches('[data-lp-lines]')) { D.lines = t.value; renderFoot(current(), 'brief'); return; }
    if (t.matches('[data-lp-turns]')) { D.turns = t.value; renderFoot(current(), 'brief'); return; }
    const c = current();
    if (c && t.matches('[data-lp-blines], [data-lp-bturns]')) {
      budgetEdit[c.id] = Object.assign({}, budgetEdit[c.id] || {}, t.matches('[data-lp-blines]') ? { lines: Number(t.value) || 0 } : { turns: Number(t.value) || 0 });
    }
  }
  function onPanelChange(e) {
    const t = e.target, c = current();
    if (t.matches('[data-lp-check]')) { const x = D.checks[Number(t.dataset.lpCheck)]; if (x) x.on = t.checked; renderFoot(c, 'brief'); return; }
    if (t.matches('[data-lp-proposed]')) { D.proposed = t.checked; renderFoot(c, 'brief'); return; }
    if (t.matches('[data-lp-testsro]')) { D.testsRO = t.checked; renderFoot(c, 'brief'); return; }
    if (c && t.matches('[data-lp-cover]')) { coverKept[c.id] = t.checked; render(); return; }
    if (c && t.matches('[data-lp-role]')) { setRole(t.dataset.lpRole, t.value); return; }
    if (c && t.matches('[data-lp-blines], [data-lp-bturns]')) render();
  }
  function onPanelKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      if (P.confirm) { P.confirm = false; render(); return; }
      if (P.step) { P.step = null; render(); return; }
      closePanel(); return;
    }
    if (e.key === 'Enter' && e.target.matches('[data-lp-addcheck]')) { e.preventDefault(); addCheck(); return; }
    if (e.key === 'Enter' && e.target.matches('[data-lp-addfrozen]')) { e.preventDefault(); addFrozen(); return; }
    if (e.key === 'Enter' && e.target.id === 'lp-intent') e.preventDefault();
  }
  function addCheck() {
    const i = el.panel.querySelector('[data-lp-addcheck]');
    const v = i && i.value.trim();
    if (!v) return;
    if (!D.checks.some((x) => x.value === v)) D.checks.push({ kind: /\s/.test(v) || !/[./]/.test(v) ? 'command' : 'test', value: v, on: true });
    else D.checks.find((x) => x.value === v).on = true;
    render(true);
    const n = el.panel.querySelector('[data-lp-addcheck]'); if (n) n.focus();
  }
  function addFrozen() {
    const i = el.panel.querySelector('[data-lp-addfrozen]');
    const v = i && i.value.trim().replace(/\\/g, '/').replace(/^\.\//, '');
    if (!v) return;
    freeze(v, true);
    render(true);
    const n = el.panel.querySelector('[data-lp-addfrozen]'); if (n) n.focus();
  }
  function freeze(key, on) {
    if (!key) return false;
    const has = D.frozen.includes(key);
    if (on === undefined) on = !has;
    if (on && !has) D.frozen.push(key);
    if (!on && has) D.frozen = D.frozen.filter((x) => x !== key);
    return on;
  }

  // Shift+click while the brief is open: freeze (or unfreeze) what was clicked, instead of adding it to the basket.
  // A plain click on a file of the map while the scope is under review: its next role.
  let downAt = null;
  const briefOpen = () => P.open && modeOf(current()) === 'brief' && !P.step;
  const reviewOpen = () => P.open && OV.on && OV.id === P.id && reviewing(current());
  const mapTarget = (n) => {
    const t = n && n.closest && n.closest('[data-el]');
    if (!t || el.panel.contains(t) || t.closest('#ab-tray, .ab-composer, dialog')) return null;
    return t;
  };
  function keyFor(ref) {
    if (!ref) return null;
    if (ref.startsWith('file:')) return ref.slice(5);
    const id = window.ItineraryActions && window.ItineraryActions.resolve ? window.ItineraryActions.resolve(ref) : null;
    return id ? pathOfId(id) || id : null;
  }
  function onPointerDown(e) {
    downAt = { x: e.clientX, y: e.clientY };
    if (e.shiftKey && briefOpen() && mapTarget(e.target) && e.button === 0) { e.preventDefault(); e.stopPropagation(); }
  }
  function onClick(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.button > 0) return;
    const t = mapTarget(e.target);
    if (!t) return;
    if (e.shiftKey && briefOpen()) {
      const k = keyFor(t.getAttribute('data-el'));
      if (!k) return;
      e.preventDefault(); e.stopPropagation();
      const on = freeze(k);
      render(true);
      say(`${k}: ${on ? 'must not change' : 'no longer frozen'}`);
      api.toast(on ? `must not change: ${k}` : `no longer frozen: ${k}`, { duration: 2200 });
      return;
    }
    if (!e.shiftKey && reviewOpen() && t.closest('#graph') && t.matches('.gf')) {
      if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4) return;      // the end of a pan
      const k = keyFor(t.getAttribute('data-el'));
      if (!k) return;
      e.preventDefault(); e.stopPropagation();
      cycleFile(k);
    }
  }
  function onKey(e) {
    if ((e.key === 'Enter' || e.key === ' ') && !e.shiftKey && reviewOpen()) {
      const t = mapTarget(e.target);
      if (t && t.closest('#graph') && t.matches('.gf')) { const k = keyFor(t.getAttribute('data-el')); if (k) { e.preventDefault(); e.stopPropagation(); cycleFile(k); } }
    }
  }

  // ───────── build ─────────
  function build() {
    const sec = document.createElement('section');
    sec.className = 'ab-composer ab-loop';
    sec.id = 'ab-loop';
    sec.hidden = true;
    sec.setAttribute('role', 'dialog');
    sec.setAttribute('aria-modal', 'false');
    sec.setAttribute('aria-labelledby', 'lp-title');
    const live = document.createElement('p');
    live.className = 'sr-only';
    live.setAttribute('aria-live', 'polite');
    document.body.append(sec, live);
    el.panel = sec; el.live = live;
    sec.addEventListener('click', onPanelClick);
    sec.addEventListener('input', onPanelInput);
    sec.addEventListener('change', onPanelChange);
    sec.addEventListener('keydown', onPanelKey);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKey, true);
  }

  window.ItineraryChanges = {
    /* api: { state(), stateParam(), config(), reloadConfig(), toast(text, opts), graphMode(), graph() → the map or null,
              showCodeMap() → { graph, switched } | null, leaveCodeMap(), navChange(), changed() (the header and the tray
              follow), readFile(path, { line, snippet }), basket() → [ids] } */
    init(a) {
      if (api || !window.ItineraryChangeLogic) return;
      api = a;
      build();
    },
    update() {
      if (!api) return;
      for (const c of all()) {
        const p = pending[c.id];
        if (!p) continue;
        const scouted = p.verb === 'scout' && (c.scope || (c.errors && c.errors.length));
        if (scouted || (p.verb === 'loop' && ['running', 'stopped', 'done'].includes(c.status)) || c.status === 'abandoned') delete pending[c.id];
        // the scope Claude just wrote, for the change open here: painted on the map at once (hide it again any time)
        if (scouted && c.scope && P.open && P.id === c.id && !OV.on && api.graphMode()) setTimeout(() => showOverlay(c.id), 0);
      }
      refreshOverlay();
      render();
    },
    list() { return all().filter((c) => c.status !== 'abandoned').map((c) => ({ id: c.id, title: c.title, status: STATUS[c.status] || c.status, running: c.status === 'running' })); },
    // "Change…" in the tray: a new brief from the basket (any number of pointers, also none)
    openBrief(from, pointers) { if (api) openPanel(null, from, pointers || api.basket() || []); },
    open(id, from) { if (api && byId(id)) openPanel(id, from); },
    fromFeedback(record, from) { if (!api) return; patchLocal(record); openPanel(record.id, from); },
    closePanel,
    get panelOpen() { return P.open; },
    // the page's levels changed (app.js): the detail closed again → a panel that stepped aside for it returns
    navigated(detailDepth) { if (parked && !detailDepth) { const id = parked; parked = null; if (!P.open && byId(id)) openPanel(id, null); } else if (P.open) parked = null; },
    // the trail: the change shown on the map is one level (above the code map's regions)
    where() { if (!OV.on) return null; const c = byId(OV.id); return { title: c ? c.title : OV.id, ownsCode: OV.ownsCode }; },
    hideOverlay,
    // the person switched the map away from the code: the overlay goes with it
    mapChanged(kind) { if (OV.on && kind !== 'code') { OV.ownsCode = false; hideOverlay({ keepMap: true }); } },
    // the header's quiet line while a loop runs (or a frozen path was touched)
    statusLine() {
      if (!api) return null;
      const L = LG();
      const c = all().find((x) => x.status === 'running') || all().find((x) => x.status === 'stopped' && x.rec.run) || null;
      if (!c) return null;
      const s = L.summarize(c.raw);
      const stop = c.status === 'stopped' && c.rec.run && c.rec.run.reason;
      return { id: c.id, text: stop ? `change · ${stop === 'done' ? 'ready to review' : stop}` : L.statusText(s), warn: s.frozenTouched.length > 0 || s.overLines || s.overTurns, title: c.title };
    },
  };
})();
