/* Itinerary page — renders the pipeline from stages.json (the catalogue) and colours it with
 * state.json (derived from the project's real files + the agent events log by build-state.py).
 * No build step, no framework. Polls state.json every 3 s.
 *
 * Layout: master (header + phases/steps) and detail (one step, one piece, or a file reader).
 * Wide (>= 1100 px): side by side, each scrolls on its own. Narrow: one at a time, with Back.
 * Navigation is a small stack mirrored into browser history, so the browser's Back works too. */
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

  // navigation: stack of entries { sel: {type:'stage'|'piece', id}, file?: {path, base, title}, scroll }
  let stack = [];
  let autoSel = false;     // the top entry was picked automatically (wide screens), not by the person
  let listScroll = 0;
  let openerKey = null;
  const phaseOpen = new Map();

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
    back: svg('<path d="M15 18l-6-6 6-6"/>'),
    chevron: svg('<path d="M6 9l6 6 6-6"/>', 'ic chev'),
    next: svg('<path d="M9 6l6 6-6 6"/>'),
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
  // status marks: shape differs per status, so colour is never the only signal
  const MARK = {
    done: '<circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M7.5 12.5l3 3 6-6.5" stroke="var(--on-solid)" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
    current: '<circle cx="12" cy="12" r="9" fill="var(--mark-bg)" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="12" r="4.2" fill="currentColor"/>',
    blocked: '<circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M12 7v6" stroke="var(--on-solid)" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="16.6" r="1.4" fill="var(--on-solid)"/>',
    next: '<circle cx="12" cy="12" r="9" fill="var(--mark-bg)" stroke="currentColor" stroke-width="2"/><path d="M10.5 8.5L14 12l-3.5 3.5" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
    later: '<circle cx="12" cy="12" r="9" fill="var(--mark-bg)" stroke="currentColor" stroke-width="1.8"/>',
    skipped: '<circle cx="12" cy="12" r="9" fill="var(--mark-bg)" stroke="currentColor" stroke-width="1.8" stroke-dasharray="3.2 3"/><path d="M8.5 12h7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    missing: '<circle cx="12" cy="12" r="9" fill="var(--mark-bg)" stroke="currentColor" stroke-width="2"/><path d="M12 7.5v5.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="16.4" r="1.3" fill="currentColor"/>',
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

  // ───────── view model ─────────
  function buildModel() {
    const cur = STATE ? STATE.current : null;
    const sl = slices();
    const curSlice = cur && cur.slice ? sl.find((x) => x.id === cur.slice) : null;
    const loop = loopIds();
    const curStage = cur ? cur.stage : null;
    const curPhaseIdx = curStage && stageById(curStage) ? CAT.phases.findIndex((p) => p.id === stageById(curStage).phase) : -1;

    const loopStepStatus = (x, i, sid) => {
      if (sid === 'drift' && i === 0) return 'notneeded';
      if (x.done) return 'done';
      if (curSlice && x.id === curSlice.id) {
        const s = normStatus(stState(sid).status);
        return s === 'skipped' ? 'notneeded' : s;
      }
      if (sid === 'drift') return Object.values(x.steps || {}).some(Boolean) ? 'done' : 'later';
      return x.steps && x.steps[sid] ? 'done' : 'later';
    };
    const pieceStatus = (x, i) => {
      if (x.done) return 'done';
      if (curSlice && x.id === curSlice.id) return stState(curStage).status === 'blocked' ? 'blocked' : 'current';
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
        items = stages.map((s) => ({ kind: 'stage', id: s.id, stage: s, status: STATE ? normStatus(stState(s.id).status) : 'later', children: [] }));
      }
      let status = 'later';
      if (STATE) {
        if (pi < curPhaseIdx) status = items.some((it) => it.status === 'missing') ? 'missing' : 'done';
        else if (pi === curPhaseIdx) status = stState(curStage).status === 'blocked' ? 'blocked' : 'current';
        if (ph.id === CAT.phases[CAT.phases.length - 1].id && pi === curPhaseIdx && curStage === 'iterate' && items.slice(0, -1).every((it) => it.status === 'done')) status = 'current';
      }
      return { ph, index: pi, stages, isLoop, items, status };
    });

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
    try {
      const r = await fetch('stages.json', { cache: 'no-store' });
      CAT = await r.json();
    } catch (e) {
      showBanner(location.protocol === 'file:'
        ? 'This page has to be opened through its small local server. In the project folder run <code>python itinerary/serve.py</code> and open <code>http://localhost:8765/itinerary/</code> (or ask Claude in the chat to open the itinerary).'
        : 'Could not load <code>stages.json</code>.');
      $('project-name').textContent = 'Progress page unavailable';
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
    window.addEventListener('popstate', onPop);
    WIDE.addEventListener('change', () => { ensureSelection(); renderAll(); });
    await Promise.all([poll(), loadConfig()]);
    const qs = params.get('stage'), qp = params.get('piece');
    if (qs || qp) {
      stack = [{ sel: qs ? { type: 'stage', id: qs } : { type: 'piece', id: qp } }];
      autoSel = false;
      history.replaceState({ d: 1, pushed: false }, '');
    }
    ensureSelection();
    renderAll({ restore: true });
    window.scrollTo(0, 0);
    booted = true;
    setInterval(poll, POLL_MS);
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

  async function localAction(action, path, btn) {
    if (!CONFIG) return;
    const body = { action, path };
    if (params.get('editor') === 'code') body.editor = 'code';     // opt-in: open in VS Code instead of the default app
    let msg;
    try {
      const r = await fetch('/__open', {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Itinerary-Token': CONFIG.token },
        body: JSON.stringify(body),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) msg = action === 'reveal' ? `Opened ${platform() === 'mac' ? 'Finder' : 'the folder'} on your computer` : 'Opened on your computer';
      else {
        msg = `Could not ${action === 'reveal' ? 'show it' : 'open it'}: ${j.error || 'HTTP ' + r.status}`;
        if (r.status === 403 && /token/.test(j.error || '')) loadConfig();     // the server restarted: fetch a new token
      }
    } catch (e) { msg = 'Could not reach the page server (is serve.py still running?)'; }
    toast(msg);
    if (btn) btn.focus({ preventScroll: true });
  }
  let toastTimer = null;
  function toast(text) {
    const t = $('toast');
    if (!t) return;
    t.textContent = text;
    t.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.classList.remove('is-on'); }, 4000);
  }

  async function poll() {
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
    if (key !== stateKey) { stateKey = key; if (booted) renderAll(); }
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
  const scroller = () => (isWide() ? $('detail') : document.scrollingElement);
  const viewName = () => {
    if (isWide()) return 'split';
    if (!stack.length || (autoSel && stack.length === 1)) return 'list';
    return 'detail';
  };

  // narrow: the list or one detail level at a time; wide: both side by side
  function setView() { $('app').dataset.view = viewName(); }

  function ensureSelection() {
    if (!stack.length && isWide() && STATE && CAT) {
      stack = [{ sel: currentSel() }];
      autoSel = true;
      history.replaceState({ d: 1, pushed: !!(history.state && history.state.pushed) }, '');
    }
  }
  function currentSel() {
    const c = STATE && STATE.current;
    if (!c) return { type: 'stage', id: CAT.stages[0].id };
    return { type: 'stage', id: c.stage };
  }

  function syncUrl() {
    const p = new URLSearchParams(location.search);
    p.delete('stage'); p.delete('piece');
    const t = stack.find((e) => e.sel) && [...stack].reverse().find((e) => e.sel && !e.file);
    if (t && !(autoSel && stack.length === 1)) p.set(t.sel.type === 'piece' ? 'piece' : 'stage', t.sel.id);
    const q = p.toString().replace(/%2F/gi, '/');
    history.replaceState(history.state, '', location.pathname + (q ? '?' + q : ''));
  }

  function saveScroll() { const t = top(); if (t) t.scroll = scroller().scrollTop; }

  // from the list: replaces the selection (wide) or opens the detail view (narrow)
  function openFromList(sel, key) {
    openerKey = key;
    autoSel = false;
    if (isWide()) {
      stack = [{ sel }];
      history.replaceState({ d: 1, pushed: !!(history.state && history.state.pushed) }, '');
    } else {
      listScroll = window.scrollY;
      stack = [{ sel }];
      history.pushState({ d: 1, pushed: true }, '');
    }
    syncUrl();
    setView();
    renderMaster();
    renderDetail({ scroll: 0, focus: !isWide() });
  }

  // from inside the detail: always a new level, Back returns
  function push(entry) {
    saveScroll();
    if (autoSel) autoSel = false;
    if (!isWide() && viewName() === 'list') listScroll = window.scrollY;
    stack.push(entry);
    history.pushState({ d: stack.length, pushed: true }, '');
    syncUrl();
    setView();
    renderMaster();
    renderDetail({ scroll: 0, focus: true });
  }

  function back() {
    if (history.state && history.state.pushed && history.state.d === stack.length && stack.length > 0) { history.back(); return; }
    stack.pop();
    history.replaceState({ d: stack.length, pushed: false }, '');
    afterPop();
  }
  function onPop(e) {
    const d = (e.state && e.state.d) || 0;
    if (d < stack.length) stack = stack.slice(0, d);
    afterPop();
  }
  function afterPop() {
    ensureSelection();
    syncUrl();
    renderAll({ restore: true });
    if (viewName() === 'list') {
      window.scrollTo(0, listScroll);
      const el = openerKey && document.querySelector(`#steps [data-key="${CSS.escape(openerKey)}"]`);
      if (el) el.focus({ preventScroll: true });
    }
  }

  // ───────── render ─────────
  function renderAll(opts = {}) {
    if (!CAT) return;
    M = buildModel();
    const active = document.activeElement;
    const focusKey = active && active.dataset ? active.dataset.key : null;
    const inMaster = active && $('master').contains(active);
    setView();
    renderHeader();
    renderMaster();
    const t = top();
    if (!(t && t.file && opts.keepReader !== false && $('reader-body'))) renderDetail({ scroll: opts.restore ? (t && t.scroll) || 0 : null });
    if (focusKey && inMaster) {
      const el = document.querySelector(`#master [data-key="${CSS.escape(focusKey)}"]`);
      if (el && el !== document.activeElement) el.focus({ preventScroll: true });
    }
    tick();
  }

  function projectName() {
    return (STATE && (STATE.project.name || STATE.repo_name)) || 'This project';
  }

  function headline() {
    if (!STATE) return { st: 'later', text: 'Not started yet', sub: 'The steps below light up once the project has started.' };
    const c = STATE.current;
    const s = stageById(c.stage) || { title: c.stage };
    const sl = slices();
    const cs = M.curSlice;
    const waiting = !!c.waiting_for || stState(c.stage).status === 'blocked';
    let text;
    if (cs) text = `Building piece ${pieceIndex(cs.id) + 1} of ${sl.length}: ${pieceTitle(cs)}`;
    else if (c.stage === 'iterate') text = 'Built — ready for your next request';
    else text = s.title;
    const running = allRuns().filter((r) => r.status === 'running');
    let sub = '';
    if (running.length) {
      sub = running.map((r) => `${esc(agentTitle(r.agent))} is working${r.slice ? ' on ' + esc(pieceName(r.slice)) : ''} · <span data-since="${esc(r.start)}"></span> so far`).join('<br>');
    } else if (waiting) {
      sub = 'Waiting for your answer in the chat.';
    } else {
      const last = allRuns().filter((r) => r.status === 'done' && r.end).sort((a, b) => Date.parse(b.end) - Date.parse(a.end))[0];
      sub = last ? `Nothing running right now. ${esc(agentTitle(last.agent))} finished <span data-ago="${esc(last.end)}"></span>.` : 'Nothing running right now.';
    }
    return { st: waiting ? 'blocked' : 'current', text, sub, stage: c.stage, piece: cs ? cs.id : null };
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
    document.title = `${name} · Progress`;
    const feature = STATE && STATE.project.feature;
    const h = headline();
    let html = `<div class="hero-top"><span class="eyebrow">Project progress</span>${$('live').outerHTML}</div>
      <h1 id="project-name">${esc(name)}</h1>`;
    if (feature && human(feature).toLowerCase() !== name.toLowerCase()) html += `<p class="hero-feature">${esc(human(feature))}</p>`;
    const target = h.piece ? `piece:${h.piece}` : h.stage ? `stage:${h.stage}` : '';
    html += `<div class="now">
      ${target ? `<button class="now-main" type="button" data-go="${esc(target)}" data-key="hero-now">` : '<div class="now-main">'}
        ${mark(h.st, 'mark-lg')}
        <span class="now-text"><span class="sr-only">${esc(STATUS[h.st])}: </span>${esc(h.text)}</span>
        ${target ? `<span class="now-go">${ICON.next}</span></button>` : '</div>'}
      <p class="now-sub">${h.sub}</p>
    </div>`;
    if (STATE) html += progressBar();
    const c = STATE && STATE.current;
    if (c && (c.waiting_for || stState(c.stage).status === 'blocked')) {
      const open = (stState(c.stage).decisions || []).filter((d) => !d.answered);
      html += `<section class="callout callout-wait" aria-label="Needs you">
        <div class="callout-icon">${ICON.user}</div>
        <div class="callout-body">
          <h2 class="callout-title">${open.length ? `Claude is waiting for your answer${open.length > 1 ? ` to ${open.length} questions` : ''}` : 'Claude is waiting for you'}</h2>
          ${open.length
            ? `<ul class="callout-list">${open.map((d) => `<li><strong>${esc(cap(plain(d.title)))}</strong>${d.context ? `<span>${md(d.context)}</span>` : ''}</li>`).join('')}</ul>`
            : `<p>${esc(humanWait(c.waiting_for))}</p>`}
          <p class="callout-how">${ICON.chat}<span>Answer in the chat with Claude. This page updates by itself.</span></p>
          <button class="btn btn-quiet" type="button" data-go="stage:${esc(c.stage)}" data-key="hero-wait">See the details</button>
        </div>
      </section>`;
    }
    if (c && c.note) html += `<p class="note">${ICON.info}<span>${esc(c.note)}</span></p>`;
    const unknown = allRuns().filter((r) => r.status === 'unknown');
    if (unknown.length) html += `<p class="note">${ICON.info}<span>${plural(unknown.length, 'helper run')} started but never reported back (the session may have ended while it ran).</span></p>`;
    $('hero').innerHTML = html;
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

  function progressBar() {
    const cur = M.phases.find((p) => p.status === 'current' || p.status === 'blocked');
    const idx = cur ? cur.index : M.phases.filter((p) => p.status === 'done').length - 1;
    const segs = M.phases.map((p) => {
      const f = phaseFraction(p);
      return `<span class="seg seg-${esc(markKey(p.status))}" title="${esc(p.ph.title)} · ${esc(STATUS[p.status] || '')}"><span class="seg-fill" style="width:${Math.round(f * 100)}%"></span></span>`;
    }).join('');
    const label = cur ? `Phase ${cur.index + 1} of ${M.phases.length} · ${cur.ph.title}` : `${M.phases.filter((p) => p.status === 'done').length} of ${M.phases.length} phases done`;
    return `<div class="progress" role="img" aria-label="${esc(label)}"><div class="segs">${segs}</div><div class="progress-label">${esc(label)}</div></div>`;
    void idx;
  }

  // ───────── master: phases and steps ─────────
  const isSelected = (kind, id) => { const t = [...stack].reverse().find((e) => e.sel); return !!(t && t.sel.type === kind && t.sel.id === id); };

  function rowRight(st, it, depth) {
    if (st === 'done') {
      if (depth) return '';                     // a piece's steps: the piece row carries the date
      const when = it.kind === 'stage' ? stState(it.id).finished : pieceFinished(it.id);
      return when ? `<span class="row-date">${esc(fmtDay(when))}</span>` : '';
    }
    if (['current', 'blocked', 'next', 'missing'].includes(st)) return `<span class="row-status status-${esc(markKey(st))}">${esc(STATUS[st])}</span>`;
    return '';
  }

  function pieceFinished(id) {
    const ends = allRuns().filter((r) => r.slice === id && r.end).map((r) => r.end).sort();
    return ends[ends.length - 1] || null;
  }

  function stageRow(it, depth) {
    const s = it.stage, st = it.status;
    const key = `stage:${s.id}`;
    const sel = isSelected('stage', s.id);
    const showSum = st !== 'done' && st !== 'notneeded' && st !== 'skipped';
    return `<li class="row-li"><button type="button" class="row row-${esc(markKey(st))}${sel ? ' is-selected' : ''}${depth ? ' row-child' : ''}" data-go="${esc(key)}" data-key="${esc(key)}" data-nav ${sel ? 'aria-current="true"' : ''}>
        ${mark(st, depth ? 'mark-xs' : 'mark-sm')}
        <span class="row-main"><span class="row-title">${esc(s.title)}</span>${showSum ? `<span class="row-sum">${esc(s.summary)}</span>` : ''}</span>
        <span class="row-right"><span class="sr-only">${esc(STATUS[st])}</span>${rowRight(st, it, depth)}</span>
      </button></li>`;
  }

  function pieceRow(it) {
    const x = it.piece, st = it.status;
    const key = `piece:${x.id}`;
    const sel = isSelected('piece', x.id);
    const n = slices().length;
    let sub = '';
    if (it.children.length) {
      const act = it.children.find((c) => c.status === 'current' || c.status === 'blocked');
      sub = act ? `Now: ${act.stage.title}` : '';
    }
    // the in-progress label lives on the step row below, so the piece row shows the icon only
    const right = it.children.length ? '' : rowRight(st, it);
    let h = `<li class="row-li"><button type="button" class="row row-piece row-${esc(markKey(st))}${sel ? ' is-selected' : ''}" data-go="${esc(key)}" data-key="${esc(key)}" data-nav ${sel ? 'aria-current="true"' : ''}>
        ${mark(st, 'mark-sm')}
        <span class="row-main"><span class="row-kicker">Piece ${it.index + 1} of ${n}</span><span class="row-title">${esc(pieceTitle(x))}</span>${sub ? `<span class="row-sum">${esc(sub)}</span>` : ''}</span>
        <span class="row-right"><span class="sr-only">${esc(STATUS[st])}</span>${right}</span>
      </button>`;
    if (it.children.length) h += `<ul class="children" aria-label="Steps for piece ${it.index + 1}">${it.children.map((c) => stageRow(c, 1)).join('')}</ul>`;
    return h + '</li>';
  }

  function phaseMeta(p) {
    const sl = slices();
    if (p.isLoop && sl.length) {
      const d = sl.filter((x) => x.done).length;
      const cur = sl.filter((x) => !x.done && pieceStatusOf(x.id) !== 'later').length;
      const parts = [`${d} done`];
      if (cur) parts.push(`${cur} in progress`);
      if (sl.length - d - cur > 0) parts.push(`${sl.length - d - cur} to go`);
      return `Pieces: ${parts.join(' · ')}`;
    }
    if (p.isLoop) return 'Repeats for every piece of the plan';
    const n = p.items.length;
    if (p.status === 'done') {
      const ends = p.items.map((it) => stState(it.id).finished).filter(Boolean).sort();
      return `${plural(n, 'step')}${ends.length ? ' · done ' + fmtDay(ends[ends.length - 1]) : ''}`;
    }
    if (p.status === 'current' || p.status === 'blocked') {
      const d = p.items.filter((it) => it.status === 'done').length;
      return `${d} of ${n} steps done`;
    }
    return plural(n, 'step');
  }

  function isPhaseOpen(p) {
    if (phaseOpen.has(p.ph.id)) return phaseOpen.get(p.ph.id);
    if (!STATE || ['current', 'blocked', 'missing'].includes(p.status)) return true;
    if (p.items.some((it) => it.status === 'next')) return true;      // where "Up next" lives stays visible
    // done and future phases are folded to one line; one still opens when its step is the one being shown
    return p.items.some((it) => isSelected(it.kind === 'piece' ? 'piece' : 'stage', it.id) && !autoSel);
  }

  function renderMaster() {
    if (!CAT) return;
    if (!M) M = buildModel();
    let h = '<ol class="phases">';
    for (const p of M.phases) {
      const open = isPhaseOpen(p);
      const st = p.status;
      h += `<li class="phase phase-${esc(markKey(st))}${open ? ' is-open' : ''}">
        <h2 class="phase-h">
          <button type="button" class="phase-head" data-toggle="${esc(p.ph.id)}" data-key="phase:${esc(p.ph.id)}" data-nav aria-expanded="${open}" aria-controls="ph-${esc(p.ph.id)}">
            ${mark(st, 'mark-md phase-mark')}
            <span class="phase-text"><span class="phase-title">${esc(p.ph.title)}</span><span class="phase-meta"><span class="sr-only">${esc(STATUS[st])}. </span>${esc(phaseMeta(p))}</span></span>
            ${ICON.chevron}
          </button>
        </h2>
        <ul class="rows" id="ph-${esc(p.ph.id)}" ${open ? '' : 'hidden'}>`;
      h += p.items.map((it) => (it.kind === 'piece' ? pieceRow(it) : stageRow(it, 0))).join('');
      if (p.isLoop && !slices().length) h += '<li class="rows-note">These steps repeat for every piece once the plan is approved.</li>';
      h += '</ul></li>';
    }
    h += '</ol>';
    $('steps').innerHTML = h;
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
      el.innerHTML = isWide() ? '<div class="detail-empty"><p>Choose a step on the left to see what happened there.</p></div>' : '';
      return;
    }
    if (t.file) { renderReader(t.file); if (opts.focus) focusTitle(); return; }
    const body = t.sel.type === 'piece' ? pieceDetail(t.sel.id) : stageDetail(t.sel.id);
    el.innerHTML = detailBar() + `<article class="detail-inner">${body}</article>`;
    el.querySelectorAll('details[data-k]').forEach((d) => { if (openDetails.has(d.dataset.k)) d.open = true; });
    if (opts.scroll != null || viewName() !== 'list') sc.scrollTop = keep;
    if (opts.focus) focusTitle();
    tick();
  }
  function focusTitle() { const h = $('detail-title'); if (h) h.focus({ preventScroll: true }); }

  function detailBar() {
    const t = top();
    const prev = stack[stack.length - 2];
    let label = null;
    if (prev) label = prev.file ? prev.file.title : prev.sel.type === 'piece' ? pieceTitle(slices().find((x) => x.id === prev.sel.id) || { id: prev.sel.id }) : (stageById(prev.sel.id) || {}).title;
    else if (!isWide()) label = 'Overview';
    if (!label) return '';
    return `<div class="detail-bar"><button type="button" class="back" data-back aria-label="Back to ${esc(label)}">${ICON.back}<span>${esc(label)}</span></button>${!isWide() ? `<span class="bar-project">${esc(projectName())}</span>` : ''}</div>`;
    void t;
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
    const ph = phaseById(s.phase);
    const happened = ['done', 'current', 'blocked', 'missing'].includes(st) || (st === 'notneeded' && !s.per_slice);
    const runs = allRuns().filter((r) => r.stage === id).sort((a, b) => Date.parse(a.start || a.end) - Date.parse(b.start || b.end));
    let h = `<p class="eyebrow">${esc(ph ? ph.title : '')}</p>
      <h2 id="detail-title" class="detail-title" tabindex="-1">${esc(s.title)}</h2>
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
    return `<section class="dsec"><h3>${esc(title)}</h3>${inner}</section>`;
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
    let h = `<article class="decision${open ? ' is-open' : ''}">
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
    const btn = `<button type="button" class="file" data-file="${esc(f.path)}" data-title="${esc(title)}" title="${esc(`Read here: ${title}`)}">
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

  // ───────── piece detail ─────────
  function pieceDetail(id) {
    const sl = slices();
    const i = pieceIndex(id);
    const x = sl[i];
    if (!x) return '<h2 id="detail-title" tabindex="-1">Unknown piece</h2>';
    const st = pieceStatusOf(id);
    const ph = CAT.phases.find((p) => p.id === 'build');
    let h = `<p class="eyebrow">${esc(ph ? ph.title : 'Building')} · Piece ${i + 1} of ${sl.length}</p>
      <h2 id="detail-title" class="detail-title" tabindex="-1" title="${esc('Called ' + x.id + ' in the project files')}">${esc(pieceTitle(x))}</h2>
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
      return `<li><button type="button" class="mini-row" data-go="stage:${esc(s.id)}">${mark(ss, 'mark-xs')}<span class="mini-title">${esc(s.title)}</span><span class="mini-st">${esc(STATUS[ss])}</span></button></li>`;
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

  // ───────── file reader ─────────
  async function renderReader(v) {
    const el = $('detail');
    const href = fileHref(v.path, v.base);
    const fi = v.base === 'pipeline' ? {} : fileInfo(v.path);
    const kind = v.base === 'pipeline' ? 'Pipeline instructions' : /\.md$/i.test(v.path) ? 'Document' : /\.json$/i.test(v.path) ? 'Data file' : 'Text file';
    const updated = fi.time ? `Last changed ${fmtDay(fi.time)}` : '';
    el.innerHTML = detailBar() + `<article class="detail-inner reader">
      <p class="eyebrow">${esc(kind)}</p>
      <h2 id="detail-title" class="detail-title" tabindex="-1">${esc(v.title || v.path.split('/').pop())}</h2>
      <div class="reader-meta">
        ${updated ? `<span class="meta">${esc(updated)}</span>` : ''}
      </div>
      <div class="reader-actions">
        ${fileActions(v.path, fi.abs || absPath(v), v.title || v.path, { cls: 'file-actions-lg' })}
        <a class="act" href="${esc(href)}" target="_blank" rel="noopener" title="${esc(v.path)}">${ICON.read}<span class="act-label">View as plain text</span></a>
      </div>
      ${CONFIG ? '' : '<p class="reader-hint">To open it on your computer, copy its path or ask Claude in the chat to show it to you. (Started with <code>python itinerary/serve.py</code>, this page can also show it in its folder or open it.)</p>'}
      <div id="reader-body" class="md"><p class="muted">Loading…</p></div>
    </article>`;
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
    if (/\.md$/i.test(v.path) && window.marked && window.DOMPurify) {
      box.innerHTML = window.DOMPurify.sanitize(window.marked.parse(text));
      const h1 = box.querySelector('h1');
      if (h1 && h1 === box.firstElementChild) h1.remove();         // the page title already says it
      box.querySelectorAll('table').forEach((tb) => { const w = document.createElement('div'); w.className = 'table-wrap'; tb.replaceWith(w); w.appendChild(tb); });
    } else {
      if (/\.json$/i.test(v.path)) { try { text = JSON.stringify(JSON.parse(text), null, 2); } catch (e) { /* as is */ } }
      box.innerHTML = `<pre class="raw">${esc(text)}</pre>`;
    }
    box.querySelectorAll('a[href]').forEach((a) => {
      const h2 = a.getAttribute('href');
      if (/^[a-z]+:/i.test(h2) || h2.startsWith('//')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    });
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
    const t = ev.target.closest('[data-go],[data-file],[data-copy],[data-act],[data-toggle],[data-back],#reader-body a[href]');
    if (!t) return;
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
    if (t.dataset.toggle) {
      const p = M.phases.find((x) => x.ph.id === t.dataset.toggle);
      phaseOpen.set(t.dataset.toggle, !isPhaseOpen(p));
      renderMaster();
      const el = document.querySelector(`#steps [data-key="phase:${CSS.escape(t.dataset.toggle)}"]`);
      if (el) el.focus({ preventScroll: true });
      return;
    }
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
      if ($('master').contains(t)) openFromList(sel, t.dataset.key || t.dataset.go);
      else push({ sel });
    }
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      if (stack.length > 1 || (stack.length && !isWide() && viewName() === 'detail')) { e.preventDefault(); back(); return; }
      if (isWide()) { const s = document.querySelector('#steps .is-selected'); if (s) s.focus(); }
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
    else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && nav.dataset.toggle) {
      const p = M.phases.find((x) => x.ph.id === nav.dataset.toggle);
      const want = e.key === 'ArrowRight';
      if (isPhaseOpen(p) !== want) { e.preventDefault(); nav.click(); }
      return;
    }
    if (j !== null) { e.preventDefault(); items[j].focus(); }
  }

  boot();
})();
