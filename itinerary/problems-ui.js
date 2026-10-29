/* problems-ui.js — problems and their problem-scoped views (DESIGN.md §4 layer C, prompts/view-composer.md).
 *
 *   header: one calm control, "Problems ▾" (or "Problem: <title> ▾" while one is active) — open problems, New
 *   problem…, Show resolved. Choosing one makes it the ACTIVE problem (&problem=<id>; the URL is the only memory,
 *   so a clean link always opens the clean overview).
 *   view row: only while a problem is active, directly under the header — Map · <view · notation> · …
 *   sheet: a chosen view replaces the canvas (a white sheet over the map, which keeps its zoom and pan underneath;
 *   in the list view it takes the list's place). Items show their evidence; items with a `model_ref` open the
 *   corresponding cell or lens.
 *
 * Problem records are saved through POST /__problems (problems.py); views are written by Claude after an
 * "Investigate" request (verb `investigate` through the reviewed /__action bridge) and arrive with state.json
 * (`problems`, validated by build-state.py). Invalid specs are listed with their errors and never drawn.
 * Drawing is views/render.js (ItineraryViews.render) as-is. No framework. */
(() => {
  'use strict';

  const MAX_TITLE = 160, MAX_TEXT = 4000;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CHEV = '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>';
  let api = null;
  let active = null;          // active problem id
  let activeKind = 'problem'; // problem and stage IDs live in separate namespaces
  let viewId = null;          // the view shown on the sheet (null = Map)
  let showResolved = false;
  let menuOpen = false;
  let pending = {};           // problem id -> true: an investigate request was queued from this page
  let sheetKey = null;        // what the sheet was last drawn from
  let zoom = {};              // view id -> zoom factor (null = fit)
  let picked = null;          // the inspected diagram item
  let returnFocus = null;
  let sheetResize = null;
  let renderedViewId = null;
  const scopeOpen = {};
  const memberDisplay = {};
  const researchCheckRequests = new Map();
  const el = {};

  // ───────── data ─────────
  const list = () => { const st = api && api.state(); return st && Array.isArray(st.problems) ? st.problems.filter((p) => p && p.id && !p.error) : []; };
  const stageDesigns = () => { const st = api && api.state(); return st ? [...(st.design_views || []),...(st.automatic_views || [])].filter((p) => p && p.id && (p.kind === 'stage' || p.kind === 'automatic')) : []; };
  const byId = (id) => list().find((p) => p.id === id) || null;
  const stageDesignById = (id) => stageDesigns().find((p) => p.id === id) || null;
  const current = () => (active ? (activeKind === 'stage' ? stageDesignById(active) : byId(active)) : null);
  const isStageDesign = (p = current()) => !!p && (p.kind === 'stage' || p.kind === 'automatic');
  const views = (p) => (p && Array.isArray(p.views) ? p.views : []);
  const modelIds = () => {
    const st = api && api.state();
    return new Set(st && st.model && Array.isArray(st.model.elements) ? st.model.elements.map((e) => e.id) : []);
  };
  const viewLabel = (v) => `${v.title || v.question || v.view_id || 'View'}${v.notation_name ? ' · ' + v.notation_name : ''}`;
  // a stage collection whose views are all research networks reads "Research", other stage collections "Design"
  const kindLabel = (p) => {
    if (p?.automatic) return 'Code';
    if (!isStageDesign(p)) return 'Problem';
    const shown = views(p).find((v) => v.id === viewId);
    return (shown ? shown.notation === 'research.network' : views(p).length && views(p).every((v) => v.notation === 'research.network')) ? 'Research' : 'Design';
  };

  // ───────── remembering: the URL only (?problem= / ?design= + &pview=) — what is on screen, nothing restored behind it ─────────
  function save() {
    const p = new URLSearchParams(location.search);
    if (active && activeKind === 'problem') p.set('problem', active); else p.delete('problem');
    if (active && activeKind === 'stage') p.set('design', active); else p.delete('design');
    if (active && viewId) p.set('pview', viewId.slice(viewId.indexOf('/') + 1)); else p.delete('pview');
    const q = p.toString().replace(/%2F/gi, '/');
    history.replaceState(history.state, '', location.pathname + (q ? '?' + q : '') + location.hash);
    if (api.navChange) api.navChange();
  }
  function load() {
    const q = new URLSearchParams(location.search);
    const okId = (s) => typeof s === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(s);
    if (okId(q.get('problem'))) {
      active = q.get('problem');
      activeKind = 'problem';
      const pv = q.get('pview');
      viewId = pv && /^[\w.-]{1,80}$/.test(pv) ? `view:${active}/${pv}` : null;
      return;
    }
    if (okId(q.get('design'))) {
      active = q.get('design');
      activeKind = 'stage';
      const pv = q.get('pview');
      viewId = pv && /^[\w.-]{1,80}$/.test(pv) ? `view:${active}/${pv}` : null;
    }
  }

  // ───────── the server ─────────
  async function postTo(route, body) {
    const cfg = api.config();
    if (!cfg) return { status: 0, j: { ok: false, error: 'This needs the page server: start the page with python itinerary/serve.py.' } };
    try {
      const r = await fetch(route, {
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
    } catch (e) { return { status: 0, j: { ok: false, error: 'Could not reach the page server (is serve.py still running?)' } }; }
  }

  // ───────── the header control ─────────
  function renderControl() {
    const p = current();
    const open = list().filter((x) => x.status !== 'resolved');
    const resolved = list().filter((x) => x.status === 'resolved');
    const designs = stageDesigns();
    const designActive = isStageDesign(p);
    const collectionLabel = p ? kindLabel(p) : 'Problem';
    const loop = window.ItineraryChanges, changes = loop ? loop.list() : [];
    const show = !!(p || list().length || designs.length || changes.length || (api && api.config()));
    el.ctl.hidden = !show;
    el.btn.innerHTML = p
      ? `<span class="pb-k">${designActive ? collectionLabel + ':' : 'Problem:'}</span><span class="pb-t">${esc(p.title)}</span>${CHEV}`
      : `<span class="pb-t">Problems</span>${open.length ? `<span class="pb-n" aria-hidden="true">${open.length}</span>` : ''}${CHEV}`;
    el.btn.setAttribute('aria-label', p ? `${designActive ? collectionLabel : 'Problem'}: ${p.title}. Choose a view` : `Problems${open.length ? ` (${open.length} open)` : ''}${designs.length ? `, ${designs.length} view collections` : ''}`);
    el.btn.title = p ? `${designActive ? collectionLabel : 'Problem'}: ${p.title}` : changes.length ? 'Problems, stage designs and changes' : 'Problems and stage designs';
    el.btn.setAttribute('aria-expanded', String(menuOpen));
    const item = (x) => {
      const vs = views(x), ok = vs.filter((v) => v.valid).length;
      const meta = vs.length ? `${ok} view${ok === 1 ? '' : 's'}${vs.length > ok ? ` · ${vs.length - ok} invalid` : ''}` : (x.investigation || pending[x.id] ? 'views being prepared' : 'no views yet');
      return `<button type="button" class="pb-item${activeKind === 'problem' && x.id === active ? ' is-on' : ''}" role="menuitemradio" aria-checked="${activeKind === 'problem' && x.id === active}" data-pb-pick="${esc(x.id)}"><span class="pb-item-t">${esc(x.title)}</span><span class="pb-item-m">${esc(meta)}</span></button>`;
    };
    const designItem = (x) => {
      const vs = views(x), ok = vs.filter((v) => v.valid).length;
      const meta = `${x.automatic ? 'Local extraction' : x.stage || 'Stage'} · ${ok} valid view${ok === 1 ? '' : 's'}${vs.length > ok ? ` · ${vs.length - ok} invalid` : ''}`;
      return `<button type="button" class="pb-item${activeKind === 'stage' && x.id === active ? ' is-on' : ''}" role="menuitemradio" aria-checked="${activeKind === 'stage' && x.id === active}" data-pb-design-pick="${esc(x.id)}"><span class="pb-item-t">${esc(x.title)}</span><span class="pb-item-m">${esc(meta)}</span></button>`;
    };
    let h = '';
    h += open.length ? `<div class="pb-sec" role="group" aria-label="Open problems">${open.map(item).join('')}</div>`
      : '<p class="pb-empty">No open problems. Describe one, and Claude can compose the views that explain it.</p>';
    if (designs.length) h += `<div class="pb-sec pb-designs" role="group" aria-label="Stage designs"><p class="pb-group-label">Stage designs</p>${designs.map(designItem).join('')}</div>`;
    // changes (changes-ui.js): their own short group; one opens its panel (and its scope on the code map)
    if (changes.length) h += `<div class="pb-sec pb-changes" role="group" aria-label="Changes"><p class="pb-group-label">Changes</p>${changes.map((x) => `<button type="button" class="pb-item" role="menuitem" data-pb-change="${esc(x.id)}"><span class="pb-item-t">${esc(x.title)}</span><span class="pb-item-m">${esc(x.status)}</span></button>`).join('')}</div>`;
    if (p && !designActive) {
      h += `<div class="pb-sec pb-acts">`;
      h += `<button type="button" class="pb-act" role="menuitem" data-pb-details>About this problem…</button>`;
      h += `<button type="button" class="pb-act" role="menuitem" data-pb-investigate>${views(p).length ? 'Investigate again…' : 'Investigate with Claude…'}</button>`;
      h += p.status === 'resolved'
        ? `<button type="button" class="pb-act" role="menuitem" data-pb-status="reopen">Reopen this problem</button>`
        : `<button type="button" class="pb-act" role="menuitem" data-pb-status="resolve">Mark as resolved</button>`;
      h += `<button type="button" class="pb-act" role="menuitem" data-pb-close>Stop showing this problem</button></div>`;
    }
    if (designActive) h += `<div class="pb-sec pb-acts"><button type="button" class="pb-act" role="menuitem" data-pb-close>Stop showing ${collectionLabel === 'Research' ? 'this research' : 'these designs'}</button></div>`;
    h += `<div class="pb-sec pb-acts"><button type="button" class="pb-act" role="menuitem" data-pb-new>New problem…</button>`;
    if (loop && api.config()) h += `<button type="button" class="pb-act" role="menuitem" data-pb-newchange>New change…</button>`;
    if (resolved.length) h += `<button type="button" class="pb-act" role="menuitemcheckbox" aria-checked="${showResolved}" data-pb-resolved>${showResolved ? 'Hide' : 'Show'} resolved (${resolved.length})</button>`;
    h += '</div>';
    if (showResolved && resolved.length) h += `<div class="pb-sec pb-res" role="group" aria-label="Resolved problems">${resolved.map(item).join('')}</div>`;
    const focusKey = el.menu.contains(document.activeElement) ? keyOf(document.activeElement) : null;
    el.menu.innerHTML = h;
    el.menu.hidden = !menuOpen;
    if (focusKey) { const b = [...el.menu.querySelectorAll('button')].find((x) => keyOf(x) === focusKey); if (b) b.focus({ preventScroll: true }); }
  }
  const keyOf = (b) => (b && b.attributes ? [...b.attributes].filter((a) => a.name.startsWith('data-pb')).map((a) => a.name + '=' + a.value).join('&') : null);
  function setMenu(openIt, focusFirst) {
    menuOpen = openIt;
    renderControl();
    if (openIt && focusFirst) { const b = el.menu.querySelector('.is-on') || el.menu.querySelector('button'); if (b) b.focus({ preventScroll: true }); }
  }
  function onMenuClick(e) {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.pbPick) { setMenu(false); activate(b.dataset.pbPick); el.btn.focus({ preventScroll: true }); return; }
    if (b.dataset.pbDesignPick) { setMenu(false); openStage(b.dataset.pbDesignPick); el.btn.focus({ preventScroll: true }); return; }
    if (b.hasAttribute('data-pb-new')) { setMenu(false); openNew({ from: el.btn }); return; }
    if (b.dataset.pbChange) { setMenu(false); if (window.ItineraryChanges) window.ItineraryChanges.open(b.dataset.pbChange, el.btn); return; }
    if (b.hasAttribute('data-pb-newchange')) { setMenu(false); if (window.ItineraryChanges) window.ItineraryChanges.openBrief(el.btn, api.basket()); return; }
    if (b.hasAttribute('data-pb-resolved')) { showResolved = !showResolved; renderControl(); return; }
    if (b.hasAttribute('data-pb-close')) { setMenu(false); activate(null); el.btn.focus({ preventScroll: true }); return; }
    if (b.hasAttribute('data-pb-details')) { setMenu(false); openDetails(el.btn); return; }
    if (b.hasAttribute('data-pb-investigate')) { setMenu(false); openInvestigate(current(), el.btn); return; }
    if (b.dataset.pbStatus) { setMenu(false); setStatus(b.dataset.pbStatus); }
  }
  function onMenuKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMenu(false); el.btn.focus({ preventScroll: true }); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const bs = [...el.menu.querySelectorAll('button')];
    const i = bs.indexOf(document.activeElement);
    e.preventDefault();
    const j = e.key === 'ArrowDown' ? Math.min(bs.length - 1, i + 1) : Math.max(0, i - 1);
    if (bs[j]) bs[j].focus();
  }

  // ───────── the active problem ─────────
  function activate(id, opts = {}) {
    const was = active;
    active = id || null;
    const changed = activeKind !== 'problem' || active !== was;
    activeKind = 'problem';
    if (changed || !active) viewId = null;
    if (opts.view) viewId = opts.view;
    picked = null;
    save();
    renderControl();
    renderRow();
    renderSheet();
  }
  function activateStage(design, opts = {}) {
    if (!design) return;
    const changed = activeKind !== 'stage' || active !== design.id;
    active = design.id;
    activeKind = 'stage';
    if (changed || !active) viewId = null;
    if (opts.view) viewId = opts.view;
    else { const first = views(design).find((v) => v.valid); viewId = first ? first.id : null; }
    picked = null;
    save();
    renderControl();
    renderRow();
    renderSheet({ focus: !!viewId });
  }
  function openStage(stageId) {
    const design = stageDesigns().find((x) => x.stage === stageId || x.id === stageId);
    if (design) activateStage(design);
  }
  function showView(id) {
    viewId = id;
    picked = null;
    save();
    renderRow();
    renderSheet({ focus: true });
  }
  function closeDiagram() {
    if (!viewId) return;
    showView(null);
    const map = el.row.querySelector('[data-pv=""]');
    if (map) map.focus({preventScroll: true});
  }
  // up one level from the diagram, the page's way (Back / Escape / the trail agree); a level on top of it (the reader)
  // is left open when the diagram's own Back is used
  const leaveDiagram = () => (api.up && !(api.deeper && api.deeper()) ? api.up() : closeDiagram());
  function onDiagramKey(event) {
    if (event.key !== 'Escape' || event.defaultPrevented || !viewId || el.sheet.hidden || menuOpen) return;
    if (document.querySelector('dialog[open]') || (api.deeper && api.deeper()) || event.target.closest('#feedback-widget, .ab-composer, #ab-tray, textarea, input:not([type="checkbox"]), select, [contenteditable="true"]')) return;
    const evidence = el.sheet.querySelector('.pv-ev');
    event.preventDefault();
    event.stopImmediatePropagation();
    if (evidence && !evidence.hidden) {
      const selected = picked && [...el.sheet.querySelectorAll('[data-view-item]')].find(group => group.getAttribute('data-view-item') === picked.id);
      picked = null; markPicked(null);
      if (selected) selected.focus({preventScroll: true});
      else focusTitle();
      evidence.hidden = true;
      return;
    }
    leaveDiagram();
  }
  async function setStatus(op) {
    const p = current();
    if (!p) return;
    const { status, j } = await postTo('/__problems', { operation: op, id: p.id, revision: p.revision });
    if (status === 200 && j.ok) {
      api.toast(op === 'resolve' ? `Marked “${p.title}” as resolved` : `Reopened “${p.title}”`);
      patchLocal(j.problem);
    } else api.toast(`Could not update the problem: ${j.error || 'HTTP ' + status}`);
  }
  // until the next poll brings the rebuilt state, show what the server confirmed
  function patchLocal(rec) {
    const st = api.state();
    if (!st || !rec) return;
    if (!Array.isArray(st.problems)) st.problems = [];
    const i = st.problems.findIndex((x) => x.id === rec.id);
    const base = i >= 0 ? st.problems[i] : { views: [], facts: {} };
    const next = Object.assign({}, base, rec);
    if (i >= 0) st.problems[i] = next; else st.problems.push(next);
    renderControl();
    renderRow();
  }

  // ───────── the view row ─────────
  function renderRow() {
    const p = current();
    const app = document.getElementById('app');
    if (!p) {
      el.row.hidden = true;
      el.row.innerHTML = '';
      el.sheet.hidden = true;
      if (app) app.removeAttribute('data-pview');
      return;
    }
    const vs = views(p);
    if (viewId && !vs.some((v) => v.id === viewId)) viewId = null;
    const seg = (id, label, extra = '') => `<button type="button" class="pv-seg${extra}" data-pv="${esc(id)}" aria-pressed="${(viewId || '') === id}">${label}</button>`;
    let h = `<span class="pv-pin" aria-hidden="true">Views</span><div class="pv-segs" role="group" aria-label="Show">`;
    h += seg('', 'Map');
    const classPages = p.automatic ? vs.filter(v=>v.notation==='uml.class') : [];
    const activeClass = classPages.find(v=>v.id===viewId);
    for (const v of vs) {
      if (classPages.length>1 && v.notation==='uml.class') {
        if (v!==classPages[0]) continue;
        h += seg(activeClass?.id || v.id, 'UML classes');
        continue;
      }
      const label = `<span class="pv-seg-t">${esc(v.title || v.question || v.view_id)}</span>${v.notation_name ? `<span class="pv-seg-n"> · ${esc(v.notation_name)}</span>` : ''}${v.valid ? '' : '<span class="pv-seg-bad"> · invalid</span>'}`;
      h += seg(v.id, label, v.valid ? '' : ' is-invalid');
    }
    h += '</div>';
    if(activeClass && classPages.length>1) h += `<select class="pv-page-select" aria-label="Class diagram page">${classPages.map(v=>`<option value="${esc(v.id)}"${v.id===viewId?' selected':''}>${esc(v.title)}</option>`).join('')}</select>`;
    if (!vs.length) {
      h += isStageDesign(p) ? '<span class="pv-none">No views in this design.</span>' : (p.investigation || pending[p.id])
        ? '<span class="pv-wait"><span class="pv-dot" aria-hidden="true"></span>Views being prepared…</span>'
        : `<span class="pv-none">No views yet —</span><button type="button" class="pv-link" data-pv-investigate>Investigate ›</button>`;
    }
    if (isStageDesign(p) && Array.isArray(p.errors) && p.errors.length) h += `<details class="pv-collection-errors"><summary>Design issues (${p.errors.length})</summary><ul>${p.errors.map((x) => `<li>${esc(typeof x === 'string' ? x : JSON.stringify(x))}</li>`).join('')}</ul></details>`;
    const fk = document.activeElement && el.row.contains(document.activeElement) ? document.activeElement.getAttribute('data-pv') : null;
    el.row.innerHTML = h;
    el.row.hidden = false;
    if (fk !== null) { const b = el.row.querySelector(`[data-pv="${CSS.escape(fk)}"]`); if (b) b.focus({ preventScroll: true }); }
    const on = el.row.querySelector('.pv-seg[aria-pressed="true"]');
    if (on && el.row.scrollWidth > el.row.clientWidth) {
      const r = on.getBoundingClientRect(), box = el.row.getBoundingClientRect();
      if (r.right > box.right || r.left < box.left) el.row.scrollLeft += r.left - box.left - 40;
    }
    if (app) { if (viewId) app.setAttribute('data-pview', ''); else app.removeAttribute('data-pview'); }
  }
  function onRowClick(e) {
    const b = e.target.closest('[data-pv]');
    if (b) { const id = b.getAttribute('data-pv') || null; if (id !== viewId) showView(id); return; }
    if (e.target.closest('[data-pv-investigate]') && !isStageDesign()) openInvestigate(current(), e.target.closest('[data-pv-investigate]'));
  }

  // ───────── the sheet: one rendered view ─────────
  function renderSheet(opts = {}) {
    const p = current();
    const v = p && viewId ? views(p).find((x) => x.id === viewId) : null;
    const app = document.getElementById('app');
    if (!v) {
      if (sheetResize) sheetResize.disconnect();
      el.sheet.hidden = true;
      if (app) app.removeAttribute('data-pview');
      sheetKey = null;
      return;
    }
    if (app) app.setAttribute('data-pview', '');
    const classView = p.automatic && v.notation === 'uml.class';
    const memberCount = classView ? v.spec?.elements.reduce((sum,n)=>sum+(n.attributes?.length || 0)+(n.operations?.length || 0),0) : 0;
    const showMembers = memberDisplay[v.id] ?? memberCount <= 24;
    const key = JSON.stringify([v.id, v.spec || v.errors, p.facts && Object.keys(p.facts).length, p.research_checks, showMembers]);
    el.sheet.hidden = false;
    if (key === sheetKey && !opts.force) return;
    const previousScope = el.sheet.querySelector('.pv-scope');
    if (previousScope && renderedViewId) scopeOpen[renderedViewId] = previousScope.open;
    const previousPicked = renderedViewId === v.id && picked ? picked.id : null;
    const checksHadFocus = renderedViewId === v.id && document.activeElement && document.activeElement.matches('[data-pv-research-checks]');
    renderedViewId = v.id;
    if (sheetResize) sheetResize.disconnect();
    sheetKey = key;
    picked = null;
    const perspective = v.spec && v.spec.perspective;
    const perspectiveLabel = perspective === 'planned' ? 'Planned design' : perspective === 'implemented' ? 'Implementation view' : perspective === 'research' ? 'Recorded research' : '';
    const description = p.automatic ? (classView ? 'Triangle: inheritance · dashed arrow: a resolved class dependency · select a class for its members and source.' : v.notation==='code.dependencies' ? 'A → B: A imports, calls or references B. Select a box or arrow for source evidence.' : 'Locally indexed declarations · select an item for source evidence.') : v.spec?.why_this_notation;
    const head = `<header class="pv-head"><button type="button" class="pv-close" data-pv-close aria-label="Close diagram">← Back to map</button><div class="pv-head-t"><h2 class="pv-q" tabindex="-1">${esc(v.question || v.title || v.view_id || 'View')}</h2>
        <p class="pv-why">${perspectiveLabel ? `<span class="pv-chip pv-perspective">${perspectiveLabel}</span>` : ''}${v.notation ? `<span class="pv-chip">${esc(v.notation_name || v.notation)}</span>` : ''}${esc(description || '')}</p></div>
        ${v.valid ? `<div class="pv-zoom" role="group" aria-label="Diagram controls">${classView?`<button type="button" class="pv-z pv-members" data-pv-members aria-pressed="${showMembers}" title="Show or hide fields and methods">Members ${showMembers?'on':'off'}</button>`:''}<button type="button" class="pv-z" data-pz="-" aria-label="Zoom out" title="Zoom out">−</button><button type="button" class="pv-z pv-zfit" data-pz="fit" title="Fit the view to the sheet">Fit</button><button type="button" class="pv-z" data-pz="+" aria-label="Zoom in" title="Zoom in">+</button></div>` : ''}</header>`;
    if (!v.valid) {
      el.sheet.innerHTML = `${head}<div class="pv-body pv-invalid"><p class="pv-err-h">This view spec is not valid, so it is not drawn.</p>
        <p class="pv-err-sub">${esc(v.file)} · checked with <code>views/viewspec.py</code>${v.error_count > (v.errors || []).length ? ` · first ${(v.errors || []).length} of ${v.error_count} problems` : ''}</p>
        <ul class="pv-errs">${(v.errors || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        <p class="pv-err-sub">${isStageDesign(p) ? 'This saved stage view has validation errors. Open the file to inspect it:' : 'Ask Claude to fix it (Investigate again…), or open the file:'} <button type="button" class="pv-link" data-pv-read="${esc(v.file)}">Read ${esc(v.file.split('/').pop())} ›</button></p></div>`;
      if (opts.focus) focusTitle();
      return;
    }
    el.sheet.innerHTML = `${head}<div class="pv-body"><div class="pv-scroll" tabindex="0" aria-label="Diagram"><div class="pv-draw"></div></div>
      <div class="pv-ev" hidden><div class="pv-ev-h"><strong class="pv-ev-n"></strong><span class="pv-ev-acts"></span><button type="button" class="pv-ev-x" data-pv-evclose aria-label="Close evidence">×</button></div><pre class="pv-ev-b"></pre></div></div>
      <footer class="pv-foot"><span class="pv-key">${v.notation === 'research.network' ? 'Cards: saved research · links: recorded relationships · a citation does not verify a claim · click for evidence' : 'Ink: cited facts · <span class="pv-blue">blue, “inferred”</span>: interpretation · <span class="pv-amber">amber</span>: highlighted · click an item for its evidence'}</span>
      <details class="pv-scope"><summary>Scope and open questions</summary><div class="pv-scope-b"></div></details></footer>`;
    const draw = el.sheet.querySelector('.pv-draw');
    let result = null;
    try {
      if (!window.ItineraryViews) throw Error('The view renderer (views/render.js) is not loaded.');
      const facts = Object.values(p.facts || {});
      const shownSpec = classView && !showMembers ? {...v.spec,elements:v.spec.elements.map(n=>({...n,attributes:[],operations:[]}))} : v.spec;
      const originalItem=item=>v.spec.elements.find(n=>n.id===item.id) || item;
      result = window.ItineraryViews.render(shownSpec, {
        facts,
        onInspect: (item, text) => { if (!picked) showEvidence(originalItem(item), text, false); },
        onSelect: (item) => { pick(originalItem(item)); },
      });
      const itemsById = new Map([...(v.spec.elements || []), ...(v.spec.edges || [])].map(item => [item.id, item]));
      const knownIds = modelIds();
      result.svg.querySelectorAll('[data-view-item]').forEach(group => {
        const item = itemsById.get(group.getAttribute('data-view-item'));
        if (item && knownIds.has(item.model_ref)) group.setAttribute('data-el', item.model_ref);
      });
      draw.append(result.svg);
      draw.dataset.w = result.width; draw.dataset.h = result.height;
      if (typeof result.verify === 'function') { const m = result.verify(); if (m && m.length) result.diagnostics = (result.diagnostics || []).concat(m); }
      if (result.inferredNote) { const n = document.createElement('p'); n.className = 'pv-note'; n.textContent = result.inferredNote; el.sheet.querySelector('.pv-foot').prepend(n); }
      if(classView && !showMembers){const n=document.createElement('p');n.className='pv-note';n.textContent=`Relationships first · ${memberCount} fields and methods are collapsed. Select a class to inspect them, or turn Members on.`;el.sheet.querySelector('.pv-foot').prepend(n);}
      // remember which renderer item a click came from (the renderer reports items, we mark the picked one)
      result.svg.addEventListener('click', (ev) => { const g = ev.target.closest('[data-view-item]'); markPicked(g); });
      result.svg.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') markPicked(ev.target.closest('[data-view-item]')); });
      applyZoom(v.id, zoom[v.id] === undefined ? 'auto' : zoom[v.id]);
      if (typeof ResizeObserver !== 'undefined') {
        sheetResize = new ResizeObserver(() => {
          if (viewId === v.id && zoom[v.id] == null) applyZoom(v.id, zoom[v.id] === undefined ? 'auto' : null);
        });
        sheetResize.observe(el.sheet.querySelector('.pv-scroll'));
      }
    } catch (err) {
      draw.innerHTML = `<div class="pv-cant"><p><strong>This view is valid but cannot be drawn here yet.</strong></p><p>${esc(err && err.message ? err.message : String(err))}</p>
        <p class="pv-err-sub">The renderer draws sequence, state machine, BPMN, C4 container/component, deployment, ER, class, activity, lineage and research views. The elements are listed below.</p>
        <ul class="pv-list">${(v.spec.elements || []).map((x) => `<li><button type="button" class="pv-link" data-pv-item="${esc(x.id)}">${esc(x.label || x.id)}</button> <span class="pv-err-sub">${esc(x.kind)}</span></li>`).join('')}</ul></div>`;
      el.sheet.querySelector('.pv-zoom') && (el.sheet.querySelector('.pv-zoom').hidden = true);
    }
    renderScope(p, v, result);
    const scope = el.sheet.querySelector('.pv-scope');
    if (scope) scope.open = !!scopeOpen[v.id];
    if (previousPicked) { const item = [...(v.spec.elements || []), ...(v.spec.edges || [])].find(item => item.id === previousPicked); if (item) pick(item); }
    if (checksHadFocus) { const checkbox = el.sheet.querySelector('[data-pv-research-checks]'); if (checkbox) checkbox.focus({preventScroll: true}); }
    if (opts.focus) focusTitle();
  }
  function focusTitle() { const h = el.sheet.querySelector('.pv-q'); if (h) h.focus({ preventScroll: true }); }
  function markPicked(g) {
    el.sheet.querySelectorAll('.view-item.is-picked').forEach((x) => x.classList.remove('is-picked'));
    if (g) g.classList.add('is-picked');
  }
  function renderScope(p, v, result) {
    const box = el.sheet.querySelector('.pv-scope-b');
    if (!box) return;
    const spec = v.spec || {};
    const comp = (p.composer || []).find((c) => c.file === v.file) || null;
    const groups = [
      ['Interpretations', [...(spec.elements || []), ...(spec.edges || [])].filter((i) => i.inferred).map((i) => ({ what: i.label || i.id, why: `${i.reason} (${i.confidence})` }))],
      ['Highlighted', (spec.highlight || []).map((h) => ({ what: h.ref, why: h.reason }))],
      ['Left out', spec.excluded || []],
      ['Open questions', spec.uncertainties || []],
      ['Worth checking next', (comp && comp.likely_missing) || []],
    ];
    let h = p.automatic && spec.why_this_notation ? `<strong>How to read this view</strong><p>${esc(spec.why_this_notation)}</p>` : '';
    if (isResearchChecksView(p, v) && p.research_checks && p.research_checks.available === true) {
      const request = researchCheckRequests.get(researchChecksKey(p));
      const enabled = request && request.pending ? request.enabled : p.research_checks.enabled === true;
      const assessments = (spec.elements || []).filter(item => item.kind === 'finding' && item.assessment && item.assessment.claim_id);
      h += `<div class="pv-research-checks"><label><input type="checkbox" data-pv-research-checks aria-describedby="pv-research-checks-help pv-research-checks-status"${enabled ? ' checked' : ''}${request && request.pending ? ' disabled' : ''}> Use Caramel checks for this research</label>
        <p id="pv-research-checks-help" class="pv-err-sub">Off by default. Applies to the next research pass. This page shows saved checks; it does not launch models.</p>
        <p id="pv-research-checks-status" class="pv-err-sub" role="status" aria-live="polite">${esc(request && request.message || '')}</p>${enabled && !assessments.length ? '<p class="pv-err-sub">No bound results yet.</p>' : ''}</div>`;
    }
    if (comp && Array.isArray(comp.hypotheses) && comp.hypotheses.length) h += `<strong>Hypotheses</strong><ul>${comp.hypotheses.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    for (const [title, rows] of groups) {
      if (!rows.length) continue;
      h += `<strong>${esc(title)}</strong><ul>${rows.map((r) => `<li>${esc(r.what)}${r.why ? ' — ' + esc(r.why) : ''}</li>`).join('')}</ul>`;
    }
    const comparison = spec.comparison;
    if (isStageDesign(p) && comparison && Array.isArray(comparison.items)) {
      const baseline = views(p).find((candidate) => candidate.view_id === comparison.baseline || candidate.id === comparison.baseline);
      const labels = new Map();
      for (const candidate of [baseline, v]) for (const item of (candidate && candidate.spec && candidate.spec.elements) || []) labels.set(item.id, item.label || item.name || item.id);
      h += `<strong>Compared with ${esc(baseline ? viewLabel(baseline) : comparison.baseline || 'the planned view')}</strong>`;
      h += '<p class="pv-compare-note">Implementation evidence records code observations; it does not prove runtime behaviour.</p>';
      h += `<ul class="pv-comparison">${comparison.items.map((item, index) => {
        const ref = item.planned_ref || item.actual_ref || `Item ${index + 1}`;
        const label = labels.get(ref) || ref;
        const actual = item.actual_ref && item.actual_ref !== item.planned_ref ? ` · actual: ${labels.get(item.actual_ref) || item.actual_ref}` : '';
        return `<li><span class="pv-compare-status">${esc(String(item.status || 'not_checked').replace(/_/g, ' '))}</span> <span>${esc(label)}${esc(actual)}</span>${item.reason ? `<span class="pv-compare-reason"> — ${esc(item.reason)}</span>` : ''}${item.evidence && item.evidence.length ? ` <button type="button" class="pv-link" data-pv-compare="${index}">Inspect evidence ›</button>` : ''}</li>`;
      }).join('')}</ul>`;
    }
    if (isStageDesign(p) && Array.isArray(p.errors) && p.errors.length) h += `<strong>Collection issues</strong><ul>${p.errors.map((x) => `<li>${esc(typeof x === 'string' ? x : JSON.stringify(x))}</li>`).join('')}</ul>`;
    h += `<p class="pv-err-sub">${p.automatic ? 'Generated locally from the current source index; no AI call.' : `Spec: ${esc(v.file)}${p.facts_file ? ` · facts: ${esc(p.facts_file)}` : ''}`}${result && result.diagnostics && result.diagnostics.length ? ` · layout check: ${esc(result.diagnostics.join('; '))}` : ''}</p>`;
    box.innerHTML = h;
  }
  function isResearchChecksView(p, v) { return isStageDesign(p) && v && v.notation === 'research.network' && v.spec && v.spec.perspective === 'research'; }
  function researchChecksKey(p) { return JSON.stringify([api.stateParam(), p.id]); }
  async function onResearchChecksChange(event) {
    const checkbox = event.target.closest('[data-pv-research-checks]');
    if (!checkbox) return;
    const p = current(), v = p && views(p).find(candidate => candidate.id === viewId);
    if (!isResearchChecksView(p, v) || !p.research_checks || p.research_checks.available !== true) return;
    const key = researchChecksKey(p), enabled = checkbox.checked;
    const request = {pending: true, enabled, message: 'Saving the research check preference…'};
    researchCheckRequests.set(key, request);
    checkbox.disabled = true;
    el.sheet.querySelector('#pv-research-checks-status').textContent = request.message;
    const {status, j} = await postTo('/__research_checks', {collection: p.id, enabled});
    request.pending = false;
    if (status === 200 && j.ok) {
      request.enabled = j.enabled === true;
      p.research_checks = Object.assign({}, p.research_checks, {enabled: request.enabled});
      request.message = 'Saved. Applies to the next research pass.';
    } else {
      delete request.enabled;
      request.message = 'Could not save the preference: ' + (j.error || 'HTTP ' + status);
    }
    if (current() && researchChecksKey(current()) === key && viewId === v.id) {
      const currentCheckbox = el.sheet.querySelector('[data-pv-research-checks]');
      if (currentCheckbox) {
        currentCheckbox.disabled = false;
        currentCheckbox.checked = typeof request.enabled === 'boolean' ? request.enabled : current().research_checks.enabled === true;
        el.sheet.querySelector('#pv-research-checks-status').textContent = request.message;
      }
    }
    if (status === 200 && j.ok && api.reloadState) await api.reloadState();
  }

  // evidence of one diagram item: path:line + snippet (the renderer formats it); a model_ref opens its cell / lens
  function pick(item) {
    picked = item;
    markPicked([...el.sheet.querySelectorAll('[data-view-item]')].find(group => group.getAttribute('data-view-item') === item.id));
    showEvidence(item, null, true);
  }
  function evidenceOf(item) {
    const p = current();
    const facts = (p && p.facts) || {};
    const out = [];
    for (const e of item.evidence || []) {
      const id = typeof e === 'string' ? e : e && (e.fact_id || e.fact);
      const f = id ? facts[id] : e;
      if (f && f.path) out.push({ path: f.path, line: f.line, snippet: f.snippet || '' });
      else if (id) out.push({ unresolved: id });
    }
    return out;
  }
  function showEvidence(item, text, sticky) {
    const box = el.sheet.querySelector('.pv-ev');
    if (!box || !item) return;
    const ev = evidenceOf(item);
    const assessment = window.ItineraryResearch && window.ItineraryResearch.assessmentText(item);
    const members=(item.attributes || []).map(a=>`${a.name}${a.type?': '+a.type:''}`).concat((item.operations || []).map(m=>`${m.name}(${Array.isArray(m.params)?m.params.join(', '):m.params || ''})${m.returns?' → '+m.returns:''}`));
    const body = (text || ev.map((x) => (x.unresolved ? `Unresolved fact reference: ${x.unresolved}` : `${x.path}:${x.line}${x.snippet ? '\n' + x.snippet : ''}`)).join('\n\n')
      + (item.inferred ? `\n\nInterpretation (${item.confidence}): ${item.reason}` : item.reason ? `\n\nComparison note: ${item.reason}` : '')
      + (assessment ? '\n\n' + assessment : '')) + (members.length?'\n\nDeclared members\n'+members.join('\n'):'');
    box.hidden = false;
    box.querySelector('.pv-ev-n').textContent = item.label || item.id;
    box.querySelector('.pv-ev-b').textContent = body || 'No evidence recorded.';
    const acts = [];
    const ref = typeof item.model_ref === 'string' ? item.model_ref : null;
    if (ref && modelIds().has(ref)) acts.push(`<button type="button" class="pv-link" data-pv-open="${esc(ref)}" title="${esc(ref)}">${api.graphMode() ? 'Open on the map' : 'Open'} ›</button>`);
    // each cited place opens the reader at its line (the first three; the rest are in the text above)
    const seen = new Set();
    ev.filter((x) => x.path).forEach((x) => {
      const k = x.path + ':' + (x.line || '');
      if (seen.has(k) || seen.size >= 3) return;
      seen.add(k);
      acts.push(`<button type="button" class="pv-link" data-pv-read="${esc(x.path)}" data-pv-line="${esc(x.line || '')}" data-pv-snip="${esc(String(x.snippet || '').slice(0, 200))}" title="${esc(`Read ${x.path}${x.line ? ' at line ' + x.line : ''}`)}">${esc(x.path.split('/').pop())}${x.line ? ':' + esc(x.line) : ''} ›</button>`);
    });
    box.querySelector('.pv-ev-acts').innerHTML = acts.join('');
    box.classList.toggle('is-sticky', !!sticky);
  }
  function onSheetClick(e) {
    if (e.target.closest('[data-pv-close]')) { leaveDiagram(); return; }
    if(e.target.closest('[data-pv-members]')){
      const button=e.target.closest('[data-pv-members]');memberDisplay[viewId]=button.getAttribute('aria-pressed')!=='true';
      delete zoom[viewId];renderSheet({force:true});el.sheet.querySelector('[data-pv-members]')?.focus({preventScroll:true});return;
    }
    const z = e.target.closest('[data-pz]');
    if (z) { const v = viewId; const cur = currentZoom(); const s = z.dataset.pz; applyZoom(v, s === 'fit' ? null : Math.max(0.3, Math.min(3, cur * (s === '+' ? 1.25 : 0.8)))); return; }
    const open = e.target.closest('[data-pv-open]');
    if (open) {
      const ref = open.dataset.pvOpen;
      if (api.graphMode()) showView(null);           // the cell / lens lives on the map
      if (!api.openElement(ref)) api.toast('That element is not in the current model.');
      return;
    }
    const read = e.target.closest('[data-pv-read]');
    if (read) { api.readFile(read.dataset.pvRead, { line: Number(read.dataset.pvLine) || null, snippet: read.dataset.pvSnip || '' }); return; }
    if (e.target.closest('[data-pv-evclose]')) { picked = null; markPicked(null); const b = el.sheet.querySelector('.pv-ev'); if (b) b.hidden = true; return; }
    const it = e.target.closest('[data-pv-item]');
    if (it) { const p = current(); const v = p && views(p).find((x) => x.id === viewId); const item = v && v.spec && v.spec.elements.find((x) => x.id === it.dataset.pvItem); if (item) pick(item); }
    const comparison = e.target.closest('[data-pv-compare]');
    if (comparison) {
      const p = current(), v = p && views(p).find((x) => x.id === viewId), item = v && v.spec && v.spec.comparison && v.spec.comparison.items[Number(comparison.dataset.pvCompare)];
      if (item) showEvidence({ id: `comparison-${comparison.dataset.pvCompare}`, label: `${item.status || 'not_checked'}: ${item.planned_ref || item.actual_ref || 'comparison item'}`, evidence: item.evidence || [], reason: item.reason }, null, true);
    }
  }
  function currentZoom() {
    const draw = el.sheet.querySelector('.pv-draw svg');
    const w = Number(el.sheet.querySelector('.pv-draw').dataset.w) || 1;
    return draw ? (parseFloat(draw.style.width) || w) / w : 1;
  }
  function applyZoom(id, z) {
    const draw = el.sheet.querySelector('.pv-draw');
    const svg = draw && draw.querySelector('svg');
    if (!svg) return;
    const w = Number(draw.dataset.w) || svg.viewBox.baseVal.width, h = Number(draw.dataset.h) || svg.viewBox.baseVal.height;
    let k = z;
    if (z === null || z === 'auto') {
      const box = el.sheet.querySelector('.pv-scroll');
      const padding = getComputedStyle(box);
      const fit = Math.min((box.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight) - 8) / w,
        (box.clientHeight - parseFloat(padding.paddingTop) - parseFloat(padding.paddingBottom) - 8) / h);
      const view = views(current()).find(v=>v.id===id);
      const declarationsOnly = view?.notation==='uml.class' && !view.spec?.edges?.length;
      const minimum = current()?.automatic ? (declarationsOnly ? 0.85 : 0.1) : 0.7;
      k = z === 'auto' ? Math.min(1, Math.max(minimum, fit)) : Math.max(0.3, Math.min(3, fit));
      if (!isFinite(k) || k <= 0) k = 1;
    }
    zoom[id] = z === 'auto' ? undefined : z;
    svg.style.width = Math.round(w * k) + 'px';
    svg.style.height = Math.round(h * k) + 'px';
    const fitBtn = el.sheet.querySelector('.pv-zfit');
    if (fitBtn) fitBtn.textContent = z === null ? 'Fit' : Math.round(k * 100) + '%';
  }

  // ───────── dialogs: new problem, about, investigate ─────────
  function dialog(cls, label) {
    const d = document.createElement('dialog');
    d.className = 'ab-history pb-dialog ' + cls;
    d.setAttribute('aria-label', label);
    document.body.append(d);
    d.addEventListener('close', () => { if (returnFocus && returnFocus.isConnected) returnFocus.focus({ preventScroll: true }); returnFocus = null; });
    return d;
  }
  function openNew({ from, elements } = {}) {
    returnFocus = from || document.activeElement;
    const basket = (elements || api.basket() || []).filter((id) => modelIds().has(id));
    const d = el.newDlg;
    d.innerHTML = `<header class="ab-history-head"><h2>New problem</h2><span><button type="button" class="ab-c-x" data-pb-x aria-label="Close">×</button></span></header>
      <p class="ab-history-note">Describe what goes wrong in your own words — a bug report, a symptom, a failing test or a log line. Claude reads the whole project and composes up to three views that explain it, each from cited code facts.</p>
      <form class="pb-form" method="dialog">
        <label for="pb-title">Title</label><input id="pb-title" class="pb-in" maxlength="${MAX_TITLE}" required placeholder="e.g. Invoices are sometimes one cent off">
        <label for="pb-desc">What happens <span class="pb-opt">(optional)</span></label><textarea id="pb-desc" class="ab-ta" rows="4" maxlength="${MAX_TEXT}" placeholder="When…, I expected…, instead…"></textarea>
        ${basket.length ? `<label class="ab-keep"><input type="checkbox" id="pb-basket" checked> Mark the ${basket.length === 1 ? 'item' : basket.length + ' items'} in the basket as what this is about <span class="pb-opt">(Claude still reads the whole project)</span></label>` : ''}
        <p class="pb-msg" role="status"></p>
        <div class="pb-btns"><button type="submit" class="ab-btn" value="save">Save</button><button type="submit" class="ab-btn ab-primary" value="investigate">Save and investigate…</button></div>
      </form>`;
    const form = d.querySelector('form');
    d.querySelector('[data-pb-x]').addEventListener('click', () => d.close());
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const how = ev.submitter && ev.submitter.value;
      const title = d.querySelector('#pb-title').value.trim();
      if (!title) { d.querySelector('#pb-title').focus(); return; }
      const cb = d.querySelector('#pb-basket');
      form.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      d.querySelector('.pb-msg').textContent = 'Saving…';
      const { status, j } = await postTo('/__problems', { operation: 'create', title, description: d.querySelector('#pb-desc').value, elements: cb && cb.checked ? basket : [] });
      form.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      if (status !== 200 || !j.ok) { d.querySelector('.pb-msg').textContent = `Could not save: ${j.error || 'HTTP ' + status}`; return; }
      returnFocus = el.btn;
      d.close();
      patchLocal(Object.assign({ views: [], facts: {} }, j.problem));
      activate(j.problem.id);
      api.toast(`Saved the problem “${j.problem.title}”`);
      if (how === 'investigate') openInvestigate(current() || j.problem, el.btn);
    });
    if (!d.open) d.showModal();
    d.querySelector('#pb-title').focus();
  }
  function openDetails(from) {
    const p = current();
    if (!p) return;
    returnFocus = from;
    const d = el.aboutDlg;
    const ids = modelIds();
    const label = (id) => { const st = api.state(); const e = st && st.model && st.model.elements.find((x) => x.id === id); return e ? e.label : id; };
    d.innerHTML = `<header class="ab-history-head"><h2>${esc(p.title)}</h2><span><button type="button" class="ab-c-x" data-pb-x aria-label="Close">×</button></span></header>
      <p class="ab-history-note">${p.status === 'resolved' ? 'Resolved' : 'Open'} · created ${esc(new Date(p.created).toLocaleDateString())} · ${esc(p.file || '')}</p>
      ${p.description ? `<p class="pb-desc">${esc(p.description)}</p>` : '<p class="pb-desc pb-opt">No description.</p>'}
      ${(p.elements || []).length ? `<h3 class="pb-h3">Starting points</h3><ul class="pb-els">${p.elements.map((id) => `<li>${ids.has(id) ? `<button type="button" class="pv-link" data-pb-el="${esc(id)}">${esc(label(id))} ›</button>` : `<span class="pb-opt">${esc(id)} (no longer in the model)</span>`}</li>`).join('')}</ul>` : ''}
      ${views(p).length ? `<h3 class="pb-h3">Views</h3><ul class="pb-els">${views(p).map((v) => `<li>${esc(viewLabel(v))}${v.valid ? '' : ' — <span class="pv-seg-bad">invalid</span>'}<br><span class="pb-opt">${esc(v.question)}</span></li>`).join('')}</ul>` : ''}
      ${(p.errors || []).length ? `<p class="pb-msg">${p.errors.map(esc).join('<br>')}</p>` : ''}`;
    d.querySelector('[data-pb-x]').addEventListener('click', () => d.close());
    d.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pb-el]');
      if (!b) return;
      returnFocus = null;
      d.close();
      if (api.graphMode()) showView(null);
      api.openElement(b.dataset.pbEl);
    });
    if (!d.open) d.showModal();
    d.querySelector('[data-pb-x]').focus();
  }
  async function openInvestigate(p, from) {
    if (!p) return;
    returnFocus = from || document.activeElement;
    const d = el.invDlg;
    d.innerHTML = `<header class="ab-history-head"><h2>Investigate with Claude</h2><span><button type="button" class="ab-c-x" data-pb-x aria-label="Close">×</button></span></header>
      <p class="ab-history-note">Claude reads the whole project for “${esc(p.title)}”. ${(p.elements || []).length ? `The ${p.elements.length === 1 ? 'item' : p.elements.length + ' items'} you marked tell it what you are asking about — a starting point, not a limit.` : 'You marked no items, so it starts from your words.'} It writes up to three views in which every box and arrow cites a file and line, and checks them. It does not change code. The views appear in the row under the header.</p>
      <p class="pb-msg" role="status">Preparing what Claude will see…</p>
      <details class="ab-see pb-see" hidden><summary>The request Claude receives</summary><pre class="pb-pre"></pre></details>
      <div class="pb-btns"><button type="button" class="ab-btn" data-pb-x>Cancel</button><button type="button" class="ab-btn ab-primary" data-pb-send disabled>Send to Claude</button></div>`;
    d.querySelectorAll('[data-pb-x]').forEach((b) => b.addEventListener('click', () => d.close()));
    if (!d.open) d.showModal();
    const msg = d.querySelector('.pb-msg'), send = d.querySelector('[data-pb-send]');
    const body = { verb: 'investigate', problem: p.id };
    const pv = await postTo('/__action', Object.assign({ preview: true }, body));
    if (!d.open) return;
    if (pv.status !== 200 || !pv.j.ok) { msg.textContent = `Could not prepare it: ${pv.j.error || 'HTTP ' + pv.status}`; return; }
    msg.textContent = `${pv.j.summary || 'Investigate'} · ${pv.j.chars.toLocaleString()} characters${pv.j.delivery_mode === 'artifact' ? ' · handed over as a complete local attachment' : ''}. Send queues it for your next Claude Code message, if this project's Grex inbox hook is installed. You can also copy the request into your Claude session.`;
    d.querySelector('.pb-see').hidden = false;
    d.querySelector('.pb-pre').textContent = pv.j.context_md;
    const copy = document.createElement('button'); copy.type='button'; copy.className='ab-btn'; copy.textContent='Copy request';
    copy.onclick=async()=>{
      try { await navigator.clipboard.writeText(pv.j.context_md); copy.textContent='Copied'; }
      catch { msg.textContent='Select and copy the request in the preview below.'; }
    };
    d.querySelector('.pb-btns').insertBefore(copy,send);
    send.disabled = false;
    send.focus();
    send.addEventListener('click', async () => {
      send.disabled = true;
      msg.textContent = 'Sending…';
      const r = await postTo('/__action', Object.assign({ preview_hash: pv.j.delivery_hash, source_fingerprint: pv.j.source_fingerprint }, body));
      if (r.status === 200 && r.j.ok) {
        pending[p.id] = true;
        d.close();
        api.toast(`${r.j.summary} — it reaches Claude with your next chat message`);
        renderControl();
        renderRow();
      } else { msg.textContent = `Not sent: ${r.j.error || 'HTTP ' + r.status}`; send.disabled = r.status !== 409; if (r.status === 409 && r.j.context_md) { d.querySelector('.pb-pre').textContent = r.j.context_md; pv.j = r.j; send.disabled = false; } }
    }, { once: false });
  }

  // ───────── build ─────────
  function build() {
    const ctl = document.createElement('div');
    ctl.className = 'pb-ctl';
    ctl.hidden = true;
    ctl.innerHTML = `<button type="button" class="pb-btn" aria-haspopup="true" aria-expanded="false" aria-controls="pb-menu"></button><div class="pb-menu" id="pb-menu" role="menu" aria-label="Problems" hidden></div>`;
    el.ctl = ctl;
    el.btn = ctl.querySelector('.pb-btn');
    el.menu = ctl.querySelector('.pb-menu');
    el.btn.addEventListener('click', () => setMenu(!menuOpen, true));
    el.btn.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setMenu(true, true); } });
    el.menu.addEventListener('click', onMenuClick);
    el.menu.addEventListener('keydown', onMenuKey);
    document.addEventListener('pointerdown', (e) => { if (menuOpen && !ctl.contains(e.target)) setMenu(false); }, true);
    el.row = document.getElementById('problem-row');
    el.sheet = document.getElementById('pv-sheet');
    el.row.addEventListener('click', onRowClick);
    el.row.addEventListener('change', event=>{if(event.target.matches('.pv-page-select'))showView(event.target.value);});
    el.sheet.addEventListener('click', onSheetClick);
    el.sheet.addEventListener('change', onResearchChecksChange);
    document.addEventListener('keydown', onDiagramKey, true);
    el.newDlg = dialog('pb-new', 'New problem');
    el.aboutDlg = dialog('pb-about', 'About this problem');
    el.invDlg = dialog('pb-inv', 'Investigate with Claude');
  }

  window.ItineraryProblems = {
    /* api: { state(), stateParam(), config(), reloadConfig(), reloadState(), toast(text), graphMode(), openElement(id) → bool,
              readFile(path), basket() → [ids], navChange() (what is shown changed), up() (one level up, the page's
              way), deeper() → bool (a level is open on top of the diagram) } */
    init(a) {
      if (api || !document.getElementById('problem-row')) return;
      api = a;
      build();
      load();
      renderRow();
    },
    // the header is redrawn from scratch; the control is one persistent node moved into its slot
    mount(slot) {
      if (!api || !slot) return;
      const had = el.ctl.contains(document.activeElement) ? document.activeElement : null;
      slot.replaceWith(el.ctl);
      renderControl();
      if (had && had.isConnected) had.focus({ preventScroll: true });
    },
    update() {
      if (!api) return;
      const st = api.state();
      if (st && active && (activeKind === 'stage' ? !stageDesignById(active) : !byId(active))) { active = null; activeKind = 'problem'; viewId = null; save(); }
      for (const p of list()) if (views(p).length) delete pending[p.id];
      renderControl();
      renderRow();
      renderSheet();
    },
    // "Investigate…" in the basket tray: a new problem that starts from the basket
    newFromBasket(from) { if (api) openNew({ from, elements: api.basket() }); },
    hasStageDesign(stageId) { return stageDesigns().some((x) => x.stage === stageId || x.id === stageId); },
    stageViewLabel(stageId) {
      const design = stageDesigns().find(x => x.stage === stageId || x.id === stageId);
      return design && views(design).length && views(design).every(v => v.notation === 'research.network') ? 'Research' : 'Software design';
    },
    openStage,
    openCollection(id, kind, selectedView) {
      if (kind==='stage') activateStage(stageDesignById(id),{view:selectedView});
      else if (byId(id)) activate(id,{view:selectedView});
    },
    get active() { return active; },
    // where the page is, for the trail: the collection and the view on the sheet (null = none active)
    where() {
      const p = current();
      if (!p) return null;
      const v = viewId ? views(p).find((x) => x.id === viewId) : null;
      return { kind: activeKind, automatic:!!p.automatic, label: kindLabel(p), title: p.title, view: v ? v.title || v.question || v.view_id || 'View' : null };
    },
    // going up: from the view to the collection's map (focus on its Map tab), from the collection to no collection
    closeView() { closeDiagram(); },
    hideView() { if (viewId) showView(null); },
    close() { if (active) activate(null); },
  };
})();
