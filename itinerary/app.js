/* Itinerary page — renders the pipeline from stages.json (the catalogue) and colours it with
 * state.json (derived from the project's real files + the agent events log by build-state.py).
 * No build step, no framework. Polls state.json every 3 s.
 *
 * Layout: the header across the top (the same in the list and the map), under it master (phases/steps) and detail
 * (one step, one piece, or a file reader). Wide (>= 1100 px): side by side, each scrolls on its own. Narrow: one at a
 * time, with Back.
 * Navigation: what is open above the overview (a problem or design and its view, the map's cell and lens, the detail
 * stack) is read as one list of levels — the trail under the phase bar — and every level entered is one browser
 * history entry, so Escape, the browser's Back and the trail all go up one level the same way. */
(() => {
  'use strict';

  const params = new URLSearchParams(location.search);
  const STATE_URL = params.get('state') || 'state.json';
  const POLL_MS = 3000;
  const PIPELINE_BASE = '../';           // pipeline docs (pipeline/*.md) live next to itinerary/
  const WIDE = window.matchMedia('(min-width: 1100px)');

  let CAT = null;          // stages.json
  let STATE = null;        // state.json (null = no live data)
  let M = null;            // derived view model
  let stateKey = null;
  let fetchedAt = Date.now();
  let lastOk = 0;
  let pollFailed = false;
  let noStateFile = false;
  let booted = false;
  let CONFIG = null;       // serve.py's local actions (token, platform); null = plain static server, no open/reveal

  // List | Graph: ?view=graph in the URL wins, then the remembered choice, then the list
  const VIEW_KEY = 'itinerary.view';
  let MODE = (() => {
    const q = params.get('view');
    if (q === 'graph' || q === 'list') return q;
    try { return localStorage.getItem(VIEW_KEY) === 'graph' ? 'graph' : 'list'; } catch (e) { return 'list'; }
  })();
  let GRAPH = null;        // the graph view (graph.js), created on first use
  let graphKey = null;     // what the graph was last drawn from
  const graphMode = () => MODE === 'graph' && !!window.ItineraryGraph;

  // navigation: stack of entries { sel: {type:'stage'|'piece', id}, file?: {path, base, title}, scroll }
  let stack = [];
  let autoSel = false;     // the top entry was picked automatically (wide screens), not by the person
  let listScroll = 0;
  let openerKey = null;
  let CELLS = [];          // the map's open cell: [] · [{ phase }] · [{ phase, stage }] · [{ phase }, { phase, stage }] (a step from its phase card)

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ───────── text cleaning ─────────
  // technical cross-references like "(D-01)", "(P-3)", "(A-02, A-04)" are noise for a person
  const deId = (s) => String(s ?? '').replace(/\s*\((?:\s*(?:[A-Z]{1,3}-\d+(?:\.\d+)?|S\d+[a-z]?)\s*(?:,|and|\/|;)?)+\)/g, '').replace(/[ \t]{2,}/g, ' ').trim();
  // inline markdown → safe HTML; unmatched markers are dropped instead of shown
  const md = (s) => esc(deId(s))
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+?)__/g, '<strong>$1</strong>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/(^|[\s(“"])[_*]([^_*\n]+?)[_*](?=$|[\s.,;:)!?”"])/g, '$1<em>$2</em>')
    .replace(/\*\*|__/g, '');
  const plain = (s) => deId(s).replace(/\*\*|__|`/g, '').replace(/(^|[\s(])[_*]([^_*\n]+?)[_*](?=$|[\s.,;:)!?])/g, '$1$2');
  const cap = (s) => { s = String(s ?? '').trim(); return s.charAt(0).toUpperCase() + s.slice(1); };
  const human = (slug) => cap(String(slug ?? '').replace(/[-_]+/g, ' ').replace(/\b(api|ui|db|sql|url|ux|ai)\b/gi, (m) => m.toUpperCase()));
  const stripParen = (s) => String(s ?? '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  const stripIdPrefix = (s) => String(s ?? '').replace(/^\s*(?:[A-Z]{1,3}-?\d+[a-z]?|[A-D])\s*[:\-–—]\s+/, '').trim();
  const afterColon = (s) => { const i = String(s).indexOf(': '); return i > 0 ? s.slice(i + 2) : s; };
  const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;
  const VERDICT = {
    pass: 'Passed', 'pass-with-notes': 'Passed with notes', block: 'Blocked', blocked: 'Blocked', fail: 'Failed', partial: 'Partly passed',
    connects: 'Everything connects', 'needs-adjustment': 'Needs adjustment', incompatible: 'Does not fit', inconclusive: 'Inconclusive',
    'resolved-ok': 'Worked', 'resolved-fails': 'Did not work', 'needs-research': 'Needs more research', 'no-amendment': 'No change needed',
    'fyi-only': 'For information',
  };
  const humanValue = (v) => {
    const t = String(v ?? '').trim();
    if (VERDICT[t.toLowerCase()]) return VERDICT[t.toLowerCase()];
    if (/^[a-z]+(?:-[a-z]+)+$/.test(t)) return human(t);
    return cap(t);
  };

  // ───────── time helpers ─────────
  const valid = (iso) => iso && !isNaN(Date.parse(iso));
  const fmtDay = (iso) => valid(iso) ? new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : '';
  const fmtDateTime = (iso) => valid(iso) ? new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const fmtShortDay = (iso) => valid(iso) ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
  const fmtClock = (iso) => valid(iso) ? new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '';
  const fmtDur = (ms) => {
    if (ms == null || isNaN(ms) || ms < 0) return '';
    const m = Math.round(ms / 60000);
    if (m < 1) return 'under a minute';
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    if (h < 48) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
    return `${Math.round(h / 24)} days`;
  };
  const nowMs = () => (STATE && STATE.now ? Date.parse(STATE.now) : Date.now()) + (Date.now() - fetchedAt);
  const since = (iso) => fmtDur(Math.max(0, nowMs() - Date.parse(iso)));
  const ago = (iso) => { const ms = nowMs() - Date.parse(iso); return ms < 60000 ? 'just now' : fmtDur(ms) + ' ago'; };
  const sameDay = (a, b) => fmtDay(a) === fmtDay(b);

  // ───────── icons (one consistent 24-grid stroke set) ─────────
  const svg = (body, cls = 'ic') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
  const ICON = {
    lens: svg('<rect x="9" y="8" width="6" height="8" rx="1"/><path d="M3 7h3.5v5H9M21 17h-3.5v-5H15"/>'),
    back: svg('<path d="M15 18l-6-6 6-6"/>'),
    chevron: svg('<path d="M6 9l6 6 6-6"/>', 'ic chev'),
    next: svg('<path d="M9 6l6 6-6 6"/>'),
    up: svg('<path d="M12 19V5"/><path d="M6 11l6-6 6 6"/>'),
    doc: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/>'),
    data: svg('<path d="M8 4c-2 0-2 2-2 4s-1 4-2 4c1 0 2 2 2 4s0 4 2 4"/><path d="M16 4c2 0 2 2 2 4s1 4 2 4c-1 0-2 2-2 4s0 4-2 4"/>'),
    list: svg('<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>'),
    copy: svg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>'),
    external: svg('<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>'),
    chat: svg('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>'),
    user: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
    info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5h.01"/>'),
    folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
    launch: svg('<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>'),
    read: svg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  };
  // status nodes: one 24-unit grid, a different geometry per status (colour is never the only signal).
  // done = small solid dot with a tiny check (recedes) · current = larger ring with a halo (the one thing that pops)
  // waiting = rounded diamond with a halo · next = hollow ring · later = small hollow dot · skipped = dashed dot
  // --node-bg is the surface behind the node, so a rail line passing behind it is hidden.
  const HALO = '<circle cx="12" cy="12" r="12" fill="var(--node-bg)"/><circle class="halo" cx="12" cy="12" r="12" fill="currentColor" fill-opacity=".17"/>';
  const MARK = {
    done: '<circle cx="12" cy="12" r="7.5" fill="currentColor"/><path d="M8.9 12.3l2.1 2.1 4.1-4.5" stroke="var(--on-solid)" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
    current: HALO + '<circle cx="12" cy="12" r="7.6" fill="var(--node-bg)" stroke="currentColor" stroke-width="2.6"/><circle cx="12" cy="12" r="3.2" fill="currentColor"/>',
    blocked: HALO + '<rect x="6.6" y="6.6" width="10.8" height="10.8" rx="2.4" transform="rotate(45 12 12)" fill="currentColor"/>',
    next: '<circle cx="12" cy="12" r="6.4" fill="var(--node-bg)" stroke="currentColor" stroke-width="2"/>',
    later: '<circle cx="12" cy="12" r="4.4" fill="var(--node-bg)" stroke="currentColor" stroke-width="1.7"/>',
    skipped: '<circle cx="12" cy="12" r="4.4" fill="var(--node-bg)" stroke="currentColor" stroke-width="1.7" stroke-dasharray="2.3 2.3"/>',
    missing: '<circle cx="12" cy="12" r="7" fill="var(--node-bg)" stroke="currentColor" stroke-width="2"/><path d="M12 8.7v3.6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="15.3" r="1.1" fill="currentColor"/>',
  };
  const STATUS = {
    done: 'Done', current: 'In progress', blocked: 'Waiting for you', next: 'Up next', later: 'Later',
    skipped: 'Skipped', notneeded: 'Not needed', missing: 'Looks skipped',
  };
  const markKey = (st) => (st === 'notneeded' ? 'skipped' : st);
  const mark = (st, cls = '') => `<span class="mark mark-${esc(markKey(st))} ${cls}" aria-hidden="true"><svg viewBox="0 0 24 24">${MARK[markKey(st)] || MARK.later}</svg></span>`;
  const chip = (st) => `<span class="chip chip-${esc(markKey(st))}">${mark(st, 'mark-sm')}${esc(STATUS[st] || st)}</span>`;
  const normStatus = (s) => (s === 'pending' ? 'later' : s || 'later');

  // ───────── catalogue / state helpers ─────────
  const stageById = (id) => CAT.stages.find((s) => s.id === id);
  const phaseById = (id) => CAT.phases.find((p) => p.id === id);
  const agentTitle = (slug) => (CAT.agents[slug] && CAT.agents[slug].title) || human(slug);
  const stState = (id) => (STATE && STATE.stages && STATE.stages[id]) || { status: 'pending', files: [], checklist: [], decisions: [], facts: [], runs: [], warnings: [] };
  const allRuns = () => (STATE && STATE.runs) || [];
  const slices = () => (STATE && STATE.slices) || [];
  const loopIds = () => CAT.stages.filter((s) => s.per_slice).map((s) => s.id);
  const pieceIndex = (id) => slices().findIndex((x) => x.id === id);
  const pieceName = (id) => { const i = pieceIndex(id); return i < 0 ? 'a piece' : `piece ${i + 1}`; };
  const pieceTitle = (x) => x.title ? plain(x.title) : `Piece ${pieceIndex(x.id) + 1}`;
  const fileHref = (path, base) => (base === 'pipeline' ? PIPELINE_BASE : (STATE ? STATE.root : '../')) + path.split('/').map(encodeURIComponent).join('/');
  const gateTitle = (g) => cap(String(g.title || '').replace(/^Gate\s+[A-Z]\s*[-–—:]\s*/i, ''));
  const shortTitle = (s) => s.short || s.title.split(/\s+/)[0];
  // the phase a selection belongs to (a piece belongs to the phase whose steps repeat per piece)
  const phaseOfSel = (sel) => {
    if (!sel) return null;
    if (sel.type === 'phase') return sel.id;
    if (sel.type === 'piece') return (CAT.stages.find((s) => s.per_slice) || {}).phase || null;
    return (stageById(sel.id) || {}).phase || null;
  };
  // Claude is waiting for the person (an open gate / unanswered question)
  const waitingNow = () => !!(STATE && STATE.current && (STATE.current.waiting_for || stState(STATE.current.stage).status === 'blocked'));

  // ───────── plain mode: a project not run through Jacquard (state.json `mode`) ─────────
  // No pipeline to show: the header has no phase bar, the list shows the project's regions (top-level folders) and
  // a region's page its files with their imports and calls (state.json `structure`, MODEL.md).
  const plainMode = () => !!(STATE && STATE.mode === 'plain');
  const softwareMode = () => plainMode() || (GRAPH ? GRAPH.mapKind === 'code' : params.get('map') === 'code');
  let SX = null;           // structure index, rebuilt when the state changes
  function structIndex() {
    if (SX && SX.state === STATE) return SX;
    const s = (STATE && STATE.structure) || {};
    const els = Array.isArray(s.elements) ? s.elements : [];
    const rels = Array.isArray(s.relations) ? s.relations : [];
    const byId = new Map(els.map((e) => [e.id, e]));
    const keyOf = (id) => String(id).slice(String(id).indexOf(':') + 1);
    const regions = els.filter((e) => e.kind === 'region').map((e) => ({ key: keyOf(e.id), el: e, files: [] }))
      .sort((a, b) => (a.key === '.') - (b.key === '.') || a.key.localeCompare(b.key));
    const region = new Map(regions.map((r) => [r.key, r]));
    els.forEach((e) => { if (e.kind === 'file' && e.parent && region.has(keyOf(e.parent))) region.get(keyOf(e.parent)).files.push(e); });
    regions.forEach((r) => r.files.sort((a, b) => a.path.localeCompare(b.path)));
    const out = new Map(), inn = new Map();
    rels.forEach((r) => {
      if (r.type !== 'imports' && r.type !== 'calls' && r.type !== 'references') return;
      if (!out.has(r.from)) out.set(r.from, []); out.get(r.from).push(r);
      if (!inn.has(r.to)) inn.set(r.to, []); inn.get(r.to).push(r);
    });
    SX = { state: STATE, s, byId, regions, region, out, inn, keyOf };
    return SX;
  }
  const regionKeyOfFile = (f) => (f && f.parent ? structIndex().keyOf(f.parent) : null);

  // ───────── view model ─────────
  function buildModel() {
    const cur = STATE ? STATE.current : null;
    const sl = slices();
    const curSlice = cur && cur.slice ? sl.find((x) => x.id === cur.slice) : null;
    const loop = loopIds();
    const curStage = cur ? cur.stage : null;
    const curPhaseIdx = curStage && stageById(curStage) ? CAT.phases.findIndex((p) => p.id === stageById(curStage).phase) : -1;

    const waiting = waitingNow();
    const loopStepStatus = (x, i, sid) => {
      if (sid === 'drift' && i === 0) return 'notneeded';
      if (x.done) return 'done';
      if (curSlice && x.id === curSlice.id) {
        if (sid === curStage && waiting) return 'blocked';
        const s = normStatus(stState(sid).status);
        return s === 'skipped' ? 'notneeded' : s;
      }
      if (sid === 'drift') return Object.values(x.steps || {}).some(Boolean) ? 'done' : 'later';
      return x.steps && x.steps[sid] ? 'done' : 'later';
    };
    const pieceStatus = (x, i) => {
      if (x.done) return 'done';
      if (curSlice && x.id === curSlice.id) return waiting ? 'blocked' : 'current';
      if (curPhaseIdx > CAT.phases.findIndex((p) => p.id === 'build')) return 'missing';
      return 'later';
    };

    const phases = CAT.phases.map((ph, pi) => {
      const stages = CAT.stages.filter((s) => s.phase === ph.id);
      const isLoop = stages.some((s) => s.per_slice);
      let items;
      if (isLoop && sl.length) {
        items = sl.map((x, i) => ({
          kind: 'piece', id: x.id, piece: x, index: i, status: pieceStatus(x, i),
          children: curSlice && x.id === curSlice.id
            ? stages.map((s) => ({ kind: 'stage', id: s.id, stage: s, status: loopStepStatus(x, i, s.id) })) : [],
        }));
      } else {
        items = stages.map((s) => ({ kind: 'stage', id: s.id, stage: s, status: !STATE ? 'later' : (s.id === curStage && waiting) ? 'blocked' : normStatus(stState(s.id).status), children: [] }));
      }
      let status = 'later';
      if (STATE) {
        if (pi < curPhaseIdx) status = items.some((it) => it.status === 'missing') ? 'missing' : 'done';
        else if (pi === curPhaseIdx) status = waiting ? 'blocked' : 'current';
        if (ph.id === CAT.phases[CAT.phases.length - 1].id && pi === curPhaseIdx && curStage === 'iterate' && items.slice(0, -1).every((it) => it.status === 'done')) status = 'current';
      }
      return { ph, index: pi, stages, isLoop, items, status, view: status };
    });
    // the overview's "Up next" phase: the first one after the active phase (view only; status stays 'later')
    if (curPhaseIdx >= 0 && phases[curPhaseIdx + 1] && phases[curPhaseIdx + 1].status === 'later') phases[curPhaseIdx + 1].view = 'next';

    // "Up next": the first not-started item after the active one
    const flat = [];
    phases.forEach((p) => p.items.forEach((it) => { flat.push(it); it.children.forEach((c) => flat.push(c)); }));
    let activeIdx = -1;
    flat.forEach((it, i) => { if (it.status === 'current' || it.status === 'blocked') activeIdx = i; });
    if (activeIdx >= 0) {
      const n = flat.findIndex((it, i) => i > activeIdx && it.status === 'later');
      if (n >= 0) flat[n].status = 'next';
    }
    return { phases, flat, curSlice, curStage };
  }

  // status of a stage as the list shows it
  function stageStatus(id) {
    const hit = M && M.flat.find((it) => it.kind === 'stage' && it.id === id);
    if (hit) return hit.status;
    const s = normStatus(stState(id).status);
    return s === 'current' || s === 'blocked' ? s : s;
  }
  function pieceStatusOf(id) {
    const hit = M && M.flat.find((it) => it.kind === 'piece' && it.id === id);
    return hit ? hit.status : 'later';
  }

  // ───────── boot / polling ─────────
  async function boot() {
    window.ItineraryLoading?.set(true,'Loading the local source index and diagrams…',$('project-boot-loading'));
    if (window.ItineraryProjects) window.ItineraryProjects.init({state:()=>STATE, stateParam:()=>STATE_URL, config:()=>CONFIG,
      software:softwareMode, graphMode, refreshHeader:renderHeader, readFile:(path,line)=>readAt(path,{line}),
      switchView(kind) {
        if (!STATE || (kind==='workflow' && plainMode())) return;
        window.ItineraryProblems?.close();
        stack=[]; CELLS=[]; autoSel=false;
        if (!graphMode()) setMode('graph');
        if (!GRAPH) renderGraph();
        GRAPH?.closeLens({silent:true}); GRAPH?.closeCell({instant:true,focus:false}); GRAPH?.closeRegion({instant:true,focus:false});
        GRAPH?.setMap(kind==='software'?'code':'pipeline',{instant:true});
        renderAll(); navSoon();
      }});
    try {
      const r = await fetch('stages.json', { cache: 'no-store' });
      CAT = await r.json();
    } catch (e) {
      showBanner(location.protocol === 'file:'
        ? 'This page has to be opened through its small local server. In the project folder run <code>python itinerary/serve.py</code> and open <code>http://localhost:8765/itinerary/</code> (or ask Claude in the chat to open Grex).'
        : 'Could not load <code>stages.json</code>.');
      $('project-sub').textContent = 'Progress page unavailable';
      window.ItineraryLoading?.set(false,'',$('project-boot-loading'));
      return;
    }
    // the page manages scroll positions itself (list position, each detail level)
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    // the markdown helpers load asynchronously: an open document is re-rendered once they arrive
    document.querySelectorAll('script[src^="https://"]').forEach((s) => s.addEventListener('load', () => {
      const t = top();
      if (t && t.file && window.marked && window.DOMPurify) renderDetail({ scroll: null });
    }));
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    document.addEventListener('focusin', (e) => rove(e.target.closest && e.target.closest('[data-seg]')));
    window.addEventListener('popstate', onPop);
    WIDE.addEventListener('change', () => { ensureSelection(); renderAll(); });
    // the map measures its labels: once the self-hosted face has loaded, it is drawn again with the real widths
    if (document.fonts && document.fonts.load) document.fonts.load('500 12px "Geist"').then(() => { graphKey = null; renderGraph(); }, () => {});
    // Ask & Brief (actions-ui.js): the context basket, its tray and the composer
    if (window.ItineraryActions) window.ItineraryActions.init({ state: () => STATE, stateParam: () => STATE_URL, config: () => CONFIG, reloadConfig: loadConfig, toast, copy });
    // Problems & their views (problems-ui.js): one header control; a view row only while a problem is active
    if (window.ItineraryProblems) window.ItineraryProblems.init({ state: () => STATE, stateParam: () => STATE_URL, config: () => CONFIG, reloadConfig: loadConfig, reloadState: poll, toast, graphMode, openElement, readFile: readAt, basket: () => (window.ItineraryActions ? window.ItineraryActions.ids : []),
      // a view on the sheet covers the map: whatever was open on the map closes under it
      navChange: () => { if (problemView() && graphMode() && GRAPH) { GRAPH.closeLens({ silent: true }); GRAPH.closeCell({ instant: true, focus: false }); if (!window.ItineraryProblems.where()?.automatic) GRAPH.closeRegion({ instant: true, focus: false }); } if (booted) renderHeader(); navSoon(); },
      up: () => up(), deeper: () => stack.length > 0 && !autoSel });
    // the change loop (changes-ui.js): the brief, the scope on the code map, live progress
    if (window.ItineraryChanges) window.ItineraryChanges.init({ state: () => STATE, stateParam: () => STATE_URL, config: () => CONFIG, reloadConfig: loadConfig, reloadState: poll, toast, graphMode,
      graph: () => (graphMode() ? GRAPH : null), showCodeMap, leaveCodeMap: () => { if (GRAPH && graphMode() && !plainMode() && GRAPH.mapKind === 'code') GRAPH.setMap('pipeline'); },
      navChange: () => navSoon(), changed: () => { if (window.ItineraryActions && window.ItineraryActions.renderTray) window.ItineraryActions.renderTray(); },
      readFile: readAt, basket: () => (window.ItineraryActions ? window.ItineraryActions.ids : []) });
    await Promise.all([poll(), loadConfig()]);
    window.ItineraryLoading?.set(false,'',$('project-boot-loading'));
    // the testing-feedback panel (feedback-ui.js): only when the page server runs with --testing, else nothing at all
    if (window.ItineraryFeedback) window.ItineraryFeedback.init({state: () => STATE, stateParam: () => STATE_URL,
      config: () => CONFIG, reloadConfig: loadConfig, selection: () => window.ItineraryActions ? [...window.ItineraryActions.ids] : [],
      navigation: () => JSON.parse(JSON.stringify(stack))});
    const qs = params.get('stage'), qp = params.get('piece'), qph = params.get('phase'), ql = params.get('lens'), qr = params.get('region');
    if (qr && softwareMode() && structIndex().region.has(qr) && !graphMode()) { stack = [{ sel: { type: 'region', id: qr } }]; autoSel = false; }
    else if (qr && graphMode() && (plainMode() || params.get('map') === 'code') && structIndex().region.has(qr)) pendingMapOpen = { type: 'region', id: qr };
    else if (ql && /^[\w./ -]+$/.test(ql) && !ql.split('/').includes('..')) {
      // ?lens=<project path>: the Document lens on that file (on the map, or in the list view's pane)
      if (graphMode()) pendingMapOpen = { type: 'lens', id: ql };
      else { stack = [{ lens: { path: ql } }]; autoSel = false; }
    } else if ((qs || qph) && !qp && graphMode()) pendingMapOpen = qs ? { type: 'stage', id: qs } : { type: 'phase', id: qph };
    else if (qs || qp || qph) {
      stack = [{ sel: qs ? { type: 'stage', id: qs } : qp ? { type: 'piece', id: qp } : { type: 'phase', id: qph } }];
      autoSel = false;
    }
    ensureSelection();
    renderAll({ restore: true });
    window.scrollTo(0, 0);
    booted = true;
    if (window.ItineraryProblems) window.ItineraryProblems.update();
    if (window.ItineraryChanges) window.ItineraryChanges.update();
    navInit();
    window.addEventListener('resize', fitTrails);
    setInterval(()=>{if(!document.hidden)poll();}, POLL_MS);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)poll();});
    setInterval(tick, 10000);
  }

  // serve.py hands the page a per-process token for "Show in folder" / "Open"; other servers do not
  async function loadConfig() {
    try {
      const r = await fetch('/__config', { cache: 'no-store' });
      const c = r.ok ? await r.json() : null;
      CONFIG = c && c.token ? c : null;
    } catch (e) { CONFIG = null; }
  }
  const platform = () => (CONFIG && CONFIG.platform) || (STATE && STATE.platform) || 'windows';
  const revealLabel = () => (platform() === 'mac' ? 'Show in Finder' : 'Show in folder');

  async function localAction(action, path, btn, okMsg) {
    if (!CONFIG) return;
    const body = { action, path, state: STATE_URL };
    if (params.get('editor') === 'code') body.editor = 'code';     // opt-in: open in VS Code instead of the default app
    let msg;
    try {
      const r = await fetch('/__open', {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Itinerary-Token': CONFIG.token },
        body: JSON.stringify(body),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) msg = okMsg ? okMsg : j.kind === 'folder' ? 'Opened the folder in your file manager' : action === 'reveal' ? `Opened ${platform() === 'mac' ? 'Finder' : 'the folder'} on your computer` : 'Opened on your computer';
      else {
        msg = `Could not ${action === 'reveal' ? 'show it' : 'open it'}: ${j.error || 'HTTP ' + r.status}`;
        if (r.status === 403 && /token/.test(j.error || '')) loadConfig();     // the server restarted: fetch a new token
      }
    } catch (e) { msg = 'Could not reach the page server (is serve.py still running?)'; }
    toast(msg);
    if (btn) btn.focus({ preventScroll: true });
  }
  let toastTimer = null;
  function toast(text, { duration = 4000 } = {}) {
    const t = $('toast');
    if (!t) return;
    t.inert = false;
    t.textContent = text;
    t.classList.add('is-on');
    clearTimeout(toastTimer);
    const expire = () => {
      if (t.contains(document.activeElement) || t.matches(':hover')) {
        toastTimer = setTimeout(expire, 1000);
        return;
      }
      t.classList.remove('is-on');
      t.inert = true;
    };
    toastTimer = setTimeout(expire, duration);
  }

  let pollPending = null;
  function poll() {
    // A slow scan must not queue another request every three seconds.
    if (!pollPending) pollPending = pollState().finally(()=>{pollPending=null;});
    return pollPending;
  }
  async function pollState() {
    let text = null, status = 0;
    try {
      const r = await fetch(STATE_URL + (STATE_URL.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' });
      status = r.status;
      if (r.ok) text = await r.text();
    } catch (e) { /* server stopped */ }
    if (text === null) {
      pollFailed = status === 0;
      noStateFile = status === 404;
      setLive();
      if (noStateFile && STATE === null && booted) renderAll();
      return;
    }
    pollFailed = false; noStateFile = false; lastOk = Date.now();
    let next;
    try { next = JSON.parse(text); } catch (e) { setLive(); return; }   // half-written file: keep the old one
    fetchedAt = Date.now();
    const key = JSON.stringify(Object.assign({}, next, { generated_at: 0, now: 0 }));
    STATE = next;
    if (key !== stateKey) { stateKey = key; if (booted) renderAll(); if (window.ItineraryActions) window.ItineraryActions.update(); if (window.ItineraryProblems && booted) window.ItineraryProblems.update(); if (window.ItineraryChanges && booted) window.ItineraryChanges.update(); }
    setLive();
    tick();
  }

  function setLive() {
    const el = $('live');
    if (!STATE && noStateFile) { el.className = 'live stale'; el.textContent = 'No live data yet'; }
    else if (pollFailed) { el.className = 'live stale'; el.textContent = lastOk ? 'Not live · showing the last known state' : 'Not live'; el.title = 'The page server stopped.'; }
    else if (STATE) {
      el.className = 'live ok';
      el.textContent = STATE.clock_frozen ? `Demo · frozen at ${fmtDateTime(STATE.now)}` : `Live · updated ${fmtClock(STATE.generated_at)}`;
      el.title = STATE.clock_frozen ? 'A made-up example project, frozen in time' : 'Updates by itself every few seconds';
    }
    if (noStateFile && !STATE) showBanner('No live data yet. In the project folder run <code>python itinerary/build-state.py</code> (or start the page with <code>python itinerary/serve.py</code>, which keeps it current). Until then every step is shown as “Later”.');
    else hideBanner();
  }

  function tick() {
    document.querySelectorAll('[data-since]').forEach((el) => { el.textContent = since(el.dataset.since); });
    document.querySelectorAll('[data-ago]').forEach((el) => { el.textContent = ago(el.dataset.ago); });
  }
  function showBanner(html) { const b = $('banner'); b.innerHTML = html; b.hidden = false; }
  function hideBanner() { $('banner').hidden = true; }

  // ───────── navigation ─────────
  const top = () => stack[stack.length - 1] || null;
  const isWide = () => WIDE.matches;
  const scroller = () => (isWide() || graphMode() ? $('detail') : document.scrollingElement);
  const viewName = () => {
    if (graphMode()) return stack.length ? 'gdetail' : 'graph';
    if (isWide()) return 'split';
    if (!stack.length || (autoSel && stack.length === 1)) return 'list';
    return 'detail';
  };

  // narrow: the list or one detail level at a time; wide: both side by side
  function setView() {
    const app = $('app');
    const was = app.dataset.view;
    app.dataset.mode = graphMode() ? 'graph' : 'list';
    app.dataset.view = viewName();
    // plain mode: the code map (graph.js buildStructure); the placeholder only says why when there is no structure
    const noMap = softwareMode() && !structIndex().regions.length;
    $('graph').hidden = !graphMode() || noMap;
    if ($('plain-map')) $('plain-map').hidden = !(graphMode() && noMap);
    $('steps').hidden = graphMode();
    $('steps').setAttribute('aria-label', softwareMode() ? 'Regions' : 'Phases');
    $('master-foot').hidden = graphMode();
    // the graph keeps its zoom / pan under the panel; tell it how much of it the panel covers
    if (GRAPH && graphMode() && was !== app.dataset.view) {
      if (app.dataset.view === 'gdetail') {
        const w = $('detail').getBoundingClientRect().width;
        const t = viewedSel();
        GRAPH.panel(true, w >= window.innerWidth - 24 ? 0 : w, t && t.type === 'stage' ? 's:' + t.id : null);
      } else if (was === 'gdetail') GRAPH.panel(false);
    }
  }

  function setMode(m) {
    if (m === MODE || (m === 'graph' && !window.ItineraryGraph)) return;
    const selectedRegion = softwareMode() ? (MODE==='graph' ? GRAPH?.region : viewedSel()?.type==='region' ? viewedSel().id : null) : null;
    if(selectedRegion) navReady=false; // changing representation must not step back over the folder's history entry
    // the map's cell and lens close with it (they are levels of the map)
    if (GRAPH && MODE === 'graph') { GRAPH.closeLens({ silent: true }); GRAPH.closeCell({ instant: true, focus: false }); GRAPH.closeRegion({ instant: true, focus: false }); }
    MODE = m;
    FX = null; CELLS = [];
    try { localStorage.setItem(VIEW_KEY, m); } catch (e) { /* not remembered: fine */ }
    // leaving or entering the graph closes whatever detail was open (the list picks its own on wide screens)
    stack = []; autoSel = false;
    if(selectedRegion) {
      if(m==='graph') pendingMapOpen={type:'region',id:selectedRegion};
      else stack=[{sel:{type:'region',id:selectedRegion}}];
    }
    const p = new URLSearchParams(location.search);
    if (m === 'graph') p.set('view', 'graph'); else p.delete('view');
    const q = p.toString().replace(/%2F/gi, '/');
    history.replaceState(history.state, '', location.pathname + (q ? '?' + q : ''));
    ensureSelection();
    syncUrl();
    renderAll({ restore: true });
    if(selectedRegion) navInit();
    const b = document.querySelector(`[data-viewmode="${m}"]`);
    if (b) b.focus({ preventScroll: true });
  }

  // ───────── graph view (graph.js draws; this hands it the data and the actions) ─────────
  let pendingMapOpen = null;   // a ?phase= / ?stage= link into the graph: opened on the map once it is drawn
  function renderGraph() {
    if (!graphMode() || !M) return;      // not before the view model exists (statuses would be wrong, and cached)
    if (softwareMode() && !structIndex().regions.length) { renderPlainMap(); return; }
    if (!GRAPH) GRAPH = window.ItineraryGraph.create($('graph'), graphApi);
    // (redrawn at most every 10 min while nothing changes, so a long wait trembles harder as it goes on)
    const key = stateKey + '|' + (CAT ? CAT.version : '') + '|' + Math.floor(Date.now() / 600000);
    if (key !== graphKey) { graphKey = key; GRAPH.render(); }
    else GRAPH.refreshLens();
    // (what a link opens is where the page starts: no history entry of its own, as in the list)
    if (pendingMapOpen) { const o = pendingMapOpen; pendingMapOpen = null; requestAnimationFrame(() => { navBoot = true; if (o.type === 'phase') GRAPH.openPhase(o.id); else if (o.type === 'region') GRAPH.openRegion(o.id); else if (o.type === 'lens') GRAPH.openLens(o.id, { kind: 'map' }); else GRAPH.openStep(o.id); }); }
    const t = viewedSel();
    GRAPH.select(viewName() === 'gdetail' && t && t.type === 'stage' ? t.id : null);
  }
  // plain mode's map area when the structure is empty: says why instead of drawing an empty map
  function renderPlainMap() {
    const el = $('plain-map');
    if (!el) return;
    const S = (STATE && STATE.structure) || {};
    const html = `<div class="plain-empty"><p class="plain-empty-h">nothing to map yet</p>
      <p>${esc(S.error ? `Could not read the structure of ${projectName()} (${S.error}).` : `No project files were found in ${projectName()}.`)}</p>
      <button type="button" class="act" data-viewmode="list">${ICON.list}<span class="act-label">Show the list</span></button></div>`;
    if (el._html !== html) { el._html = html; el.innerHTML = html; }
  }
  const graphFiles = () => {
    const files = new Map();
    Object.values((STATE && STATE.stages) || {}).forEach((e) => (e.files || []).forEach((f) => files.set(f.path, f)));
    ((STATE && STATE.other_files) || []).forEach((f) => files.set(f.path, f));
    return files;
  };
  const artAbs = (n) => {
    const f = n.kind === 'file' ? fileInfo(n.path) : {};
    return (f.abs || absPath({ path: n.path })).replace(/[\\/]$/, '');
  };
  const nodeName = (n) => n.kind === 'folder' ? n.path.replace(/\/$/, '').split('/').pop() + '/' : n.path.split('/').pop();
  const artWhat = (n) => (n.piece ? n.labels[0] : stripParen((n.labels || [])[0] || '')) + (n.labels && n.labels.length > 1 && !n.piece ? ` (+${n.labels.length - 1} more)` : '');
  /* The map's motion vocabulary needs to know what deserves attention (only real problems tremble):
   *   wait  — Claude waits for you: 0.18 under 30 min, rising to 0.55 at 3 h and 1 after a day (from waiting_since)
   *   block — the review of the piece being built blocked (a reviewer's verdict "block")
   *   stuck — a helper still running after max(3 × its kind's median run, 15 min), or 45 min with no history
   *   skip  — a step that looks skipped (a later step has results, this one none)
   * One per step (the most urgent); `score` orders them (the map lets only the top two tremble). */
  function stageAlerts() {
    const out = {};
    if (!STATE || !M || !CAT) return out;
    const now = nowMs();
    const put = (sid, a) => { if (!out[sid] || out[sid].score < a.score) out[sid] = a; };
    const c = STATE.current;
    if (c && c.stage && waitingNow()) {
      const since = Date.parse(c.waiting_since || '');
      const ms = isNaN(since) ? 0 : Math.max(0, now - since);
      const h = ms / 3600000;
      const level = h < 0.5 ? 0.18 : h < 3 ? 0.18 + 0.37 * (h - 0.5) / 2.5 : h < 24 ? 0.55 + 0.45 * (h - 3) / 21 : 1;
      put(c.stage, { kind: 'wait', level, score: 2 + level, text: ms >= 60000 ? `Waiting for you for ${fmtDur(ms)}` : 'Waiting for you' });
    }
    const runs = allRuns();
    const cur = M.curSlice;
    const blocked = (v) => /^block/i.test(String(v || ''));
    if (cur && !cur.done && (Object.values(cur.verdicts || {}).some(blocked) || runs.some((r) => r.stage === 'review' && r.slice === cur.id && blocked(r.outcome)))) {
      put('review', { kind: 'block', level: 0.7, score: 3, text: `Review blocked (${pieceName(cur.id)})` });
    }
    runs.filter((r) => r.status === 'running' && r.start).forEach((r) => {
      const el = now - Date.parse(r.start);
      const durs = runs.filter((x) => x.agent === r.agent && x.status === 'done' && x.start && x.end).map((x) => Date.parse(x.end) - Date.parse(x.start)).sort((a, b) => a - b);
      const med = durs.length ? durs[Math.floor((durs.length - 1) / 2)] : null;
      const limit = med ? Math.max(3 * med, 15 * 60000) : 45 * 60000;
      if (el > limit && r.stage) put(r.stage, { kind: 'stuck', level: Math.min(1, 0.45 + 0.35 * (el / limit - 1)), score: 2.5,
        text: `${agentTitle(r.agent)} running unusually long (${fmtDur(el)}${med ? `; usually ${fmtDur(med)}` : ''})` });
    });
    CAT.stages.forEach((s) => { if (stageStatus(s.id) === 'missing') put(s.id, { kind: 'skip', level: 0.4, score: 1, text: 'Looks skipped: a later step has results, this one has none' }); });
    return out;
  }
  const graphStatus = (n) => {
    const s = STATUS[n.status] || n.status;
    if (n.frac != null && n.frac > 0 && n.frac < 1 && slices().length) {
      const k = Math.round(n.frac * (n.sid === 'drift' ? Math.max(1, slices().length - 1) : slices().length));
      return `${s} · ${k} of ${n.sid === 'drift' ? slices().length - 1 : slices().length} pieces`;
    }
    return s;
  };
  // a file / folder that does not exist yet: where it will come from (or, under a finished step, that it never came)
  const planText = (n) => {
    const t = (stageById(n.owner) || {}).title || n.owner;
    return ['done', 'skipped', 'notneeded', 'missing'].includes(stageStatus(n.owner))
      ? `Not there — “${t}” is finished without it` : `Not made yet — will be created at “${t}”`;
  };
  const GATE_STATE = { waiting: 'waiting for your answer', done: 'answered', skipped: 'not needed', open: 'coming up', future: 'later' };
  /* The Document lens (lens.js) — data and actions it needs from the page; graph.js adds Back and the veil when it
   * lays the lens over the map, the list view's detail pane adds Back through the navigation stack. */
  const lensApi = {
    state: () => STATE,
    fileInfo: (path) => { const f = fileInfo(path); return { title: f.title ? plain(f.title) : null, abs: f.abs || absPath({ path }) }; },
    local: () => !!CONFIG,
    revealLabel: () => revealLabel(),
    act: (a, abs, btn) => {
      if (a === 'copy') copy(abs).then((ok) => toast(ok ? `Copied: ${abs}` : 'Could not copy the path'));
      else localAction(a, abs, btn);
    },
    read: (path, at) => {
      if (graphMode() && GRAPH) GRAPH.closeLens({ silent: true });
      openReader(path, at);
    },
  };
  function openReader(path, at) {
    const f = fileInfo(path);
    const entry = { file: { path, base: 'root', title: f.title ? plain(f.title) : path.split('/').pop() } };
    if (at && (at.line || at.snippet)) Object.assign(entry.file, { line: Number(at.line) || null, snippet: at.snippet || '' });
    if (graphMode() && !stack.length) { stack = [entry]; afterNav(true); return; }
    push(entry);
  }
  // evidence links (problem views, the change scope): a file at a line ({ line, snippet }), the lens on the map closed first
  function readAt(path, at) {
    if (!booted || !M || !path) return;
    if (graphMode() && GRAPH) GRAPH.closeLens({ silent: true });
    openReader(path, at);
  }
  // the change loop's scope lives on the code map: the map view, the code map (a Jacquard project's second map)
  function showCodeMap() {
    if (!window.ItineraryGraph || !booted || !M) return null;
    if (plainMode() && !structIndex().regions.length) return null;
    if (!graphMode()) setMode('graph');
    if (!GRAPH) renderGraph();
    if (!GRAPH) return null;
    if (problemView() && window.ItineraryProblems && window.ItineraryProblems.hideView) window.ItineraryProblems.hideView();
    let switched = false;
    if (GRAPH.mapKind !== 'code') { GRAPH.setMap('code', { instant: true }); switched = true; }
    return { graph: GRAPH, switched };
  }
  // the reader's "Connections": the lens on the map (graph view; Back returns to the reader) or in the pane (list, and
  // over a problem's view, which would cover the map)
  function openLensFor(path) {
    if (graphMode() && GRAPH && !problemView()) {
      const cur = top();
      const label = cur && cur.file ? cur.file.title : null;
      stack = [];
      afterNav(false);
      GRAPH.openLens(path, { kind: 'reader', label, back: () => openReader(path) });
      return;
    }
    push({ lens: { path } });
  }
  // a model element (problem views' `model_ref`) → its cell (phase / step / piece) or its lens (file, decision, criterion)
  function openElement(id) {
    if (!booted || !M) return false;
    const els = STATE && STATE.model && Array.isArray(STATE.model.elements) ? STATE.model.elements : [];
    const e = els.find((x) => x.id === id);
    if (!e) return false;
    const key = String(id).slice(String(id).indexOf(':') + 1);
    if (e.kind === 'region') {
      if (graphMode() && GRAPH) { if (stack.length) { stack = []; afterNav(false); } return GRAPH.openRegion(key) !== false; }
      openFromList({ type: 'region', id: key }, null);
      return true;
    }
    if (e.kind === 'phase' || e.kind === 'stage') {
      const sel = { type: e.kind, id: key };
      if (graphMode() && GRAPH) openOnMap(sel); else openFromList(sel, null);
      return true;
    }
    if (e.kind === 'piece') { openFromList({ type: 'piece', id: key }, null); return true; }
    const path = e.kind === 'file' ? e.path : (e.defined_at && e.defined_at.path) || e.path;
    if (!path) return false;
    if (graphMode() && GRAPH) {
      if (stack.length) { stack = []; afterNav(false); }
      GRAPH.openLens(path, { kind: 'map' });
    } else push({ lens: { path } });
    return true;
  }
  let LENS_PANE = null;
  function renderLensPane(t, opts) {
    const el = $('detail');
    if (LENS_PANE) { LENS_PANE.destroy(); LENS_PANE = null; }
    if (!window.ItineraryLens) { el.innerHTML = detailBar() + '<article class="detail-inner"><p class="muted">The lens is not available.</p></article>'; return; }
    el.innerHTML = detailBar() + '<article class="detail-inner lens-pane"><p class="eyebrow">Connections</p><div id="lz-pane" class="lz-host"></div></article>';
    LENS_PANE = window.ItineraryLens.create($('lz-pane'), Object.assign({}, lensApi, {
      inline: true,
      back: () => back(),
      onChange: (c, tr) => { t.lens.path = c; t.lens.trail = tr; },
    }));
    LENS_PANE.open(t.lens.path, { trail: t.lens.trail, instant: true, focus: opts.focus ? undefined : false });
    drawSpans();
  }

  const graphApi = {
    get lens() { return lensApi; },
    data: () => ({
      CAT, feature: STATE && STATE.project.feature, files: graphFiles(), folders: new Set((STATE && STATE.folders) || []), slices: slices(),
      changes: (STATE && STATE.changes) || [],
      status: (id) => (STATE ? stageStatus(id) : 'later'),
      stageFiles: (id) => stState(id).files || [],
      decisions: (id) => stState(id).decisions || [],
      alerts: stageAlerts(),
      structure: (STATE && STATE.structure) || null,
      running: (id) => allRuns().filter((r) => r.status === 'running' && r.stage === id).length,
    }),
    phaseStatus: (id) => { const p = M && M.phases.find((x) => x.ph.id === id); return p ? markKey(p.view) : 'later'; },
    currentStage: () => STATE && STATE.current && STATE.current.stage,
    selected: () => { const t = viewedSel(); return viewName() === 'gdetail' && t && t.type === 'stage' ? t.id : null; },
    keepFit: () => !STATE,
    // the code map (graph.js buildStructure): the project's mode, and words for its nodes
    mode: () => (plainMode() ? 'plain' : 'jacquard'),
    structWhen: (e) => {
      const t = e && e.time && e.time.finished;
      return valid(t) ? (e.recent ? `changed ${ago(t)}` : `last change ${fmtShortDay(t)}`) : '';
    },
    structAria: (n) => {
      const when = graphApi.structWhen(n.el);
      if (n.kind === 'rtitle') return `Region ${n.label}: ${plural(n.count, 'file')}.${when ? ' ' + cap(when) + '.' : ''}`;
      if (n.kind === 'region') return `Region ${n.label}: ${plural(n.count, 'file')}${n.landmark ? `, ${plural(n.links, 'connection')} with this region` : ''}.${when ? ' ' + cap(when) + '.' : ''} Opens the region.`;
      return `File ${n.path}.${when ? ' ' + cap(when) + '.' : ''} ${structLang(n.path) ? 'Opens its imports and calls.' : 'Opens its connections.'}`;
    },
    mapChange: (k) => { if (window.ItineraryChanges) window.ItineraryChanges.mapChanged(k); renderHeader(); navSoon(); },
    pieceState: (id) => { const s = pieceStatusOf(id); return s === 'blocked' ? 'waiting' : s === 'current' ? 'current' : s === 'done' ? 'done' : 'future'; },
    aria: (n) => {
      if (n.kind === 'stage') return `${n.stage.title}: ${graphStatus(n)}. Phase ${CAT.phases.indexOf(n.phase) + 1}, ${n.phase.title}. Opens the step.`;
      if (n.kind === 'gate') return `Your decision at “${n.stage ? n.stage.title : (stageById(n.sid) || {}).title}”: ${n.gates.map(gateTitle).join('; ')} — ${GATE_STATE[n.status] || n.status}. Opens the decisions.`;
      return `${n.kind === 'folder' ? 'Folder' : 'File'} ${nodeName(n)}: ${artWhat(n)}. ${n.exists ? (CONFIG ? 'Shows it on your computer.' : 'Copies its path.') : planText(n) + '.'}`;
    },
    tipHtml: (n) => {
      if (n.kind === 'stage') return `<strong>${esc(n.stage.title)}</strong><span>${esc(n.stage.summary || '')}</span><span class="g-tip-st st-${esc(n.vis)}">${esc(graphStatus(n))}</span>`;
      if (n.kind === 'gate') return `<strong>You · ${esc(n.gates.map(gateTitle).join(' · '))}</strong><span>${esc(n.gates.map((g) => g.what).join(' '))}</span><span class="g-tip-st">${esc(cap(GATE_STATE[n.status] || n.status))}</span>`;
      const meta = n.exists
        ? [n.kind === 'folder' && n.count ? plural(n.count, 'file') : '', n.time ? `last changed ${fmtShortDay(n.time)}` : ''].filter(Boolean).join(' · ') || 'Made'
        : planText(n);
      return `<strong>${esc(nodeName(n))}</strong><span>${esc(artWhat(n))}</span><span class="g-tip-st">${esc(meta)}</span>`;
    },
    popHtml: (n) => {
      const owner = stageById(n.owner) || {};
      const abs = artAbs(n);
      const b = (a, icon, text, extra = '') => `<button type="button" class="act" data-pa="${a}"${extra}>${icon}<span class="act-label">${esc(text)}</span></button>`;
      let acts = '';
      if (n.exists) {
        if (CONFIG) acts += b('reveal', ICON.folder, n.kind === 'folder' ? 'Open folder' : revealLabel());
        if (CONFIG && n.kind === 'file') acts += b('open', ICON.launch, 'Open');
        if (n.kind === 'file' && /\.(md|txt|json|ya?ml)$/i.test(n.path)) acts += b('read', ICON.read, 'Read here');
      }
      acts += b('copy', ICON.copy, 'Copy path', ` title="${esc(abs)}"`);
      if (n.piece) acts += b('piece', ICON.next, 'This piece');
      else acts += b('step', ICON.next, `Step: ${owner.title || n.owner}`);
      const status = n.exists
        ? (n.kind === 'folder' ? `${n.count ? plural(n.count, 'file') : 'Folder'}${n.time ? ` · last changed ${fmtShortDay(n.time)}` : ''}` : (n.time ? `Last changed ${fmtShortDay(n.time)}` : 'Made'))
        : planText(n) + '.';
      return `<div class="g-pop-head"><p class="g-pop-title">${esc(nodeName(n))}</p><button type="button" class="g-pop-x" data-pa="close" aria-label="Close">×</button></div>
        <p class="g-pop-what">${esc(artWhat(n))}</p><p class="g-pop-st${n.exists ? '' : ' is-plan'}">${esc(status)}</p>
        <p class="g-pop-path mono" title="${esc(abs)}">${esc(n.path)}</p><div class="g-pop-acts">${acts}</div>`;
    },
    cellHtml: (sid) => cellCard(sid),
    phaseCellHtml: (id, stepsHtml) => phaseCellCard(id, stepsHtml),
    statusText: (n) => graphStatus(n),
    // the map's cell opened / closed: a step from its phase card is one level deeper than the card; a cell uncovers the map
    cellFocus: (f) => {
      CELLS = !f ? [] : !f.stage ? [f] : CELLS[0] && !CELLS[0].stage && CELLS[0].phase === f.phase ? [CELLS[0], f] : [f];
      setFx(f);
      if (f && !navBoot && window.ItineraryProblems && window.ItineraryProblems.hideView) window.ItineraryProblems.hideView();
      navSoon();
    },
    navChange: () => navSoon(),
    up: () => up(),
    openStage: (sid, section) => openGraphDetail({ type: 'stage', id: sid }, (section ? 'g:' : 's:') + sid, section),
    openPhase: (id) => openGraphDetail({ type: 'phase', id }, null),
    phaseReturn: (id) => document.querySelector(`#hero [data-go="phase:${CSS.escape(id)}"]`),
    openPiece: (id) => openGraphDetail({ type: 'piece', id }, null),
    readFile: (n) => {
      const f = fileInfo(n.path);
      const entry = { file: { path: n.path, base: 'root', title: f.title ? plain(f.title) : nodeName(n) } };
      if (!stack.length) { openerKey = n.id; stack = [entry]; } else stack.push(entry);
      afterNav(true);
    },
    reveal: (n) => graphReveal(n),
    popAction: (a, n, btn) => {
      if (a === 'reveal') localAction('reveal', artAbs(n), btn);
      else if (a === 'open') localAction('open', artAbs(n), btn);
      else if (a === 'copy') copy(artAbs(n)).then((ok) => toast(ok ? `Copied: ${artAbs(n)}` : 'Could not copy the path'));
    },
  };
  // clicking a file or folder in the graph: show it on this computer (serve.py), else copy its path
  // the graph's enlarged "cell": the essentials of a step, compact (the side panel keeps the full details)
  // a quiet "Change…" on a decision the Change flow supports (the page's own support check; none for the rest)
  const changeLink = (d) => (d.id && window.ItineraryActions && window.ItineraryActions.changeable('decision:' + d.id)
    ? `<button type="button" class="gc-change" data-change="${esc('decision:' + d.id)}" aria-label="${esc('Change ' + d.id)}">Change…</button>` : '');
  function cellCard(sid) {
    const s = stageById(sid);
    if (!s) return '<h2 id="g-cell-title" class="gc-title" tabindex="-1">Unknown step</h2>';
    const e = stState(sid);
    const st = stageStatus(sid);
    const ph = phaseById(s.phase) || {};
    const happened = ['done', 'current', 'blocked', 'missing'].includes(st) || (st === 'notneeded' && !s.per_slice);
    const runs = allRuns().filter((r) => r.stage === sid).sort((a, b) => Date.parse(a.start || a.end) - Date.parse(b.start || b.end));
    let h = `<p class="gc-phase">Phase ${CAT.phases.indexOf(ph) + 1} · ${esc(ph.title || '')}</p>
      <h2 id="g-cell-title" class="gc-title" tabindex="-1" data-el="stage:${esc(sid)}">${esc(s.title)}</h2>
      <div class="meta-row">${chip(st)}${datesText(st, e)}</div>`;
    h += nowBox(sid);
    const sec = (t, inner) => (inner ? `<section class="gc-sec"><h3>${esc(t)}</h3>${inner}</section>` : '');
    if (happened || (s.per_slice && runs.length)) {
      h += sec('What happened', whatHappened(s, e, st, runs) + (s.per_slice ? piecesThrough(s) : ''));
      h += sec('What this step does', `<p>${esc(s.what)}</p>`);
    } else {
      h += sec('What will happen', `<p>${esc(s.what)}</p>`);
      const gates = s.gates || [];
      if (gates.length) h += sec('What you will be asked', `<ul class="gc-list">${gates.map((g) => `<li><strong>${esc(gateTitle(g))}</strong>${g.optional ? ' <span class="muted">· only if needed</span>' : ''}<span>${esc(g.what)}</span></li>`).join('')}</ul>`);
    }
    if (window.ItineraryProblems && window.ItineraryProblems.hasStageDesign(sid)) {
      const label = window.ItineraryProblems.stageViewLabel(sid);
      h += sec(label, `<button type="button" class="gc-design-link" data-stage-design="${esc(sid)}">Explore ${label === 'Research' ? 'research' : 'design'} ›</button>`);
    }
    const decs = e.decisions || [];
    if (decs.length) {
      h += sec('Decisions', `<ul class="gc-list">${decs.map((d) => {
        const open = !d.answered;
        let title = cap(plain(d.title || ''));
        if (d.kind === 'choice' && /^which architecture/i.test(title)) title = 'How to build it';
        const r = open || d.kind === 'adr' ? null : resolveAnswer(d);
        const ans = open ? '<span class="status-blocked">Waiting for your answer — reply in the chat.</span>'
          : r && r.chosen ? `<span>${md(cap(r.chosen))}</span>` : '';
        return `<li class="${open ? 'is-open' : ''}"${d.id ? ` data-el="${esc('decision:' + d.id)}"` : ''}><span class="gc-k">${esc(KIND[d.kind] || 'Decision')}</span><strong>${esc(title)}</strong>${ans}${changeLink(d)}</li>`;
      }).join('')}</ul>`);
    }
    if (runs.length) {
      h += sec('Who worked on it', `<ul class="gc-list gc-runs">${runs.map((r) => {
        const dur = r.status === 'running' ? 'working now' : r.start && r.end ? fmtDur(Date.parse(r.end) - Date.parse(r.start)) : '';
        return `<li><strong>${esc(runWho(r))}</strong><span class="muted">${esc([r.start ? fmtDateTime(r.start) : '', dur, outcomeText(r.outcome)].filter(Boolean).join(' · '))}</span></li>`;
      }).join('')}</ul>`);
    } else if (happened) {
      h += sec('Who worked on it', `<p class="muted">${(s.agents || []).length ? 'No helper runs were recorded.' : 'Handled directly in the chat.'}</p>`);
    }
    const files = e.files || [];
    if (files.length) h += sec('Files', `<p class="muted">${esc(plural(files.length, 'file'))} — the dots around the cell; click one to see what it draws on and what builds on it.</p>`);
    return h;
  }

  // the graph's phase cell: a phase's essentials beside its steps on the map (the steps list comes from the graph,
  // drawn with the map's own state forms); the side panel keeps the full details
  function phaseCellCard(id, stepsHtml) {
    const p = M && M.phases.find((x) => x.ph.id === id);
    if (!p) return '<h2 id="g-cell-title" class="gc-title" tabindex="-1">Unknown phase</h2>';
    const st = p.view;
    const fin = st === 'done' ? phaseFinished(p) : null;
    let h = `<p class="gc-phase">Phase ${p.index + 1} of ${CAT.phases.length}</p>
      <h2 id="g-cell-title" class="gc-title" tabindex="-1" data-el="phase:${esc(id)}">${esc(p.ph.title)}</h2>
      <div class="meta-row">${chip(st)}${fin ? `<span class="meta">${esc(fmtDay(fin))}</span>` : ''}</div>`;
    const c = STATE && STATE.current;
    if (c && (p.status === 'current' || p.status === 'blocked')) h += nowBox(c.stage);
    const sec = (t, inner) => (inner ? `<section class="gc-sec"><h3>${esc(t)}</h3>${inner}</section>` : '');
    const sl = slices();
    h += sec(p.isLoop ? 'Steps · for every piece' : 'Steps', stepsHtml);
    if (p.isLoop && sl.length) {
      const pv = { done: 'done', current: 'current', blocked: 'waiting', missing: 'missing', next: 'next' };
      h += sec('Pieces', `<ul class="gc-steps gc-pieces">${p.items.map((it) => {
        const icon = window.ItineraryGraph ? window.ItineraryGraph.stateIcon({ id: 'pc-' + it.id, vis: pv[it.status] || 'future' }) : '';
        return `<li><button type="button" class="gc-step" data-go="piece:${esc(it.id)}" data-el="piece:${esc(it.id)}">${icon}<span class="gc-step-t">Piece ${it.index + 1} · ${esc(pieceTitle(it.piece))}</span><span class="gc-step-s">${esc(STATUS[it.status] || it.status)}</span></button></li>`;
      }).join('')}</ul>`);
    }
    const decs = [];
    p.stages.forEach((s) => (stState(s.id).decisions || []).forEach((d) => decs.push(d)));
    if (decs.length) {
      h += sec('Your decisions', `<ul class="gc-list">${decs.map((d) => {
        const open = !d.answered;
        let title = cap(plain(d.title || ''));
        if (d.kind === 'choice' && /^which architecture/i.test(title)) title = 'How to build it';
        const r = open || d.kind === 'adr' ? null : resolveAnswer(d);
        const ans = open ? '<span class="status-blocked">Waiting for your answer — reply in the chat.</span>' : r && r.chosen ? `<span>${md(cap(r.chosen))}</span>` : '';
        return `<li class="${open ? 'is-open' : ''}"${d.id ? ` data-el="${esc('decision:' + d.id)}"` : ''}><span class="gc-k">${esc(KIND[d.kind] || 'Decision')}</span><strong>${esc(title)}</strong>${ans}${changeLink(d)}</li>`;
      }).join('')}</ul>`);
    } else {
      const asks = p.stages.flatMap((s) => s.gates || []);
      if (asks.length) h += sec('What you will be asked', `<ul class="gc-list">${asks.map((g) => `<li><strong>${esc(gateTitle(g))}</strong>${g.optional ? ' <span class="muted">· only if needed</span>' : ''}<span>${esc(g.what)}</span></li>`).join('')}</ul>`);
    }
    const nf = p.stages.reduce((a, s) => a + (stState(s.id).files || []).length, 0);
    const pf = [...new Map(p.stages.flatMap((s) => stState(s.id).files || []).map((f) => [f.path, f])).values()];
    const FMAX = 12;
    const frows = pf.slice(0, FMAX).map((f) => `<li><button type="button" class="gc-file" data-celllens="${esc(f.path)}" data-el="${esc('file:' + f.path)}" title="${esc(`Connections of ${f.path}`)}">${ICON[fileKind(f.path)]}<span class="gc-file-t">${esc(fileTitle(f, false))}</span><span class="gc-file-n">${esc((f.slice ? f.slice + ' · ' : '') + f.path.split('/').pop())}</span></button></li>`).join('');
    h += sec('Files', nf ? `<ul class="gc-files">${frows}</ul><p class="muted">${pf.length > FMAX ? esc(`+${pf.length - FMAX} more — open a step to see them around it. `) : ''}Click a file to see what it draws on and what builds on it.</p>`
      : '<p class="muted">None yet — open a step to see its files around it.</p>');
    return h;
  }

  function graphReveal(n) {
    const abs = artAbs(n);
    if (CONFIG) { localAction('reveal', abs, null, n.kind === 'folder' ? 'Opened the folder in your file manager' : null); return; }
    copy(abs).then((ok) => toast(ok ? `Copied the path (this page cannot open folders under a plain web server): ${abs}` : 'Could not copy the path'));
  }
  function openGraphDetail(sel, key, section) {
    openerKey = key || (sel.type === 'stage' ? 's:' + sel.id : null);
    autoSel = false;
    stack = [{ sel }];     // a panel already open is replaced (Back still returns to the bare map)
    afterNav(true);
    if (section === 'decisions') {
      const d = document.querySelector('#detail [data-sec="decisions"], #detail [data-sec="what-you-will-be-asked"]');
      if (d) { d.scrollIntoView({ block: 'start' }); const h = d.querySelector('h3'); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } }
    }
  }
  // graph view: a phase or a step opens on the map itself (the phase / step cell); an open panel closes first
  function openOnMap(sel) {
    if (stack.length) { stack = []; afterNav(false); }
    if (sel.type === 'phase') GRAPH.openPhase(sel.id); else GRAPH.openStep(sel.id);
  }
  function afterNav(focus) {
    syncUrl();
    setView();
    renderHeader();
    renderMaster();
    renderDetail({ scroll: 0, focus });
    renderGraph();
  }

  function ensureSelection() {
    if (!stack.length && isWide() && !graphMode() && STATE && CAT) {
      const sel = currentSel();
      if (!sel) return;
      stack = [{ sel }];
      autoSel = true;
    }
  }
  function currentSel() {
    if (softwareMode()) {
      // the region that changed last (what the list would show first if it were sorted by time)
      const r = structIndex().regions.slice().sort((a, b) => String((b.el.time || {}).finished || '').localeCompare(String((a.el.time || {}).finished || '')))[0];
      return r ? { type: 'region', id: r.key } : null;
    }
    const c = STATE && STATE.current;
    if (!c) return { type: 'stage', id: CAT.stages[0].id };
    // the same thing the overview's focus card opens
    if (c.slice && slices().some((x) => x.id === c.slice) && (stageById(c.stage) || {}).per_slice) return { type: 'piece', id: c.slice };
    return { type: 'stage', id: c.stage };
  }

  function syncUrl() { writeUrl(); navSoon(); }
  // the address names what is shown: the detail's phase / step / piece, else the map's open cell
  function writeUrl() {
    const p = new URLSearchParams(location.search);
    p.delete('stage'); p.delete('piece'); p.delete('phase'); p.delete('region');
    // the code map on a Jacquard project (graph.js reads ?map=code when it starts)
    if (softwareMode() && !plainMode()) p.set('map', 'code'); else if (GRAPH || plainMode()) p.delete('map');
    const t = stack.find((e) => e.sel) && [...stack].reverse().find((e) => e.sel && !e.file);
    const c = graphMode() && CELLS[CELLS.length - 1];
    if (t && !(autoSel && stack.length === 1)) p.set(['piece', 'phase', 'region'].includes(t.sel.type) ? t.sel.type : 'stage', t.sel.id);
    else if (c && !stack.length) p.set(c.region != null ? 'region' : c.stage ? 'stage' : 'phase', c.region != null ? c.region : c.stage || c.phase);
    const q = p.toString().replace(/%2F/gi, '/');
    history.replaceState(history.state, '', location.pathname + (q ? '?' + q : '') + location.hash);
  }

  function saveScroll() { const t = top(); if (t) t.scroll = scroller().scrollTop; }

  // the list side: the header (phase bar, status line) and the master column under it
  const inList = (el) => $('master').contains(el) || $('hero').contains(el);
  const listKey = (key) => `#hero [data-key="${CSS.escape(key)}"], #master [data-key="${CSS.escape(key)}"]`;

  // from the list: replaces the selection (wide) or opens the detail view (narrow)
  function openFromList(sel, key) {
    openerKey = key;
    autoSel = false;
    if (!isWide() && !graphMode()) listScroll = window.scrollY;
    stack = [{ sel }];
    syncUrl();
    setView();
    renderHeader();
    renderMaster();
    renderDetail({ scroll: 0, focus: !isWide() || graphMode() });
    renderGraph();
    // wide: the list was redrawn under the pointer / keyboard; keep the focus on the control that was used
    if (isWide() && !graphMode() && key) {
      const el = document.querySelector(listKey(key));
      if (el) el.focus({ preventScroll: true });
    }
  }

  // from inside the detail: always a new level, Back returns
  function push(entry) {
    saveScroll();
    if (autoSel) autoSel = false;
    if (!isWide() && viewName() === 'list') listScroll = window.scrollY;
    stack.push(entry);
    syncUrl();
    setView();
    renderHeader();
    renderMaster();
    renderDetail({ scroll: 0, focus: true });
    renderGraph();
  }

  // sideways (previous / next phase, step or piece) and up (step → its phase): the current level is replaced,
  // so Back still leads to where the person came from instead of replaying every sideways move.
  // Up to the level right below is simply Back.
  function moveTo(sel, mode, key) {
    const below = stack[stack.length - 2];
    if (mode === 'up' && below && below.sel && !below.file && below.sel.type === sel.type && below.sel.id === sel.id) { back(); return; }
    if (!stack.length) { openFromList(sel, null); return; }
    autoSel = false;
    stack[stack.length - 1] = { sel };
    syncUrl();
    setView();
    renderHeader();
    renderMaster();
    // the top pager stays under the keyboard (press Next again); from anywhere else the new title takes the focus
    renderDetail({ scroll: 0, focus: true, focusKey: key && /^nav-top-/.test(key) ? key : null });
    renderGraph();
  }

  function back() { up(); }
  function popStack() { stack.pop(); afterPop(); }
  function afterPop() {
    const fromDetail = $('detail').contains(document.activeElement) || document.activeElement === document.body;
    ensureSelection();
    syncUrl();
    renderAll({ restore: true });
    if (viewName() === 'graph') {
      if (GRAPH && openerKey && /^[sgar]:/.test(openerKey)) GRAPH.focusNode(openerKey);
    } else if (viewName() === 'list') {
      window.scrollTo(0, listScroll);
      const el = openerKey && document.querySelector(`#steps [data-key="${CSS.escape(openerKey)}"], #hero [data-key="${CSS.escape(openerKey)}"]`);
      if (el) el.focus({ preventScroll: true });
    } else if (fromDetail && top()) focusTitle();
  }

  // ───────── where you are: one trail, one way up ─────────
  /* The levels open above the overview, outermost first, read from what is on screen: the problem / design and the
   * view on its sheet (problems-ui.js), the map's phase card / step cell and its lens (graph.js), then the detail
   * stack (panel, reader, the list's lens). Each closes itself (`up`). A view covers the map, so the map's levels
   * only count without one. Every level entered is one history entry ({ n: depth, b: the depth this page's entries
   * start at }), so Escape, Back and the last-but-one crumb all go up exactly one level. */
  const problemView = () => { const w = window.ItineraryProblems && window.ItineraryProblems.where && window.ItineraryProblems.where(); return !!(w && w.view); };
  const phaseCrumb = (id) => { const i = CAT.phases.findIndex((p) => p.id === id); const p = CAT.phases[i]; return p ? `${String(i + 1).padStart(2, '0')} ${p.short || shortTitle(p)}` : id; };
  const pieceCrumb = (id) => { const x = slices().find((y) => y.id === id); return x ? `Piece ${pieceIndex(id) + 1} · ${pieceTitle(x)}` : 'Piece'; };
  const fileCrumb = (path) => String(path || '').split('/').filter(Boolean).pop() || path;
  function levels() {
    const L = [];
    if (!CAT) return L;
    const P = window.ItineraryProblems && window.ItineraryProblems.where ? window.ItineraryProblems.where() : null;
    if (P) {
      L.push({ label: `${P.label}: ${P.title}`, up: () => window.ItineraryProblems.close() });
      if (P.view) L.push({ label: P.view, up: () => window.ItineraryProblems.closeView() });
    }
    if (graphMode() && GRAPH && !(P && P.view)) {
      // a change shown on the code map (changes-ui.js) is a level of its own; when it brought the code map, it stands for it
      const C = window.ItineraryChanges && window.ItineraryChanges.where();
      if (GRAPH.mapKind === 'code' && !plainMode() && !(C && C.ownsCode)) L.push({ label: 'Code', up: () => GRAPH.setMap('pipeline') });
      if (C) L.push({ label: `change: ${C.title}`, up: () => window.ItineraryChanges.hideOverlay() });
      CELLS.forEach((c, i) => L.push(c.region ? { label: regionLabel(c.region), up: () => GRAPH.closeRegion() } : c.stage
        ? { label: (stageById(c.stage) || {}).title || c.stage, up: () => (i ? GRAPH.openPhase(CELLS[0].phase) : GRAPH.closeCell()) }
        : { label: phaseCrumb(c.phase), up: () => GRAPH.closeCell() }));
      const f = GRAPH.lensFrom;
      if (f && f.kind === 'reader') L.push({ label: fileCrumb(f.path), up: () => GRAPH.closeLens() });
      if (f) L.push({ label: 'Connections', up: () => GRAPH.closeLens() });
    }
    stack.forEach((e, i) => {
      if (autoSel && !i) return;       // picked by the page (wide list), not entered
      L.push({ label: e.lens ? 'Connections' : e.file ? fileCrumb(e.file.path) : e.sel.type === 'phase' ? phaseCrumb(e.sel.id)
        : e.sel.type === 'piece' ? pieceCrumb(e.sel.id) : e.sel.type === 'region' ? regionLabel(e.sel.id)
        : (stageById(e.sel.id) || {}).title || e.sel.id, up: popStack });
    });
    return L;
  }
  // closing the deepest level until `t` are left (each close takes away at least one, or it stops)
  function closeTo(t) {
    for (let g = 0; g < 12; g++) {
      const L = levels();
      if (L.length <= t) return;
      L[L.length - 1].up();
      if (levels().length >= L.length) return;
    }
  }
  // Escape, Back buttons: one level up — through history when the level has its own entry (popstate closes it)
  function up() {
    const n = levels().length;
    if (!n) return false;
    const s = history.state || {};
    if (navReady && s.n === n && n > (s.b == null ? n : s.b)) history.back();
    else closeTo(n - 1);
    return true;
  }
  // a crumb: up to that depth (0 = the overview: everything closes, a problem or design too)
  let navTarget = null, navGoUrl = null;
  function upTo(t) {
    const n = levels().length;
    if (t >= n) return;
    const s = history.state || {};
    const k = navReady && s.n === n ? Math.min(n - t, n - (s.b == null ? n : s.b)) : 0;
    if (k > 0) { navTarget = t; history.go(-k); } else closeTo(t);
  }
  function onPop(e) {
    const s = e.state || {};
    let t = typeof s.n === 'number' ? s.n : 0;
    if (navTarget != null) { t = Math.min(t, navTarget); navTarget = null; }
    if (navGoUrl) { history.replaceState(s, '', navGoUrl); navGoUrl = null; }
    closeTo(t);
    // Forward to a level that is no longer open: this entry now stands for what is shown
    const n = levels().length;
    if (n < t) history.replaceState({ n, b: Math.min(n, s.b == null ? n : s.b) }, '');
    navSoon();
  }
  /* After every change (once per task): the history follows the levels — one entry pushed per level entered, the
   * entries of levels closed some other way (×, a click on the canvas, a menu) are stepped back over. */
  let navReady = false, navQueued = false, navUrl = '', navBoot = false;
  const here = () => location.pathname + location.search + location.hash;
  function navSoon() { if (!navQueued) { navQueued = true; queueMicrotask(navFlush); } }
  function navFlush() {
    navQueued = false;
    if (navReady) {
      writeUrl();
      const n = levels().length, s = history.state || {};
      const h = typeof s.n === 'number' ? s.n : 0, b = Math.min(h, typeof s.b === 'number' ? s.b : h);
      if (n > h && navBoot) history.replaceState({ n, b: n }, '');
      else if (n > h) {
        const url = here();
        history.replaceState(s, '', navUrl);          // the level below keeps its own address
        for (let k = h + 1; k <= n; k++) history.pushState({ n: k, b }, '', url);
      } else if (n < h && h > b) {
        navTarget = n; navGoUrl = here();
        history.go(-Math.min(h - n, h - b));
      } else history.replaceState({ n, b: Math.min(b, n) }, '');
      navUrl = here();
    }
    navBoot = false;
    renderTrail();
    if (window.ItineraryChanges && window.ItineraryChanges.navigated) window.ItineraryChanges.navigated(stack.filter((e, i) => !(autoSel && !i)).length);
  }
  function navInit() {
    writeUrl();
    const n = levels().length, s = history.state || {};
    // a reload keeps the entries below it; a fresh page starts its own at what it shows
    history.replaceState({ n, b: s.n === n && typeof s.b === 'number' && s.b <= n ? s.b : n }, '');
    navUrl = here();
    navReady = true;
    renderTrail();
  }

  // the line under the phase bar: the live status on the overview, the trail one level or more deep
  function trailHtml(L) {
    const items = [{ label: graphMode() ? 'Map' : 'Overview' }, ...L], last = items.length - 1;
    return `<nav class="status trail" aria-label="You are here"><ol>${items.map((x, i) => (i === last
      ? `<li class="tr-c tr-here"><span aria-current="location" title="${esc(x.label)}">${esc(x.label)}</span></li>`
      : `<li class="tr-c"><button type="button" class="tr-b" data-crumb="${i}" data-key="crumb:${i}" title="${esc(i ? x.label : graphMode() ? 'The whole map' : 'The overview')}">${esc(x.label)}</button></li>`)
      + (i ? '' : '<li class="tr-gap" aria-hidden="true" hidden>…</li>')).join('')}</ol></nav>`;
  }
  function whereHtml() {
    const L = levels();
    if (L.length) return trailHtml(L);
    const s = statusLine();
    return s.go
      ? `<button type="button" class="status status-wait" data-go="${esc(s.go)}" data-key="hero-now">${mark('blocked', 'status-mark')}<span>${esc(s.text)}</span>${ICON.next}</button>`
      : s.where
        ? `<p class="status"><span class="${s.live ? 'status-where' : ''}">${esc(s.where)}</span>${s.rest ? ` · ${esc(s.rest)}` : ''}${s.ago ? ` · last change <span data-ago="${esc(s.ago)}">${esc(ago(s.ago))}</span>` : ''}</p>`
        : `<p class="status">${esc(s.text)}</p>`;
  }
  function renderTrail() {
    if (!CAT || !M) return;
    const h = $('hero').querySelector(':scope > .where');
    if (h) { const html = whereHtml(); if (h._html !== html) { h._html = html; h.innerHTML = html; } }
    const d = $('detail').querySelector('.detail-bar .where');
    if (d) { const L = levels(), html = L.length ? trailHtml(L) : ''; if (d._html !== html) { d._html = html; d.innerHTML = html; } }
    fitTrails();
  }
  // one line: too long, the middle crumbs give way to "…" (from the outside in; the level above stays), then the
  // last one is cut with an ellipsis
  function fitTrails() {
    document.querySelectorAll('.trail ol').forEach((ol) => {
      if (!ol.clientWidth) return;
      const cs = [...ol.querySelectorAll(':scope > .tr-c')], gap = ol.querySelector(':scope > .tr-gap');
      cs.forEach((c) => { c.hidden = false; });
      gap.hidden = true;
      ol.classList.add('is-measuring');
      for (let i = 1; i < cs.length - 2 && ol.scrollWidth > ol.clientWidth + 1; i++) { cs[i].hidden = true; gap.hidden = false; }
      ol.classList.remove('is-measuring');
      gap.title = cs.filter((c) => c.hidden).map((c) => c.textContent).join(' › ');
    });
  }

  // ───────── render ─────────
  function renderAll(opts = {}) {
    if (!CAT) return;
    M = buildModel();
    const active = document.activeElement;
    const focusKey = active && active.dataset ? active.dataset.key : null;
    const inMaster = active && inList(active);
    const inDetail = active && $('detail').contains(active);
    setView();
    renderHeader();
    renderMaster();
    const t = top();
    if (t && t.lens && LENS_PANE && $('lz-pane') && !opts.restore) LENS_PANE.refresh();
    else if (!(t && t.file && opts.keepReader !== false && $('reader-body'))) renderDetail({ scroll: opts.restore ? (t && t.scroll) || 0 : null });
    renderGraph();
    if (focusKey && (inMaster || inDetail)) {
      const el = document.querySelector(inMaster ? listKey(focusKey) : `#detail [data-key="${CSS.escape(focusKey)}"]`);
      if (el && el !== document.activeElement) { rove(el); el.focus({ preventScroll: true }); }
    }
    fitTrails();
    tick();
  }

  function projectName() {
    return (STATE && (STATE.project.name || STATE.repo_name)) || 'This project';
  }

  // ───────── header ─────────
  // The header answers "how far, overall" (phase bar + one short line); the focus card under the current
  // phase answers "what exactly, right now" (piece, step, who, how long). So the line names no piece or step.
  function statusLine() {
    if (!STATE) return { text: 'Not started yet — the phases light up once the project starts.' };
    if (STATE.mode_reason?.startsWith('new Jacquard workspace') && STATE.current?.source==='workspace') return {where:'Workspace ready',rest:'Start Jacquard in Claude Code',live:false};
    // plain mode: no phases to count; what the files say instead
    if (plainMode()) { const last = STATE.structure && STATE.structure.last_change; return { where: 'plain repository', ago: valid(last) ? last : null }; }
    const c = STATE.current;
    const cur = M.phases.find((p) => p.status === 'current' || p.status === 'blocked');
    const n = M.phases.length;
    const where = cur ? `Phase ${cur.index + 1} of ${n}` : `${M.phases.filter((p) => p.status === 'done').length} of ${n} phases done`;
    const live = !!(cur && cur.status === 'current');     // "Phase 5 of 6" in the current phase's blue
    if (waitingNow()) return { where, rest: 'Waiting for your answer', text: `${where} · Waiting for your answer`, go: `stage:${c.stage}`, wait: true };
    if (c.stage === 'iterate' && live) return { where, rest: 'Built, ready for your next request', live };
    return { where, rest: allRuns().some((r) => r.status === 'running') ? 'Working' : '', live };
  }

  // List | Graph: a two-button segmented control (aria-pressed); the graph needs graph.js
  function viewToggle() {
    if (!window.ItineraryGraph) return '';
    const btn = (m, label) => `<button type="button" class="vt" data-viewmode="${m}" aria-pressed="${MODE === m}">${label}</button>`;
    return `<div class="vtoggle" role="group" aria-label="View">${btn('list', 'List')}${btn('graph', 'Graph')}</div>`;
  }

  function humanWait(w) {
    let t = String(w || '');
    t = t.replace(/\s*\(open:[^)]*\)/i, '');
    const g = t.match(/Gate\s+([A-Z])\b/i);
    if (g) {
      const gate = CAT.stages.flatMap((s) => s.gates || []).find((x) => new RegExp('^Gate\\s+' + g[1] + '\\b', 'i').test(x.title));
      if (gate) return gate.what;
    }
    t = plain(t).replace(/\b(?:[A-Z]{1,3}-\d+|S\d+[a-z]?)\b,?\s*/g, '').replace(/:\s*$/, '').trim();
    return t ? cap(t) : 'A question is waiting for you.';
  }

  function renderHeader() {
    const name = projectName();
    document.title = `${name} · grex`;
    // the viewer's name as a headword; the project is the line under it
    let html = `<div class="hero-top">
        <div class="hero-name"><h1 class="wordmark"><button type="button" class="wordmark-home" data-crumb="0" aria-label="grex — back to the project overview" title="Back to the project overview"><span lang="la">grex</span></button><span class="ipa" aria-hidden="true">/ɡrɛks/</span><span class="pos" aria-hidden="true">n.</span></h1><p class="hero-feature" id="project-sub"><button type="button" class="project-open-link" data-project-switch aria-label="Switch project: ${esc(name)}" title="Switch project" aria-haspopup="dialog"><span class="project-open-name">${esc(name)}</span><span aria-hidden="true">⌄</span></button></p></div>
        <div class="hero-side">${viewToggle()}${$('live').outerHTML}</div>
      </div>`;
    html += '<div class="project-tools-slot"></div>';
    const softwareView = softwareMode();
    if (STATE && !plainMode() && !softwareView) html += progressBar('');
    // (the map's layout switch, key and appearance live in the map's own "Map view" menu — graph.js)
    const where = whereHtml();
    html += `<div class="where">${where}</div>`;
    const cl = window.ItineraryChanges && window.ItineraryChanges.statusLine();
    if (cl) html += `<button type="button" class="chg-line${cl.warn ? ' is-warn' : ''}" data-chg-open="${esc(cl.id)}" title="${esc(`${cl.title} — open the change`)}">${esc(cl.text)}</button>`;
    const c = STATE && STATE.current;
    const notes = [];
    if (c && c.note) notes.push(`<p class="note">${ICON.info}<span>${esc(c.note)}</span></p>`);
    const unknown = allRuns().filter((r) => r.status === 'unknown');
    if (unknown.length) notes.push(`<p class="note">${ICON.info}<span>${plural(unknown.length, 'helper run')} started but never reported back (the session may have ended while it ran).</span></p>`);
    // where the header stays on screen (the map, the wide list) it keeps short: supporting notes sit behind a labelled
    // disclosure (open state kept across redraws)
    if (notes.length && (graphMode() || isWide())) {
      const was = $('hero').querySelector('.hero-notes');
      html += `<details class="hero-notes"${was && was.open ? ' open' : ''}><summary>${notes.length === 1 ? 'Note' : `Notes (${notes.length})`}</summary>${notes.join('')}</details>`;
    } else html += notes.join('');
    $('hero').innerHTML = html;
    if (window.ItineraryProjects) window.ItineraryProjects.mount($('hero').querySelector('.project-tools-slot'));
    if (window.ItineraryProblems && !window.ItineraryProjects?.libraryOpen) window.ItineraryProblems.mount($('hero').querySelector('.pb-slot'));
    $('hero').querySelector(':scope > .where')._html = where;
    drawSpans();
    fitTrails();
  }

  function phaseFraction(p) {
    if (p.status === 'done') return 1;
    if (p.status === 'later' || p.status === 'missing') return 0;
    const sl = slices();
    if (p.isLoop && sl.length) {
      const loop = loopIds().filter((x) => x !== 'drift');
      let sum = 0;
      sl.forEach((x) => { sum += x.done ? 1 : loop.filter((id) => x.steps && x.steps[id]).length / loop.length; });
      return Math.max(0.04, sum / sl.length);
    }
    const n = p.items.length;
    const d = p.items.filter((it) => it.status === 'done' || it.status === 'skipped' || it.status === 'notneeded').length;
    return Math.max(0.04, Math.min(1, (d + 0.5) / n));
  }


  // ───────── the span: progress drawn as one Calatrava-like structure ─────────
  // After the Milwaukee brise-soleil and the Oculus: one continuous run of slender ribs across all the phases,
  // fanning from a single focal point below the bar, their lengths following one asymmetric arch (a cantilevered
  // sweep that peaks past the middle). A phase is one bay of the span, and the bays are articulated: a clear gap
  // between them, each on its own length of spine with small abutments at both ends, its rib tips strung on its
  // own tension line. The states use the map's palette: done bays are solid ink (like the black circles); the
  // bay where the work is now is the loudest — accent ribs up to the progress front, a node at the front with a
  // soft organic glow (the living halo, small), the rest of that bay in accent hairlines; "waiting for you" is
  // the same in the warm colour, its node ringed; bays ahead are faint grey hairlines (like the not-started
  // circles); a bay that looks skipped is dashed in the warning colour. The geometry is measured from the real
  // segment boxes (drawSpans, on every render and resize), so it is exact pixels at any width.
  const RIBK = { done: 'done', current: 'current', blocked: 'blocked', missing: 'missing', skipped: 'skipped', notneeded: 'skipped' };
  const SPAN = {            // per kind of span: rib zone height, rib pitch, end height and peak position (shares)
    bar: { H: 64, pitch: 8, lo: 0.26, peak: 0.62, dim: true, inset: 3, gap: 1.2 },
    compact: { H: 28, pitch: 7, lo: 0.3, peak: 0.62, dim: true, inset: 2.5, gap: 1.2 },
    track: { H: 18, pitch: 6, lo: 0.3, peak: 0.62, dim: false, inset: 1, gap: 0.6 },
  };
  const f3 = (v) => Math.round(v * 100) / 100;
  // the arch: rises from `lo` to 1 at `peak` and falls back towards lo, a smooth, slightly asymmetric gesture
  function archH(u, c) {
    const s = u < c.peak ? Math.sin((Math.PI / 2) * (u / c.peak)) : Math.cos((Math.PI / 2) * ((u - c.peak) / (1 - c.peak)) * 0.82);
    return c.lo + (1 - c.lo) * Math.pow(Math.max(0, s), 1.35);
  }
  // a small organic blob (a few seeded low harmonics, like the map's halos) as a closed path
  function blob(cx, cy, r, seed) {
    const n = 18, pts = [];
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2;
      const m = 1 + 0.12 * Math.sin(2 * t + seed) + 0.07 * Math.sin(3 * t + seed * 1.7) + 0.04 * Math.sin(5 * t + seed * 0.6);
      pts.push([cx + Math.cos(t) * r * m, cy + Math.sin(t) * r * m]);
    }
    return 'M' + pts.map(([x, y]) => `${f3(x)} ${f3(y)}`).join(' L') + 'Z';
  }
  function drawSpan(box) {
    if (box.dataset.span === 'bar' || box.dataset.span === 'compact') { drawOrbits(box); return; }
    const svg = box.querySelector(':scope > .span');
    const c = SPAN[box.dataset.span] || SPAN.bar;
    const segs = [...box.querySelectorAll('[data-arc]')];
    if (!svg || !segs.length) return;
    const br = box.getBoundingClientRect();
    if (!br.width) return;                                       // not laid out (hidden): drawn when it shows
    const W = br.width;
    const base = c.H + 0.5, Hs = c.H + (c.dim ? 14 : 2);
    const Fx = W * c.peak, D = Math.max(W, 260) * 2.6;        // the fan's focal point, far below the peak
    const big = c.H > 40;
    const gid = 'spg-' + (box.dataset.span || 'bar');
    let bays = '', dim = '', glow = '';
    box._ribs = [];                                            // where each step's rib stands (its tooltip)
    segs.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const L = r.left - br.left + c.inset, R = r.right - br.left - c.inset;
      const kind = RIBK[el.dataset.st] || 'later';
      if (el.dataset.steps) {                                  // the bay's own steps, one rib each
        const r = stepBay(el, i, L, R, kind, c, W, base, Fx, D, big, gid, box._ribs);
        bays += r.bay; glow += r.glow;
        if (c.dim && el.classList.contains('is-viewed')) {
          const y = base + 9;
          dim = `<g class="dimline"><line x1="${f3(L)}" y1="${y}" x2="${f3(R)}" y2="${y}"/><line x1="${f3(L)}" y1="${y - 3.5}" x2="${f3(L)}" y2="${y + 3.5}"/><line x1="${f3(R)}" y1="${y - 3.5}" x2="${f3(R)}" y2="${y + 3.5}"/></g>`;
        }
        return;
      }
      const live = kind === 'current' || kind === 'blocked';
      const f = kind === 'done' ? 1 : +el.dataset.f || 0;
      const n = +el.dataset.n || Math.max(3, Math.floor((R - L) / c.pitch) + 1);
      const on = kind === 'done' ? n : live ? Math.max(1, Math.min(n, Math.round(f * n + 1e-6))) : 0;
      let g = '';
      const tips = [];
      let frontX = null;
      for (let j = 0; j < n; j++) {
        const x = L + (j * (R - L)) / (n - 1), u = x / W;
        const h = c.H * archH(u, c);
        const dx = x - Fx, len = Math.hypot(dx, D);
        const tx = x + (dx / len) * h, ty = base - (D / len) * h;
        const front = live && j === on - 1;
        g += `<line class="rib${j < on ? ' on' : ''}${front ? ' front' : ''}" x1="${f3(x)}" y1="${base}" x2="${f3(tx)}" y2="${f3(ty)}"/>`;
        if (front) {
          frontX = x;
          const rr = big ? 3.1 : 2.2;
          // the progress front: a node with a soft organic glow (the living halo, small); waiting: ringed
          glow += `<g class="glow rk-${kind}"><path d="${blob(tx, ty, big ? 9 : 5.5, i * 1.3 + 0.7)}" filter="url(#${gid})"/>`
            + (kind === 'blocked' ? `<path class="echo" d="${blob(tx, ty, big ? 7.5 : 4.6, i + 2.1)}"/><path class="echo e2" d="${blob(tx, ty, big ? 11.5 : 7, i + 3.4)}"/>` : '')
            + `<circle class="node" cx="${f3(tx)}" cy="${f3(ty)}" r="${rr}"/></g>`;
        }
        tips.push([tx, ty]);
      }
      // the bay's own tension line (inked up to the front where it is now) and its own length of spine
      const pts = (a) => a.map(([x, y]) => `${f3(x)},${f3(y)}`).join(' ');
      const cableOn = kind === 'done' ? tips : live ? tips.slice(0, on) : [];
      const spineTo = kind === 'done' ? R : live ? frontX : null;
      g = `<polyline class="cable" points="${pts(tips)}"/>${cableOn.length > 1 ? `<polyline class="cable on" points="${pts(cableOn)}"/>` : ''}`
        + `<line class="spine" x1="${f3(L)}" y1="${base}" x2="${f3(R)}" y2="${base}"/>`
        + (spineTo != null ? `<line class="spine on" x1="${f3(L)}" y1="${base}" x2="${f3(spineTo)}" y2="${base}"/>` : '')
        + `<line class="abut" x1="${f3(L)}" y1="${base - 2}" x2="${f3(L)}" y2="${base + 3.5}"/><line class="abut" x1="${f3(R)}" y1="${base - 2}" x2="${f3(R)}" y2="${base + 3.5}"/>`
        + g;
      bays += `<g class="bay rk-${kind}" data-i="${i}">${g}</g>`;
      if (c.dim && el.classList.contains('is-viewed')) {   // the phase on screen: a dimension line under its bay
        const y = base + 9;
        dim = `<g class="dimline"><line x1="${f3(L)}" y1="${y}" x2="${f3(R)}" y2="${y}"/><line x1="${f3(L)}" y1="${y - 3.5}" x2="${f3(L)}" y2="${y + 3.5}"/><line x1="${f3(R)}" y1="${y - 3.5}" x2="${f3(R)}" y2="${y + 3.5}"/></g>`;
      }
    });
    svg.setAttribute('width', f3(W)); svg.setAttribute('height', Hs); svg.setAttribute('viewBox', `0 0 ${f3(W)} ${Hs}`);
    svg.innerHTML = `<defs><filter id="${gid}" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="${big ? 2.6 : 1.6}"/></filter></defs>${bays}${glow}${dim}`;
  }
  /* A bay drawn from its steps (data-steps): exactly ONE rib per step, evenly spaced across the bay (each step owns an
   * equal slot, its rib in the middle of it) — no groups, no doubled ribs, no caps. The state is the rib's ink only,
   * the same states (and colours) as the map's circles:
   *   done          solid ink                          partly done   ink up to the share done, then light grey
   *   working now   accent, carrying the node with      waiting       warm, its node ringed
   *                 its soft organic glow               skipped       dashed grey (looks skipped: dashed warning)
   *   up next       mid grey                            not started   light grey (both clearly visible, ≥ 3:1)
   * Steps are "kind:share" (an old third field is ignored); data-names holds "Step · state" per rib (the tooltip). */
  /* the dot at a rib's tip: the map's node vocabulary in miniature (the same colour tokens as graph.js — --accent is
   * the map's living halo, --wait-node its waiting halo, --node-orbit its up-next orbit), so both read alike:
   *   done        a small hard-baked black dot (crisp disc + fine concentric ring, no halo)
   *   partly done a black dot (the rib shows the level)      up next      a grey dot in a thin orbit ring
   *   not started a small grey dot                           skipped      a dashed outline (looks skipped: warning)
   *   working now a blue dot in a small soft halo (breathes)  waiting      an amber dot with a ring
   * z scales it (the header bar 1, the compact bar and the pieces track smaller). */
  function nodeDot(kind, x, y, z = 1) {
    const C = (cls, r) => `<circle class="nd ${cls}" cx="${f3(x)}" cy="${f3(y)}" r="${f3(r * z)}"/>`;
    if (kind === 'done') return C('nd-bake', 3.3) + C('nd-done', 2);
    if (kind === 'partial') return C('nd-partial', 2);
    if (kind === 'next') return C('nd-orbit', 4) + C('nd-next', 1.8);
    if (kind === 'skipped' || kind === 'missing') return C(`nd-skip nd-${kind}`, 2.2);
    if (kind === 'current') return `<g class="nd-live">${C('nd-halo', 5.2)}</g>` + C('nd-now', 2.9);
    if (kind === 'blocked') return C('nd-ring', 4.5) + C('nd-wait', 2.7);
    return C('nd-later', 1.6);
  }
  const parseSteps = (t) => String(t).split('|').filter(Boolean).map((x) => { const [k, f] = x.split(':'); return { k, f: +f || 0 }; });
  function stepBay(el, i, L, R, bayKind, c, W, base, Fx, D, big, gid, ribs) {
    const steps = parseSteps(el.dataset.steps);
    const names = String(el.dataset.names || '').split('|');
    const m = steps.length;
    const slot = (R - L) / Math.max(1, m);
    const tipOf = (x) => { const h = c.H * archH(x / W, c), dx = x - Fx, len = Math.hypot(dx, D); return [x + (dx / len) * h, base - (D / len) * h]; };
    const ln = (x, tx, ty, cls, q = 1) => `<line class="${cls}" x1="${f3(x)}" y1="${base}" x2="${f3(x + (tx - x) * q)}" y2="${f3(base + (ty - base) * q)}"/>`;
    let g = '', glow = '';
    const tips = [];
    let spineTo = null;
    steps.forEach((st, si) => {
      const kind = st.k;
      const x = L + slot * (si + 0.5);
      const [tx, ty] = tipOf(x);
      tips.push([tx, ty]);
      if (kind === 'partial') g += ln(x, tx, ty, 'rib s-later') + (st.f > 0 ? ln(x, tx, ty, 'rib s-fill', Math.max(0.15, st.f)) : '');
      else g += ln(x, tx, ty, `rib s-${kind}${kind === 'current' || kind === 'blocked' ? ' front' : ''}`);
      if (kind !== 'later' && kind !== 'next') spineTo = x;
      glow += nodeDot(kind, tx, ty, big ? 1 : c.H > 20 ? 0.8 : 0.66);
      if (ribs) ribs.push({ x, tx, ty, w: slot, el, name: names[si] || '' });
    });
    const pts = (a) => a.map(([x, y]) => `${f3(x)},${f3(y)}`).join(' ');
    const bay = `<g class="bay rk-${bayKind} is-steps" data-i="${i}"><polyline class="cable" points="${pts(tips)}"/>`
      + `<line class="spine" x1="${f3(L)}" y1="${base}" x2="${f3(R)}" y2="${base}"/>`
      + (spineTo != null ? `<line class="spine on" x1="${f3(L)}" y1="${base}" x2="${f3(spineTo)}" y2="${base}"/>` : '')
      + `<line class="abut" x1="${f3(L)}" y1="${base - 2}" x2="${f3(L)}" y2="${base + 3.5}"/><line class="abut" x1="${f3(R)}" y1="${base - 2}" x2="${f3(R)}" y2="${base + 3.5}"/>`
      + g + '</g>';
    return { bay, glow: `<g class="nds">${glow}</g>` };
  }
  // the steps of a phase as the span draws them (see stepBay): the list's own states. The per-piece loop (the build
  // phase) gets one rib per loop step too, aggregated over the pieces: done when every piece is through it, partly
  // done (ink up to the share of pieces through it) when some are, and the piece being built gives the live state
  // (working now / waiting / up next) of the step it is at
  const SKIND = { done: 'done', current: 'current', blocked: 'blocked', next: 'next', later: 'later', skipped: 'skipped', notneeded: 'skipped', missing: 'missing' };
  const RIB_SAY = { done: 'Done', current: 'Working now', blocked: 'Waiting for you', next: 'Up next', later: 'Not started', skipped: 'Skipped', missing: 'Looks skipped' };
  function phaseSteps(p) {
    const sl = slices();
    if (p.isLoop && sl.length) {
      const cur = p.items.find((it) => it.children && it.children.length);
      return p.stages.map((s) => {
        const rest = s.id === 'drift' ? sl.slice(1) : sl;
        const through = rest.filter((x) => x.done || (x.steps && (s.id === 'drift' ? Object.values(x.steps).some(Boolean) : x.steps[s.id]))).length;
        const f = p.status === 'done' ? 1 : rest.length ? through / rest.length : 1;
        const ch = cur && cur.children.find((c) => c.id === s.id);
        const k = ch && ['current', 'blocked', 'next'].includes(ch.status) ? ch.status : f >= 1 ? 'done' : f > 0 ? 'partial' : p.status === 'missing' ? 'missing' : 'later';
        const say = k === 'partial' || (k !== 'done' && through) ? `${RIB_SAY[k] || 'Partly done'}${rest.length ? ` · ${through} of ${rest.length} pieces through` : ''}` : RIB_SAY[k];
        return { k, f, s, say };
      });
    }
    return p.items.map((it) => { const k = SKIND[it.status] || 'later'; return { k, f: it.status === 'done' ? 1 : 0, s: it.stage, say: RIB_SAY[k] }; });
  }
  const stepsAttr = (list) => list.map((x) => `${x.k}:${f3(x.f)}`).join('|');
  const namesAttr = (list) => list.map((x) => `${(x.s && x.s.title) || ''} · ${x.say || RIB_SAY[x.k] || ''}`.replace(/\|/g, '/')).join('|');
  const stepsSay = (list) => { const d = list.filter((x) => x.k === 'done' || x.k === 'skipped').length; return `${d} of ${list.length} steps done`; };
  // pointing at or focusing a bay's button lifts its hairlines (the drawing sits under the buttons); pointing at a rib
  // (or focusing a phase) shows a tiny tooltip "Step name · state" over that rib
  function ribTip(box, rib) {
    let t = box.querySelector(':scope > .rib-tip');
    if (!rib) { if (t) t.hidden = true; return; }
    if (!t) { t = document.createElement('span'); t.className = 'rib-tip'; t.setAttribute('aria-hidden', 'true'); box.appendChild(t); }
    const pre = rib.el.dataset.ribPre ? rib.el.dataset.ribPre + ' · ' : '';
    t.textContent = pre + rib.name;
    t.hidden = false;
    const bw = box.getBoundingClientRect().width, w = t.offsetWidth;
    t.style.left = `${Math.round(Math.max(-4, Math.min(bw - w + 4, rib.tx - w / 2)))}px`;
    t.style.top = `${Math.round(rib.ty - t.offsetHeight - 7)}px`;
  }
  function spanHover(e) {
    const el = e.target.closest && e.target.closest('[data-arc]');
    const box = el ? el.closest('.spanbox') : e.target.closest && e.target.closest('.spanbox');
    if (!box) return;
    const i = el ? [...box.querySelectorAll('[data-arc]')].indexOf(el) : -1;
    const on = e.type === 'pointerover' || e.type === 'focusin';
    box.querySelectorAll('.span .bay').forEach((g) => g.classList.toggle('is-hover', on && +g.dataset.i === i));
    if (!on) { ribTip(box, null); return; }
    if (e.type === 'focusin' && el && box._ribs && box.classList.contains('progress')) {
      // the keyboard: the phase's step that matters most (working / waiting, else the first one not done)
      const own = box._ribs.filter((r) => r.el === el);
      const pick = own.find((r) => /Working now|Waiting for you/.test(r.name)) || own.find((r) => !/· Done$/.test(r.name)) || own[own.length - 1];
      if (pick && el.matches(':focus-visible')) ribTip(box, pick);
    }
  }
  ['pointerover', 'pointerout', 'focusin', 'focusout'].forEach((t) => document.addEventListener(t, spanHover));
  document.addEventListener('pointermove', (e) => {
    const box = e.target.closest && e.target.closest('.spanbox');
    if (!box || !box._ribs || !box._ribs.length || e.pointerType === 'touch') return;
    const b = box.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    let best = null;
    box._ribs.forEach((r) => { const d = r.dot ? Math.hypot(r.tx - x, r.ty - y) : Math.abs(r.x - x); if (!best || d < best.d) best = { d, r }; });
    ribTip(box, best && best.d <= (best.r.dot ? best.r.w : Math.max(5, best.r.w / 2)) ? best.r : null);
  });
  // the drawing follows the boxes it is measured from: the bar, and each phase segment while its flex-grow transition
  // runs (a focus change interrupted by a hidden tab settles on the final sizes, not a mid-transition frame)
  const spanRO = window.ResizeObserver ? new ResizeObserver((es) => new Set(es.map((e) => e.target.closest('.spanbox'))).forEach((b) => b && drawSpan(b))) : null;
  function drawSpans() {
    if (spanRO) spanRO.disconnect();
    document.querySelectorAll('.spanbox').forEach((b) => {
      drawSpan(b);
      if (spanRO) { spanRO.observe(b); b.querySelectorAll('.seg-item').forEach((li) => spanRO.observe(li)); }
    });
  }
  document.addEventListener('transitionend', (e) => {
    const b = e.propertyName === 'flex-grow' && e.target.closest && e.target.closest('.spanbox');
    if (b) drawSpan(b);
  });
  /* The phase bar as planets and moons — the map's node vocabulary: every phase a point (a "planet": done hard-baked
   * black, working now blue with its living halo, waiting amber and ringed, up next with an orbit, ahead small grey),
   * joined by one thin quiet line (ink as far as the work has come); its steps small points ("moons") on a thin orbit
   * ring round it, each in its own state. Focus + context (FX, graph mode, while a step's cell or a phase card is open
   * on the map): that phase's segment widens to take most of the bar, its moons leave the orbit and line up along the
   * line, each with its short name and only time and sequence — when it ran (start → end, or "running 19 min"), how
   * long, how many helper runs, a small mark where you decided something — the clicked step emphasised; the other
   * phases shrink to small planets with tiny moons. The drawing is measured from the real segment boxes every frame of
   * the change, so it follows the segments' own widening. */
  let FX = null;            // { phase, stage } the map's open cell / phase card
  const easeIO = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const PKIND = (p) => (p.status === 'done' ? 'done' : p.status === 'current' ? 'current' : p.status === 'blocked' ? 'blocked' : p.status === 'missing' ? 'missing' : p.view === 'next' ? 'next' : 'later');
  // Each phase has its own body, more elaborate the further the pipeline goes (01 a bare dot … 06 rings, ticks and a
  // double rim); the state still speaks through colour and halo, so a finished bar still reads 01 → 06.
  // a phase body: the map's step drawing (graph.js planetSvg) - the header's planets and the map's steps are one form
  const planetSvg = (kind, x, y, r, level = 0) => (window.ItineraryGraph ? window.ItineraryGraph.planetSvg(kind, x, y, r, level) : '');
  // a step's time and sequence, from state.json only (no relations, files or decision text)
  // durations, compact (the bar is narrow): 7 min · 4h 18m · 2d 3h
  const durS = (ms) => {
    if (ms == null || isNaN(ms) || ms < 0) return '';
    const m = Math.round(ms / 60000), h = Math.floor(m / 60);
    return m < 1 ? '<1 min' : m < 60 ? `${m} min` : h < 24 ? `${h}h${m % 60 ? ` ${m % 60}m` : ''}` : `${Math.floor(h / 24)}d${h % 24 ? ` ${h % 24}h` : ''}`;
  };
  const dayRange = (a, b) => {
    const A = new Date(a), B = new Date(b);
    if (A.getMonth() === B.getMonth() && A.getFullYear() === B.getFullYear()) return `${A.getDate()}–${fmtShortDay(b)}`;
    return `${fmtShortDay(a)} → ${fmtShortDay(b)}`;
  };
  function stepTime(s) {
    const st = stState(s.id), runs = allRuns().filter((r) => r.stage === s.id);
    const running = runs.filter((r) => r.status === 'running' && valid(r.start)).map((r) => r.start).sort()[0];
    const starts = [st.started, ...runs.map((r) => r.start)].filter(valid).sort(), ends = [st.finished, ...runs.map((r) => r.end)].filter(valid).sort();
    const a = starts[0], b = ends[ends.length - 1];
    const ss = stageStatus(s.id);
    let when = '', dur = '';
    if (running) { when = `running ${durS(Math.max(0, nowMs() - Date.parse(running)))}`; dur = a ? `from ${fmtShortDay(a)}` : ''; }
    else if (a && b && ss === 'done') {
      when = sameDay(a, b) ? `${fmtShortDay(a)} ${fmtClock(a)}–${fmtClock(b)}` : dayRange(a, b);
      dur = Date.parse(b) > Date.parse(a) ? durS(Date.parse(b) - Date.parse(a)) : '';
    } else if (a) when = `from ${fmtShortDay(a)} ${fmtClock(a)}`;
    else when = { done: 'done', current: 'now', blocked: 'waiting for you', next: 'up next', skipped: 'skipped', notneeded: 'not needed', missing: 'looks skipped' }[ss] || 'not started';
    const decided = (st.decisions || []).some((d) => d.answered);
    return { when, dur, runs: runs.length ? plural(runs.length, 'run') : '', decided };
  }
  function drawOrbits(box) {
    const svg = box.querySelector(':scope > .span');
    const segs = [...box.querySelectorAll('[data-arc]')];
    if (!svg || !segs.length || !M) return;
    const br = box.getBoundingClientRect();
    if (!br.width) return;
    const W = br.width, bar = box.dataset.span === 'bar';
    const zone = parseFloat(getComputedStyle(segs[0]).paddingTop) || (bar ? 88 : 45);
    const fxPid = bar && FX && box.classList.contains('is-fx') ? FX.phase : null;
    if (box._t == null) box._t = fxPid ? 1 : 0;
    const t = easeIO(box._t);
    const lerp = (a, b) => a + (b - a) * t;
    const y = bar ? lerp(zone / 2, 22) : zone / 2 - 1;
    const base = bar ? { r: 6, rho: 21, z: 0.8 } : { r: 4.4, rho: 13, z: 0.6 };
    let lines = '', bodies = '', html = '';
    box._ribs = [];
    const P = segs.map((el, i) => {
      const r = el.getBoundingClientRect(), p = M.phases[i];
      const on = !!fxPid && p.ph.id === fxPid;
      const L = r.left - br.left, R = r.right - br.left;
      const rr = fxPid ? lerp(base.r, on ? 7 : 4.2) : base.r, rho = fxPid ? lerp(base.rho, on ? 12 : 9.5) : base.rho;
      const cxO = L + base.rho + 3, cxF = L + rho + 3;
      return { el, p, on, L, R, r: rr, rho, x: fxPid ? lerp(cxO, cxF) : cxO, kind: PKIND(p) };
    });
    // the quiet line between the planets (ink as far as the work has come)
    P.forEach((a, i) => {
      const b = P[i + 1];
      if (!b) return;
      const x0 = a.x + a.rho + 4, x1 = b.x - b.rho - 4;
      if (x1 > x0) lines += `<line class="pl-line${a.kind === 'done' ? ' on' : ''}" x1="${f3(x0)}" y1="${f3(y)}" x2="${f3(x1)}" y2="${f3(y)}"/>`;
    });
    P.forEach((a) => {
      const steps = phaseSteps(a.p), m = steps.length;
      const names = String(a.el.dataset.names || '').split('|');
      const ringOp = a.on ? 1 - t : 1;
      let moons = '', track = '';
      if (ringOp > 0.02) track += `<circle class="pl-orb" cx="${f3(a.x)}" cy="${f3(y)}" r="${f3(a.rho)}" opacity="${f3(ringOp)}"/>`;
      // where the moons go when lined up: evenly along the rest of the segment
      const x0 = a.x + a.r + 24, span = Math.max(10, a.R - x0 - 2), slot = span / Math.max(1, m);
      let lastOn = null, lastX = x0;
      steps.forEach((st, j) => {
        const th = -Math.PI / 2 + (j / Math.max(1, m)) * Math.PI * 2;
        const ox = a.x + Math.cos(th) * a.rho, oy = y + Math.sin(th) * a.rho;
        const lx = x0 + slot * j + 4;
        const mx = a.on ? ox + (lx - ox) * t : ox, my = a.on ? oy + (y - oy) * t : oy;
        const hit = a.on && !!FX && !!st.s && FX.stage === st.s.id;
        const z = a.on ? lerp(base.z, hit ? 1.55 : 1.1) : fxPid ? lerp(base.z, 0.5) : base.z;
        moons += `<g class="moon${hit ? ' is-hit' : ''}">${nodeDot(st.k, mx, my, z)}</g>`;
        if (st.k !== 'later' && st.k !== 'next') lastOn = mx;
        lastX = mx;
        box._ribs.push({ x: mx, tx: mx, ty: my, w: Math.max(5, Math.min(9, a.on ? slot / 2 : a.rho * 0.45)), el: a.el, name: names[j] || '', dot: true });
        if (a.on && t > 0.55 && st.s) {
          const T = stepTime(st.s);
          html += `<div class="fx-step${hit ? ' is-hit' : ''} k-${esc(st.k)}" style="left:${f3(lx - 4)}px;width:${f3(Math.max(40, slot - 8))}px;opacity:${f3((t - 0.55) / 0.45)}">`
            + `<b>${esc(st.s.short || st.s.title)}</b><span>${esc(T.when)}</span>`
            + `<span>${esc([T.dur, T.runs].filter(Boolean).join(' · '))}${T.decided ? '<i class="fx-dec" title="You decided something here"></i>' : ''}</span></div>`;
        }
      });
      // the focused phase: its moons on a short length of the line, ink up to the last one done / working
      if (a.on && t > 0.02) {
        const xa = a.x + a.r + 5;
        track += `<line class="pl-line" x1="${f3(xa)}" y1="${f3(y)}" x2="${f3(Math.max(xa, lastX))}" y2="${f3(y)}" opacity="${f3(t)}"/>`;
        if (lastOn != null) track += `<line class="pl-line on" x1="${f3(xa)}" y1="${f3(y)}" x2="${f3(Math.max(xa, lastOn))}" y2="${f3(y)}" opacity="${f3(t)}"/>`;
      }
      bodies += track + moons + planetSvg(a.kind, a.x, y, a.r, M.phases.indexOf(a.p));
    });
    svg.setAttribute('width', f3(W)); svg.setAttribute('height', zone); svg.setAttribute('viewBox', `0 0 ${f3(W)} ${zone}`);
    svg.innerHTML = `${lines}${bodies}`;
    let ov = box.querySelector(':scope > .fx-steps');
    if (bar && html) {
      if (!ov) { ov = document.createElement('div'); ov.className = 'fx-steps'; ov.setAttribute('aria-hidden', 'true'); box.appendChild(ov); }
      ov.style.top = `${f3(y + 10)}px`;
      ov.innerHTML = html;
    } else if (ov) ov.remove();
  }
  // focus + context: grow the phase of the map's open cell / phase card (or return to the overview)
  let fxAnim = null, fxGone = { at: -1e9, phase: null };
  function setFx(f) {
    if ((FX && f && FX.phase === f.phase && FX.stage === f.stage) || (!FX && !f)) return;
    // a cell closing as another opens (one click) counts as moving from that phase
    const prevPhase = (FX && FX.phase) || (performance.now() - fxGone.at < 120 ? fxGone.phase : null);
    if (!f) fxGone = { at: performance.now(), phase: FX && FX.phase };
    FX = f && graphMode() ? f : null;
    const box = document.querySelector('#hero .progress');
    if (!box) return;
    const on = !!FX && !!M && M.phases.some((p) => p.ph.id === FX.phase);
    box.classList.toggle('is-fx', on);
    box.querySelectorAll('.seg-item').forEach((li, i) => li.classList.toggle('is-fx-on', on && M.phases[i].ph.id === FX.phase));
    let from = box._t == null ? 0 : box._t;
    const to = on ? 1 : 0;
    // to another phase: the step names fade out while the segments slide over, then in again
    if (on && prevPhase && prevPhase !== FX.phase) from = Math.min(from, 0.45);
    cancelAnimationFrame(fxAnim);
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // another phase while one is open: the segments slide over, the drawing follows them
    const ms = still ? 0 : 520 * Math.max(0.3, Math.abs(to - from));
    const t0 = performance.now();
    const step = (now) => {
      const k = ms ? Math.min(1, (now - t0) / ms) : 1;
      box._t = from + (to - from) * k;
      drawOrbits(box);
      if (k < 1) fxAnim = requestAnimationFrame(step);
    };
    if (!ms) step(t0); else fxAnim = requestAnimationFrame(step);
  }

  // a step of the mini-stepper (the list's focus card): a moon on the card's hairline — the header's step points, the
  // map's node vocabulary, a little larger
  function stepRib(status) {
    const kind = SKIND[status] || 'later';
    return `<svg class="msrib rk-${kind}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${nodeDot(kind, 12, 23.5, 1.35)}</svg>`;
  }

  // The phase bar is also the way between phases: every bay is a button that opens its phase.
  // Two separate signals: the colour is the pipeline's state (done · now · waiting for you · later); the
  // dimension line and the set name mark the phase the page is showing (aria-current="page"). The live phase,
  // when it is not the one shown, is aria-current="step". One tab stop; Left/Right/Home/End move along it (see onKey).
  // ctx '' = the header; 'd' = the copy in the narrow detail bar (so phases are reachable from every view).
  const viewedSel = () => { const t = [...stack].reverse().find((e) => e.sel); return t ? t.sel : null; };
  const viewedPhase = () => (viewName() === 'list' ? null : phaseOfSel(viewedSel()));
  function progressBar(ctx) {
    const viewed = viewedPhase();
    const live = M.phases.find((p) => p.status === 'current' || p.status === 'blocked');
    const n = M.phases.length;
    let tab = M.phases.findIndex((p) => p.ph.id === viewed);
    if (tab < 0) tab = live ? live.index : 0;
    const segs = M.phases.map((p, i) => {
      const f = phaseFraction(p);
      const isViewed = p.ph.id === viewed;
      const st = STATUS[p.status] || '';
      const cur = isViewed ? ' aria-current="page"' : live && live.index === i ? ' aria-current="step"' : '';
      const ps = phaseSteps(p);
      let say = p.isLoop && slices().length ? `${slices().filter((x) => x.done).length} of ${slices().length} pieces done` : stepsSay(ps);
      const now = ps.find((x) => x.k === 'current' || x.k === 'blocked');
      if (now && now.s) say += `, ${now.k === 'blocked' ? 'waiting for you at' : 'working now on'} ${now.s.title}`;
      const fxOn = !ctx && FX && graphMode() && FX.phase === p.ph.id;
      return `<li class="seg-item${fxOn ? ' is-fx-on' : ''}"><button type="button" class="seg seg-${esc(markKey(p.status))}${isViewed ? ' is-viewed' : ''}" data-go="phase:${esc(p.ph.id)}" data-key="${ctx}seg:${esc(p.ph.id)}" data-seg data-arc data-st="${esc(p.status)}" data-f="${f3(f)}" data-steps="${esc(stepsAttr(ps))}" data-names="${esc(namesAttr(ps))}" tabindex="${i === tab ? 0 : -1}"
          aria-label="${esc(`Phase ${i + 1} of ${n}: ${p.ph.title} (${st}; ${say})`)}"${cur}>
          <span class="seg-label" aria-hidden="true"><span class="seg-n">${String(i + 1).padStart(2, '0')}</span><span class="seg-t">${esc(p.ph.short || shortTitle(p.ph))}</span></span></button></li>`;
    }).join('');
    const fx = !ctx && FX && graphMode() && M.phases.some((p) => p.ph.id === FX.phase);
    return `<nav class="progress spanbox${ctx ? ' progress-compact' : ''}${fx ? ' is-fx' : ''}" data-span="${ctx ? 'compact' : 'bar'}" aria-label="Phase progress"><svg class="span" aria-hidden="true" focusable="false"></svg><ol class="segs">${segs}</ol></nav>`;
  }
  // roving tab stop: the focused segment becomes the bar's one tab stop
  function rove(el) {
    if (!el || el.dataset.seg === undefined) return;
    el.closest('.segs').querySelectorAll('[data-seg]').forEach((b) => { b.tabIndex = b === el ? 0 : -1; });
  }

  // ───────── master: one rail of phases + one focus card ─────────
  const isSelected = (kind, id) => { const t = [...stack].reverse().find((e) => e.sel); return !!(t && t.sel.type === kind && t.sel.id === id); };

  function pieceFinished(id) {
    const ends = allRuns().filter((r) => r.slice === id && r.end).map((r) => r.end).sort();
    return ends[ends.length - 1] || null;
  }
  function phaseFinished(p) {
    const ends = (p.isLoop ? slices().map((x) => pieceFinished(x.id)) : p.items.map((it) => stState(it.id).finished)).filter(Boolean).sort();
    return ends[ends.length - 1] || null;
  }
  const PHASE_META = { current: 'Now', blocked: 'Needs you', next: 'Next', missing: 'Looks skipped' };
  function phaseMetaText(st, fin) {
    if (st === 'done') return `Done${fin ? ' · ' + fmtShortDay(fin) : ''}`;
    return PHASE_META[st] || '';
  }

  const runningFor = (stageId, sliceId) => allRuns().filter((r) => r.status === 'running' && (sliceId ? r.slice === sliceId : r.stage === stageId));

  // one line: who is working and for how long (or, when idle, what happened last)
  function whoLine(stageId, sliceId) {
    const running = runningFor(stageId, sliceId);
    if (running.length) {
      const names = [...new Set(running.map((r) => agentTitle(r.agent)))].join(' + ');
      const start = running.map((r) => r.start).filter(valid).sort()[0];
      return `<p class="focus-line"><span class="sr-only">Working now: </span>${esc(names)}${start ? ` · <span data-since="${esc(start)}"></span>` : ''}</p>`;
    }
    if (waitingNow()) return '';
    const last = allRuns().filter((r) => r.status === 'done' && r.end).sort((a, b) => Date.parse(b.end) - Date.parse(a.end))[0];
    return `<p class="focus-line">Nothing running right now${last ? ` · ${esc(agentTitle(last.agent))} finished <span data-ago="${esc(last.end)}"></span>` : ''}</p>`;
  }

  function waitLines(stageId) {
    if (!waitingNow()) return '';
    const open = (stState(stageId).decisions || []).filter((d) => !d.answered).map((d) => cap(plain(d.title)));
    const what = open.length === 1 ? open[0] : open.length ? `${open.length} questions` : humanWait(STATE.current.waiting_for);
    let h = `<p class="focus-wait"><strong>Waiting for you:</strong> ${esc(what)}</p>`;
    if (open.length > 1) h += `<ul class="focus-qs">${open.slice(0, 3).map((t) => `<li>${esc(t)}</li>`).join('')}${open.length > 3 ? `<li>and ${open.length - 3} more</li>` : ''}</ul>`;
    return h + '<p class="focus-line">Answer in the chat with Claude. This page updates by itself.</p>';
  }

  // the pieces as one slim segmented bar; each segment opens its piece (name on hover and focus)
  function piecesTrack(items) {
    const n = items.length;
    let d = 0, now = 0;
    items.forEach((it) => { if (it.status === 'done') d++; else if (it.status === 'current' || it.status === 'blocked') now++; });
    const caption = [`${d} done`, now ? `${now} in progress` : '', n - d - now > 0 ? `${n - d - now} to go` : ''].filter(Boolean).join(' · ');
    const segs = items.map((it) => {
      const label = `Piece ${it.index + 1} of ${n}: ${pieceTitle(it.piece)} (${STATUS[it.status] || it.status})`;
      const loop = loopIds().filter((x) => x !== 'drift');
      // one rib per step of the piece: the steps done are inked, the one under way leads (+0.5 = it is the front rib)
      const live = it.status === 'current' || it.status === 'blocked';
      const ds = it.piece && it.piece.steps ? loop.filter((id) => it.piece.steps[id]).length : 0;
      const pf = it.status === 'done' ? 1 : Math.min(1, (ds + (live ? 0.5 : 0)) / Math.max(1, loop.length));
      // the piece's own steps (the piece being built: their live states; the others: done or not yet)
      const ps = loopIds().map((id) => stageById(id)).filter(Boolean).map((stg) => {
        const ch = (it.children || []).find((c) => c.id === stg.id);
        const k = ch ? (SKIND[ch.status] || 'later') : it.status === 'done' ? 'done' : stg.id === 'drift' && it.index === 0 ? 'skipped'
          : it.piece && it.piece.steps && (stg.id === 'drift' ? Object.values(it.piece.steps).some(Boolean) : it.piece.steps[stg.id]) ? 'done' : it.status === 'missing' ? 'missing' : 'later';
        return { k, f: k === 'done' ? 1 : 0, s: stg };
      });
      return `<button type="button" class="tseg tseg-${esc(markKey(it.status))}" data-go="piece:${esc(it.id)}" data-el="piece:${esc(it.id)}" data-key="tseg:${esc(it.id)}" data-tip="${esc(label)}" aria-label="${esc(label)}" data-arc data-st="${esc(it.status)}" data-f="${f3(pf)}" data-n="${loop.length}" data-steps="${esc(stepsAttr(ps))}" data-names="${esc(namesAttr(ps))}" data-rib-pre="${esc(`Piece ${it.index + 1}`)}"></button>`;
    }).join('');
    return `<div class="focus-track"><span class="track spanbox" data-span="track" role="group" aria-label="Pieces"><svg class="span" aria-hidden="true" focusable="false"></svg>${segs}</span><span class="track-cap">${esc(caption)}</span></div>`;
  }

  // the one card under the current phase: what exactly is happening (no nested lists)
  function focusCard(p) {
    if (!STATE) return '';
    const c = STATE.current;
    const cs = M.curSlice;
    const wait = waitingNow();
    const pieceIt = p.isLoop && cs ? p.items.find((it) => it.kind === 'piece' && it.id === cs.id) : null;
    let head, body = '', target, sel;
    if (pieceIt) {
      target = `piece:${cs.id}`; sel = isSelected('piece', cs.id);
      head = `<span class="focus-kicker">Piece ${pieceIt.index + 1} of ${p.items.length} ·</span> ${esc(pieceTitle(cs))}`;
      body += `<ol class="ministep" aria-label="Steps for this piece">${pieceIt.children.map((ch, ci, all) =>
        `<li class="ms ms-${esc(markKey(ch.status))}">${stepRib(ch.status, ci, all.length)}<span class="ms-label" aria-hidden="true">${esc(shortTitle(ch.stage))}</span><span class="sr-only">${esc(ch.stage.title)}: ${esc(STATUS[ch.status] || ch.status)}</span></li>`).join('')}</ol>`;
      body += whoLine(c.stage, cs.id) + waitLines(c.stage) + piecesTrack(p.items);
    } else {
      const s = stageById(c.stage) || { id: c.stage, title: c.stage };
      target = `stage:${s.id}`; sel = isSelected('stage', s.id);
      const k = p.items.findIndex((it) => it.id === s.id);
      head = (p.items.length > 1 && k >= 0 ? `<span class="focus-kicker">Step ${k + 1} of ${p.items.length} ·</span> ` : '') + esc(s.title);
      if (s.id === 'iterate' && !wait && !runningFor('iterate').length) body += '<p class="focus-line">Describe the next change in the chat with Claude.</p>';
      else body += whoLine(s.id) + waitLines(s.id);
    }
    return `<div class="focus${wait ? ' is-waiting' : ''}${sel ? ' is-selected' : ''}">
        <button type="button" class="focus-main" data-go="${esc(target)}" data-el="${esc(target)}" data-key="focus" data-nav><span class="focus-head">${head}</span>${ICON.next}</button>
        ${body}
      </div>`;
  }

  // ───────── plain mode: the regions instead of the phase rail ─────────
  const regionLabel = (key) => { const r = structIndex().region.get(key); return r ? r.el.label : key; };
  const recentDays = () => (STATE && STATE.structure && STATE.structure.recent_days) || 14;
  const regionState = (el) => (el && el.recent ? 'current' : 'later');
  // what the structure left out: said once, under the list (never a silent cut)
  function truncationNote() {
    const t = STATE && STATE.structure && STATE.structure.truncated;
    if (!t) return '';
    const parts = [];
    if (t.files) parts.push(`${t.files.kept.toLocaleString()} of ${t.files.total.toLocaleString()} files`);
    if (t.regions) parts.push(`${t.regions.kept} of ${t.regions.total} regions`);
    if (t.relations) parts.push(`the ${t.relations.kept.toLocaleString()} best-evidenced of ${t.relations.total.toLocaleString()} connections`);
    if (t.walk) parts.push(`the first ${t.walk.stopped_after.toLocaleString()} entries of the folder tree`);
    return parts.length ? `<p class="foot-note">A large project: this shows ${esc(parts.join(', '))}.</p>` : '';
  }
  function renderRegions() {
    const X = structIndex();
    let h = '<ol class="phases regions">';
    for (const r of X.regions) {
      const e = r.el, st = regionState(e), key = `region:${r.key}`, last = e.time && e.time.finished;
      const meta = [plural(e.file_count || r.files.length, 'file'), valid(last) ? fmtShortDay(last) : ''].filter(Boolean).join(' · ');
      h += `<li class="phase phase-${st}">
        <button type="button" class="prow${isSelected('region', r.key) ? ' is-selected' : ''}" data-go="${esc(key)}" data-el="${esc(e.id)}" data-key="${esc(key)}" data-nav>
          ${mark(st, 'node')}<span class="prow-title">${esc(e.label)}</span><span class="sr-only">: ${esc(plural(e.file_count || r.files.length, 'file'))}${valid(last) ? ', last change ' + esc(fmtDay(last)) : ''}${e.recent ? `, changed in the last ${recentDays()} days` : ''}</span>
          <span class="prow-meta" aria-hidden="true">${esc(meta)}</span>${ICON.next}
        </button></li>`;
    }
    h += '</ol>';
    const S = (STATE && STATE.structure) || {};
    if (!X.regions.length) h = `<p class="detail-empty">${esc(S.error ? `Could not read the project's structure (${S.error}).` : 'No project files found.')}</p>`;
    $('steps').innerHTML = h;
    $('master-foot').innerHTML = `<ul class="legend" aria-label="What the marks mean">
        <li>${mark('current', 'mark-xs')}${esc(`changed in the last ${recentDays()} days`)}</li><li>${mark('later', 'mark-xs')}quiet</li>
      </ul>${truncationNote()}
      <p class="foot-note">Read from the project's own files and its git history. Nothing is typed in by hand.</p>`;
  }

  function renderMaster() {
    if (!CAT) return;
    if (!M) M = buildModel();
    const skip = document.querySelector('.skip');
    if (skip) skip.textContent = softwareMode() ? 'Skip to the regions' : 'Skip to the phases';
    if (softwareMode()) { renderRegions(); return; }
    let h = '<ol class="phases">';
    for (const p of M.phases) {
      const st = p.view;
      const active = st === 'current' || st === 'blocked';
      const key = `phase:${p.ph.id}`;
      const sel = isSelected('phase', p.ph.id);
      const fin = st === 'done' ? phaseFinished(p) : null;
      h += `<li class="phase phase-${esc(markKey(st))}">
        <button type="button" class="prow${sel ? ' is-selected' : ''}" data-go="${esc(key)}" data-el="${esc(key)}" data-key="${esc(key)}" data-nav${active ? ' aria-current="step"' : ''}>
          ${mark(st, 'node')}<span class="prow-title">${esc(p.ph.title)}</span><span class="sr-only">: ${esc(STATUS[st] || st)}${fin ? ', ' + esc(fmtDay(fin)) : ''}</span>
          <span class="prow-meta" aria-hidden="true">${esc(phaseMetaText(st, fin))}</span>${ICON.next}
        </button>${active ? focusCard(p) : ''}</li>`;
    }
    h += '</ol>';
    $('steps').innerHTML = h;
    drawSpans();
    const otherOpen = !!document.querySelector('.other-files[open]');
    $('master-foot').innerHTML = `<ul class="legend" aria-label="What the marks mean">
        ${['done', 'current', 'blocked', 'next', 'later'].map((s) => `<li>${mark(s, 'mark-xs')}${esc(STATUS[s])}</li>`).join('')}
      </ul>
      <p class="foot-note">Everything here is read from the project's own files and from a log of which helpers ran. Nothing is typed in by hand.</p>`
      + ((STATE && (STATE.other_files || []).length)
        ? `<details class="other-files" data-k="other-files"${otherOpen ? ' open' : ''}><summary>Other project files (${STATE.other_files.length})</summary>
            <p class="foot-note">Files the pipeline wrote that do not belong to a particular step.</p>${groupFiles(STATE.other_files)}</details>` : '');
  }

  // ───────── detail ─────────
  function renderDetail(opts = {}) {
    const el = $('detail');
    const t = top();
    const openDetails = new Set([...el.querySelectorAll('details[open][data-k]')].map((d) => d.dataset.k));
    const sc = scroller();
    const keep = opts.scroll == null ? sc.scrollTop : opts.scroll;
    if (!t) {
      el.innerHTML = isWide() ? `<div class="detail-empty"><p>${softwareMode() ? 'Choose a region on the left to see its files.' : 'Choose a step on the left to see what happened there.'}</p></div>` : '';
      return;
    }
    if (LENS_PANE && !t.lens) { LENS_PANE.destroy(); LENS_PANE = null; }
    if (t.lens) { renderLensPane(t, opts); return; }
    if (t.file) { renderReader(t.file); if (opts.focus) focusTitle(); return; }
    const body = t.sel.type === 'region' ? regionDetail(t.sel.id) : t.sel.type === 'piece' ? pieceDetail(t.sel.id) : t.sel.type === 'phase' ? phaseDetail(t.sel.id) : stageDetail(t.sel.id);
    el.innerHTML = detailBar() + `<article class="detail-inner">${navTop(t.sel)}${body}${pagerBottom(t.sel)}</article>`;
    drawSpans();
    el.querySelectorAll('details[data-k]').forEach((d) => { if (openDetails.has(d.dataset.k)) d.open = true; });
    if (opts.scroll != null || viewName() !== 'list') sc.scrollTop = keep;
    const fk = opts.focusKey && el.querySelector(`[data-key="${CSS.escape(opts.focusKey)}"]:not([disabled])`);
    if (fk) fk.focus({ preventScroll: true });
    else if (opts.focus) focusTitle();
    tick();
  }
  function focusTitle() { const h = $('detail-title'); if (h) h.focus({ preventScroll: true }); }

  function detailBar() {
    // Back names the level it returns to, as the trail does (the level below this one; a page-picked detail has none)
    const L = levels();
    const prev = stack.length && !autoSel ? L[L.length - 2] : null;
    const label = prev ? prev.label : graphMode() ? 'Map' : !isWide() ? 'Overview' : null;
    if (!label) return '';
    // narrow: the header (and its phase bar and trail) is hidden while a detail is open, so they come along here
    const bar = !isWide() && !graphMode() && STATE && M && !softwareMode() ? progressBar('d') : '';
    const trail = L.length ? trailHtml(L) : '';
    return `<div class="detail-bar"><div class="detail-bar-row"><button type="button" class="back" data-back aria-label="Back to ${esc(label)}">${ICON.back}<span>${esc(label)}</span></button>${!isWide() && !graphMode() ? `<span class="bar-project">${esc(projectName())}</span>` : ''}</div>${bar}<div class="where">${trail}</div></div>`;
  }

  // ───────── moving between phases, steps and pieces ─────────
  // up = the phase a step or piece belongs to; prev / next = the neighbouring phase, step (same phase) or piece.
  // At the first / last step or piece the neighbour is the previous / next phase, so Next walks the whole way.
  function neighbours(sel) {
    const phases = CAT.phases;
    const pi = phases.findIndex((p) => p.id === phaseOfSel(sel));
    if (pi < 0) return null;
    const phaseLink = (i, dir) => {
      const p = phases[i];
      return p ? { go: `phase:${p.id}`, kind: `${dir} phase`, title: p.title, short: p.short || shortTitle(p), num: i + 1 } : null;
    };
    if (sel.type === 'phase') return { pos: `Phase ${pi + 1} of ${phases.length}`, prev: phaseLink(pi - 1, 'Previous'), next: phaseLink(pi + 1, 'Next') };
    let list, noun;
    if (sel.type === 'piece') {
      noun = 'piece';
      list = slices().map((x, k) => ({ go: `piece:${x.id}`, title: `Piece ${k + 1} · ${pieceTitle(x)}` }));
    } else {
      noun = 'step';
      list = CAT.stages.filter((s) => s.phase === phases[pi].id).map((s) => ({ go: `stage:${s.id}`, title: s.title }));
    }
    const i = list.findIndex((x) => x.go === `${sel.type}:${sel.id}`);
    if (i < 0) return { up: phaseLink(pi, ''), pos: '', prev: phaseLink(pi - 1, 'Previous'), next: phaseLink(pi + 1, 'Next') };
    const at = (k, dir) => (list[k] ? Object.assign({ kind: `${dir} ${noun}` }, list[k]) : phaseLink(dir === 'Previous' ? pi - 1 : pi + 1, dir));
    return { up: phaseLink(pi, ''), pos: `${cap(noun)} ${i + 1} of ${list.length}`, prev: at(i - 1, 'Previous'), next: at(i + 1, 'Next') };
  }

  // top of every detail: where this sits (a link up to its phase) and small previous / next buttons
  function navTop(sel) {
    const n = neighbours(sel);
    if (!n) return '';
    const isPhase = sel.type === 'phase';
    const left = n.up
      ? `<button type="button" class="crumb" data-go="${esc(n.up.go)}" data-move="up" data-key="nav-up" aria-label="${esc(`Up to phase ${n.up.num}: ${n.up.title}`)}" title="Show this phase and all its steps">${ICON.up}<span>Phase ${n.up.num} · ${esc(n.up.title)}</span></button>`
      : `<p class="eyebrow dnav-pos-phase">${esc(n.pos)}</p>`;
    const btn = (x, dir) => {
      const icon = dir === 'prev' ? ICON.back : ICON.next;
      if (!x) return `<button type="button" class="pg" disabled aria-label="${dir === 'prev' ? 'No previous phase: this is the first' : 'No next phase: this is the last'}">${icon}</button>`;
      // phases: their short names fit; steps and pieces: arrows, the full name in the tooltip and the pager below
      const text = isPhase ? `<span class="pg-text">${esc(x.short)}</span>` : '';
      return `<button type="button" class="pg${isPhase ? ' pg-named' : ''}" data-go="${esc(x.go)}" data-move="side" data-key="nav-top-${dir}" aria-label="${esc(`${x.kind}: ${x.title}`)}" title="${esc(`${x.kind}: ${x.title}`)}">${dir === 'prev' ? icon + text : text + icon}</button>`;
    };
    return `<nav class="dnav" aria-label="${isPhase ? 'Phases' : 'Where this is'}">${left}<span class="dnav-pager">${!isPhase && n.pos ? `<span class="dnav-pos">${esc(n.pos)}</span>` : ''}${btn(n.prev, 'prev')}${btn(n.next, 'next')}</span></nav>`;
  }

  // bottom of every detail: the neighbours with their full names
  function pagerBottom(sel) {
    const n = neighbours(sel);
    if (!n || (!n.prev && !n.next)) return '';
    const card = (x, dir) => x
      ? `<button type="button" class="pager-btn pager-${dir}" data-go="${esc(x.go)}" data-move="side" data-key="nav-bot-${dir}" aria-label="${esc(`${x.kind}: ${x.title}`)}">
          <span class="pager-kind">${dir === 'prev' ? ICON.back : ''}${esc(x.kind)}${dir === 'next' ? ICON.next : ''}</span><span class="pager-title">${esc(x.title)}</span></button>`
      : '';
    return `<nav class="pager" aria-label="Previous and next">${card(n.prev, 'prev')}${card(n.next, 'next')}</nav>`;
  }

  function factsHtml(sid, e) {
    const out = [];
    for (const f of e.facts || []) {
      if (/^Candidates compared$/i.test(f.label)) continue;              // shown in the decision card
      if (sid === 'review' || (sid === 'slice-plan' && f.label === 'Pieces')) continue;
      let label = String(f.label).replace(/^(?:[A-Z]{1,3}-\d+|S\d+[a-z]?)\s+/, '');
      if (/^Gate A$/i.test(label)) label = 'Priority questions';
      label = cap(label.replace(/^Background:\s*/i, 'Background read: ').replace(/^Architect's recommendation$/i, 'Recommendation'));
      const raw = String(f.value || '');
      let val;
      if (raw.includes(' · ') && /(?:^|·\s)(?:[A-Z]{1,3}-?\d+[a-z]?|[A-D])\s*:/.test(raw)) {
        val = '<ul class="plain-list">' + raw.split(' · ').map((v) => `<li>${md(stripParen(stripIdPrefix(v)) || v)}</li>`).join('') + '</ul>';
      } else {
        val = factValue(stripIdPrefix(raw));
      }
      out.push(`<div class="fact"><dt>${esc(label)}</dt><dd>${val}</dd></div>`);
    }
    return out.length ? `<dl class="facts">${out.join('')}</dl>` : '';
  }

  // one fact value: dates in words, "(inferred)"-style provenance as a quiet tag, slugs as words
  const PROVENANCE = { inferred: 'inferred', stated: 'you said so', answered: 'you answered', locked: 'fixed', assumed: 'assumed', confirmed: 'you confirmed' };
  function factValue(raw) {
    let v = String(raw || '').trim();
    let tag = '';
    const pm = v.match(/\s*\((inferred|stated|answered|locked|assumed|confirmed)\)\s*$/i);
    if (pm) { tag = PROVENANCE[pm[1].toLowerCase()]; v = v.slice(0, pm.index).trim(); }
    const pr = v.match(/^(\d+)\s+part\(s\)\s+researched:\s*(.+)$/i);
    if (pr) v = `${plural(+pr[1], 'topic')} researched: ${pr[2].split(/\s*,\s*/).map(human).join(', ')}`;
    v = v.replace(/\b(\d+)\s+(\w+)\(s\)/g, (m, n, w) => (n === '1' ? `1 ${w}` : `${n} ${w}s`));
    v = v.replace(/\b(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2})?Z?)?\b/g, (m, d) => fmtDay(d) || m);
    return md(humanValue(v)) + (tag ? ` <span class="fact-tag">${esc(tag)}</span>` : '');
  }

  function stageDetail(id) {
    const s = stageById(id);
    if (!s) return '<h2 id="detail-title" tabindex="-1">Unknown step</h2>';
    const e = stState(id);
    const st = stageStatus(id);
    const happened = ['done', 'current', 'blocked', 'missing'].includes(st) || (st === 'notneeded' && !s.per_slice);
    const runs = allRuns().filter((r) => r.stage === id).sort((a, b) => Date.parse(a.start || a.end) - Date.parse(b.start || b.end));
    let h = `<h2 id="detail-title" class="detail-title" tabindex="-1" data-el="stage:${esc(id)}">${esc(s.title)}</h2>
      <div class="meta-row">${chip(st)}${datesText(st, e)}</div>`;
    h += nowBox(id);
    (e.warnings || []).forEach((w) => { h += `<p class="note">${ICON.info}<span>${esc(w)}</span></p>`; });

    if (happened || (s.per_slice && (runs.length || (e.files || []).length))) {
      h += section('What happened', whatHappened(s, e, st, runs) + factsHtml(id, e) + (s.per_slice ? piecesThrough(s) : ''));
      if (!happened) h += section('What will happen next', `<p>${esc(s.what)}</p>`);
    } else {
      h += section('What will happen', `<p class="lead">${esc(s.what)}</p>`);
      const gates = s.gates || [];
      h += section('What you will be asked', gates.length
        ? `<ul class="asks">${gates.map((g) => `<li>${ICON.user}<div><strong>${esc(gateTitle(g))}</strong>${g.optional ? ' <span class="muted">· only if needed</span>' : ''}<p>${esc(g.what)}</p></div></li>`).join('')}</ul>`
        : '<p class="muted">Nothing — this step runs on its own.</p>');
    }
    if (window.ItineraryProblems && window.ItineraryProblems.hasStageDesign(id)) {
      const label = window.ItineraryProblems.stageViewLabel(id);
      h += section(label, `<button type="button" class="gc-design-link" data-stage-design="${esc(id)}">Explore ${label === 'Research' ? 'research' : 'design'} ›</button>`);
    }
    const decs = e.decisions || [];
    if (decs.length) {
      const order = { question: 0, choice: 1, assumption: 2, adr: 3 };
      h += section('Decisions', `<div class="decisions">${[...decs].sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9)).map(decisionCard).join('')}</div>`);
    }
    if (runs.length) h += section('Work done', runList(runs));
    else if (happened) h += section('Work done', `<p class="muted">${(s.agents || []).length ? 'No helper runs were recorded for this step.' : 'Handled directly in the chat — no separate helper was needed.'}</p>`);
    if ((e.files || []).length) h += section('Files', filesBlock(e.files, s.per_slice));
    h += howItWorks(s, e, happened);
    return h;
  }

  function datesText(st, e) {
    if (st === 'done' && e.finished) {
      const same = e.started && sameDay(e.started, e.finished);
      return `<span class="meta">${e.started && !same ? `${esc(fmtDay(e.started))} – ` : ''}${esc(fmtDay(e.finished))}</span>`;
    }
    if ((st === 'current' || st === 'blocked') && e.started) return `<span class="meta">Started ${esc(fmtDay(e.started))}</span>`;
    return '';
  }

  function section(title, inner) {
    if (!inner) return '';
    return `<section class="dsec" data-sec="${esc(title.toLowerCase().replace(/[^a-z]+/g, '-'))}"><h3>${esc(title)}</h3>${inner}</section>`;
  }

  function nowBox(stageId, sliceId) {
    const c = STATE && STATE.current;
    if (!c) return '';
    const running = allRuns().filter((r) => r.status === 'running' && (sliceId ? r.slice === sliceId : r.stage === stageId));
    const waiting = !sliceId && c.stage === stageId && (c.waiting_for || stState(stageId).status === 'blocked');
    if (!running.length && !waiting) return '';
    let h = `<div class="nowbox${waiting && !running.length ? ' nowbox-waiting' : ''}">`;
    running.forEach((r) => {
      h += `<p class="nowbox-line"><span class="pulse" aria-hidden="true"></span><span><strong>${esc(agentTitle(r.agent))}</strong> is working${r.slice ? ' on ' + esc(pieceName(r.slice)) : ''} — <span data-since="${esc(r.start)}"></span> so far</span></p>`;
    });
    if (waiting) {
      const open = (stState(stageId).decisions || []).filter((d) => !d.answered).map((d) => cap(plain(d.title)));
      const what = open.length ? `Claude needs your answer: ${open.join(', ')}.` : humanWait(c.waiting_for);
      h += `<p class="nowbox-line">${mark('blocked', 'mark-sm')}<span><strong>Waiting for you.</strong> ${esc(what)} Answer in the chat with Claude.</span></p>`;
    }
    return h + '</div>';
  }

  function whatHappened(s, e, st, runs) {
    const helpers = runs.length;
    const nd = (e.decisions || []).filter((d) => d.answered && d.kind !== 'adr').length;
    const parts = [];
    if (st === 'done') {
      parts.push(e.finished ? `Finished on ${fmtDay(e.finished)}` : 'Finished');
      if (helpers) parts.push(`after ${plural(helpers, 'helper run')}`);
      else if (!(s.agents || []).length) parts.push('directly in the chat');
    } else if (st === 'current' || st === 'blocked') {
      parts.push(e.started ? `Started on ${fmtDay(e.started)}` : 'Started');
      if (helpers) parts.push(`${plural(helpers, 'helper run')} so far`);
    } else if (st === 'missing') {
      parts.push('This step seems to have been skipped');
    } else if (s.per_slice) {
      parts.push('Done for the earlier pieces');
    }
    let txt = parts.join(', ') + '.';
    if (nd) txt += ` You made ${plural(nd, 'decision')} here.`;
    if (e.inferred) txt += ' This step leaves no file of its own; it counts as done because later steps have results.';
    return `<p class="lead">${esc(txt)}</p>`;
  }

  function piecesThrough(s) {
    const sl = slices();
    if (!sl.length) return '';
    return `<ul class="mini">${sl.map((x, i) => {
      let st;
      if (s.id === 'drift' && i === 0) st = 'notneeded';
      else if (x.done) st = 'done';
      else if (M.curSlice && x.id === M.curSlice.id) st = stageStatus(s.id);
      else if (s.id === 'drift') st = Object.values(x.steps || {}).some(Boolean) ? 'done' : 'later';
      else st = x.steps && x.steps[s.id] ? 'done' : 'later';
      return `<li><button type="button" class="mini-row" data-go="piece:${esc(x.id)}">${mark(st, 'mark-xs')}<span class="mini-title">Piece ${i + 1} · ${esc(pieceTitle(x))}</span><span class="mini-st">${esc(STATUS[st])}</span></button></li>`;
    }).join('')}</ul>`;
  }

  // ───────── decisions ─────────
  const DEC_STATUS = {
    confirmed: 'You confirmed', corrected: 'You corrected it', answered: 'You answered', 'accepted-recommendation': 'You accepted the recommendation',
    'accepted-as-interpreted': 'Accepted as suggested, not checked in detail', accepted: 'Recorded', recorded: 'Recorded', superseded: 'Replaced by a later decision',
  };
  const KIND = { assumption: 'A detail you clarified', question: 'A question for you', choice: 'Your decision', adr: 'Decision record' };

  function splitOption(text) {
    const t = String(text || '');
    const m = t.match(/^(.*?)(?:\s*[_*]*(?:Why|Outcome|Because)\s*:[_*]*\s*)(.*)$/i);
    return m ? { main: m[1].trim(), more: m[2].trim() } : { main: t.trim(), more: '' };
  }

  function resolveAnswer(d) {
    const ans = String(d.answer || '').trim();
    const opts = d.options || [];
    // "go with your recommendation": show what that was, keep the words as a quote
    if (opts.length && /^accepted-(?:recommendation|as-interpreted)$/.test(d.status || '') && !/^\s*(?:Option\s+)?[A-D]\b/i.test(ans)) {
      const rec = opts.find((o) => /recommended/i.test(o[0]) || /\(recommended\)/i.test(o[1])) || opts[0];
      return { chosen: splitOption(stripParen(rec[1]) || rec[1]).main, words: d.words || ans };
    }
    const m = ans.match(/^\s*(?:Option\s+|Reading\s+|Candidate\s+)?([A-D])(?:\s*\(recommended\))?\s*(?:$|[—–:\-.,]\s*(.*)$)/i);
    if (m) {
      const opt = opts.find((o) => String(o[0]).trim().toUpperCase().startsWith(m[1].toUpperCase()));
      const rest = (m[2] || '').trim();
      if (opt) {
        const main = splitOption(stripParen(opt[1]) || opt[1]).main;
        const words = rest && plain(rest).toLowerCase() !== plain(main).toLowerCase() ? rest : (d.words || '');
        return { chosen: main, words };
      }
      if (rest) return { chosen: rest, words: d.words || '' };
    }
    return { chosen: ans, words: d.words && d.words !== ans ? d.words : '' };
  }

  function decisionCard(d) {
    const status = (d.status || '').toLowerCase();
    const open = !d.answered;
    const kind = KIND[d.kind] || 'Decision';
    const statusText = open ? 'Waiting for your answer' : d.kind === 'adr' ? (status === 'superseded' ? DEC_STATUS.superseded : '') : (DEC_STATUS[status] || human(status) || 'Answered');
    const important = d.impact === 'high' && statusText ? 'Important · ' : '';
    let title = cap(plain(d.title || ''));
    if (d.kind === 'choice' && /^which architecture/i.test(title)) title = 'How to build it';
    let h = `<article class="decision${open ? ' is-open' : ''}"${d.id ? ` data-el="${esc('decision:' + d.id)}"` : ''}>
      <p class="decision-kind">${esc(kind)}${statusText ? ` <span aria-hidden="true">·</span> <span class="${open ? 'status-blocked' : ''}">${esc(important + statusText)}</span>` : ''}</p>
      <h4 class="decision-title">${esc(title)}</h4>`;
    if (d.context) h += `<p class="decision-q">${md(d.context)}</p>`;
    if (d.kind === 'adr') {
      // "**Option 1**, because …" — the option number means nothing outside the record itself
      const why = String(d.answer || '').replace(/^Chosen:\s*/i, '')
        .replace(/^\s*[*_]*(?:Option|Candidate|Alternative)\s+[\dA-D]+[*_]*\s*[,:—–-]\s*because\s+/i, 'Chosen because ');
      if (why) h += `<p class="decision-why">${md(cap(why))}</p>`;
    } else if (open) {
      h += '<p class="decision-chosen is-open"><span class="label">Answer</span><span>Not answered yet — reply in the chat.</span></p>';
    } else {
      const r = resolveAnswer(d);
      if (r.chosen) h += `<p class="decision-chosen"><span class="label">${d.kind === 'assumption' && !r.words && !/^[A-D]\b/.test(d.answer || '') ? 'Your answer' : 'Chosen'}</span><span>${md(cap(r.chosen))}</span></p>`;
      if (r.words) h += `<blockquote class="decision-words"><p>“${esc(plain(r.words))}”</p><footer>Your words${d.date ? ', ' + esc(fmtDay(d.date) || d.date) : ''}</footer></blockquote>`;
    }
    const opts = d.options || [];
    if (opts.length && d.kind !== 'adr') {
      h += `<details class="decision-opts" data-k="opt-${esc(d.id)}"><summary>${plural(opts.length, 'option')} considered</summary><ul>${opts.map((o) => {
        const rec = /recommended/i.test(o[0]) || /\(recommended\)/i.test(o[1]);
        const sp = splitOption(String(o[1]).replace(/\s*\(recommended\)\s*/i, ' ').trim());
        return `<li><span class="opt-main">${md(sp.main)}</span>${rec ? ' <span class="tag">recommended</span>' : ''}${sp.more ? `<span class="opt-more">${md(sp.more)}</span>` : ''}</li>`;
      }).join('')}</ul></details>`;
    }
    // the record's reference (Q-01, ADR-001 …) stays out of sight: only in the link's tooltip
    if (d.file) {
      const tip = `${d.id ? d.id + ' in ' : ''}${d.file}`;
      const docTitle = fileTitle(fileInfo(d.file), false);
      h += `<p class="decision-ref"><button type="button" class="link" data-file="${esc(d.file)}" data-title="${esc(docTitle)}" title="${esc(tip)}">${ICON.doc}<span>Read where this is written down</span></button></p>`;
    }
    return h + '</article>';
  }

  // ───────── helper runs ─────────
  function runWho(r, inPiece) {
    let who = agentTitle(r.agent);
    const topic = (r.summary || '').match(/landscape\/([\w.-]+?)\.md/);
    if (r.slice) { if (!inPiece) who += ` · ${pieceName(r.slice)}`; }
    else if (topic) who += ` · ${human(topic[1])}`;
    else if (/^Draft\s+[A-Z]\b/.test(r.summary || '')) who += ` · draft ${r.summary.match(/^Draft\s+([A-Z])\b/)[1]}`;
    else if (r.agent === 'coder' && r.stage === 'skeleton') who += ' · skeleton';
    return who;
  }
  function outcomeText(o) {
    if (!o) return '';
    const q = o.match(/^questions:\s*(\d+)/);
    if (q) return q[1] === '0' ? 'no questions' : `${plural(+q[1], 'question')} for you`;
    return (VERDICT[o] || human(o)).toLowerCase();
  }

  function runList(runs, inPiece) {
    return `<ol class="runs">${runs.map((r) => {
      const dur = r.start && r.end ? fmtDur(Date.parse(r.end) - Date.parse(r.start)) : '';
      let when;
      if (r.status === 'running') when = `<span class="run-state status-current">Working · <span data-since="${esc(r.start)}"></span></span>`;
      else if (r.status === 'unknown') when = '<span class="run-state status-missing" title="A start was recorded but no finish">No finish recorded</span>';
      else when = `<span class="run-dur">${esc(dur)}</span>`;
      const meta = [r.start ? fmtDateTime(r.start) : 'start not recorded', outcomeText(r.outcome)].filter(Boolean).join(' · ');
      const extra = [];
      if (r.summary) extra.push(`<p class="run-report">${esc(r.summary)}</p>`);
      if ((r.files_changed || []).length) extra.push(`<p class="run-sub">Files changed while it worked</p><ul class="run-files">${r.files_changed.map((f) => `<li>${fileButton(fileInfo(f), false, true)}</li>`).join('')}</ul>`);
      if ((r.commits || []).length) extra.push(`<p class="run-sub">Saved versions</p><ul class="run-commits">${r.commits.map((c) => `<li><span class="mono" title="commit">${esc(c.sha)}</span> ${esc(c.subject)}</li>`).join('')}</ul>`);
      // the whole row opens its report: no separate "show report" link per run
      const head = `<span class="run-line"><span class="run-who">${esc(runWho(r, inPiece))}</span>${when}</span>
        <span class="run-meta">${esc(meta)}${extra.length ? '<span class="run-toggle"> · <span class="run-toggle-text"></span></span>' : ''}</span>`;
      return `<li class="run run-${esc(r.status)}">${extra.length
        ? `<details class="run-more" data-k="run-${esc(r.id)}"><summary class="run-head">${head}</summary><div class="run-body">${extra.join('')}</div></details>`
        : `<div class="run-head">${head}</div>`}</li>`;
    }).join('')}</ol>`;
  }

  // ───────── files ─────────
  let FILES = null;
  function fileInfo(path) {
    if (!FILES || FILES.state !== STATE) {
      FILES = { state: STATE, map: new Map() };
      Object.values((STATE && STATE.stages) || {}).forEach((e) => (e.files || []).forEach((f) => FILES.map.set(f.path, f)));
      ((STATE && STATE.other_files) || []).forEach((f) => FILES.map.set(f.path, f));
      // plain mode: the structure's files (their last change, their absolute path)
      if (softwareMode()) structIndex().byId.forEach((e) => { if (e.kind === 'file' && !FILES.map.has(e.path)) FILES.map.set(e.path, { path: e.path, abs: e.abs, time: e.time && e.time.finished }); });
    }
    return FILES.map.get(path) || { path };
  }
  const fileKind = (p) => (/\.json$/i.test(p) ? 'data' : /\.(txt|jsonl|ya?ml)$/i.test(p) ? 'list' : 'doc');
  function fileTitle(f, multi) {
    const base = f.path.split('/').pop();
    if (multi) {
      if (f.title) return cap(human(afterColon(plain(f.title)).replace(/\.md$/i, '')).replace(/^([a-z])/, (m) => m.toUpperCase()));
      return human(base.replace(/\.[^.]+$/, ''));
    }
    const g = f.group || (f.label ? String(f.label).replace(/^S\d+[a-z]?\s*·\s*/, '').replace(/:\s*[^:]+$/, '') : '');
    return stripParen(g) || (f.title ? plain(f.title) : base);
  }
  const fileAbs = (f) => f.abs || absPath({ path: f.path, base: f.base });
  // the actions every file gets: show it in the file manager, open it, copy its full path
  function fileActions(path, abs, title, opts = {}) {
    const lab = (t) => `<span class="act-label">${esc(t)}</span>`;
    let h = '';
    if (CONFIG) {
      h += `<button type="button" class="act" data-act="reveal" data-path="${esc(abs)}" aria-label="${esc(revealLabel())}: ${esc(title)}" title="${esc(revealLabel())}">${ICON.folder}${lab(revealLabel())}</button>`;
      h += `<button type="button" class="act" data-act="open" data-path="${esc(abs)}" aria-label="Open ${esc(title)} on your computer" title="Open with its usual app">${ICON.launch}${lab('Open')}</button>`;
    }
    h += `<button type="button" class="act" data-copy="${esc(abs)}" aria-label="Copy the full path of ${esc(title)}" title="${esc(abs)}">${ICON.copy}${lab('Copy path')}</button>`;
    return `<span class="file-actions${opts.cls ? ' ' + opts.cls : ''}">${h}</span>`;
  }
  function fileButton(f, multi, compact) {
    const title = fileTitle(f, multi);
    const meta = f.time && !compact ? `<span class="file-meta">${esc(fmtDay(f.time))}</span>` : '';
    const btn = `<button type="button" class="file" data-file="${esc(f.path)}" data-el="${esc('file:' + f.path)}" data-title="${esc(title)}" title="${esc(`Read here: ${title}`)}">
      <span class="file-ic">${ICON[fileKind(f.path)]}</span><span class="file-title">${esc(title)}</span>${meta}</button>`;
    if (compact) return btn;
    return `<div class="file-row">${btn}${fileActions(f.path, fileAbs(f), title)}</div>`;
  }
  function groupFiles(files) {
    const groups = new Map();
    files.forEach((f) => {
      const g = f.group || (f.label ? String(f.label).replace(/^S\d+[a-z]?\s*·\s*/, '').replace(/:\s*[^:]+$/, '') : 'Other');
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(f);
    });
    let h = '';
    for (const [g, list] of groups) {
      if (list.length === 1) h += `<li>${fileButton(list[0], false)}</li>`;
      else h += `<li class="file-group"><p class="file-group-title">${esc(stripParen(g))}</p><ul class="files">${list.map((f) => `<li>${fileButton(f, true)}</li>`).join('')}</ul></li>`;
    }
    return `<ul class="files">${h}</ul>`;
  }
  function filesBlock(files, byPiece) {
    if (!byPiece) return groupFiles(files);
    const sl = slices();
    let h = '';
    sl.forEach((x, i) => {
      const mine = files.filter((f) => f.slice === x.id);
      if (mine.length) h += `<div class="piece-files"><p class="piece-files-title">Piece ${i + 1} · ${esc(pieceTitle(x))}</p>${groupFiles(mine)}</div>`;
    });
    const rest = files.filter((f) => !f.slice || !sl.some((x) => x.id === f.slice));
    if (rest.length) h += groupFiles(rest);
    return h;
  }

  // ───────── how this step works ─────────
  function ruleText(s) {
    const r = s.done || s.slice_done || {};
    if (r.never) return 'Never “done”: it continues until you say you are finished.';
    if (r.inferred) return 'Has no file of its own: counted as done once a later step has results.';
    const parts = [];
    if (r.all) parts.push('all of: ' + r.all.join(', '));
    if (r.any) parts.push('any of: ' + r.any.join(', '));
    (r.checks || []).forEach((c) => parts.push(c === 'stack_pinned' ? 'tech-stack.md pinned (no _TBD_)' : c));
    return (s.per_slice ? 'Per piece, done when ' : 'Done when ') + parts.join('; ') + (s.ladder ? ` (same rule as validate-state.py “${s.ladder}”)` : '');
  }

  function howItWorks(s, e, happened) {
    let h = '';
    if (happened) h += `<p>${esc(s.what)}</p>`;
    if ((s.steps || []).length) h += `<h4>Inside this step</h4><ol class="substeps">${s.steps.map((x) => `<li>${esc(x.title)}${(x.agents || []).length ? ` <span class="muted">— ${esc(x.agents.map(agentTitle).join(', '))}</span>` : ''}</li>`).join('')}</ol>`;
    h += '<h4>Who does the work</h4>' + ((s.agents || []).length
      ? `<ul class="plain-list">${s.agents.map((a) => `<li><strong>${esc(agentTitle(a))}</strong> — ${esc((CAT.agents[a] || {}).does || '')}</li>`).join('')}</ul>`
      : '<p class="muted">Claude itself, in the main chat.</p>');
    if (happened && (s.gates || []).length) h += `<h4>Where you come in</h4><ul class="plain-list">${s.gates.map((g) => `<li><strong>${esc(gateTitle(g))}</strong>${g.optional ? ' <span class="muted">(only if needed)</span>' : ''} — ${esc(g.what)}</li>`).join('')}</ul>`;
    if ((s.inputs || []).length) h += `<h4>Starts from</h4><p>${esc(s.inputs.join(' · '))}</p>`;
    if ((s.outputs || []).length) h += `<h4>Produces</h4><p>${esc(s.outputs.map((o) => stripParen(o.label)).join(' · '))}</p>`;
    if ((s.returns || []).length) h += `<h4>Can go back</h4><ul class="plain-list">${s.returns.map((r) => `<li>To “${esc((stageById(r.to) || {}).title || r.to)}” if ${esc(r.when)}</li>`).join('')}</ul>`;
    const c = STATE && STATE.current;
    const checklist = (e.checklist || []).length && !s.per_slice
      ? `<dt>Expected files</dt><dd><ul class="checklist">${e.checklist.map((x) => `<li>${mark(x.found ? 'done' : 'later', 'mark-xs')}<span>${esc(x.label)} <code>${esc(x.glob)}</code></span></li>`).join('')}</ul></dd>` : '';
    h += `<details class="tech" data-k="tech-${esc(s.id)}"><summary>Technical details</summary><dl class="tech-dl">
        <dt>Step number</dt><dd><code>${esc(s.number)}</code> · id <code>${esc(s.id)}</code></dd>
        <dt>Instructions</dt><dd>${[s.doc].concat(s.docs_extra || []).filter(Boolean).map((d) => `<button type="button" class="link mono" data-file="${esc(d)}" data-base="pipeline" data-title="${esc(d.split('/').pop())}">${esc(d)}</button>`).join(' · ')}</dd>
        <dt>Helpers</dt><dd><code>${esc((s.agents || []).join(', ') || 'orchestrator')}</code></dd>
        <dt>Output files</dt><dd><code>${esc((s.outputs || []).map((o) => o.glob).join(', ') || '—')}</code></dd>
        <dt>Done when</dt><dd>${esc(ruleText(s))}</dd>
        ${c && c.stage === s.id && STATE.resume && STATE.resume.next ? `<dt>Next dispatch</dt><dd>${md(STATE.resume.next)}</dd>` : ''}
        ${checklist}
      </dl></details>`;
    return `<details class="how" data-k="how-${esc(s.id)}"><summary>How this step works</summary><div class="how-body">${h}</div></details>`;
  }

  // ───────── phase detail ─────────
  // a phase's own page: its steps (or, for the building phase, its pieces and the steps every piece goes through)
  function miniRow(go, st, title, sub, right) {
    return `<li><button type="button" class="mini-row" data-go="${esc(go)}" data-el="${esc(go)}">${mark(st, 'mark-sm')}<span class="mini-main"><span class="mini-title">${esc(title)}</span>${sub ? `<span class="mini-sum">${esc(sub)}</span>` : ''}</span><span class="mini-st">${esc(right || STATUS[st] || st)}</span></button></li>`;
  }
  function phaseDetail(id) {
    const p = M.phases.find((x) => x.ph.id === id);
    if (!p) return '<h2 id="detail-title" tabindex="-1">Unknown phase</h2>';
    const st = p.view;
    const fin = st === 'done' ? phaseFinished(p) : null;
    let h = `<h2 id="detail-title" class="detail-title" tabindex="-1" data-el="phase:${esc(id)}">${esc(p.ph.title)}</h2>
      <div class="meta-row">${chip(st)}${fin ? `<span class="meta">${esc(fmtDay(fin))}</span>` : ''}</div>`;
    const c = STATE && STATE.current;
    if (c && (p.status === 'current' || p.status === 'blocked')) h += nowBox(c.stage);
    const sl = slices();
    if (p.isLoop) {
      if (sl.length) {
        h += section('Pieces', `<ul class="mini">${p.items.map((it) => miniRow(`piece:${it.id}`, it.status, `Piece ${it.index + 1} · ${pieceTitle(it.piece)}`,
          it.piece.outcome ? cap(plain(it.piece.outcome)) : '', it.status === 'done' && pieceFinished(it.id) ? `Done · ${fmtShortDay(pieceFinished(it.id))}` : '')).join('')}</ul>`);
      }
      const cur = p.items.find((it) => it.children && it.children.length);
      const steps = cur ? cur.children : p.stages.map((s) => ({ stage: s, status: 'later' }));
      h += section(cur ? `Steps for piece ${cur.index + 1}` : 'Steps for every piece',
        (sl.length ? '' : `<p class="muted">${esc(p.ph.loop || 'These steps repeat for every piece once the plan is approved.')}</p>`)
        + `<ul class="mini">${steps.map((it) => miniRow(`stage:${it.stage.id}`, it.status, it.stage.title, it.stage.summary)).join('')}</ul>`);
    } else {
      h += section('Steps', `<ul class="mini">${p.items.map((it) => {
        const f = it.status === 'done' ? stState(it.id).finished : null;
        return miniRow(`stage:${it.id}`, it.status, it.stage.title, it.stage.summary, f ? `Done · ${fmtShortDay(f)}` : '');
      }).join('')}</ul>`);
    }
    return h;
  }

  // ───────── piece detail ─────────
  function pieceDetail(id) {
    const sl = slices();
    const i = pieceIndex(id);
    const x = sl[i];
    if (!x) return '<h2 id="detail-title" tabindex="-1">Unknown piece</h2>';
    const st = pieceStatusOf(id);
    let h = `<h2 id="detail-title" class="detail-title" tabindex="-1" data-el="piece:${esc(id)}" title="${esc('Called ' + x.id + ' in the project files')}">${esc(pieceTitle(x))}</h2>
      <div class="meta-row">${chip(st)}${st === 'done' && pieceFinished(id) ? `<span class="meta">${esc(fmtDay(pieceFinished(id)))}</span>` : ''}</div>`;
    h += nowBox(null, id);
    if (x.outcome) h += section('What it delivers', `<p class="lead">${md(cap(x.outcome))}</p>`);
    const loop = CAT.stages.filter((s) => s.per_slice);
    h += section('Steps', `<ul class="mini">${loop.map((s) => {
      let ss;
      if (s.id === 'drift' && i === 0) ss = 'notneeded';
      else if (x.done) ss = 'done';
      else if (M.curSlice && M.curSlice.id === id) ss = stageStatus(s.id);
      else if (s.id === 'drift') ss = Object.values(x.steps || {}).some(Boolean) ? 'done' : 'later';
      else ss = x.steps && x.steps[s.id] ? 'done' : 'later';
      return `<li><button type="button" class="mini-row" data-go="stage:${esc(s.id)}" data-el="stage:${esc(s.id)}">${mark(ss, 'mark-xs')}<span class="mini-title">${esc(s.title)}</span><span class="mini-st">${esc(STATUS[ss])}</span></button></li>`;
    }).join('')}</ul>`);
    const v = Object.entries(x.verdicts || {});
    if (v.length) h += section('Review results', `<dl class="facts">${v.map(([k, val]) => `<div class="fact"><dt>${esc(/security/i.test(k) ? 'Security review' : /code/i.test(k) ? 'Code review' : human(k))}</dt><dd>${esc(humanValue(val))}</dd></div>`).join('')}</dl>`);
    const runs = allRuns().filter((r) => r.slice === id).sort((a, b) => Date.parse(a.start || a.end) - Date.parse(b.start || b.end));
    h += section('Work done', runs.length ? runList(runs, true) : '<p class="muted">Nothing yet.</p>');
    const files = [];
    loop.forEach((s) => (stState(s.id).files || []).forEach((f) => { if (f.slice === id) files.push(f); }));
    if (files.length) h += section('Files', groupFiles(files));
    return h;
  }

  // ───────── region detail (plain mode) ─────────
  // a region's own page: the regions it is connected with, then its files, each with its imports and calls
  // (every connection is one in state.json `structure`, with the file and line it was read from)
  function structLang(path) {
    const e = structIndex().byId.get('file:' + path);
    const f = e && (e.facts || []).find((x) => x.label === 'Language');
    return f ? f.value : null;
  }
  function regionDetail(key) {
    const X = structIndex();
    const r = X.region.get(key);
    if (!r) return '<h2 id="detail-title" class="detail-title" tabindex="-1">Unknown region</h2>';
    const e = r.el, last = e.time && e.time.finished;
    let h = `<p class="eyebrow">region</p>
      <h2 id="detail-title" class="detail-title" tabindex="-1" data-el="${esc(e.id)}"${e.path ? ` title="${esc(e.path + '/')}"` : ''}>${esc(e.label)}</h2>
      <div class="meta-row">${e.recent ? `<span class="chip chip-current">${mark('current', 'mark-sm')}changed recently</span>` : ''}<span class="meta">${esc([plural(r.files.length, 'file'), valid(last) ? `last change ${fmtDay(last)}` : ''].filter(Boolean).join(' · '))}</span></div>`;
    // the regions it is connected with (counted in connections between their files)
    const mine = new Set(r.files.map((f) => f.id));
    const links = new Map();
    const count = (otherFileId, dir) => {
      const k = regionKeyOfFile(X.byId.get(otherFileId));
      if (k == null || k === key) return;
      if (!links.has(k)) links.set(k, { uses: 0, usedBy: 0 });
      links.get(k)[dir] += 1;
    };
    mine.forEach((id) => {
      (X.out.get(id) || []).forEach((rl) => count(rl.to, 'uses'));
      (X.inn.get(id) || []).forEach((rl) => count(rl.from, 'usedBy'));
    });
    if (links.size) {
      h += section('Connected regions', `<ul class="mini">${[...links.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => {
        const o = X.region.get(k);
        const sub = [n.uses ? `${regionLabel(key)} draws on it · ${plural(n.uses, 'connection')}` : '', n.usedBy ? `it draws on ${regionLabel(key)} · ${plural(n.usedBy, 'connection')}` : ''].filter(Boolean).join('; ');
        return miniRow(`region:${k}`, regionState(o && o.el), regionLabel(k), sub, ' ');
      }).join('')}</ul>`);
    }
    const name = (id) => {
      const f = X.byId.get(id);
      if (!f) return null;
      return { path: f.path, text: regionKeyOfFile(f) === key ? f.path.slice(key === '.' ? 0 : key.length + 1) : f.path };
    };
    const linkList = (label, ids) => {
      const uniq = [...new Set(ids)].map(name).filter(Boolean).sort((a, b) => a.text.localeCompare(b.text));
      if (!uniq.length) return '';
      const MAX = 8;
      return `<span class="sfile-k">${esc(label)}</span> ${uniq.slice(0, MAX).map((n) => `<button type="button" class="link mono" data-file="${esc(n.path)}" data-title="${esc(n.path.split('/').pop())}" title="${esc(`Read ${n.path}`)}">${esc(n.text)}</button>`).join(', ')}${uniq.length > MAX ? ` <span class="muted">+${uniq.length - MAX} more</span>` : ''}`;
    };
    const rows = r.files.map((f) => {
      const outs = X.out.get(f.id) || [], ins = X.inn.get(f.id) || [];
      const conn = [
        linkList('imports', outs.filter((x) => x.type === 'imports').map((x) => x.to)),
        linkList('calls', outs.filter((x) => x.type === 'calls').map((x) => x.to)),
        linkList('names', outs.filter((x) => x.type === 'references').map((x) => x.to)),
        linkList('imported by', ins.filter((x) => x.type === 'imports').map((x) => x.from)),
        linkList('called by', ins.filter((x) => x.type === 'calls').map((x) => x.from)),
        linkList('named by', ins.filter((x) => x.type === 'references').map((x) => x.from)),
      ].filter(Boolean);
      const title = key === '.' ? f.path : f.path.slice(key.length + 1);
      const fl = f.time && f.time.finished;
      const meta = `<span class="file-meta${f.recent ? ' sfile-new' : ''}"${f.recent ? ` title="${esc(`Changed in the last ${recentDays()} days`)}"` : ''}>${valid(fl) ? esc(fmtShortDay(fl)) : ''}${f.recent ? `<span class="sr-only">, changed in the last ${recentDays()} days</span>` : ''}</span>`;
      const btn = `<button type="button" class="file" data-file="${esc(f.path)}" data-el="${esc(f.id)}" data-title="${esc(f.label)}" title="${esc(`Read here: ${f.path}`)}">
        <span class="file-ic">${ICON[structLang(f.path) ? 'data' : fileKind(f.path)]}</span><span class="file-title mono">${esc(title)}</span>${meta}</button>`;
      return `<li class="sfile"><div class="file-row">${btn}${fileActions(f.path, f.abs || absPath({ path: f.path }), title)}</div>${conn.length ? `<p class="sfile-links">${conn.join('<span class="sfile-sep" aria-hidden="true"> · </span>')}</p>` : ''}</li>`;
    }).join('');
    h += section('Files', r.files.length ? `<ul class="files sfiles">${rows}</ul>` : '<p class="muted">No files.</p>');
    return h;
  }

  // ───────── file reader ─────────
  // "Connections · 9": opens the Document lens on this file (what it draws on, what builds on it)
  function lensButton(v) {
    if (v.base === 'pipeline' || !window.ItineraryLens || !STATE || !STATE.connections) return '';
    const c = window.ItineraryLens.countFor(STATE, v.path);
    if (!c.configured) return '';
    return `<button type="button" class="act act-lens" data-lens="${esc(v.path)}" title="What this file draws on and what builds on it" aria-label="${esc(`Connections: draws on ${c.out}, built on by ${c.in}`)}">${ICON.lens}<span class="act-label">Connections${c.total ? ` · ${c.total}` : ''}</span></button>`;
  }
  async function renderReader(v) {
    const el = $('detail');
    const href = fileHref(v.path, v.base);
    const fi = v.base === 'pipeline' ? {} : fileInfo(v.path);
    // a code file (connections.json `languages`): read as source, with line numbers
    const lang = v.base === 'pipeline' ? null : (((STATE && STATE.connections && STATE.connections.files) || {})[v.path] || {}).lang
      || (softwareMode() ? structLang(v.path) : null) || null;
    const kind = v.base === 'pipeline' ? 'Pipeline instructions' : lang ? `Code · ${lang}` : /\.md$/i.test(v.path) ? 'Document' : /\.json$/i.test(v.path) ? 'Data file' : 'Text file';
    const updated = fi.time ? `Last changed ${fmtDay(fi.time)}` : '';
    el.innerHTML = detailBar() + `<article class="detail-inner reader">
      <p class="eyebrow">${esc(kind)}</p>
      <h2 id="detail-title" class="detail-title" tabindex="-1"${v.base === 'pipeline' ? '' : ` data-el="${esc('file:' + v.path)}"`}>${esc(v.title || v.path.split('/').pop())}</h2>
      <div class="reader-meta">
        ${updated ? `<span class="meta">${esc(updated)}</span>` : ''}${v.line ? `<span class="meta">opened at line ${esc(v.line)}</span>` : ''}
      </div>
      <div class="reader-actions">
        ${lensButton(v)}
        ${fileActions(v.path, fi.abs || absPath(v), v.title || v.path, { cls: 'file-actions-lg' })}
        ${v.base !== 'pipeline' && window.ItineraryActions ? window.ItineraryActions.button('file:' + v.path) : ''}
        <a class="act" href="${esc(href)}" target="_blank" rel="noopener" title="${esc(v.path)}">${ICON.read}<span class="act-label">View as plain text</span></a>
      </div>
      ${CONFIG ? '' : '<p class="reader-hint">To open it on your computer, copy its path or ask Claude in the chat to show it to you. (Started with <code>python itinerary/serve.py</code>, this page can also show it in its folder or open it.)</p>'}
      <div id="reader-body" class="md"><p class="muted">Loading…</p></div>
    </article>`;
    drawSpans();
    scroller().scrollTop = 0;
    let text;
    try {
      const r = await fetch(href, { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status === 404 ? 'not found (maybe moved or deleted)' : 'HTTP ' + r.status);
      text = await r.text();
    } catch (e) {
      const b = $('reader-body');
      if (b) b.innerHTML = `<p class="note">${ICON.info}<span>Could not load this file: ${esc(e.message)}.</span></p>`;
      return;
    }
    const t = top();
    if (!t || t.file !== v) return;
    const box = $('reader-body');
    if (!box) return;
    const at = v.line || v.snippet;           // evidence opened the reader at a line (path:line): that line is shown and marked
    let h1Removed = false;
    if (/\.md$/i.test(v.path) && window.marked && window.DOMPurify) {
      box.innerHTML = window.DOMPurify.sanitize(window.marked.parse(text));
      const h1 = box.querySelector('h1');
      if (h1 && h1 === box.firstElementChild) { h1.remove(); h1Removed = true; }        // the page title already says it
      box.querySelectorAll('table').forEach((tb) => { const w = document.createElement('div'); w.className = 'table-wrap'; tb.replaceWith(w); w.appendChild(tb); });
    } else if (lang) {
      const rows = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
      box.innerHTML = `<pre class="raw src" aria-label="${esc(v.path)}, ${rows.length} lines"><code>${rows.map((l, i) => `<span class="src-l"><span class="src-n" aria-hidden="true">${i + 1}</span>${esc(l)}</span>`).join('')}</code></pre>`;
    } else if (at) {
      // as it is on disk (a cited line counts in the file as written): one span per line
      const rows = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
      box.innerHTML = `<pre class="raw rd-lines">${rows.map((l) => `<span class="src-l">${esc(l) || ' '}</span>`).join('')}</pre>`;
    } else {
      if (/\.json$/i.test(v.path)) { try { text = JSON.stringify(JSON.parse(text), null, 2); } catch (e) { /* as is */ } }
      box.innerHTML = `<pre class="raw">${esc(text)}</pre>`;
    }
    if (at) jumpTo(box, v, text, h1Removed);
    box.querySelectorAll('a[href]').forEach((a) => {
      const h2 = a.getAttribute('href');
      if (/^[a-z]+:/i.test(h2) || h2.startsWith('//')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    });
  }

  /* The reader's line jump: code and plain text by their line spans; Markdown through marked's own tokens (the source
   * line → the block that holds it, change-logic.js blockForLine), then the cited snippet decides when the block does not
   * hold it (html, a changed file). The first time the reader opens there it scrolls; a redraw only marks it again. */
  function jumpTo(box, v, text, h1Removed) {
    const LG = window.ItineraryChangeLogic;
    const norm = (t) => String(t || '').replace(/\s+/g, ' ').toLowerCase();
    const needle = LG && v.snippet ? norm(LG.needle(v.snippet)) : '';
    let target = null;
    const rows = [...box.querySelectorAll('.src-l')];
    if (rows.length) {
      if (v.line && v.line <= rows.length) target = rows[v.line - 1];
      // the line moved (the file changed since the evidence was recorded): the row with the snippet nearest to it
      if (needle.length >= 6 && !(target && norm(target.textContent).includes(needle))) {
        const hits = rows.map((r, i) => [r, i]).filter(([r]) => norm(r.textContent).includes(needle));
        if (hits.length) target = hits.sort((a, b) => Math.abs(a[1] + 1 - (v.line || 0)) - Math.abs(b[1] + 1 - (v.line || 0)))[0][0];
      }
    } else {
      if (v.line && LG && window.marked && window.marked.lexer) {
        let hit = null;
        try { hit = LG.blockForLine(window.marked.lexer(text), v.line); } catch (e) { hit = null; }
        if (hit) {
          let b = box.children[hit.index - (h1Removed ? 1 : 0)] || null;
          if (b && hit.item != null) { const lis = b.querySelectorAll(':scope > li'); if (lis[hit.item]) b = lis[hit.item]; }
          target = b;
        }
      }
      if (needle.length >= 6 && !(target && norm(target.textContent).includes(needle))) {
        const cand = [...box.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote, dt, dd')].filter((x) => norm(x.textContent).includes(needle));
        if (cand.length) target = cand.sort((a, b) => a.textContent.length - b.textContent.length)[0];
      }
    }
    if (!target) {
      const note = document.createElement('p');
      note.className = 'rd-at';
      note.textContent = v.line ? `line ${v.line} was not found in this file as it is now.` : 'the cited text was not found in this file as it is now.';
      box.prepend(note);
      return;
    }
    target.classList.add('rd-hit');
    if (!v.jumped) {
      v.jumped = true;
      requestAnimationFrame(() => { target.scrollIntoView({ block: 'center', behavior: 'auto' }); });
    }
  }

  function absPath(v) {
    if (!STATE || !STATE.repo_path) return v.path;
    const base = v.base === 'pipeline' ? STATE.pipeline_path || STATE.repo_path : STATE.repo_path;
    const win = base.includes('\\');
    return base + (win ? '\\' : '/') + (win ? v.path.replace(/\//g, '\\') : v.path);
  }
  function resolveRel(fromPath, href) {
    const parts = fromPath.split('/'); parts.pop();
    for (const seg of href.split('#')[0].split('/')) {
      if (seg === '..') parts.pop(); else if (seg && seg !== '.') parts.push(seg);
    }
    return parts.join('/');
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {
      const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (e2) { /* ignore */ }
      t.remove(); return ok;
    }
  }

  // ───────── events ─────────
  function parseGo(v) { const i = v.indexOf(':'); return { type: v.slice(0, i), id: v.slice(i + 1) }; }

  function onClick(ev) {
    const t = ev.target.closest('[data-crumb],[data-go],[data-file],[data-lens],[data-copy],[data-act],[data-change],[data-back],[data-viewmode],[data-maplayout],[data-stage-design],[data-chg-open],#reader-body a[href]');
    if (!t) return;
    if (t.dataset.crumb !== undefined) { upTo(+t.dataset.crumb); return; }
    if (t.dataset.chgOpen) { if (window.ItineraryChanges) window.ItineraryChanges.open(t.dataset.chgOpen, t); return; }
    if (t.dataset.stageDesign) {
      if (window.ItineraryProblems) {
        // The diagram sheet lives in the overview; leave the list's detail page before opening it.
        if (!graphMode()) setMode('graph');
        window.ItineraryProblems.openStage(t.dataset.stageDesign);
      }
      return;
    }
    if (t.dataset.viewmode) { setMode(t.dataset.viewmode); return; }
    if (t.dataset.maplayout) {
      if (GRAPH) GRAPH.setLayout(t.dataset.maplayout);
      document.querySelectorAll('[data-maplayout]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.maplayout === t.dataset.maplayout)));
      return;
    }
    if (t.matches('#reader-body a[href]')) {
      const href = t.getAttribute('href');
      if (/^[a-z]+:/i.test(href) || href.startsWith('//') || href.startsWith('#')) return;
      if (/\.(md|txt|json|ya?ml)(#.*)?$/i.test(href)) {
        ev.preventDefault();
        const cur = top().file;
        const path = resolveRel(cur.path, href);
        const f = fileInfo(path);
        push({ file: { path, base: cur.base, title: f.title ? plain(f.title) : path.split('/').pop() } });
      }
      return;
    }
    if (t.dataset.back !== undefined) { back(); return; }
    if (t.dataset.lens) { openLensFor(t.dataset.lens); return; }
    if (t.dataset.change) { if (window.ItineraryActions) window.ItineraryActions.change(t.dataset.change, t); return; }
    if (t.dataset.act) { localAction(t.dataset.act, t.dataset.path, t); return; }
    if (t.dataset.copy !== undefined) {
      copy(t.dataset.copy).then((ok) => toast(ok ? `Copied: ${t.dataset.copy}` : 'Could not copy the path'));
      return;
    }
    if (t.dataset.file) {
      push({ file: { path: t.dataset.file, base: t.dataset.base || 'root', title: t.dataset.title || t.dataset.file.split('/').pop() } });
      return;
    }
    if (t.dataset.go) {
      const sel = parseGo(t.dataset.go);
      if (graphMode() && GRAPH && !$('detail').contains(t) && (sel.type === 'phase' || sel.type === 'stage')) { openOnMap(sel); return; }
      if (inList(t)) { openFromList(sel, t.dataset.key || t.dataset.go); return; }
      const cur = top();
      if (cur && cur.sel && !cur.file && cur.sel.type === sel.type && cur.sel.id === sel.id) { scroller().scrollTop = 0; focusTitle(); return; }   // already shown
      if (t.dataset.move) moveTo(sel, t.dataset.move, t.dataset.key);
      else push({ sel });
    }
  }

  function onKey(e) {
    // Escape: up one level (as Back and the trail), until the overview; then it clears the map's highlight.
    // Fields, dialogs, the composer, the basket and the feedback panel keep their own Escape.
    if (e.key === 'Escape') {
      if (e.defaultPrevented || document.querySelector('dialog[open]')
        || (e.target.closest && e.target.closest('#feedback-widget, .ab-composer, #ab-tray, input, textarea, select, [contenteditable="true"]'))) return;
      if (up() || (graphMode() && GRAPH && GRAPH.clearHighlight())) { e.preventDefault(); return; }
      if (isWide() && !graphMode()) { const s = document.querySelector('#steps .is-selected[data-nav], #steps .is-selected [data-nav]'); if (s) s.focus(); }
      return;
    }
    // the phase bar: Left/Right (Home/End) move along the segments, Enter or Space opens one (native button)
    const seg = e.target.closest && e.target.closest('[data-seg]');
    if (seg && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const segs = [...seg.closest('.segs').querySelectorAll('[data-seg]')];
      const i = segs.indexOf(seg);
      let j = null;
      if (e.key === 'ArrowRight') j = Math.min(segs.length - 1, i + 1);
      else if (e.key === 'ArrowLeft') j = Math.max(0, i - 1);
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = segs.length - 1;
      if (j !== null) { e.preventDefault(); rove(segs[j]); segs[j].focus(); }
      return;
    }
    const nav = e.target.closest && e.target.closest('#steps [data-nav]');
    if (!nav || e.altKey || e.ctrlKey || e.metaKey) return;
    const items = [...document.querySelectorAll('#steps [data-nav]')].filter((x) => x.offsetParent !== null);
    const i = items.indexOf(nav);
    let j = null;
    if (e.key === 'ArrowDown') j = Math.min(items.length - 1, i + 1);
    else if (e.key === 'ArrowUp') j = Math.max(0, i - 1);
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = items.length - 1;
    if (j !== null) { e.preventDefault(); items[j].focus(); }
  }

  boot();
})();
