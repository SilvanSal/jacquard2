/* actions-ui.js — the first two verbs of the action primitive (DESIGN.md §3.3): Ask and Brief.
 *
 *   select → context basket → Ask / Brief → "what Claude will see" (POST /__action, preview) → Send (queued in the
 *   inbox; the UserPromptSubmit hook hands it to Claude with the person's next chat message).
 *
 * Renderers (app.js, graph.js, lens.js) only mark what can be added: `data-el="<kind>:<key>"` — `stage:<id>`,
 * `phase:<id>`, `piece:<SNN>`, `file:<path>`, `decision:<REF>`, `criterion:<REF>`, `source:<url>`. This module maps
 * such a reference to a model element id (state.json `model`: ids, `index.by_path`, `index.by_ref`) and never sends
 * anything the model does not know. Adding: the "+" that appears on hover / keyboard focus, Shift+click, or `b` on a
 * focused element; explicit buttons (`data-ab-toggle`) where a page has room for one. Added elements wear a thin accent
 * ring wherever they appear (the class `in-basket`, re-applied after every redraw).
 *
 * The basket lives in sessionStorage per state file (a reload keeps it; another project starts empty). No framework. */
(() => {
  'use strict';

  const KEY = 'itinerary.basket.v1';
  const MAX_ELEMENTS = 40, MAX_TEXT = 4000, HOOK_BUDGET = 9000;   // actions.py: MAX_ELEMENTS, MAX_TEXT, HOOK_BUDGET
  const KIND = { stage: 'Step', phase: 'Phase', piece: 'Piece', file: 'File', decision: 'Decision', criterion: 'Criterion', source: 'Source', run: 'Run' };
  const RULE = { contradiction: 'contradicts', stale: 'out of date', neighbour: 'related' };
  const G = (b) => `<svg class="ab-gl" viewBox="0 0 16 16" aria-hidden="true" focusable="false">${b}</svg>`;
  const GLYPH = {
    stage: G('<circle cx="8" cy="8" r="4.2" class="f"/>'),
    phase: G('<circle cx="8" cy="8" r="5.6"/><circle cx="8" cy="8" r="1.8" class="f"/>'),
    piece: G('<rect x="3" y="3" width="10" height="10" rx="2.5"/><path d="M3 8h10"/>'),
    file: G('<path d="M9.5 2.5H5a1.5 1.5 0 0 0-1.5 1.5v8A1.5 1.5 0 0 0 5 13.5h6a1.5 1.5 0 0 0 1.5-1.5V5.5z"/><path d="M9.5 2.5v3h3"/>'),
    decision: G('<path d="M8 2.6 13.4 8 8 13.4 2.6 8z"/>'),
    criterion: G('<circle cx="8" cy="8" r="5.6"/><path d="M5.6 8.2l1.6 1.6 3.3-3.6"/>'),
    source: G('<circle cx="8" cy="8" r="5.6"/><path d="M2.4 8h11.2M8 2.4c-2.2 2.1-2.2 9.1 0 11.2M8 2.4c2.2 2.1 2.2 9.1 0 11.2"/>'),
    other: G('<circle cx="8" cy="8" r="2.4" class="f"/>'),
  };
  const glyph = (kind) => GLYPH[kind] || GLYPH.other;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clean = (s) => String(s ?? '').replace(/[*_`#]/g, '').replace(/\s+/g, ' ').trim();
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const editable = (el) => !!(el && el.closest && el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));

  let api = null;
  let ids = [];               // the basket: model element ids, in the order they were added
  let keep = false;           // keep the basket after sending
  let scope = null;           // { state, project } the basket belongs to
  let verb = 'brief';
  let open = false;
  let pv = { key: null, data: null, err: null, busy: false, seq: 0, ctl: null };
  let sending = false;
  let pvTimer = null;
  let returnFocus = null, lastElFocus = null;
  let el = {};                // the module's own nodes

  // ───────── the model index (built once per state.json) ─────────
  let MI = null;
  function mi() {
    const st = api && api.state();
    const m = st && st.model;
    if (!m || !Array.isArray(m.elements)) return null;
    if (MI && MI.st === st) return MI;
    const byId = new Map(m.elements.map((e) => [e.id, e]));
    const ix = m.index || {};
    MI = { st, byId, byPath: ix.by_path || {}, byRef: ix.by_ref || {} };
    return MI;
  }
  // a renderer's reference (`file:<path>`, `decision:Q-01` …) → a model element id, or null
  function resolve(ref) {
    const m = mi();
    if (!m || !ref) return null;
    if (m.byId.has(ref)) return ref;
    const i = ref.indexOf(':');
    if (i < 1) return null;
    const kind = ref.slice(0, i), key = ref.slice(i + 1);
    let id = null;
    if (kind === 'file') id = m.byPath[key] || m.byPath[key.replace(/\/$/, '')] || null;
    else if (kind === 'decision' || kind === 'criterion') {
      id = m.byRef[key] || m.byRef[key.toUpperCase()] || null;
      if (id && !id.startsWith(kind + ':')) id = null;
    }
    return id && m.byId.has(id) ? id : null;
  }
  const elementOf = (id) => { const m = mi(); return m ? m.byId.get(id) : null; };
  const kindOf = (id) => { const e = elementOf(id); return e ? e.kind : String(id).split(':')[0]; };
  function labelOf(id) {
    const e = elementOf(id);
    const l = e && clean(e.label);
    if (l) return l;
    const key = String(id).slice(String(id).indexOf(':') + 1);
    return key.split('/').filter(Boolean).pop() || key;
  }
  const kindName = (id) => KIND[kindOf(id)] || 'Element';

  // ───────── storage ─────────
  function curScope() {
    const st = api.state();
    return { state: api.stateParam(), project: (st && (st.project_root || st.repo_path)) || null };
  }
  function save() {
    try { sessionStorage.setItem(KEY, JSON.stringify({ scope, ids, keep })); } catch (e) { /* not remembered: fine */ }
  }
  function load() {
    let o = null;
    try { o = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) { o = null; }
    scope = { state: api.stateParam(), project: null };
    if (o && o.scope && o.scope.state === scope.state && Array.isArray(o.ids)) {
      ids = o.ids.filter((x) => typeof x === 'string').slice(0, 200);
      scope.project = o.scope.project || null;
    }
    keep = !!(o && o.keep);
  }

  // ───────── the basket ─────────
  const has = (id) => ids.includes(id);
  function add(id, opts = {}) {
    if (!id || has(id)) return false;
    ids.push(id);
    changed();
    if (!opts.quiet) say(`Added “${labelOf(id)}” to the basket — ${countText()}.`);
    return true;
  }
  function remove(id, opts = {}) {
    if (!has(id)) return false;
    ids = ids.filter((x) => x !== id);
    changed();
    if (!opts.quiet) say(`Removed “${labelOf(id)}” from the basket — ${countText()}.`);
    return true;
  }
  function toggle(id) { return has(id) ? (remove(id), false) : (add(id), true); }
  function clear() { if (!ids.length) return; ids = []; changed(); say('The basket is empty.'); }
  const countText = () => (ids.length === 1 ? '1 thing' : `${ids.length} things`);
  function changed() {
    save();
    renderTray();
    paint();
    if (open) { renderComposerState(); schedulePreview(); }
  }
  function say(text) {
    if (!el.live) return;
    el.live.textContent = '';
    requestAnimationFrame(() => { el.live.textContent = text; });
  }

  // ───────── marks on the page ─────────
  let paintRaf = 0;
  function paintSoon() { if (!paintRaf) paintRaf = requestAnimationFrame(() => { paintRaf = 0; paint(); }); }
  function paint() {
    if (!api) return;
    const set = new Set(ids);
    document.querySelectorAll('[data-el]').forEach((n) => {
      const id = resolve(n.getAttribute('data-el'));
      const on = !!id && set.has(id);
      if (n.classList.contains('in-basket') !== on) n.classList.toggle('in-basket', on);
      if (id && !n.hasAttribute('aria-keyshortcuts') && n.matches('button, a, [tabindex], [role="button"]')) n.setAttribute('aria-keyshortcuts', 'B');
    });
    document.querySelectorAll('[data-ab-toggle]').forEach((b) => {
      const id = resolve(b.getAttribute('data-ab-toggle'));
      b.hidden = !id;
      if (!id) return;
      const on = set.has(id);
      if (b.getAttribute('aria-pressed') !== String(on)) {
        b.setAttribute('aria-pressed', String(on));
        const t = b.querySelector('.act-label') || b;
        t.textContent = on ? 'In the basket' : 'Add to basket';
      }
    });
    if (plusFor && plusFor.isConnected) setPlus(plusFor); else if (plusFor) hidePlus();
  }

  // ───────── the "+" on hover / keyboard focus ─────────
  let plusFor = null, plusTimer = null;
  const target = (n) => {
    const t = n && n.closest && n.closest('[data-el]');
    return t && resolve(t.getAttribute('data-el')) ? t : null;
  };
  function anchorRect(t) {
    const fr = t.matches('.gn') ? t.querySelector(':scope > .fr') : null;
    return (fr || t).getBoundingClientRect();
  }
  function setPlus(t) {
    const id = resolve(t.getAttribute('data-el'));
    if (!id || (t.checkVisibility && !t.checkVisibility({ visibilityProperty: true }))) { hidePlus(); return; }
    const r = anchorRect(t);
    if (!r.width && !r.height) { hidePlus(); return; }
    const on = has(id);
    const p = el.plus;
    p.classList.toggle('is-on', on);
    p.setAttribute('aria-label', `${on ? 'Remove' : 'Add'} “${labelOf(id)}” ${on ? 'from' : 'to'} the basket`);
    p.title = on ? 'In the basket — click to remove (B)' : 'Add to the basket for Claude (Shift+click, B)';
    // never under the pointer: off a small thing's upper right (a circle on the map), on the top edge of a row or card
    const s = 20, small = r.width < 64 && r.height < 64;
    const cx = small ? r.right + 5 : r.right - 8, cy = small ? r.top - 5 : r.top;
    const x = Math.min(window.innerWidth - s - 4, Math.max(4, cx - s / 2));
    const y = Math.min(window.innerHeight - s - 4, Math.max(4, cy - s / 2));
    p.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    p.hidden = false;
    plusFor = t;
  }
  const stopTimer = () => { clearTimeout(plusTimer); plusTimer = null; };
  function showPlus(t) { stopTimer(); setPlus(t); }
  function hidePlusSoon(ms = 260) { stopTimer(); plusTimer = setTimeout(hidePlus, ms); }
  function hidePlus() { stopTimer(); if (el.plus) el.plus.hidden = true; plusFor = null; }

  function onOver(e) {
    if (el.plus.contains(e.target)) { stopTimer(); return; }
    if (e.pointerType === 'touch') return;
    const t = target(e.target);
    if (t) showPlus(t);
    else if (plusFor && !plusTimer) hidePlusSoon();
  }
  // the map moves under a resting pointer (a pan, a refit): the "+" follows, once per frame
  let moveRaf = 0, moveEv = null;
  function onMove(e) {
    moveEv = e;
    if (!moveRaf) moveRaf = requestAnimationFrame(() => { moveRaf = 0; if (moveEv) onOver(moveEv); });
  }
  function onFocusIn(e) {
    const t = target(e.target);
    if (t) {
      lastElFocus = t;
      if (e.target.matches && e.target.matches(':focus-visible')) showPlus(t);
    }
  }
  function onFocusOut(e) {
    if (plusFor && !(e.relatedTarget && plusFor.contains(e.relatedTarget))) hidePlusSoon(120);
  }
  // Shift+click adds (or removes) instead of opening; the map must not start a pan or a text selection for it
  function shiftTarget(e) {
    if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.button > 0) return null;
    if (el.tray.contains(e.target) || el.comp.contains(e.target)) return null;
    return target(e.target);
  }
  function onPointerDownCapture(e) {
    if (shiftTarget(e)) { e.preventDefault(); e.stopPropagation(); }
  }
  function onClickCapture(e) {
    const t = shiftTarget(e);
    if (!t) return;
    e.preventDefault(); e.stopPropagation();
    toggle(resolve(t.getAttribute('data-el')));
    showPlus(t);
  }
  function onKeyCapture(e) {
    if ((e.key !== 'b' && e.key !== 'B') || e.ctrlKey || e.metaKey || e.altKey || editable(e.target)) return;
    const t = target(e.target === document.body ? null : e.target);
    if (!t) return;
    e.preventDefault(); e.stopPropagation();
    toggle(resolve(t.getAttribute('data-el')));
    if (t.matches(':focus-visible') || t.contains(document.activeElement)) showPlus(t);
  }

  // ───────── the tray ─────────
  function renderTray() {
    const t = el.tray;
    const n = ids.length;
    if (!n) {
      if (open) closeComposer({ focus: false });
      if (t.contains(document.activeElement) && lastElFocus && lastElFocus.isConnected) lastElFocus.focus({ preventScroll: true });
      t.hidden = true;
      document.documentElement.removeAttribute('data-basket');
      document.documentElement.style.removeProperty('--tray-h');
      return;
    }
    const focusId = document.activeElement && document.activeElement.closest && document.activeElement.closest('.ab-chip') ? document.activeElement.closest('.ab-chip').dataset.id : null;
    el.count.textContent = String(n);
    el.countWord.textContent = n === 1 ? 'thing' : 'things';
    el.chips.innerHTML = ids.map((id) => {
      const l = labelOf(id), k = kindName(id);
      return `<li class="ab-chip k-${esc(kindOf(id))}" data-id="${esc(id)}" title="${esc(`${k}: ${l} (${id})`)}">${glyph(kindOf(id))}<span class="ab-chip-t">${esc(l)}</span><button type="button" class="ab-chip-x" data-ab-remove="${esc(id)}" aria-label="${esc(`Remove ${k.toLowerCase()} “${l}” from the basket`)}">×</button></li>`;
    }).join('');
    if (focusId) { const b = el.chips.querySelector(`[data-id="${CSS.escape(focusId)}"] .ab-chip-x`); if (b) b.focus({ preventScroll: true }); }
    el.tray.querySelectorAll('[data-ab-verb]').forEach((b) => {
      b.setAttribute('aria-expanded', String(open && verb === b.dataset.abVerb));
      b.classList.toggle('is-active', open && verb === b.dataset.abVerb);
    });
    const was = t.hidden;
    t.hidden = false;
    document.documentElement.setAttribute('data-basket', '');
    document.documentElement.style.setProperty('--tray-h', t.offsetHeight + 'px');
    if (was && !reduced()) { t.classList.add('is-enter'); requestAnimationFrame(() => requestAnimationFrame(() => t.classList.remove('is-enter'))); }
  }
  function onTrayClick(e) {
    const x = e.target.closest('[data-ab-remove]');
    if (x) {
      const li = x.closest('.ab-chip');
      const next = li && (li.nextElementSibling || li.previousElementSibling);
      const nid = next && next.dataset.id;
      remove(x.dataset.abRemove);
      const b = nid && el.chips.querySelector(`[data-id="${CSS.escape(nid)}"] .ab-chip-x`);
      if (b) b.focus({ preventScroll: true });
      else if (!el.tray.hidden) el.tray.querySelector('[data-ab-verb="brief"]').focus({ preventScroll: true });
      return;
    }
    if (e.target.closest('[data-ab-clear]')) { clear(); return; }
    const v = e.target.closest('[data-ab-verb]');
    if (v) {
      if (open && verb === v.dataset.abVerb) closeComposer();
      else openComposer(v.dataset.abVerb, v);
    }
  }

  // ───────── the composer ─────────
  function openComposer(v, from) {
    const wasOpen = open;
    verb = v === 'ask' ? 'ask' : 'brief';
    open = true;
    if (!wasOpen) returnFocus = from || document.activeElement;
    el.comp.hidden = false;
    el.comp.dataset.verb = verb;
    renderComposerState();
    renderTray();
    if (!reduced() && !wasOpen) { el.comp.classList.add('is-enter'); requestAnimationFrame(() => requestAnimationFrame(() => el.comp.classList.remove('is-enter'))); }
    el.text.focus({ preventScroll: true });
    schedulePreview(0);
  }
  function closeComposer(opts = {}) {
    if (!open) return;
    open = false;
    el.comp.hidden = true;
    if (pv.ctl) pv.ctl.abort();
    clearTimeout(pvTimer);
    renderTray();
    if (opts.focus !== false) {
      const back = returnFocus && returnFocus.isConnected && !returnFocus.closest('[hidden]') ? returnFocus
        : !el.tray.hidden ? el.tray.querySelector(`[data-ab-verb="${verb}"]`) : lastElFocus;
      if (back && back.isConnected) back.focus({ preventScroll: true });
    }
    returnFocus = null;
  }
  const textVal = () => el.text.value;
  const propVal = () => (verb === 'brief' ? el.prop.value : '');
  function invalid() {
    if (!api.config()) return 'Sending needs the page server: start the page with python itinerary/serve.py.';
    if (!ids.length) return 'Add at least one thing to the basket.';
    if (ids.length > MAX_ELEMENTS) return `At most ${MAX_ELEMENTS} things per ${verb} — remove ${ids.length - MAX_ELEMENTS}.`;
    if (textVal().length > MAX_TEXT || propVal().length > MAX_TEXT) return `At most ${MAX_TEXT} characters per field.`;
    if (verb === 'ask' && !textVal().trim()) return 'Write your question first.';
    if (verb === 'brief' && !textVal().trim() && !propVal().trim()) return 'Say what Claude should do first.';
    return null;
  }
  function renderComposerState() {
    const c = el.comp;
    c.dataset.verb = verb;
    el.title.textContent = verb === 'ask' ? 'Ask Claude' : 'Brief Claude';
    el.textLabel.textContent = verb === 'ask' ? 'What do you want to know?' : 'What should Claude do?';
    el.text.placeholder = verb === 'ask' ? 'e.g. Why was it built like this? What does this depend on?' : 'e.g. Make expired items removable in one go';
    c.querySelectorAll('[data-ab-setverb]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.abSetverb === verb)));
    el.sub.textContent = `About ${countText()} in your basket.`;
    el.seeHead.textContent = 'What Claude will see';
    el.missWrap.hidden = verb !== 'brief';
    el.keep.checked = keep;
    counter(el.text, el.textCount); counter(el.prop, el.propCount);
    const why = invalid();
    const blocked = !!(pv.err && pv.err.status === 400 && pv.err.key === idsKey());
    el.send.disabled = !!why || blocked || sending;
    el.send.textContent = sending ? 'Sending…' : verb === 'ask' ? 'Send question' : 'Send brief';
    el.hint.textContent = why || '';
    el.hint.hidden = !why;
    el.copy.disabled = !api.config() || !ids.length || ids.length > MAX_ELEMENTS;
  }
  function counter(ta, out) {
    const n = ta.value.length;
    out.hidden = n < MAX_TEXT * 0.8;
    out.textContent = `${n} / ${MAX_TEXT}`;
  }

  // ── "what Claude will see": POST /__action {preview: true}, debounced ──
  const idsKey = () => ids.join('\n');
  const pvKey = () => JSON.stringify([verb, ids, textVal(), propVal()]);
  function schedulePreview(ms = 380) {
    clearTimeout(pvTimer);
    if (!open) return;
    pvTimer = setTimeout(() => { runPreview(); }, ms);
  }
  async function post(body, signal) {
    const cfg = api.config();
    if (!cfg) return { status: 0, j: { ok: false, error: 'Sending needs the page server: start the page with python itinerary/serve.py.' } };
    try {
      const r = await fetch('/__action', {
        method: 'POST', cache: 'no-store', signal,
        headers: { 'Content-Type': 'application/json', 'X-Itinerary-Token': cfg.token },
        body: JSON.stringify(body),
      });
      const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
      if (r.status === 403 && /token/.test(j.error || '')) {
        await api.reloadConfig();
        j.error = 'The page server was restarted — the page has reconnected. Please try again.';
      }
      return { status: r.status, j };
    } catch (e) {
      if (e && e.name === 'AbortError') return { status: -1, j: null };
      return { status: 0, j: { ok: false, error: 'Could not reach the page server (is serve.py still running?)' } };
    }
  }
  const bodyFor = (preview) => {
    const b = { verb, elements: ids.slice(), text: textVal(), state: api.stateParam() };
    if (verb === 'brief' && propVal().trim()) b.proposal = propVal();
    if (preview) b.preview = true;
    return b;
  };
  async function runPreview() {
    if (!open) return null;
    const key = pvKey();
    if (pv.key === key && (pv.data || pv.busy)) return pv.data;
    if (!ids.length || ids.length > MAX_ELEMENTS || !api.config()) { pv = Object.assign(pv, { key: null, data: null, err: null }); renderSee(); return null; }
    if (pv.ctl) pv.ctl.abort();
    const ctl = new AbortController();
    const seq = ++pv.seq;
    pv.ctl = ctl; pv.busy = true; pv.key = key;
    renderSee();
    const { status, j } = await post(bodyFor(true), ctl.signal);
    if (seq !== pv.seq) return null;                    // a newer preview is under way
    pv.busy = false; pv.ctl = null;
    if (status === -1) return null;
    if (j && j.ok) { pv.data = j; pv.err = null; }
    else { pv.data = null; pv.key = null; pv.err = { status, text: (j && j.error) || 'Something went wrong', unknown: (j && j.unknown) || [], key: idsKey() }; }
    renderSee();
    renderComposerState();
    return pv.data;
  }
  function fmtChars(n) {
    if (n < 1000) return `${n} characters`;
    return `≈ ${(n / 1000).toFixed(n < 9950 ? 1 : 0).replace(/\.0$/, '')} k characters`;
  }
  function renderSee() {
    const d = pv.data;
    el.see.classList.toggle('is-busy', pv.busy);
    if (pv.err) {
      el.err.hidden = false;
      el.errText.textContent = pv.err.text + (pv.err.unknown && pv.err.unknown.length ? `: ${pv.err.unknown.join(', ')}` : '');
      el.errFix.hidden = !(pv.err.unknown && pv.err.unknown.length);
    } else if (!sendErr) el.err.hidden = true;
    if (!d) {
      el.sum.textContent = pv.busy ? 'Composing…' : !api.config() ? 'Needs the page server (serve.py).' : '';
      el.meter.hidden = true;
      if (!pv.busy) { el.missList.innerHTML = ''; el.missEmpty.hidden = true; el.md.innerHTML = ''; }
      return;
    }
    const n = d.chars || (d.context_md || '').length;
    el.sum.textContent = d.summary || '';
    el.meter.hidden = false;
    el.size.textContent = fmtChars(n);
    el.bar.style.setProperty('--f', Math.min(1, n / HOOK_BUDGET).toFixed(3));
    el.meter.classList.toggle('is-over', n > HOOK_BUDGET);
    el.over.hidden = n <= HOOK_BUDGET;
    renderMissing(d.likely_missing || []);
    renderMd(d.context_md || '');
  }
  function renderMissing(list) {
    if (verb !== 'brief') return;
    const show = list.filter((m) => !has(m.id));
    const sig = JSON.stringify(show.map((m) => [m.id, m.reason]));
    if (el.missList.dataset.sig === sig) return;
    const f = document.activeElement && el.missList.contains(document.activeElement) ? document.activeElement.closest('li') : null;
    const fIdx = f ? [...el.missList.children].indexOf(f) : -1;
    el.missList.dataset.sig = sig;
    el.missHead.textContent = show.length ? `Likely missing · ${show.length}` : 'Likely missing';
    el.missEmpty.hidden = !!show.length;
    el.missList.innerHTML = show.map((m) => {
      const known = !!elementOf(m.id);
      const l = known ? labelOf(m.id) : clean(m.label) || m.id;
      const rules = (m.rules || []).map((r) => `<span class="ab-rule r-${esc(r)}">${esc(RULE[r] || r)}</span>`).join('');
      return `<li data-id="${esc(m.id)}">${glyph(m.kind || kindOf(m.id))}<span class="ab-miss-main"><span class="ab-miss-t">${esc(l)}</span>${rules}<span class="ab-miss-r">${esc(m.reason || '')}</span></span>
        ${known ? `<button type="button" class="ab-miss-add" data-ab-add="${esc(m.id)}" aria-label="${esc(`Add “${l}” to the basket`)}">Add</button>` : ''}</li>`;
    }).join('');
    if (fIdx >= 0) {
      const li = el.missList.children[Math.min(fIdx, el.missList.children.length - 1)];
      const b = li && li.querySelector('button');
      (b || el.missHead).focus({ preventScroll: true });
    }
  }
  function renderMd(md) {
    if (el.md.dataset.src === md) return;
    el.md.dataset.src = md;
    if (window.marked && window.DOMPurify) el.md.innerHTML = window.DOMPurify.sanitize(window.marked.parse(md));
    else { const pre = document.createElement('pre'); pre.className = 'ab-md-pre'; pre.textContent = md; el.md.replaceChildren(pre); }
  }

  // ── send ──
  let sendErr = false;
  async function send() {
    if (sending || invalid()) { renderComposerState(); return; }
    sending = true; sendErr = false;
    renderComposerState();
    const sentVerb = verb;
    const { status, j } = await post(bodyFor(false));
    sending = false;
    if (status > 0 && j && j.ok) {
      el.err.hidden = true;
      api.toast(`${j.summary}. It will reach Claude with your next message in the chat.`);
      el.text.value = ''; el.prop.value = '';
      pv = Object.assign(pv, { key: null, data: null, err: null });
      if (!keep) { ids = []; save(); paint(); }
      closeComposer({ focus: keep });
      renderTray();
      if (!keep && lastElFocus && lastElFocus.isConnected) lastElFocus.focus({ preventScroll: true });
      say(`${sentVerb === 'ask' ? 'Question' : 'Brief'} sent. It will reach Claude with your next message in the chat.`);
      return;
    }
    sendErr = true;
    el.err.hidden = false;
    el.errText.textContent = (j && j.error) ? j.error + (j.unknown && j.unknown.length ? `: ${j.unknown.join(', ')}` : '') : 'Something went wrong';
    el.errFix.hidden = !(j && j.unknown && j.unknown.length);
    if (j && j.unknown) pv.err = { status, text: j.error, unknown: j.unknown, key: idsKey() };
    renderComposerState();
    el.err.focus({ preventScroll: true });
  }
  async function copyPrompt() {
    let d = pv.key === pvKey() ? pv.data : null;
    if (!d) d = await runPreview();
    if (!d || !d.context_md) { api.toast(pv.err ? pv.err.text : 'Nothing to copy yet'); return; }
    const ok = await api.copy(d.context_md);
    api.toast(ok ? 'Copied — paste it into the chat with Claude.' : 'Could not copy to the clipboard');
  }
  function onCompClick(e) {
    if (e.target.closest('[data-ab-close]')) { closeComposer(); return; }
    const v = e.target.closest('[data-ab-setverb]');
    if (v) { if (v.dataset.abSetverb !== verb) { verb = v.dataset.abSetverb; pv.key = null; renderComposerState(); renderTray(); renderSee(); schedulePreview(0); } return; }
    const a = e.target.closest('[data-ab-add]');
    if (a) { add(a.dataset.abAdd); renderMissing((pv.data && pv.data.likely_missing) || []); return; }
    if (e.target.closest('[data-ab-send]')) { send(); return; }
    if (e.target.closest('[data-ab-copy]')) { copyPrompt(); return; }
    if (e.target.closest('[data-ab-dropunknown]')) {
      const bad = new Set((pv.err && pv.err.unknown) || []);
      ids = ids.filter((x) => !bad.has(x)); pv.err = null; sendErr = false; el.err.hidden = true; changed();
    }
  }
  function onCompKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeComposer(); return; }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); }
  }

  // ───────── build ─────────
  function build() {
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'ab-plus';
    plus.tabIndex = -1;
    plus.hidden = true;
    plus.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path class="ab-p-add" d="M8 3.5v9M3.5 8h9"/><path class="ab-p-on" d="M4 8.4l2.6 2.6L12 5.4"/></svg>';
    plus.addEventListener('pointerdown', (e) => e.preventDefault());       // the focus stays where it was
    plus.addEventListener('click', () => { if (plusFor) { const t = plusFor; toggle(resolve(t.getAttribute('data-el'))); setPlus(t); } });
    plus.addEventListener('pointerleave', () => hidePlusSoon());

    const tray = document.createElement('div');
    tray.className = 'ab-tray';
    tray.id = 'ab-tray';
    tray.hidden = true;
    tray.setAttribute('role', 'region');
    tray.setAttribute('aria-label', 'Basket for Claude');
    tray.innerHTML = `<div class="ab-tray-in">
        <p class="ab-tray-k"><span class="ab-tray-n">0</span> <span class="ab-tray-w">things</span><span class="sr-only"> in the basket</span></p>
        <ul class="ab-chips" aria-label="In the basket"></ul>
        <button type="button" class="ab-clear" data-ab-clear title="Empty the basket">Clear</button>
        <div class="ab-verbs"><button type="button" class="ab-btn" data-ab-verb="ask" aria-controls="ab-composer" aria-expanded="false" title="Ask a question about these">Ask</button><button type="button" class="ab-btn ab-primary" data-ab-verb="brief" aria-controls="ab-composer" aria-expanded="false" title="Hand these to Claude with what it should do">Brief</button></div>
      </div>`;

    const comp = document.createElement('section');
    comp.className = 'ab-composer';
    comp.id = 'ab-composer';
    comp.hidden = true;
    comp.setAttribute('role', 'dialog');
    comp.setAttribute('aria-modal', 'false');
    comp.setAttribute('aria-labelledby', 'ab-c-title');
    comp.innerHTML = `<header class="ab-c-head">
        <h2 id="ab-c-title" class="ab-c-title">Brief Claude</h2>
        <div class="vtoggle ab-c-verb" role="group" aria-label="Kind of message"><button type="button" class="vt" data-ab-setverb="ask" aria-pressed="false">Ask</button><button type="button" class="vt" data-ab-setverb="brief" aria-pressed="true">Brief</button></div>
        <button type="button" class="ab-c-x" data-ab-close aria-label="Close (Esc)" title="Close (Esc)">×</button>
      </header>
      <p class="ab-c-sub"></p>
      <div class="ab-f"><label class="ab-f-l" for="ab-text"></label>
        <textarea id="ab-text" class="ab-ta" rows="3" maxlength="${MAX_TEXT}"></textarea><span class="ab-count" hidden></span></div>
      <div class="ab-f ab-only-brief"><label class="ab-f-l" for="ab-prop">What Claude should know <span class="ab-f-or">/ your proposal</span></label>
        <p class="ab-f-h" id="ab-prop-h">Constraints, gotchas, history — “I think we should do X because Y”.</p>
        <textarea id="ab-prop" class="ab-ta" rows="4" maxlength="${MAX_TEXT}" aria-describedby="ab-prop-h"></textarea><span class="ab-count" hidden></span></div>
      <section class="ab-see" aria-labelledby="ab-see-h">
        <h3 id="ab-see-h" class="ab-see-h">What Claude will see</h3>
        <p class="ab-see-sum" aria-live="polite"></p>
        <div class="ab-meter" hidden><span class="ab-bar" aria-hidden="true"><i></i></span><span class="ab-size"></span>
          <span class="ab-over" hidden>Over ≈ 9 k: the longest file excerpts are left out when it reaches the chat.</span></div>
        <div class="ab-miss">
          <h4 class="ab-miss-h" tabindex="-1">Likely missing</h4>
          <p class="ab-miss-note">Related elements not in your basket, out-of-date files and contradicting decisions — from the relation graph, not guessed.</p>
          <ul class="ab-miss-list"></ul>
          <p class="ab-miss-empty" hidden>Nothing obvious is missing.</p>
        </div>
        <details class="ab-prev"><summary>Show exactly what Claude will see</summary><div class="ab-md md"></div></details>
      </section>
      <div class="ab-err" role="alert" tabindex="-1" hidden><span class="ab-err-t"></span> <button type="button" class="link ab-err-fix" data-ab-dropunknown hidden>Remove them from the basket</button></div>
      <footer class="ab-c-foot">
        <label class="ab-keep"><input type="checkbox" class="ab-keep-cb"> Keep the basket after sending</label>
        <span class="ab-c-acts"><button type="button" class="ab-btn" data-ab-copy title="Copy the composed context to paste into any chat">Copy as prompt</button><button type="button" class="ab-btn ab-primary" data-ab-send>Send brief</button></span>
      </footer>
      <p class="ab-c-hint" hidden></p>
      <p class="ab-c-note">It reaches Claude with your next message in the chat. Ctrl+Enter sends.</p>`;

    const live = document.createElement('p');
    live.className = 'sr-only';
    live.setAttribute('aria-live', 'polite');

    document.body.append(tray, comp, plus, live);
    el = {
      plus, tray, comp, live,
      chips: tray.querySelector('.ab-chips'), count: tray.querySelector('.ab-tray-n'), countWord: tray.querySelector('.ab-tray-w'),
      title: comp.querySelector('.ab-c-title'), sub: comp.querySelector('.ab-c-sub'),
      text: comp.querySelector('#ab-text'), textLabel: comp.querySelector('label[for="ab-text"]'), textCount: comp.querySelector('#ab-text + .ab-count'),
      prop: comp.querySelector('#ab-prop'), propCount: comp.querySelector('#ab-prop + .ab-count'),
      see: comp.querySelector('.ab-see'), seeHead: comp.querySelector('.ab-see-h'), sum: comp.querySelector('.ab-see-sum'),
      meter: comp.querySelector('.ab-meter'), bar: comp.querySelector('.ab-bar'), size: comp.querySelector('.ab-size'), over: comp.querySelector('.ab-over'),
      missWrap: comp.querySelector('.ab-miss'), missHead: comp.querySelector('.ab-miss-h'), missList: comp.querySelector('.ab-miss-list'), missEmpty: comp.querySelector('.ab-miss-empty'),
      md: comp.querySelector('.ab-md'),
      err: comp.querySelector('.ab-err'), errText: comp.querySelector('.ab-err-t'), errFix: comp.querySelector('.ab-err-fix'),
      keep: comp.querySelector('.ab-keep-cb'), copy: comp.querySelector('[data-ab-copy]'), send: comp.querySelector('[data-ab-send]'), hint: comp.querySelector('.ab-c-hint'),
    };
    tray.addEventListener('click', onTrayClick);
    comp.addEventListener('click', onCompClick);
    comp.addEventListener('keydown', onCompKey);
    const onInput = () => { sendErr = false; if (!pv.err) el.err.hidden = true; renderComposerState(); schedulePreview(); };
    el.text.addEventListener('input', onInput);
    el.prop.addEventListener('input', onInput);
    el.keep.addEventListener('change', () => { keep = el.keep.checked; save(); });
    // the markdown helpers load asynchronously: an open preview is drawn again once they are there
    document.querySelectorAll('script[src^="https://"]').forEach((s) => s.addEventListener('load', () => { if (pv.data) { el.md.dataset.src = ''; renderMd(pv.data.context_md || ''); } }));

    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('pointerdown', onPointerDownCapture, true);
    document.addEventListener('click', onClickCapture, true);
    document.addEventListener('keydown', onKeyCapture, true);
    document.addEventListener('wheel', () => { if (plusFor) hidePlus(); }, { passive: true, capture: true });
    document.addEventListener('scroll', () => { if (plusFor) hidePlus(); }, true);
    window.addEventListener('resize', () => { hidePlus(); if (!el.tray.hidden) document.documentElement.style.setProperty('--tray-h', el.tray.offsetHeight + 'px'); });
    // explicit "Add to basket" buttons (the reader, the lens centre)
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-ab-toggle]');
      if (!b) return;
      const id = resolve(b.getAttribute('data-ab-toggle'));
      if (id) { toggle(id); b.focus({ preventScroll: true }); }
    });
    new MutationObserver(paintSoon).observe(document.body, { childList: true, subtree: true });
  }

  window.ItineraryActions = {
    /* api: { state(), stateParam(), config(), reloadConfig(), toast(text), copy(text) → Promise<bool> } */
    init(a) {
      if (api) return;
      api = a;
      load();
      build();
      if (ids.length) renderTray();
    },
    // after every new state.json: drop what the model no longer knows; a different project starts an empty basket
    update() {
      if (!api) return;
      const m = mi();
      if (!m) return;
      const sc = curScope();
      if (scope.project && sc.project && scope.project !== sc.project) ids = [];
      scope = sc;
      const before = ids.length;
      ids = ids.filter((id) => m.byId.has(id));
      save();
      if (before !== ids.length || !el.tray.hidden || ids.length) renderTray();
      paint();
    },
    // a visible "Add to basket" button for a page with room for one (`ref` like `file:<path>`)
    button(ref, cls = 'act') {
      return `<button type="button" class="${esc(cls)} ab-toggle" data-ab-toggle="${esc(ref)}" aria-pressed="false" hidden>${G('<path d="M8 3.5v9M3.5 8h9"/>')}<span class="act-label">Add to basket</span></button>`;
    },
    get ids() { return ids.slice(); },
  };
})();
