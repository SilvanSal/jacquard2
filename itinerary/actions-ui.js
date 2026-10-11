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
  const MAX_ELEMENTS = 40, MAX_TEXT = 4000;   // actions.py: MAX_ELEMENTS, MAX_TEXT
  const KIND = { stage: 'Step', phase: 'Phase', piece: 'Piece', file: 'File', decision: 'Decision', criterion: 'Criterion', source: 'Source', run: 'Run' };
  const RULE = { contradiction: 'multiple definitions', stale: 'may need review', neighbour: 'related' };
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
  const drafts = { ask: '', brief: '' };
  let open = false;
  let chipsOpen = false;
  let pv = { key: null, data: null, err: null, busy: false, seq: 0, ctl: null };
  let review = null, reviewKey = null;
  let historyReturnFocus = null, historyActionId = null, notesReturnFocus = null, notesBusy = false;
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
    if (sending || !id || has(id)) return false;
    ids.push(id);
    changed();
    if (!opts.quiet) say(`Added “${labelOf(id)}” to the basket — ${countText()}.`);
    return true;
  }
  function remove(id, opts = {}) {
    if (sending || !has(id)) return false;
    ids = ids.filter((x) => x !== id);
    changed();
    if (!opts.quiet) say(`Removed “${labelOf(id)}” from the basket — ${countText()}.`);
    return true;
  }
  function toggle(id) { return has(id) ? (remove(id), false) : (add(id), true); }
  function clear() { if (sending || !ids.length) return; ids = []; changed(); say('The basket is empty.'); }
  const countText = () => (ids.length === 1 ? '1 thing' : `${ids.length} things`);
  function changed() {
    invalidatePreview();
    save();
    renderTray();
    paint();
    if (open) { renderSee(); renderComposerState(); schedulePreview(); }
  }
  function invalidatePreview() {
    clearTimeout(pvTimer);
    if (pv.ctl) pv.ctl.abort();
    pv.seq++;
    pv = { key: null, data: null, err: null, busy: false, seq: pv.seq, ctl: null };
    review = null;
    reviewKey = null;
  }
  function pausePreview() {
    clearTimeout(pvTimer);
    if (!pv.ctl) return;
    pv.ctl.abort();
    pv.seq++;
    pv.busy = false; pv.ctl = null;
    if (review && reviewKey === pvKey()) { pv.key = reviewKey; pv.data = review; }
    else { pv.key = null; pv.data = null; }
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
  function hidePlusSoon(ms = 260) {
    stopTimer();
    plusTimer = setTimeout(() => { if (document.activeElement === el.plus) stopTimer(); else hidePlus(); }, ms);
  }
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
    if (e.target === el.plus) { stopTimer(); return; }
    const t = target(e.target);
    if (t) {
      lastElFocus = t;
      if (e.target.matches && e.target.matches(':focus-visible')) showPlus(t);
    }
  }
  function onFocusOut(e) {
    if (plusFor && e.relatedTarget !== el.plus && !(e.relatedTarget && plusFor.contains(e.relatedTarget))) hidePlusSoon(120);
  }
  // Shift+click adds (or removes) instead of opening; the map must not start a pan or a text selection for it
  function shiftTarget(e) {
    if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.button > 0) return null;
    if (el.tray.contains(e.target) || el.comp.contains(e.target)) return null;
    if (el.plus.contains(e.target)) {
      // A floating plus can overlap a neighbouring element; Shift-click addresses what is underneath it.
      for (const hit of document.elementsFromPoint(e.clientX, e.clientY)) {
        const underlying = target(hit);
        if (underlying) return underlying;
      }
      return plusFor;
    }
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
      if (ch.open && !ch.direct) closeChange({ focus: false });
      if (t.contains(document.activeElement) && lastElFocus && lastElFocus.isConnected) lastElFocus.focus({ preventScroll: true });
      t.hidden = true;
      document.documentElement.removeAttribute('data-basket');
      document.documentElement.style.removeProperty('--tray-h');
      return;
    }
    const focusId = document.activeElement && document.activeElement.closest && document.activeElement.closest('.ab-chip') ? document.activeElement.closest('.ab-chip').dataset.id : null;
    el.count.querySelector('.ab-tray-n').textContent = `${n} selected`;
    el.count.setAttribute('aria-expanded', String(chipsOpen));
    el.count.setAttribute('aria-label', `${n} selected. ${chipsOpen ? 'Hide' : 'Show'} basket items.`);
    el.chips.hidden = !chipsOpen;
    el.chips.innerHTML = ids.map((id) => {
      const l = elementOf(id) ? labelOf(id) : `Unavailable · ${labelOf(id)}`, k = kindName(id);
      return `<li class="ab-chip k-${esc(kindOf(id))}" data-id="${esc(id)}" title="${esc(`${k}: ${l} (${id})`)}">${glyph(kindOf(id))}<span class="ab-chip-t">${esc(l)}</span><button type="button" class="ab-chip-x" data-ab-remove="${esc(id)}" aria-label="${esc(`Remove ${k.toLowerCase()} “${l}” from the basket`)}">×</button></li>`;
    }).join('');
    if (focusId) { const b = el.chips.querySelector(`[data-id="${CSS.escape(focusId)}"] .ab-chip-x`); if (b) b.focus({ preventScroll: true }); }
    el.tray.querySelectorAll('[data-ab-verb]').forEach((b) => {
      b.setAttribute('aria-expanded', String(open && verb === b.dataset.abVerb));
      b.classList.toggle('is-active', open && verb === b.dataset.abVerb);
    });
    el.tray.querySelectorAll('button').forEach((b) => { b.disabled = sending; });
    el.tray.querySelector('[data-ab-investigate]').hidden = !window.ItineraryProblems;
    // "Change…": the change brief (changes-ui.js) for any selection; without it, the structured field edit as before
    const chBtn = el.tray.querySelector('[data-ab-change]');
    const loop = window.ItineraryChanges;
    chBtn.hidden = !(loop || (n === 1 && changeable(ids[0])));
    const chOn = loop ? loop.panelOpen : ch.open;
    chBtn.setAttribute('aria-controls', loop ? 'ab-loop' : 'ab-change');
    chBtn.setAttribute('aria-expanded', String(chOn));
    chBtn.classList.toggle('is-active', chOn);
    if (ch.open && !(n === 1 && changeable(ids[0])) && !ch.direct) closeChange({ focus: false });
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
    if (e.target.closest('[data-ab-count]')) {
      chipsOpen = !chipsOpen;
      renderTray();
      if (chipsOpen) {
        const first = el.chips.querySelector('.ab-chip-x');
        if (first) first.focus({ preventScroll: true });
      } else el.count.focus({ preventScroll: true });
      return;
    }
    if (e.target.closest('[data-ab-change]')) {
      const b = e.target.closest('[data-ab-change]'), loop = window.ItineraryChanges;
      if (loop) {
        if (loop.panelOpen) loop.closePanel();
        else { if (open) closeComposer({ focus: false }); if (ch.open) closeChange({ focus: false }); loop.openBrief(b, ids.slice()); }
        renderTray();
        return;
      }
      if (ch.open) closeChange(); else openChange(b);
      return;
    }
    // "Investigate…": a new problem that starts from the basket (problems-ui.js)
    const inv = e.target.closest('[data-ab-investigate]');
    if (inv) {
      if (open) closeComposer({ focus: false });
      if (ch.open) closeChange({ focus: false });
      if (window.ItineraryChanges) window.ItineraryChanges.closePanel({ focus: false });
      if (window.ItineraryProblems) window.ItineraryProblems.newFromBasket(inv);
      return;
    }
    const v = e.target.closest('[data-ab-verb]');
    if (v) {
      if (open && verb === v.dataset.abVerb) closeComposer();
      else openComposer(v.dataset.abVerb, v);
    }
  }

  // ───────── the composer ─────────
  // The graph map docks the open composer: it listens for this and lays its cell / lens out in the space left of the card.
  const announce = () => { try { window.dispatchEvent(new Event('itinerary:composer')); } catch (e) { /* no listener: fine */ } };
  function openComposer(v, from) {
    if (sending) return;
    if (ch.open) closeChange({ focus: false });
    if (window.ItineraryChanges) window.ItineraryChanges.closePanel({ focus: false });
    const wasOpen = open;
    const nextVerb = v === 'ask' ? 'ask' : 'brief';
    if (verb !== nextVerb) {
      drafts[verb] = el.text.value;
      invalidatePreview();
    }
    verb = nextVerb;
    el.text.value = drafts[verb];
    open = true;
    if (!wasOpen) returnFocus = from || document.activeElement;
    el.comp.hidden = false;
    el.comp.dataset.verb = verb;
    renderComposerState();
    renderSee();
    renderTray();
    if (!reduced() && !wasOpen) { el.comp.classList.add('is-enter'); requestAnimationFrame(() => requestAnimationFrame(() => el.comp.classList.remove('is-enter'))); }
    el.text.focus({ preventScroll: true });
    schedulePreview(0);
    announce();
  }
  function closeComposer(opts = {}) {
    if (!open) return;
    open = false;
    el.comp.hidden = true;
    announce();
    pausePreview();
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
    el.missWrap.hidden = verb !== 'brief';
    el.keep.checked = keep;
    counter(el.text, el.textCount); counter(el.prop, el.propCount);
    const why = invalid();
    const blocked = !!(pv.err && pv.err.status === 400 && pv.err.key === idsKey());
    el.send.disabled = !!why || blocked || sending;
    el.send.textContent = sending ? 'Queuing…' : 'Send';
    el.text.disabled = sending; el.prop.disabled = sending; el.keep.disabled = sending;
    c.querySelector('[data-ab-close]').disabled = sending;
    el.plus.disabled = sending;
    el.tray.querySelectorAll('button').forEach((b) => { b.disabled = sending; });
    el.hint.textContent = why || '';
    el.hint.hidden = !why;
    el.copy.disabled = sending || !api.config() || !ids.length || ids.length > MAX_ELEMENTS;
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
  async function postActions(body) {
    const cfg = api.config();
    if (!cfg) return { status: 0, j: { ok: false, error: 'The page server is not available.' } };
    try {
      const r = await fetch('/__actions', {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Itinerary-Token': cfg.token },
        body: JSON.stringify(Object.assign({ state: api.stateParam() }, body)),
      });
      const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
      if (r.status === 403 && /token/.test(j.error || '')) {
        await api.reloadConfig();
        j.error = 'The page server was restarted — the page has reconnected. Please try again.';
      }
      return { status: r.status, j };
    } catch (e) { return { status: 0, j: { ok: false, error: 'Could not reach the page server.' } }; }
  }
  async function postComments(body) {
    const cfg = api.config();
    if (!cfg) return { status: 0, j: { ok: false, error: 'The page server is not available.' } };
    try {
      const r = await fetch('/__comments', {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Itinerary-Token': cfg.token },
        body: JSON.stringify(Object.assign({ state: api.stateParam() }, body)),
      });
      const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
      if (r.status === 403 && /token/.test(j.error || '')) {
        await api.reloadConfig();
        j.error = 'The page server was restarted — the page has reconnected. Please try again.';
      }
      return { status: r.status, j };
    } catch (e) { return { status: 0, j: { ok: false, error: 'Could not reach the page server.' } }; }
  }
  const bodyFor = (preview) => {
    const b = { verb, elements: ids.slice(), text: textVal(), state: api.stateParam() };
    if (verb === 'brief' && propVal().trim()) b.proposal = propVal();
    if (preview) b.preview = true;
    else if (review && reviewKey === pvKey()) {
      b.preview_hash = review.delivery_hash;
      b.source_fingerprint = review.source_fingerprint;
    }
    return b;
  };
  async function runPreview() {
    if (!open) return null;
    const key = pvKey();
    if (pv.key === key && pv.data) return pv.data;
    if (pv.key === key && pv.busy) {
      await pv.pending;
      return pv.key === key ? pv.data : null;
    }
    if (!ids.length || ids.length > MAX_ELEMENTS || !api.config()) { pv = Object.assign(pv, { key: null, data: null, err: null }); renderSee(); return null; }
    if (pv.ctl) pv.ctl.abort();
    const ctl = new AbortController();
    const seq = ++pv.seq;
    pv.ctl = ctl; pv.busy = true; pv.key = key;
    renderSee();
    const pending = post(bodyFor(true), ctl.signal);
    pv.pending = pending;
    const { status, j } = await pending;
    if (seq !== pv.seq) return null;                    // a newer preview is under way
    pv.busy = false; pv.ctl = null;
    if (status === -1) return null;
    if (j && j.ok) { pv.data = j; pv.err = null; review = j; reviewKey = key; }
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
      if (!pv.busy) {
        el.missList.innerHTML = ''; delete el.missList.dataset.sig;
        el.missHead.textContent = 'Checking what Claude may be missing…';
        el.missEmpty.hidden = true;
        el.md.innerHTML = ''; delete el.md.dataset.src;
        el.deliveryMode.textContent = ''; el.complete.hidden = true;
        el.previewNote.textContent = '';
        el.fullMd.innerHTML = ''; delete el.fullMd.dataset.src;
      }
      return;
    }
    el.sum.textContent = d.summary || '';
    el.meter.hidden = false;
    el.size.textContent = `Complete context · ${fmtChars((d.context_md || '').length)}`;
    renderMissing(d.likely_missing || []);
    renderMd(d.delivery_md || d.context_md || '');
    el.deliveryMode.textContent = d.delivery_mode === 'artifact'
      ? 'This complete context is attached as a required-read artifact.' : 'This complete context will be included inline.';
    el.previewNote.textContent = d.delivery_mode === 'artifact'
      ? 'The full context is attached; this is the frozen body. Routing headers and read-receipt instructions are added at handoff.'
      : 'This is the frozen inline body. Routing headers and read-receipt instructions are added at handoff.';
    el.complete.hidden = d.delivery_mode !== 'artifact';
    if (d.delivery_mode === 'artifact') {
      el.completeSummary.textContent = `Complete attached message · ${fmtChars((d.context_md || '').length)}`;
      renderMdInto(el.fullMd, d.context_md || '');
    }
  }
  function renderMissing(list) {
    if (verb !== 'brief') return;
    const show = list.filter((m) => !has(m.id));
    const sig = JSON.stringify(show.map((m) => [m.id, m.reason]));
    if (el.missList.dataset.sig === sig) return;
    const f = document.activeElement && el.missList.contains(document.activeElement) ? document.activeElement.closest('li') : null;
    const fIdx = f ? [...el.missList.children].indexOf(f) : -1;
    el.missList.dataset.sig = sig;
    el.missHead.textContent = `${show.length} thing${show.length === 1 ? '' : 's'} Claude may be missing`;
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
    renderMdInto(el.md, md);
  }
  function renderMdInto(node, md) {
    if (node.dataset.src === md) return;
    node.dataset.src = md;
    if (window.marked && window.DOMPurify) node.innerHTML = window.DOMPurify.sanitize(window.marked.parse(md));
    else { const pre = document.createElement('pre'); pre.className = 'ab-md-pre'; pre.textContent = md; node.replaceChildren(pre); }
  }

  // ── send ──
  let sendErr = false;
  async function send() {
    if (sending || invalid()) { renderComposerState(); return; }
    sending = true;
    if (sendErr) el.err.hidden = true;
    sendErr = false;
    renderComposerState();
    const sentVerb = verb;
    const key = pvKey();
    let baseline = reviewKey === key ? review : await runPreview();
    if (key !== pvKey() || !open) { sending = false; renderComposerState(); return; }
    if (!baseline || !baseline.delivery_hash || !baseline.source_fingerprint) {
      sending = false;
      sendErr = true;
      el.err.hidden = false;
      el.errText.textContent = pv.err ? pv.err.text : 'The delivery preview is not ready yet. Review it and try Send again.';
      el.errFix.hidden = true;
      renderComposerState();
      el.err.focus({ preventScroll: true });
      return;
    }
    const { status, j } = await post(bodyFor(false));
    sending = false;
    renderComposerState();
    if (status === 409 && j && j.delivery_hash && j.source_fingerprint) {
      pv = Object.assign(pv, { key, data: j, err: null, busy: false, ctl: null });
      review = j; reviewKey = key;
      sendErr = true;
      el.see.open = true;
      renderSee();
      el.err.hidden = false;
      el.errText.textContent = 'The project changed since this preview. Review the refreshed context, then press Send again.';
      el.errFix.hidden = true;
      renderComposerState();
      el.err.focus({ preventScroll: true });
      say('The project changed. Review the refreshed context before sending again.');
      return;
    }
    if (status === 409) {
      sendErr = true;
      el.err.hidden = false;
      el.errText.textContent = (j && j.error) || 'The project changed. Preparing a fresh preview; review it before sending again.';
      el.errFix.hidden = true;
      invalidatePreview(); renderSee(); renderComposerState(); schedulePreview(0);
      el.err.focus({ preventScroll: true });
      return;
    }
    if (status > 0 && j && j.ok) {
      el.err.hidden = true;
      api.toast(`${j.summary}. Queued for Claude; handoff is not confirmed.`);
      appendReceiptButton(j.id);
      el.text.value = '';
      if (sentVerb === 'brief') el.prop.value = '';
      drafts[sentVerb] = '';
      invalidatePreview();
      if (!keep) { ids = []; save(); paint(); }
      closeComposer({ focus: keep });
      renderTray();
      if (!keep && lastElFocus && lastElFocus.isConnected) lastElFocus.focus({ preventScroll: true });
      say(`${sentVerb === 'ask' ? 'Question' : 'Brief'} queued for Claude.`);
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
  function appendReceiptButton(id) {
    const toast = document.getElementById('toast');
    if (!toast || !id) return;
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'ab-toast-receipt';
    button.dataset.abReceipt = id; button.textContent = 'View receipt';
    toast.append(' '); toast.append(button);
  }
  const statusLabel = (status) => ({
    queued: 'Queued · waiting in inbox', uncertain: 'Handoff unconfirmed', handed_over: 'Handed over · receipt unconfirmed',
    acknowledged: 'Read receipt reported', failed: 'Delivery failed',
  }[status] || 'Status unavailable');
  const canRetry = (status) => status === 'uncertain' || status === 'failed';
  const VERB_LABEL = { scout: 'Scout', loop: 'Change loop', investigate: 'Investigate' };
  async function openHistory(from, actionId = null) {
    historyReturnFocus = from || document.activeElement;
    historyActionId = actionId;
    el.historyStatus.textContent = 'Loading messages…';
    el.historyList.replaceChildren(); el.historyDetail.hidden = true; el.historyDetail.replaceChildren();
    if (!el.historyDialog.open) el.historyDialog.showModal();
    await loadHistory();
    if (actionId) await showHistoryDetail(actionId);
    else el.historyDialog.querySelector('[data-ab-history-close]').focus({ preventScroll: true });
  }
  async function loadHistory() {
    el.historyStatus.textContent = 'Loading messages…';
    const { status, j } = await postActions({ operation: 'history' });
    if (!el.historyDialog.open) return;
    if (!(status > 0 && j && j.ok && Array.isArray(j.entries))) {
      el.historyStatus.textContent = (j && j.error) || 'Could not load messages.';
      return;
    }
    el.historyStatus.textContent = j.entries.length ? `${j.entries.length} message${j.entries.length === 1 ? '' : 's'}` : 'No messages yet.';
    el.historyList.innerHTML = j.entries.map((entry) => {
      const state = entry.delivery_status || (entry.delivered === false ? 'queued' : 'uncertain');
      const label = entry.verb === 'change' ? `Change · ${entry.change_label || 'intent'}` : VERB_LABEL[entry.verb] ? `${VERB_LABEL[entry.verb]}${entry.change_title || entry.problem_title ? ' · ' + (entry.change_title || entry.problem_title) : ''}` : `${entry.verb === 'ask' ? 'Ask' : 'Brief'} · ${(entry.elements || []).length} selected`;
      return `<article class="ab-history-row" data-id="${esc(entry.id)}"><div><strong>${esc(label)}</strong><span class="ab-history-state">${esc(statusLabel(state))}</span><time>${esc(entry.created || '')}</time></div>
        <span class="ab-history-actions"><button type="button" class="ab-btn" data-ab-history-detail="${esc(entry.id)}">View details</button>${canRetry(state) ? `<button type="button" class="ab-btn" data-ab-retry="${esc(entry.id)}">Retry</button>` : ''}</span></article>`;
    }).join('');
  }
  async function showHistoryDetail(id) {
    historyActionId = id;
    el.historyStatus.textContent = 'Loading message details…';
    const { status, j } = await postActions({ operation: 'detail', id });
    if (!el.historyDialog.open || historyActionId !== id) return;
    if (!(status > 0 && j && j.ok && j.entry)) { el.historyStatus.textContent = (j && j.error) || 'Could not load message details.'; return; }
    const entry = j.entry;
    const state = entry.delivery_status || (entry.delivered === false ? 'queued' : 'uncertain');
    el.historyStatus.textContent = statusLabel(state);
    el.historyDetail.replaceChildren(); el.historyDetail.hidden = false;
    const title = document.createElement('h3');
    title.textContent = entry.verb === 'change' ? `Change receipt · ${(entry.change && entry.change.label) || ''}` : `${VERB_LABEL[entry.verb] || (entry.verb === 'ask' ? 'Ask' : 'Brief')} receipt`;
    const meta = document.createElement('p');
    meta.textContent = `${statusLabel(state)} · ${(entry.elements || []).length} selected · ${entry.attempts || 0} handoff attempts`;
    el.historyDetail.append(title, meta);
    const identity = document.createElement('details'); identity.className = 'ab-history-payload';
    const identityTitle = document.createElement('summary'); identityTitle.textContent = 'Record and content hashes';
    const identityText = document.createElement('pre'); identityText.className = 'ab-md-pre';
    identityText.textContent = `Message: ${entry.id || ''}\nHandoff SHA-256: ${entry.delivery_hash || 'not frozen yet'}\nComplete context SHA-256: ${entry.context_hash || 'not frozen yet'}\nReviewed at queue time: ${entry.preview_verified ? 'yes' : 'no (legacy submission)'}`;
    identity.append(identityTitle, identityText); el.historyDetail.append(identity);
    if (entry.verb === 'change' && entry.change) appendReconcile(el.historyDetail, entry);
    if (entry.delivery_error) { const err = document.createElement('p'); err.className = 'ab-history-error'; err.textContent = entry.delivery_error; el.historyDetail.append(err); }
    const events = Array.isArray(entry.attempt_history) ? entry.attempt_history : Array.isArray(entry.events) ? entry.events : [];
    if (events.length) {
      const list = document.createElement('ul'); list.className = 'ab-history-events';
      for (const event of events) { const li = document.createElement('li'); li.textContent = `${statusLabel(event.status)} · ${event.at || ''}`; list.append(li); }
      el.historyDetail.append(list);
      for (const event of events) {
        if (typeof event.packet_md === 'string') appendHistoryMarkdown(el.historyDetail,
          `Attempt ${event.attempt} · complete routing packet · SHA-256 ${event.packet_hash || ''}`, event.packet_md);
      }
    }
    if (typeof entry.context_md === 'string') appendHistoryMarkdown(el.historyDetail, 'Complete composed context', entry.context_md);
    if (typeof entry.delivery_md === 'string') appendHistoryMarkdown(el.historyDetail, 'Exact delivery message', entry.delivery_md);
  }
  function appendHistoryMarkdown(parent, label, value) {
    const details = document.createElement('details'); details.className = 'ab-history-payload';
    const summary = document.createElement('summary'); summary.textContent = label;
    const content = document.createElement('div'); content.className = 'ab-md';
    details.append(summary, content); parent.append(details); renderMdInto(content, value);
  }
  async function retryHistory(id, button) {
    if (button) button.disabled = true;
    const { status, j } = await postActions({ operation: 'retry', id });
    if (!(status > 0 && j && j.ok)) {
      el.historyStatus.textContent = (j && j.error) || 'Could not queue the retry.';
      if (button) button.disabled = false;
      return;
    }
    el.historyStatus.textContent = 'Retry queued. It may repeat work if the earlier handoff reached Claude.';
    await loadHistory();
    await showHistoryDetail(id);
    el.historyStatus.textContent = 'Retry queued. It may repeat work if the earlier handoff reached Claude.';
  }
  async function refreshHistory() {
    const id = historyActionId;
    await loadHistory();
    if (id && el.historyDialog.open) await showHistoryDetail(id);
  }
  async function openNotes(from) {
    notesReturnFocus = from || document.activeElement;
    el.notesStatus.textContent = 'Loading pinned notes…';
    el.notesAnchorCount.textContent = `New note about ${countText()} in this basket.`;
    el.notesPin.disabled = !ids.length;
    el.notesList.replaceChildren();
    if (!el.notesDialog.open) el.notesDialog.showModal();
    await loadNotes();
    if (el.notesDialog.open) el.notesText.focus({ preventScroll: true });
  }
  async function loadNotes() {
    el.notesStatus.textContent = 'Loading pinned notes…';
    const query = { operation: 'list' };
    if (!el.notesAll.checked) query.elements = ids.slice();
    const { status, j } = await postComments(query);
    if (!el.notesDialog.open) return;
    if (!(status > 0 && j && j.ok && Array.isArray(j.comments))) {
      el.notesStatus.textContent = (j && j.error) || 'Could not load pinned notes.';
      return;
    }
    notesCache = j.comments;
    el.notesStatus.textContent = j.comments.length ? `${j.comments.length} note${j.comments.length === 1 ? '' : 's'}${el.notesAll.checked ? ' in this project' : ' connected to this selection'}.` : 'No notes found in this view.';
    el.notesList.innerHTML = j.comments.map(renderNote).join('');
  }
  function renderNote(note) {
    const anchors = (note.elements || []).map((id) => {
      const exists = !!elementOf(id);
      return `<li class="${exists ? '' : 'is-orphan'}">${esc(exists ? labelOf(id) : `Unresolved anchor: ${id}`)}</li>`;
    }).join('');
    const usable = (note.elements || []).filter((id) => elementOf(id));
    const orphanCount = (note.elements || []).length - usable.length;
    const feedbackWarning = orphanCount
      ? `<p class="ab-note-warning">${orphanCount} anchor${orphanCount === 1 ? '' : 's'} no longer resolve. Feedback will use the ${usable.length} remaining.</p>` : '';
    const state = note.status === 'resolved' ? 'Resolved' : 'Open';
    const statusButton = note.status === 'resolved'
      ? `<button type="button" class="ab-btn" data-ab-note-status="reopen" data-id="${esc(note.id)}" data-revision="${esc(note.revision)}">Reopen</button>`
      : `<button type="button" class="ab-btn" data-ab-note-status="resolve" data-id="${esc(note.id)}" data-revision="${esc(note.revision)}">Resolve</button>`;
    return `<article class="ab-note" data-id="${esc(note.id)}"><div class="ab-note-head"><strong>${esc(state)}</strong></div>
      <p class="ab-note-text">${esc(note.text)}</p><ul class="ab-note-anchors">${anchors}</ul>${feedbackWarning}
      <details class="ab-history-payload"><summary>Note record</summary><p class="ab-note-id">${esc(note.id)}</p><time>${esc(note.created || '')}</time></details>
      <div class="ab-note-actions">${statusButton}<button type="button" class="ab-btn ab-primary" data-ab-note-feedback="${esc(note.id)}" ${usable.length ? '' : 'disabled'}>Send as feedback</button></div></article>`;
  }
  async function pinNote() {
    if (notesBusy) return;
    const text = el.notesText.value;
    if (!text.trim() || !ids.length) {
      el.notesStatus.textContent = !ids.length ? 'Select at least one element before pinning a note.' : 'Write a note first.';
      return;
    }
    notesBusy = true; setNotesBusy(true); el.notesStatus.textContent = 'Pinning note…';
    const { status, j } = await postComments({ operation: 'create', elements: ids.slice(), text });
    notesBusy = false; setNotesBusy(false);
    if (!(status > 0 && j && j.ok && j.comment)) { el.notesStatus.textContent = (j && j.error) || 'Could not pin the note.'; return; }
    el.notesText.value = '';
    await loadNotes();
    if (!el.notesDialog.open) return;
    el.notesStatus.textContent = 'Note pinned to this selection.';
    el.notesText.focus({ preventScroll: true });
  }
  function setNotesBusy(busy) {
    el.notesText.disabled = busy; el.notesPin.disabled = busy;
    el.notesAll.disabled = busy;
    el.notesDialog.querySelector('[data-ab-notes-refresh]').disabled = busy;
    el.notesDialog.querySelectorAll('button[data-ab-note-status]').forEach((button) => { button.disabled = busy; });
    el.notesDialog.querySelectorAll('button[data-ab-note-feedback]').forEach((button) => {
      const note = notesCache.find((row) => row.id === button.dataset.abNoteFeedback);
      button.disabled = busy || !note || !note.elements.some((anchor) => elementOf(anchor));
    });
  }
  async function updateNote(id, revision, operation) {
    if (notesBusy) return;
    notesBusy = true; setNotesBusy(true); el.notesStatus.textContent = operation === 'resolve' ? 'Resolving note…' : 'Reopening note…';
    const { status, j } = await postComments({ operation, id, revision });
    notesBusy = false; setNotesBusy(false);
    if (!(status > 0 && j && j.ok && j.comment)) {
      el.notesStatus.textContent = status === 409
        ? 'This note changed elsewhere. Refresh the notes and try again.' : (j && j.error) || 'Could not update the note.';
      return;
    }
    await loadNotes();
    el.notesStatus.textContent = operation === 'resolve' ? 'Note resolved.' : 'Note reopened.';
  }
  function sendNoteAsFeedback(id) {
    const item = [...el.notesList.querySelectorAll('.ab-note')].find((row) => row.dataset.id === id);
    if (!item) return;
    const note = notesCache.find((row) => row.id === id);
    if (!note) return;
    const valid = note.elements.filter((anchor) => elementOf(anchor));
    if (!valid.length) { el.notesStatus.textContent = 'This note has no anchors in the current model, so it cannot be sent as feedback yet.'; return; }
    const currentDraft = verb === 'brief' ? el.text.value : drafts.brief;
    const combinedDraft = currentDraft.trim() ? `${currentDraft}\n\n${note.text}` : note.text;
    const attribution = `Pinned feedback: ${note.id}. Consider this feedback through the normal iteration loop and gates.`;
    const combinedProposal = el.prop.value.trim() ? `${el.prop.value}\n\n${attribution}` : attribution;
    const combinedIds = [...new Set([...ids, ...valid])];
    if (combinedDraft.length > MAX_TEXT || combinedProposal.length > MAX_TEXT || combinedIds.length > MAX_ELEMENTS) {
      el.notesStatus.textContent = 'This note and the current Brief exceed a field or selection limit. Edit the Brief first; your note and draft are preserved.';
      return;
    }
    drafts.brief = combinedDraft;
    el.prop.value = combinedProposal;
    ids = combinedIds;
    changed();
    const source = notesReturnFocus && notesReturnFocus.isConnected ? notesReturnFocus : el.send;
    el.notesDialog.close();
    openComposer('brief', source);
    el.text.value = drafts.brief;
    renderComposerState();
    renderTray();
    schedulePreview(0);
    say(`Pinned note ${note.id} added to the Brief draft. Send when you are ready.`);
  }
  let notesCache = [];
  function onNotesClick(e) {
    if (e.target.closest('[data-ab-notes-close]')) { el.notesDialog.close(); return; }
    if (e.target.closest('[data-ab-notes-refresh]')) { loadNotes(); return; }
    if (e.target.closest('[data-ab-notes-pin]')) { pinNote(); return; }
    const status = e.target.closest('[data-ab-note-status]');
    if (status) { updateNote(status.dataset.id, status.dataset.revision, status.dataset.abNoteStatus); return; }
    const feedback = e.target.closest('[data-ab-note-feedback]');
    if (feedback) sendNoteAsFeedback(feedback.dataset.abNoteFeedback);
  }
  async function copyPrompt() {
    const key = pvKey();
    const old = { review, reviewKey, data: pv.data, key: pv.key };
    if (sendErr) { sendErr = false; el.err.hidden = true; }
    invalidatePreview();
    let d = await runPreview();
    if (!d && old.review && old.reviewKey === pvKey()) {
      review = old.review; reviewKey = old.reviewKey; pv.key = old.key || old.reviewKey; pv.data = old.data || old.review;
      renderSee();
    }
    if (key !== pvKey() || !open) { api.toast('The context changed — review it and copy again.'); return; }
    if (!d || !d.context_md) { api.toast(pv.err ? pv.err.text : 'Nothing to copy yet'); return; }
    el.see.open = true;
    const ok = await api.copy(d.context_md);
    api.toast(ok ? 'Copied — paste it into the chat with Claude.' : 'Could not copy to the clipboard');
  }
  function onCompClick(e) {
    if (e.target.closest('[data-ab-close]')) { closeComposer(); return; }
    const v = e.target.closest('[data-ab-setverb]');
    if (v) { if (v.dataset.abSetverb !== verb) { drafts[verb] = el.text.value; invalidatePreview(); verb = v.dataset.abSetverb; el.text.value = drafts[verb]; renderComposerState(); renderTray(); renderSee(); schedulePreview(0); } return; }
    const a = e.target.closest('[data-ab-add]');
    if (a) { add(a.dataset.abAdd); el.missHead.focus({ preventScroll: true }); return; }
    if (e.target.closest('[data-ab-send]')) { send(); return; }
    if (e.target.closest('[data-ab-copy]')) { copyPrompt(); return; }
    if (e.target.closest('[data-ab-history]')) { openHistory(e.target.closest('[data-ab-history]')); return; }
    if (e.target.closest('[data-ab-notes]')) { openNotes(e.target.closest('[data-ab-notes]')); return; }
    if (e.target.closest('[data-ab-dropunknown]')) {
      const bad = new Set((pv.err && pv.err.unknown) || []);
      ids = ids.filter((x) => !bad.has(x)); pv.err = null; sendErr = false; el.err.hidden = true; changed();
    }
  }
  function onCompKey(e) {
    if (e.key === 'Escape' && !sending) { e.preventDefault(); e.stopPropagation(); closeComposer(); return; }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); }
  }
  function onHistoryClick(e) {
    if (e.target.closest('[data-ab-history-close]')) { el.historyDialog.close(); return; }
    if (e.target.closest('[data-ab-history-refresh]')) { refreshHistory(); return; }
    const detail = e.target.closest('[data-ab-history-detail]');
    if (detail) { showHistoryDetail(detail.dataset.abHistoryDetail); return; }
    const retry = e.target.closest('[data-ab-retry]');
    if (retry) retryHistory(retry.dataset.abRetry, retry);
  }

  // ───────── Change intent (CHANGE.md; intent.py) ─────────
  // Appears only as an action on ONE selected, supported element (tray "Change…"). Current value, a new value, an
  // optional reason; the impact as a one-line summary that opens into its evidence paths; the patch collapsed;
  // Send queues the reviewed request (verb "change") through the same bridge. The page never writes the file.
  const CAT = { contract: 'contract', requirement: 'requirement', criterion: 'criterion', test: 'test', code: 'code',
    decision: 'decision', spec: 'spec', piece: 'piece', step: 'pipeline step', other: 'item' };
  const CAT_ORDER = ['contract', 'requirement', 'criterion', 'test', 'code', 'decision', 'spec', 'piece', 'step', 'other'];
  let ch = { open: false, id: null, targets: [], target: null, impact: null, data: null, key: null, busy: false,
    seq: 0, ctl: null, err: null, sending: false, timer: null, returnFocus: null, loading: false, brief: false, notice: '', direct: false };
  const rawId = (id) => String(id).split('@')[0].split(':').slice(1).join(':');
  function changeable(id) {
    const e = elementOf(id);
    if (!e) return false;
    if ((e.kind === 'decision' || e.kind === 'criterion') && /^(A|REQ|US|E)-\d/.test(rawId(id))) return true;
    return e.kind === 'file' && /\.schema\.json$/i.test(e.path || '');
  }
  async function postTo(route, body, signal) {
    const cfg = api.config();
    if (!cfg) return { status: 0, j: { ok: false, error: 'Changing needs the page server: start the page with python itinerary/serve.py.' } };
    try {
      const r = await fetch(route, {
        method: 'POST', cache: 'no-store', signal,
        headers: { 'Content-Type': 'application/json', 'X-Itinerary-Token': cfg.token },
        body: JSON.stringify(Object.assign({ state: api.stateParam() }, body)),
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
  const showVal = (v) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
  const chKey = () => JSON.stringify([ch.target && ch.target.target_id, el.chValue.value, el.chReason.value]);
  function chChangedValue() {
    if (!ch.target) return false;
    const v = el.chValue.value;
    if (!v.trim()) return false;
    return ch.target.mode === 'json_property' ? v.trim() !== showVal(ch.target.current_value).trim() : v.trim() !== String(ch.target.current_value).trim();
  }
  // `direct`: opened from a cell or the lens for that one element, independent of the basket (which stays as it is)
  async function openChange(from, direct) {
    if (sending) return;
    if (!direct && ids.length !== 1) return;
    if (open) closeComposer({ focus: false });
    if (window.ItineraryChanges) window.ItineraryChanges.closePanel({ focus: false });
    const id = direct || ids[0];
    ch = Object.assign(ch, { open: true, id, direct: !!direct, targets: [], target: null, impact: null, data: null, key: null, busy: false,
      err: null, sending: false, loading: true, brief: false, notice: '' });
    ch.returnFocus = from || document.activeElement;
    el.chValue.value = ''; el.chReason.value = '';
    el.ch.hidden = false;
    announce();
    renderChange(); renderTray();
    if (!reduced()) { el.ch.classList.add('is-enter'); requestAnimationFrame(() => requestAnimationFrame(() => el.ch.classList.remove('is-enter'))); }
    const seq = ++ch.seq;
    const { status, j } = await postTo('/__change', { operation: 'targets', elements: [id] });
    if (seq !== ch.seq || !ch.open || ch.id !== id) return;
    ch.loading = false;
    if (!(status > 0 && j && j.ok && Array.isArray(j.targets) && j.targets.length)) {
      ch.err = (j && j.error) || 'This element has no field that can be changed here.';
      ch.brief = true;
      renderChange();
      el.chErr.focus({ preventScroll: true });
      return;
    }
    ch.targets = j.targets; ch.impact = j.impact || null;
    chooseTarget(j.targets[0].target_id);
    el.chValue.focus({ preventScroll: true });
    el.chValue.select();
  }
  function chooseTarget(tid) {
    ch.target = ch.targets.find((t) => t.target_id === tid) || ch.targets[0];
    el.chValue.value = showVal(ch.target.current_value);
    chInvalidate();
    renderChange();
  }
  function closeChange(opts = {}) {
    if (!ch.open) return;
    clearTimeout(ch.timer);
    if (ch.ctl) ch.ctl.abort();
    ch.seq++;
    ch.open = false;
    el.ch.hidden = true;
    announce();
    renderTray();
    if (opts.focus !== false) {
      const back = ch.returnFocus && ch.returnFocus.isConnected && !ch.returnFocus.closest('[hidden]') ? ch.returnFocus : lastElFocus;
      if (back && back.isConnected) back.focus({ preventScroll: true });
    }
    ch.returnFocus = null;
  }
  function chInvalidate() {
    clearTimeout(ch.timer);
    if (ch.ctl) ch.ctl.abort();
    ch.seq++;
    ch.data = null; ch.key = null; ch.busy = false; ch.ctl = null;
    if (!ch.brief) ch.err = null;
  }
  function chSchedule(ms = 420) {
    clearTimeout(ch.timer);
    if (!ch.open || !chChangedValue()) { renderChange(); return; }
    ch.timer = setTimeout(chPreview, ms);
  }
  async function chPreview() {
    if (!ch.open || !ch.target || !chChangedValue()) return null;
    const key = chKey();
    if (ch.key === key && ch.data) return ch.data;
    if (ch.ctl) ch.ctl.abort();
    const ctl = new AbortController();
    const seq = ++ch.seq;
    ch.ctl = ctl; ch.busy = true; ch.err = null;
    renderChange();
    const { status, j } = await postTo('/__action', { verb: 'change', elements: [ch.id], target_id: ch.target.target_id,
      replacement: el.chValue.value, reason: el.chReason.value, preview: true }, ctl.signal);
    if (seq !== ch.seq) return null;
    ch.busy = false; ch.ctl = null;
    if (status === -1) return null;
    if (j && j.ok && j.change) {
      ch.data = j; ch.key = key; ch.err = null; ch.notice = '';
      if (j.change.target && j.change.target.target_hash !== ch.target.target_hash) {
        // the file changed since the field was read: show the version this patch is actually based on
        ch.target = Object.assign({}, ch.target, j.change.target);
        ch.notice = 'The file changed since you opened this. "Current" now shows the version the patch is based on.';
      }
    }
    else { ch.data = null; ch.key = null; ch.err = (j && j.error) || 'Could not prepare the preview.'; ch.brief = !!(j && j.fallback === 'brief'); }
    renderChange();
    return ch.data;
  }
  function impactHtml(impact) {
    if (!impact) return '';
    const items = (impact.impacts || []).slice().sort((a, b) => (a.hops - b.hops)
      || (CAT_ORDER.indexOf(a.category) - CAT_ORDER.indexOf(b.category)) || String(a.element_id).localeCompare(String(b.element_id)));
    // short names on the path (an ID, a file name, a step's title); the item itself gets its ID and label
    const short = (id) => {
      const e = elementOf(id), raw = rawId(id);
      if (e && (e.kind === 'decision' || e.kind === 'criterion')) return esc(raw);
      if (e && e.kind === 'file') return esc(String(e.path || raw).split('/').pop());
      return esc(e ? labelOf(id) : raw || id);
    };
    const name = (id) => {
      const e = elementOf(id);
      if (e && (e.kind === 'decision' || e.kind === 'criterion')) return `${esc(rawId(id))} <span class="ab-ch-sub-l">${esc(labelOf(id))}</span>`;
      if (e && e.kind === 'file') return `${esc(String(e.path || '').split('/').pop())} <span class="ab-ch-sub-l">${esc(labelOf(id))}</span>`;
      return esc(e ? labelOf(id) : rawId(id) || id);
    };
    const rows = items.map((it) => {
      const steps = it.path.map((s) => {
        const ev = (s.evidence || [])[0] || {};
        const more = (s.evidence || []).length > 1 ? ` +${s.evidence.length - 1}` : '';
        return `<li><span class="ab-ch-from">${short(s.from)}</span> <span class="ab-ch-rel">${esc(s.type)} →</span> <span class="ab-ch-to">${short(s.to)}</span> <code class="ab-ch-ev" title="${esc(ev.snippet || '')}">${esc(ev.path)}:${esc(ev.line)}${more}</code></li>`;
      }).join('');
      return `<li class="ab-ch-item"><span class="ab-ch-cat">${esc(CAT[it.category] || it.category)}</span><span class="ab-ch-lab">${name(it.element_id)}</span>${it.hops > 1 ? '<span class="ab-ch-hop">2 hops</span>' : ''}<ol class="ab-ch-path">${steps}</ol></li>`;
    }).join('');
    const gaps = (impact.gaps || []).map((g) => `<li>${esc(g)}</li>`).join('');
    return `<p class="ab-f-h">Recorded relations from the project files. A relation shows that something cites this field; it does not prove it must change.</p>
      ${rows ? `<ul class="ab-ch-list">${rows}</ul>` : ''}<p class="ab-ch-limits-h">What was checked</p><ul class="ab-ch-limits">${gaps}</ul>`;
  }
  function diffHtml(patch) {
    return String(patch || '').split('\n').filter((l, i, a) => l || i < a.length - 1).map((l) => {
      const c = l.startsWith('+++') || l.startsWith('---') ? 'f' : l.startsWith('@@') ? 'h' : l.startsWith('+') ? 'a' : l.startsWith('-') ? 'd' : '';
      return `<span class="ab-ch-dl${c ? ' is-' + c : ''}">${esc(l) || ' '}</span>`;
    }).join('');
  }
  function renderChange() {
    if (!el.ch) return;
    const t = ch.target, d = ch.data && ch.data.change;
    el.chSub.textContent = ch.loading ? 'Finding the field…' : t ? `${t.label} · ${t.path}${t.line ? ':' + t.line : ''}` : labelOf(ch.id || '');
    el.chBody.hidden = !t;
    el.chPickWrap.hidden = !(ch.targets.length > 1);
    if (ch.targets.length > 1 && el.chPick.dataset.sig !== ch.targets.map((x) => x.target_id).join('|')) {
      el.chPick.dataset.sig = ch.targets.map((x) => x.target_id).join('|');
      el.chPick.innerHTML = ch.targets.map((x) => `<option value="${esc(x.target_id)}">${esc(x.target_key)}</option>`).join('');
    }
    if (t) {
      el.chPick.value = t.target_id;
      el.chCurrent.textContent = showVal(t.current_value);
      el.chStatus.hidden = !t.status;
      el.chStatus.textContent = t.status ? `Resolution status: ${t.status}. Claude updates it if the new answer requires.` : '';
      el.chValue.rows = t.mode === 'json_property' ? 5 : 2;
    }
    const impact = d || ch.impact;
    el.chImpact.hidden = !impact;
    if (impact) {
      const text = (impact.summary && impact.summary.text) || '';
      el.chImpactSum.textContent = text;
      const html = impactHtml(impact);
      if (el.chImpactBody.dataset.src !== html) { el.chImpactBody.dataset.src = html; el.chImpactBody.innerHTML = html; }
    }
    el.chDiff.hidden = !d;
    if (d) {
      const body = d.patch_md.split('\n').filter((l) => !/^(\+\+\+|---)/.test(l));
      const add = body.filter((l) => l.startsWith('+')).length, del = body.filter((l) => l.startsWith('-')).length;
      el.chDiffSum.textContent = `Patch preview · −${del} +${add} · not applied`;
      el.chDiffPre.innerHTML = diffHtml(d.patch_md);
      el.chHashes.textContent = `Base file SHA-256: ${d.target_hash}\nPatch SHA-256: ${d.patch_hash}\nResult file SHA-256: ${d.after_hash}\nFrozen message SHA-256: ${ch.data.delivery_hash}\nSource fingerprint: ${ch.data.source_fingerprint}`;
      el.chAfterWrap.hidden = typeof d.after_text !== 'string';
      if (typeof d.after_text === 'string') el.chAfter.textContent = d.after_text;
    }
    const valueChanged = chChangedValue();
    el.chHint.textContent = ch.busy ? 'Preparing the patch and impact…' : !t ? '' : !valueChanged ? 'Edit the value to prepare the patch.' : !d ? '' : ch.notice || 'Review the impact and patch, then Send.';
    el.chHint.hidden = !el.chHint.textContent;
    el.chErr.hidden = !ch.err;
    el.chErrText.textContent = ch.err || '';
    el.chBrief.hidden = !ch.brief;
    const ready = !!(d && ch.key === chKey() && !ch.busy);
    el.chSend.disabled = !ready || ch.sending;
    el.chSend.textContent = ch.sending ? 'Queuing…' : 'Send change';
    el.chValue.disabled = ch.sending; el.chReason.disabled = ch.sending;
  }
  async function chSend() {
    if (ch.sending || !ch.open) return;
    const key = chKey();
    const base = ch.key === key ? ch.data : await chPreview();
    if (!base || key !== chKey() || !ch.open) { renderChange(); return; }
    ch.sending = true; renderChange();
    const { status, j } = await postTo('/__action', { verb: 'change', elements: [ch.id], target_id: ch.target.target_id,
      replacement: el.chValue.value, reason: el.chReason.value, preview_hash: base.delivery_hash,
      source_fingerprint: base.source_fingerprint, base_hash: base.change.target_hash });
    ch.sending = false;
    if (status === 409 && j && j.change) {
      ch.data = j; ch.key = key; ch.brief = false;
      // the refreshed current value replaces the old one; the person's new value stays
      ch.target = Object.assign({}, ch.target, j.change.target);
      ch.err = j.stale ? 'The target changed since your preview. Check the current value and the patch, then Send again.'
        : (j.error || 'Something changed. Review the refreshed preview, then Send again.');
      el.chDiff.open = true;
      renderChange(); el.chErr.focus({ preventScroll: true });
      say('The target changed. Review the refreshed preview before sending again.');
      return;
    }
    if (status > 0 && j && j.ok) {
      api.toast(`${j.summary}. Queued for Claude; handoff is not confirmed.`);
      appendReceiptButton(j.id);
      closeChange({ focus: true });
      say('Change request queued for Claude.');
      return;
    }
    ch.err = (j && j.error) || 'Something went wrong';
    ch.brief = !!(j && j.fallback === 'brief');
    renderChange(); el.chErr.focus({ preventScroll: true });
  }
  function chToBrief() {
    const label = ch.target ? ch.target.label : labelOf(ch.id || '');
    const wanted = ch.target && chChangedValue() ? `\n\nRequested: ${el.chValue.value}` : '';
    const why = el.chReason.value.trim() ? `\nReason: ${el.chReason.value.trim()}` : '';
    const draft = `Change request for ${label}:${wanted}${why}`;
    drafts.brief = drafts.brief.trim() ? `${drafts.brief}\n\n${draft}` : draft;
    const from = ch.returnFocus;
    const cid = ch.direct && ch.id;
    closeChange({ focus: false });
    if (cid && !has(cid)) add(cid, { quiet: true });
    openComposer('brief', from);
    el.text.value = drafts.brief;
    renderComposerState(); schedulePreview(0);
  }
  function buildChange() {
    const sec = document.createElement('section');
    sec.className = 'ab-composer ab-change';
    sec.id = 'ab-change';
    sec.hidden = true;
    sec.setAttribute('role', 'dialog');
    sec.setAttribute('aria-modal', 'false');
    sec.setAttribute('aria-labelledby', 'ab-ch-title');
    sec.innerHTML = `<header class="ab-c-head"><h2 id="ab-ch-title" class="ab-c-title">Change intent</h2>
        <button type="button" class="ab-c-x" data-ab-ch-close aria-label="Close (Esc)" title="Close (Esc)">×</button></header>
      <p class="ab-c-sub ab-ch-sub"></p>
      <div class="ab-ch-body" hidden>
        <label class="ab-f ab-ch-pick-wrap" hidden><span class="ab-f-l">Property</span><select class="ab-ch-pick"></select></label>
        <div class="ab-f"><span class="ab-f-l" id="ab-ch-cur-l">Current</span><p class="ab-ch-current" aria-labelledby="ab-ch-cur-l"></p><p class="ab-f-h ab-ch-status" hidden></p></div>
        <div class="ab-f"><label class="ab-f-l" for="ab-ch-value">New value</label><textarea id="ab-ch-value" class="ab-ta" rows="2" maxlength="${MAX_TEXT}"></textarea></div>
        <div class="ab-f"><label class="ab-f-l" for="ab-ch-reason">Why <span class="ab-f-or">(optional)</span></label><textarea id="ab-ch-reason" class="ab-ta ab-ch-reason" rows="1" maxlength="${MAX_TEXT}"></textarea></div>
        <details class="ab-ch-impact" hidden><summary class="ab-ch-sum"></summary><div class="ab-ch-impact-body"></div></details>
        <details class="ab-ch-diff" hidden><summary></summary><pre class="ab-ch-diffpre"></pre>
          <details class="ab-history-payload"><summary>Versions and hashes</summary><pre class="ab-md-pre ab-ch-hashes"></pre></details>
          <details class="ab-history-payload ab-ch-after-wrap"><summary>Complete file after the change</summary><pre class="ab-md-pre ab-ch-after"></pre></details></details>
      </div>
      <div class="ab-err" role="alert" tabindex="-1" hidden><span class="ab-ch-err-t"></span> <button type="button" class="link ab-ch-brief" data-ab-ch-brief hidden>Use Brief instead</button></div>
      <footer class="ab-c-foot"><p class="ab-c-hint ab-ch-hint" hidden></p><span class="ab-c-acts"><button type="button" class="ab-btn ab-primary" data-ab-ch-send disabled>Send change</button></span></footer>
      <p class="ab-c-note">Claude applies it with your next chat message, after checking the file is unchanged, through the normal gates. Nothing is written by this page.</p>`;
    return sec;
  }
  function bindChange(sec) {
    Object.assign(el, {
      ch: sec, chSub: sec.querySelector('.ab-ch-sub'), chBody: sec.querySelector('.ab-ch-body'),
      chPickWrap: sec.querySelector('.ab-ch-pick-wrap'), chPick: sec.querySelector('.ab-ch-pick'),
      chCurrent: sec.querySelector('.ab-ch-current'), chStatus: sec.querySelector('.ab-ch-status'),
      chValue: sec.querySelector('#ab-ch-value'), chReason: sec.querySelector('#ab-ch-reason'),
      chImpact: sec.querySelector('.ab-ch-impact'), chImpactSum: sec.querySelector('.ab-ch-sum'), chImpactBody: sec.querySelector('.ab-ch-impact-body'),
      chDiff: sec.querySelector('.ab-ch-diff'), chDiffSum: sec.querySelector('.ab-ch-diff > summary'), chDiffPre: sec.querySelector('.ab-ch-diffpre'),
      chHashes: sec.querySelector('.ab-ch-hashes'), chAfterWrap: sec.querySelector('.ab-ch-after-wrap'), chAfter: sec.querySelector('.ab-ch-after'),
      chErr: sec.querySelector('.ab-err'), chErrText: sec.querySelector('.ab-ch-err-t'), chBrief: sec.querySelector('[data-ab-ch-brief]'),
      chHint: sec.querySelector('.ab-ch-hint'), chSend: sec.querySelector('[data-ab-ch-send]'),
    });
    sec.addEventListener('click', (e) => {
      if (e.target.closest('[data-ab-ch-close]')) { closeChange(); return; }
      if (e.target.closest('[data-ab-ch-send]')) { chSend(); return; }
      if (e.target.closest('[data-ab-ch-brief]')) chToBrief();
    });
    sec.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !ch.sending) { e.preventDefault(); e.stopPropagation(); closeChange(); return; }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); chSend(); }
    });
    const onEdit = () => { ch.brief = false; chInvalidate(); renderChange(); chSchedule(); };
    el.chValue.addEventListener('input', onEdit);
    el.chReason.addEventListener('input', onEdit);
    el.chPick.addEventListener('change', () => chooseTarget(el.chPick.value));
  }
  // after Claude acted: the same request reconciled against the actual files (on demand, in the receipt)
  function appendReconcile(parent, entry) {
    const box = document.createElement('section'); box.className = 'ab-ch-rec';
    const c = entry.change;
    const head = document.createElement('p');
    head.innerHTML = `<strong>${esc(c.label)}</strong> → <span class="ab-ch-req">${esc(showVal(c.requested_value))}</span>`;
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'ab-btn'; btn.textContent = 'Check what changed';
    const out = document.createElement('div'); out.className = 'ab-ch-rec-out'; out.setAttribute('aria-live', 'polite');
    btn.addEventListener('click', async () => {
      btn.disabled = true; out.textContent = 'Rebuilding the model and comparing files…';
      const { status, j } = await postTo('/__change', { operation: 'reconcile', id: entry.id });
      btn.disabled = false;
      if (!(status > 0 && j && j.ok && j.reconciliation)) { out.textContent = (j && j.error) || 'Could not reconcile.'; return; }
      out.innerHTML = reconcileHtml(j.reconciliation);
    });
    box.append(head, btn, out);
    parent.append(box);
  }
  function reconcileHtml(r) {
    const STATUS = { changed: 'changed', unchanged: 'unchanged', 'not-checked': 'not checked', unresolved: 'unresolved' };
    const t = r.target || {};
    const cur = 'current_value' in t ? `<p class="ab-f-h">Now: <span class="ab-ch-req">${esc(showVal(t.current_value))}</span></p>` : '';
    const ORDER = ['changed', 'unresolved', 'unchanged', 'not-checked'];
    const tag = (id, label) => {
      const e = elementOf(id);
      const head = e && (e.kind === 'decision' || e.kind === 'criterion') ? rawId(id) : e && e.kind === 'file' ? String(e.path || '').split('/').pop() : '';
      const text = e ? labelOf(id) : label || id;
      return head ? `${esc(head)} <span class="ab-ch-sub-l">${esc(text)}</span>` : esc(text);
    };
    const rows = (r.predicted || []).slice().sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status))
      .map((p) => `<li class="is-${esc(p.status)}"><span class="ab-ch-cat">${esc(STATUS[p.status] || p.status)}</span><span class="ab-ch-lab">${tag(p.element_id, p.label)}</span></li>`).join('');
    const surfaced = (r.surfaced || []).map((s) => `<li><span class="ab-ch-cat">new</span><span class="ab-ch-lab">${tag(s.element_id, s.label)}</span> <code class="ab-ch-ev">${esc(s.evidence)}</code></li>`).join('');
    const arts = (r.artifacts || []).map((a) => `<li><code class="ab-ch-ev">${esc(a.path)}</code> ${esc(a.status)}${(a.results || []).map((x) => `<br><span class="ab-f-h">${esc(x)}</span>`).join('')}</li>`).join('');
    return `<p class="ab-ch-rec-t is-${esc(t.status || '')}"><strong>Target:</strong> ${esc(t.text || '')}</p>${cur}<p class="ab-f-h">${esc(String(r.summary || '').replace(t.text || '', '').trim())}</p>
      ${rows ? `<details class="ab-history-payload"><summary>Predicted items (${(r.predicted || []).length})</summary><ul class="ab-ch-list ab-ch-rec-list">${rows}</ul></details>` : ''}
      ${surfaced ? `<details class="ab-history-payload" open><summary>Newly surfaced (${r.surfaced.length})</summary><ul class="ab-ch-list ab-ch-rec-list">${surfaced}</ul></details>` : ''}
      ${arts ? `<details class="ab-history-payload" open><summary>Test and review artifacts</summary><ul class="ab-ch-list">${arts}</ul></details>` : ''}
      <p class="ab-f-h">${esc(r.limits || '')}</p>`;
  }

  // ───────── build ─────────
  function build() {
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'ab-plus';
    plus.tabIndex = 0;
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
        <button type="button" class="ab-tray-count" data-ab-count aria-controls="ab-chips" aria-expanded="false"><span class="ab-tray-n">0 selected</span></button>
        <ul class="ab-chips" id="ab-chips" aria-label="In the basket" hidden></ul>
        <div class="ab-verbs"><button type="button" class="ab-btn" data-ab-change hidden aria-controls="ab-change" aria-expanded="false" title="Change the software: say what and why, what must not change and how we know it is done">Change…</button><button type="button" class="ab-btn" data-ab-investigate hidden title="Save these as a problem; Claude reads the whole project, starting from these, and composes the views that explain it">Investigate…</button><button type="button" class="ab-btn" data-ab-verb="ask" aria-controls="ab-composer" aria-expanded="false" title="Ask a question about these">Ask</button><button type="button" class="ab-btn ab-primary" data-ab-verb="brief" aria-controls="ab-composer" aria-expanded="false" title="Hand these to Claude with what it should do">Brief</button></div>
        <button type="button" class="ab-clear" data-ab-clear aria-label="Empty the basket" title="Empty the basket">×</button>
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
        <button type="button" class="ab-c-x" data-ab-close aria-label="Close (Esc)" title="Close (Esc)">×</button>
      </header>
      <p class="ab-c-sub"></p>
      <div class="ab-f"><label class="ab-f-l" for="ab-text"></label>
        <textarea id="ab-text" class="ab-ta" rows="3" maxlength="${MAX_TEXT}"></textarea><span class="ab-count" hidden></span></div>
      <details class="ab-advanced ab-only-brief"><summary>Your context and proposal</summary><div class="ab-f"><label class="ab-f-l" for="ab-prop">What Claude should know <span class="ab-f-or">/ your proposal</span></label>
        <p class="ab-f-h" id="ab-prop-h">Constraints, gotchas, history — “I think we should do X because Y”.</p>
        <textarea id="ab-prop" class="ab-ta" rows="4" maxlength="${MAX_TEXT}" aria-describedby="ab-prop-h"></textarea><span class="ab-count" hidden></span></div></details>
      <details class="ab-miss ab-only-brief">
        <summary class="ab-miss-h">Things Claude may be missing</summary>
        <p class="ab-miss-note">Suggestions from the relation graph: related items, repeated definitions, and files that may need review.</p>
        <ul class="ab-miss-list"></ul>
        <p class="ab-miss-empty" hidden>No candidate found in these checks.</p>
      </details>
      <details class="ab-see" aria-labelledby="ab-see-h">
        <summary id="ab-see-h" class="ab-see-h">Context preview</summary>
        <p class="ab-see-sum" aria-live="polite"></p>
        <div class="ab-meter" hidden><span class="ab-size"></span></div>
        <p class="ab-delivery-mode"></p>
        <p class="ab-f-h ab-preview-note"></p>
        <div class="ab-md md"></div>
        <details class="ab-complete" hidden><summary>Complete attached message</summary><div class="ab-md ab-full-md"></div></details>
      </details>
      <div class="ab-err" role="alert" tabindex="-1" hidden><span class="ab-err-t"></span> <button type="button" class="link ab-err-fix" data-ab-dropunknown hidden>Remove them from the basket</button></div>
      <footer class="ab-c-foot">
        <details class="ab-advanced"><summary>More options</summary><label class="ab-keep"><input type="checkbox" class="ab-keep-cb"> Keep the basket after sending</label>
        <button type="button" class="ab-btn" data-ab-copy title="Copy the complete composed context">Copy full context</button>
        <button type="button" class="ab-btn" data-ab-history>Messages</button>
        <button type="button" class="ab-btn" data-ab-notes>Notes</button></details>
        <span class="ab-c-acts"><button type="button" class="ab-btn ab-primary" data-ab-send>Send</button></span>
      </footer>
      <p class="ab-c-hint" hidden></p>
      <p class="ab-c-note">Ctrl+Enter sends. Queued items wait for your next chat message in Claude.</p>`;

    const live = document.createElement('p');
    live.className = 'sr-only';
    live.setAttribute('aria-live', 'polite');

    const historyDialog = document.createElement('dialog');
    historyDialog.className = 'ab-history';
    historyDialog.setAttribute('aria-labelledby', 'ab-history-title');
    historyDialog.innerHTML = `<header class="ab-history-head"><h2 id="ab-history-title">Messages</h2><span><button type="button" class="ab-btn" data-ab-history-refresh>Refresh</button><button type="button" class="ab-c-x" data-ab-history-close aria-label="Close messages">×</button></span></header>
      <p class="ab-history-note">Queued messages wait for your next chat message in Claude. An unconfirmed handoff may have reached Claude. Read receipts are reported by the receiving agent.</p>
      <p class="ab-history-retry-note">Retrying an unconfirmed message may repeat work.</p>
      <p class="ab-history-status" role="status" aria-live="polite"></p><div class="ab-history-list"></div><section class="ab-history-detail" hidden></section>`;
    const notesDialog = document.createElement('dialog');
    notesDialog.className = 'ab-notes';
    notesDialog.setAttribute('aria-labelledby', 'ab-notes-title');
    notesDialog.innerHTML = `<header class="ab-history-head"><h2 id="ab-notes-title">Pinned notes</h2><span><button type="button" class="ab-btn" data-ab-notes-refresh>Refresh</button><button type="button" class="ab-c-x" data-ab-notes-close aria-label="Close notes">×</button></span></header>
      <p class="ab-history-note">Pin a note to your selection, then choose whether to send it as feedback.</p>
      <label class="ab-keep"><input type="checkbox" class="ab-notes-all"> Show all project notes</label>
      <div class="ab-note-compose"><label for="ab-note-text">New note</label><textarea id="ab-note-text" maxlength="${MAX_TEXT}" rows="3" placeholder="Record a decision, constraint, or context to revisit later."></textarea><p class="ab-note-anchor-count"></p><button type="button" class="ab-btn ab-primary" data-ab-notes-pin>Pin note</button></div>
      <p class="ab-notes-status" role="status" aria-live="polite"></p><div class="ab-notes-list"></div>`;
    const change = buildChange();
    document.body.append(tray, comp, change, plus, live, historyDialog, notesDialog);
    el = {
      plus, tray, comp, live,
      chips: tray.querySelector('.ab-chips'), count: tray.querySelector('[data-ab-count]'),
      title: comp.querySelector('.ab-c-title'), sub: comp.querySelector('.ab-c-sub'),
      text: comp.querySelector('#ab-text'), textLabel: comp.querySelector('label[for="ab-text"]'), textCount: comp.querySelector('#ab-text + .ab-count'),
      prop: comp.querySelector('#ab-prop'), propCount: comp.querySelector('#ab-prop + .ab-count'),
      see: comp.querySelector('.ab-see'), seeHead: comp.querySelector('.ab-see-h'), sum: comp.querySelector('.ab-see-sum'),
      meter: comp.querySelector('.ab-meter'), size: comp.querySelector('.ab-size'),
      missWrap: comp.querySelector('.ab-miss'), missHead: comp.querySelector('.ab-miss-h'), missList: comp.querySelector('.ab-miss-list'), missEmpty: comp.querySelector('.ab-miss-empty'),
      md: comp.querySelector('.ab-see > .ab-md'), fullMd: comp.querySelector('.ab-full-md'), complete: comp.querySelector('.ab-complete'),
      completeSummary: comp.querySelector('.ab-complete > summary'), deliveryMode: comp.querySelector('.ab-delivery-mode'),
      previewNote: comp.querySelector('.ab-preview-note'),
      err: comp.querySelector('.ab-err'), errText: comp.querySelector('.ab-err-t'), errFix: comp.querySelector('.ab-err-fix'),
      keep: comp.querySelector('.ab-keep-cb'), copy: comp.querySelector('[data-ab-copy]'), send: comp.querySelector('[data-ab-send]'), hint: comp.querySelector('.ab-c-hint'),
      historyDialog, historyStatus: historyDialog.querySelector('.ab-history-status'), historyList: historyDialog.querySelector('.ab-history-list'), historyDetail: historyDialog.querySelector('.ab-history-detail'),
      notesDialog, notesStatus: notesDialog.querySelector('.ab-notes-status'), notesList: notesDialog.querySelector('.ab-notes-list'),
      notesText: notesDialog.querySelector('#ab-note-text'), notesPin: notesDialog.querySelector('[data-ab-notes-pin]'), notesAnchorCount: notesDialog.querySelector('.ab-note-anchor-count'), notesAll: notesDialog.querySelector('.ab-notes-all'),
    };
    bindChange(change);
    tray.addEventListener('click', onTrayClick);
    tray.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && chipsOpen) { e.preventDefault(); e.stopPropagation(); chipsOpen = false; renderTray(); el.count.focus({ preventScroll: true }); }
    });
    comp.addEventListener('click', onCompClick);
    comp.addEventListener('keydown', onCompKey);
    historyDialog.addEventListener('click', onHistoryClick);
    historyDialog.addEventListener('close', () => {
      const back = historyReturnFocus && historyReturnFocus.isConnected ? historyReturnFocus : (!el.comp.hidden ? el.copy : null);
      if (back) back.focus({ preventScroll: true });
      historyReturnFocus = null; historyActionId = null;
    });
    notesDialog.addEventListener('click', onNotesClick);
    el.notesAll.addEventListener('change', loadNotes);
    notesDialog.addEventListener('close', () => {
      const back = notesReturnFocus && notesReturnFocus.isConnected ? notesReturnFocus : (!el.comp.hidden ? el.copy : null);
      if (back) back.focus({ preventScroll: true });
      notesReturnFocus = null;
    });
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-ab-receipt]');
      if (b) openHistory(b, b.dataset.abReceipt);
    });
    const onInput = () => { drafts[verb] = el.text.value; sendErr = false; invalidatePreview(); el.err.hidden = true; renderSee(); renderComposerState(); schedulePreview(); };
    el.text.addEventListener('input', onInput);
    el.prop.addEventListener('input', onInput);
    el.keep.addEventListener('change', () => { keep = el.keep.checked; save(); });
    // the markdown helpers load asynchronously: an open preview is drawn again once they are there
    document.querySelectorAll('script[src^="https://"]').forEach((s) => s.addEventListener('load', () => {
      if (!pv.data) return;
      el.md.dataset.src = ''; renderMd(pv.data.delivery_md || pv.data.context_md || '');
      if (pv.data.delivery_mode === 'artifact') { el.fullMd.dataset.src = ''; renderMdInto(el.fullMd, pv.data.context_md || ''); }
    }));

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
    // Preserve the person's selection across rebuilds; unavailable items require explicit removal.
    update() {
      if (!api) return;
      const m = mi();
      if (!m) return;
      const sc = curScope();
      const projectChanged = !!(scope.project && sc.project && scope.project !== sc.project);
      if (projectChanged) ids = [];
      scope = sc;
      if (projectChanged) { changed(); return; }
      const unavailable = ids.filter((id) => !m.byId.has(id));
      if (unavailable.length) {
        pv.err = { status: 400, text: 'Some selected items no longer exist in the current model. Review the basket.', unknown: unavailable, key: idsKey() };
      } else if (pv.err && pv.err.unknown && pv.err.unknown.length) {
        pv.err = null;
      }
      save();
      if (!el.tray.hidden || ids.length) renderTray();
      paint();
      if (open) { renderSee(); renderComposerState(); }
    },
    // a visible "Add to basket" button for a page with room for one (`ref` like `file:<path>`)
    button(ref, cls = 'act') {
      return `<button type="button" class="${esc(cls)} ab-toggle" data-ab-toggle="${esc(ref)}" aria-pressed="false" hidden>${G('<path d="M8 3.5v9M3.5 8h9"/>')}<span class="act-label">Add to basket</span></button>`;
    },
    get ids() { return ids.slice(); },
    // Change intent for one element shown in a cell or the lens: the same support check as the tray's "Change…"
    // (`changeable`), and `change(ref)` opens the existing composer for that element without touching the basket.
    changeable(ref) { const id = resolve(ref); return !!id && changeable(id); },
    change(ref, from) { const id = resolve(ref); if (id && changeable(id)) openChange(from || document.activeElement, id); },
    // for the change loop (changes-ui.js): a renderer's reference → a model id; the other composers out of the way;
    // the receipts (Messages), optionally at one action
    resolve(ref) { return resolve(ref); },
    closeComposers() { if (open) closeComposer({ focus: false }); if (ch.open) closeChange({ focus: false }); },
    history(from, actionId) { openHistory(from, actionId || null); },
    renderTray() { if (api && (!el.tray.hidden || ids.length)) renderTray(); },
  };
})();
