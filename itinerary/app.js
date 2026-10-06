/* Itinerary page — renders the pipeline from stages.json (the catalogue) and colours it with
 * state.json (derived from the project's real files + the agent events log by build-state.py).
 * No build step, no framework. Polls state.json every 3 s. */
(() => {
  'use strict';

  const params = new URLSearchParams(location.search);
  const STATE_URL = params.get('state') || 'state.json';
  const POLL_MS = 3000;
  const PIPELINE_BASE = '../';           // pipeline docs (pipeline/*.md) live next to itinerary/

  let CAT = null;          // stages.json
  let STATE = null;        // state.json (null = no live data)
  let stateKey = null;     // state without its timestamps, to skip no-op re-renders
  let fetchedAt = Date.now();
  let lastOk = 0;
  let pollFailed = false;
  let noStateFile = false;
  let booted = false;
  let sel = params.get('stage') ? { type: 'stage', id: params.get('stage') } : null;
  let viewer = null;       // { path, label, base } when a file is open in the panel
  const history = [];      // panel back-stack

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inline = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/(^|\s)_([^_]+)_(?=\s|$|[.,;])/g, '$1<i>$2</i>');
  const STATUS = { done: 'Done', current: 'Happening now', blocked: 'Waiting for you', pending: 'Coming up', skipped: 'Skipped', missing: 'Looks skipped' };
  const isWide = () => window.matchMedia('(min-width: 1000px)').matches;

  // ───────── time helpers ─────────
  const fmtTime = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return iso;
    return d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  };
  const fmtDur = (ms) => {
    if (ms == null || isNaN(ms) || ms < 0) return '';
    const m = Math.round(ms / 60000);
    if (m < 1) return 'under a minute';
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    if (h < 48) return `${h} h ${m % 60} min`;
    return `${Math.round(h / 24)} days`;
  };
  // "now" as the state saw it (the demo runs on a frozen clock) + time since we fetched it
  const nowMs = () => (STATE && STATE.now ? Date.parse(STATE.now) : Date.now()) + (Date.now() - fetchedAt);
  const since = (iso) => fmtDur(Math.max(0, nowMs() - Date.parse(iso)));
  const ago = (iso) => { const ms = nowMs() - Date.parse(iso); return ms < 60000 ? 'just now' : fmtDur(ms) + ' ago'; };

  // ───────── catalogue helpers ─────────
  const stageById = (id) => CAT.stages.find((s) => s.id === id);
  const phaseById = (id) => CAT.phases.find((p) => p.id === id);
  const agentTitle = (slug) => (CAT.agents[slug] && CAT.agents[slug].title) || slug;
  const stState = (id) => (STATE && STATE.stages && STATE.stages[id]) || { status: 'pending', files: [], checklist: [], decisions: [], facts: [], runs: [], warnings: [] };
  const runsFor = (pred) => ((STATE && STATE.runs) || []).filter(pred);
  const fileHref = (path, base) => (base === 'pipeline' ? PIPELINE_BASE : (STATE ? STATE.root : '../')) + path.split('/').map(encodeURIComponent).join('/');

  // ───────── boot / polling ─────────
  async function boot() {
    try {
      const r = await fetch('stages.json', { cache: 'no-store' });
      CAT = await r.json();
    } catch (e) {
      showBanner(location.protocol === 'file:'
        ? 'This page has to be opened through its small local server. In the project folder run <code>python itinerary/serve.py</code> and open <code>http://localhost:8765/itinerary/</code> (or ask Claude in the chat to open the itinerary).'
        : 'Could not load <code>stages.json</code>.');
      $('project-name').textContent = 'Itinerary unavailable';
      return;
    }
    $('legend-btn').addEventListener('click', () => {
      const l = $('legend'); l.hidden = !l.hidden; $('legend-btn').setAttribute('aria-expanded', String(!l.hidden));
    });
    $('panel-close').addEventListener('click', closePanel);
    $('panel-back').addEventListener('click', back);
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePanel(); });
    await poll();
    if (!sel && STATE && isWide()) sel = { type: 'stage', id: STATE.current.stage };
    renderAll();
    booted = true;
    setInterval(poll, POLL_MS);
    setInterval(tick, 10000);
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
      if (noStateFile && STATE === null) renderAll();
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
    else if (pollFailed) { el.className = 'live stale'; el.textContent = lastOk ? 'Not live: the page server stopped (showing the last state)' : 'Not live'; }
    else if (STATE) {
      const frozen = STATE.clock_frozen;
      el.className = 'live ok';
      el.textContent = frozen ? `Demo, frozen at ${fmtTime(STATE.now)}` : `Live · updated ${new Date(Date.parse(STATE.generated_at)).toLocaleTimeString()}`;
    }
    if (noStateFile && !STATE) showBanner('No live data yet. In the project folder run <code>python itinerary/build-state.py</code> (or start the page with <code>python itinerary/serve.py</code>, which keeps it current). Until then every step is shown as "coming up".');
    else hideBanner();
  }

  function tick() {
    document.querySelectorAll('[data-since]').forEach((el) => { el.textContent = since(el.dataset.since); });
    document.querySelectorAll('[data-ago]').forEach((el) => { el.textContent = ago(el.dataset.ago); });
  }

  function showBanner(html) { const b = $('banner'); b.innerHTML = html; b.hidden = false; }
  function hideBanner() { $('banner').hidden = true; }

  // ───────── render ─────────
  function renderAll() {
    if (!CAT) return;
    const name = (STATE && (STATE.project.name || STATE.repo_name)) || 'This project';
    $('project-name').textContent = name + (STATE && STATE.project.feature ? ` · ${STATE.project.feature}` : '');
    document.title = `Itinerary · ${name}`;
    renderNow();
    renderFlow();
    if (sel && !viewer) renderPanel(true);
    tick();
  }

  function renderNow() {
    const el = $('now');
    if (!STATE) {
      el.className = 'now empty';
      el.innerHTML = '<div class="now-label">Right now</div><div class="now-title">No live data yet</div><div class="empty-hint">The map below shows every step of the process. It lights up once the project has started and its state has been read.</div>';
      return;
    }
    const c = STATE.current;
    const s = stageById(c.stage) || { title: c.stage, number: '' };
    const slice = c.slice && (STATE.slices || []).find((x) => x.id === c.slice);
    const running = runsFor((r) => r.status === 'running');
    const lastDone = runsFor((r) => r.status === 'done' && r.end).sort((a, b) => Date.parse(b.end) - Date.parse(a.end))[0];
    el.className = 'now' + (c.waiting_for ? ' blocked' : '');
    const src = { 'running-agent': 'a helper is working on it right now', 'resume-note': "from the orchestrator's resume note", files: 'worked out from the project files' }[c.source] || '';
    let h = `<div class="now-label">Right now</div>
      <div class="now-title"><button class="file-link" data-stage="${esc(c.stage)}" style="text-decoration:none;color:inherit">${esc(s.title)}</button><span class="num">${esc(s.number)}</span></div>`;
    h += `<div class="now-src">${esc(src.charAt(0).toUpperCase() + src.slice(1))}</div>`;
    if (slice) h += `<div>Piece <b>${esc(slice.id)}</b>${slice.title ? ': ' + esc(slice.title) : ''}</div>`;
    if (c.waiting_for) h += `<div class="now-wait"><b>Waiting for you:</b> ${inline(c.waiting_for)}</div>`;
    if (running.length) {
      h += '<div class="chips">' + running.map((r) => `<button class="chip running" data-stage="${esc(r.stage || c.stage)}" title="Started ${esc(fmtTime(r.start))}">${esc(r.agent_title)}${r.slice ? ' · ' + esc(r.slice) : ''} · working for <span data-since="${esc(r.start)}"></span></button>`).join('') + '</div>';
    } else if (!c.waiting_for) {
      h += `<div class="sub" style="margin-top:6px">No helper is running at this moment.${lastDone ? ` Last finished: ${esc(lastDone.agent_title)}${lastDone.slice ? ' (' + esc(lastDone.slice) + ')' : ''}, <span data-ago="${esc(lastDone.end)}"></span>.` : ''}</div>`;
    }
    if (c.note) h += `<div class="now-note">${esc(c.note)}</div>`;
    const unknown = runsFor((r) => r.status === 'unknown');
    if (unknown.length) h += `<div class="now-note">${unknown.length} helper run(s) started but no finish was recorded (the session may have ended while they ran).</div>`;
    el.innerHTML = h;
  }

  function sliceProgress(stageId) {
    const sl = (STATE && STATE.slices) || [];
    if (!sl.length) return null;
    if (stageId === 'drift') return null;
    const n = sl.filter((x) => x.steps && x.steps[stageId]).length;
    return `${n}/${sl.length} pieces`;
  }

  function renderFlow() {
    const flow = $('flow');
    let h = '';
    for (const ph of CAT.phases) {
      const stages = CAT.stages.filter((s) => s.phase === ph.id);
      if (!stages.length) continue;
      h += `<section class="phase${ph.loop ? ' loop' : ''}">`;
      if (ph.loop) {
        h += `<div class="loop-head"><div class="phase-title">${esc(ph.title)}</div><div class="loop-note">↻ ${esc(ph.loop)}</div></div>`;
        const sl = (STATE && STATE.slices) || [];
        if (sl.length) {
          h += '<div class="slices">' + sl.map((x) => {
            const cls = x.done ? 'done' : x.current ? 'current' : '';
            const mark = x.done ? '✓' : x.current ? '●' : '○';
            return `<button class="slice-chip ${cls}" data-slice="${esc(x.id)}" title="${esc(x.title)}"><span class="st">${mark} ${esc(x.id)}</span><span class="t">${esc(x.title)}</span></button>`;
          }).join('') + '</div>';
        } else {
          h += '<div class="loop-note" style="margin:0 0 8px">The pieces appear here once the plan is approved.</div>';
        }
      } else {
        h += `<div class="phase-title">${esc(ph.title)}</div>`;
      }
      stages.forEach((s, i) => {
        const e = stState(s.id);
        const st = e.status;
        const wrap = ['node-wrap', i === 0 ? 'first' : '', i === stages.length - 1 ? 'last' : '', st === 'done' ? 'seg-done' : ''].join(' ');
        const selected = sel && sel.type === 'stage' && sel.id === s.id ? ' selected' : '';
        const badges = [];
        const running = runsFor((r) => r.stage === s.id && r.status === 'running').length;
        if (running) badges.push(`<span class="badge run">● ${running} working</span>`);
        if (st === 'blocked') badges.push('<span class="badge gate">◆ Waiting for you</span>');
        else if ((s.gates || []).length) {
          const opt = s.gates.every((g) => g.optional);
          const act = s.gates.every((g) => g.kind === 'action');
          const label = st === 'done' ? (act ? 'Needed you' : opt ? '' : 'You decided') : act ? 'Needs you' : opt ? 'Maybe you decide' : 'You decide';
          if (label) badges.push(`<span class="badge gate${opt ? ' optional' : ''}" title="${esc(s.gates.map((g) => g.title).join(' · '))}">◆ ${label}</span>`);
        }
        if (s.per_slice && STATE) { const p = sliceProgress(s.id); if (p) badges.push(`<span class="badge">${esc(p)}</span>`); }
        const nRuns = (e.runs || []).length;
        if (nRuns && !running) badges.push(`<span class="badge" title="Helper runs recorded for this step">${nRuns} run${nRuns > 1 ? 's' : ''}</span>`);
        if ((e.warnings || []).length) badges.push('<span class="badge warn" title="Something looks off - open for details">!</span>');
        const ret = (s.returns || []).map((r) => `↩ can go back to “${esc((stageById(r.to) || {}).title || r.to)}” if ${esc(r.when)}`).join('<br>');
        h += `<div class="${wrap}"><button class="node ${esc(st)}${selected}" data-stage="${esc(s.id)}" aria-label="${esc(s.title)}: ${esc(STATUS[st] || st)}">
            <span class="dot ${esc(st)}" aria-hidden="true"></span>
            <span class="node-title">${esc(s.title)}<span class="num">${esc(s.number)}</span></span>
            <span class="node-side">${badges.join('')}</span>
            <span class="node-sum">${esc(s.summary)}</span>
            ${ret ? `<span class="node-return">${ret}</span>` : ''}
          </button></div>`;
      });
      h += '</section>';
    }
    flow.innerHTML = h;
  }

  // ───────── panel ─────────
  function openPanel() {
    $('panel').hidden = false;
    document.querySelector('.layout').classList.add('with-panel');
  }
  function closePanel() {
    $('panel').hidden = true;
    document.querySelector('.layout').classList.remove('with-panel');
    sel = null; viewer = null; history.length = 0;
    syncUrl(); renderFlow();
  }
  function syncUrl() {
    const p = new URLSearchParams(location.search);
    if (sel && sel.type === 'stage') p.set('stage', sel.id); else p.delete('stage');
    const q = p.toString();
    window.history.replaceState(null, '', location.pathname + (q ? '?' + q : ''));
  }
  function select(next) {
    sel = next; viewer = null; history.length = 0;
    syncUrl(); renderFlow(); renderPanel(false);
  }
  function back() {
    const prev = history.pop();
    if (!prev) return;
    sel = prev.sel; viewer = prev.viewer;
    if (viewer) showFile(viewer, false);
    else { renderPanel(false); $('panel').scrollTop = prev.scroll || 0; }
  }

  function renderPanel(keepScroll) {
    if (!sel) return;
    openPanel();
    const body = $('panel-body');
    const panel = $('panel');
    const scroll = panel.scrollTop;
    const openDetails = new Set([...body.querySelectorAll('details[open][data-k]')].map((d) => d.dataset.k));
    body.innerHTML = sel.type === 'slice' ? slicePanel(sel.id) : stagePanel(sel.id);
    body.querySelectorAll('details[data-k]').forEach((d) => { if (openDetails.has(d.dataset.k)) d.open = true; });
    $('panel-back').hidden = history.length === 0;
    panel.scrollTop = keepScroll ? scroll : 0;
    tick();
  }

  const pill = (st) => `<span class="status-pill ${esc(st)}">${esc(STATUS[st] || st)}</span>`;
  const fileBtn = (path, label, base) => `<button class="file-link" data-file="${esc(path)}" data-base="${esc(base || 'root')}" data-label="${esc(label || '')}">${esc(label || path)}</button>`;

  function decisionStatus(d) {
    const s = (d.status || '').toLowerCase();
    if (!d.answered) return '<span class="status-pill blocked">not answered yet</span>';
    if (s === 'accepted-as-interpreted') return '<span class="status-pill pending" title="Never explicitly confirmed; anything resting on it is marked provisional">accepted as interpreted</span>';
    return `<span class="status-pill done">${esc(s.replace(/-/g, ' ') || 'answered')}</span>`;
  }

  function decisionItem(d) {
    let h = '<li><div class="dec-head">';
    h += `<span class="dec-id">${esc(d.id)}</span><b>${inline(d.title)}</b>`;
    if (d.impact) h += `<span class="badge" title="How much changes if this were read differently">${esc(d.impact)} impact</span>`;
    h += decisionStatus(d) + '</div>';
    if (d.context) h += `<div class="sub">${inline(d.context)}</div>`;
    if (d.kind === 'adr') {
      if (d.answer) h += `<div class="dec-answer">${inline(d.answer)}</div>`;
      if (d.source) h += `<div class="sub">Decided by: ${esc(d.source)}</div>`;
    } else {
      const ans = d.answer ? `<b>${d.kind === 'assumption' ? 'Your answer' : 'Chosen'}:</b> ${inline(d.answer)}` : 'Not answered yet';
      h += `<div class="dec-answer${d.answer ? '' : ' open'}">${ans}</div>`;
      if (d.words && d.words !== d.answer) h += `<div class="sub">In your words: “${esc(d.words)}”${d.date ? ' · ' + esc(d.date) : ''}</div>`;
      if ((d.options || []).length) {
        h += `<details data-k="opt-${esc(d.id)}"><summary class="sub">Options that were on the table</summary><ul class="dec-opts">` +
          d.options.map((o) => `<li><b>${esc(d.kind === 'assumption' ? 'Reading ' + o[0] : o[0])}</b> — ${inline(o[1])}</li>`).join('') + '</ul></details>';
      }
    }
    if (d.file) h += `<div class="sub">${fileBtn(d.file, 'open the file')}</div>`;
    return h + '</li>';
  }

  function runItem(r) {
    const dur = r.start && r.end ? fmtDur(Date.parse(r.end) - Date.parse(r.start)) : '';
    let h = `<li class="run"><div class="run-head"><b>${esc(r.agent_title)}</b>`;
    if (r.slice) h += `<span class="badge">${esc(r.slice)}</span>`;
    if (r.status === 'running') h += `<span class="status-pill current">working for <span data-since="${esc(r.start)}"></span></span>`;
    else if (r.status === 'unknown') h += '<span class="status-pill missing" title="A start was recorded but no finish">no finish recorded</span>';
    else h += '<span class="status-pill done">finished</span>';
    if (r.outcome) h += `<span class="badge">${esc(r.outcome)}</span>`;
    h += '</div>';
    h += `<div class="sub">${r.start ? 'Started ' + esc(fmtTime(r.start)) : 'Start not recorded'}${r.end ? ' · finished ' + esc(fmtTime(r.end)) : ''}${dur ? ' · took ' + esc(dur) : ''}</div>`;
    if (r.summary) h += `<details data-k="run-${esc(r.id)}"><summary>Its report (in its own words)</summary><pre>${esc(r.summary)}</pre></details>`;
    if ((r.files_changed || []).length) h += `<details data-k="runf-${esc(r.id)}"><summary>Files that changed while it ran (${r.files_changed.length})</summary><ul class="list files">${r.files_changed.map((f) => `<li>${fileBtn(f, f)}</li>`).join('')}</ul></details>`;
    if ((r.commits || []).length) h += `<details data-k="runc-${esc(r.id)}"><summary>Saved versions (commits) while it ran (${r.commits.length})</summary><ul class="list">${r.commits.map((c) => `<li class="sub"><span class="mono">${esc(c.sha)}</span> ${esc(c.subject)}</li>`).join('')}</ul></details>`;
    return h + '</li>';
  }

  function filesList(files) {
    return '<ul class="list files">' + files.map((f) => `<li>${fileBtn(f.path, f.label ? `${f.label}` : f.path)}<span class="meta">${esc(f.path)}${f.time ? ' · ' + esc(fmtTime(f.time)) : ''}</span></li>`).join('') + '</ul>';
  }

  function ruleText(s) {
    const r = s.done || s.slice_done || {};
    if (r.never) return 'Never "done": it runs until you say you are done.';
    if (r.inferred) return 'Has no file of its own: counted as done once a later step has results.';
    const parts = [];
    if (r.all) parts.push('all of: ' + r.all.join(', '));
    if (r.any) parts.push('any of: ' + r.any.join(', '));
    (r.checks || []).forEach((c) => parts.push(c === 'stack_pinned' ? 'tech-stack.md pinned (no _TBD_)' : c));
    return (s.per_slice ? 'Per piece, done when ' : 'Done when ') + parts.join('; ') + (s.ladder ? ` (same rule as validate-state.py "${s.ladder}")` : '');
  }

  function stagePanel(id) {
    const s = stageById(id);
    if (!s) return '<p>Unknown step.</p>';
    const e = stState(id);
    const st = e.status;
    const ph = phaseById(s.phase);
    const happened = ['done', 'current', 'blocked', 'missing'].includes(st);
    let h = `<h2>${esc(s.title)}</h2><div class="sub">Step <span class="mono">${esc(s.number)}</span> · ${esc(ph ? ph.title : '')} · ${pill(st)}${e.inferred ? ' <span class="badge" title="No file of its own">inferred</span>' : ''}</div>`;
    if (e.started || e.finished) h += `<div class="sub">${e.started ? 'Started ' + esc(fmtTime(e.started)) : ''}${e.finished ? ' · finished ' + esc(fmtTime(e.finished)) : ''}</div>`;
    (e.warnings || []).forEach((w) => { h += `<div class="now-note">${esc(w)}</div>`; });
    if (STATE && STATE.current.stage === id && STATE.current.waiting_for) h += `<div class="now-wait"><b>Waiting for you:</b> ${inline(STATE.current.waiting_for)}</div>`;
    h += `<h3>What this step does</h3><p>${esc(s.what)}</p>`;

    const runs = runsFor((r) => r.stage === id).sort((a, b) => Date.parse(b.start || b.end) - Date.parse(a.start || a.end));
    if (happened) {
      if ((e.decisions || []).length) {
        const kinds = new Set(e.decisions.map((d) => d.kind));
        h += `<h3>${kinds.has('assumption') ? 'Questions you answered' : 'Decisions made here'}</h3><ul class="list">${e.decisions.map(decisionItem).join('')}</ul>`;
      }
      if ((e.facts || []).length) {
        h += '<h3>What was recorded</h3><dl class="kv">' + e.facts.map((f) => `<dt>${esc(f.label)}</dt><dd>${inline(f.value)}${f.file ? ' ' + fileBtn(f.file, '↗') : ''}</dd>`).join('') + '</dl>';
      }
      if (s.per_slice && STATE && (STATE.slices || []).length) {
        h += '<h3>Pieces through this step</h3><ul class="list">' + STATE.slices.map((x) => {
          const ok = s.id === 'drift' ? null : x.steps && x.steps[s.id];
          const here = x.current && x.step === s.id;
          return `<li class="check"><span class="mark ${ok ? 'found' : 'none'}">${here ? '●' : ok ? '✓' : '○'}</span><button class="file-link" data-slice="${esc(x.id)}">${esc(x.id)}</button> ${esc(x.title)}${here ? ' <span class="status-pill current">here now</span>' : ''}</li>`;
        }).join('') + '</ul>';
      }
      h += `<h3>Helpers that ran${runs.length ? ` (${runs.length})` : ''}</h3>`;
      h += runs.length ? `<ul class="list">${runs.map(runItem).join('')}</ul>` : `<p class="sub">${(s.agents || []).length ? 'No helper runs recorded for this step (runs are logged from the moment the itinerary hook was installed).' : 'This step is done by the orchestrator itself (the main chat), not by a separate helper.'}</p>`;
      h += '<h3>Files produced</h3>' + ((e.files || []).length ? filesList(e.files) : '<p class="sub">None yet.</p>');
      if ((e.checklist || []).length && !s.per_slice) {
        h += `<details data-k="check-${esc(id)}"${st === 'missing' ? ' open' : ''}><summary class="sub">Expected results checklist</summary><ul class="list">` +
          e.checklist.map((c) => `<li class="check"><span class="mark ${c.found ? 'found' : 'none'}">${c.found ? '✓' : '○'}</span>${esc(c.label)} <span class="meta mono sub">${esc(c.glob)}</span></li>`).join('') + '</ul></details>';
      }
      if ((s.gates || []).length) h += '<h3>Where you decide</h3><ul class="list">' + s.gates.map((g) => `<li><b><span class="gate-icon">◆</span> ${esc(g.title)}</b>${g.optional ? ' <span class="badge">only if needed</span>' : ''}<div class="sub">${esc(g.what)}</div></li>`).join('') + '</ul>';
    } else {
      h += '<h3>What you will be asked</h3>';
      h += (s.gates || []).length
        ? '<ul class="list">' + s.gates.map((g) => `<li><b><span class="gate-icon">◆</span> ${esc(g.title)}</b>${g.optional ? ' <span class="badge">only if needed</span>' : ''}<div class="sub">${esc(g.what)}</div></li>`).join('') + '</ul>'
        : '<p class="sub">Nothing - this step runs on its own.</p>';
      if ((s.decides || []).length) h += '<h3>What gets decided</h3><ul class="steps">' + s.decides.map((d) => `<li>${esc(d)}</li>`).join('') + '</ul>';
      if ((s.agents || []).length) h += '<h3>Who does the work</h3><ul class="list">' + s.agents.map((a) => `<li><b>${esc(agentTitle(a))}</b><div class="sub">${esc((CAT.agents[a] || {}).does || '')}</div></li>`).join('') + '</ul>';
      else h += '<h3>Who does the work</h3><p class="sub">The orchestrator itself (the main chat).</p>';
      if ((s.inputs || []).length) h += '<h3>What it starts from</h3><ul class="steps">' + s.inputs.map((x) => `<li>${esc(x)}</li>`).join('') + '</ul>';
      if ((s.outputs || []).length) h += '<h3>What it will produce</h3><ul class="steps">' + s.outputs.map((o) => `<li>${esc(o.label)}</li>`).join('') + '</ul>';
      if (runs.length) h += `<h3>Earlier helper runs</h3><ul class="list">${runs.map(runItem).join('')}</ul>`;
      if ((e.files || []).length) h += '<h3>Files from earlier pieces</h3>' + filesList(e.files);
    }
    if ((s.steps || []).length) h += '<h3>Inside this step</h3><ol class="steps">' + s.steps.map((x) => `<li>${esc(x.title)}${(x.agents || []).length ? ` <span class="sub">(${esc(x.agents.map(agentTitle).join(', '))})</span>` : ''}${x.gate ? ' <span class="gate-icon">◆</span>' : ''}</li>`).join('') + '</ol>';
    h += `<h3>Technical details</h3><details class="tech" data-k="tech-${esc(id)}"><summary>For the curious</summary>
      <dl class="kv"><dt>Stage file</dt><dd>${fileBtn(s.doc, s.doc, 'pipeline')}${(s.docs_extra || []).map((d) => ' · ' + fileBtn(d, d, 'pipeline')).join('')}</dd>
      <dt>Agents</dt><dd class="mono">${esc((s.agents || []).join(', ') || 'orchestrator')}</dd>
      <dt>Outputs</dt><dd class="mono">${esc((s.outputs || []).map((o) => o.glob).join(', ') || '-')}</dd>
      <dt>Completion rule</dt><dd>${esc(ruleText(s))}</dd>
      ${STATE && STATE.current.stage === id && STATE.resume && STATE.resume.next ? `<dt>Next dispatch</dt><dd>${inline(STATE.resume.next)}</dd>` : ''}
      </dl></details>`;
    return h;
  }

  function slicePanel(id) {
    const x = ((STATE && STATE.slices) || []).find((s) => s.id === id);
    if (!x) return '<p>Unknown piece.</p>';
    const st = x.done ? 'done' : x.current ? 'current' : 'pending';
    let h = `<h2>Piece ${esc(x.id)}${x.title ? ': ' + esc(x.title) : ''}</h2><div class="sub">${pill(st)}</div>`;
    const loop = CAT.stages.filter((s) => s.per_slice && s.id !== 'drift');
    h += '<h3>Progress</h3><ul class="list">' + loop.map((s) => {
      const ok = x.steps && x.steps[s.id];
      const here = !x.done && x.step === s.id;
      return `<li class="check"><span class="mark ${ok ? 'found' : 'none'}">${here ? '●' : ok ? '✓' : '○'}</span><button class="file-link" data-stage="${esc(s.id)}">${esc(s.title)}</button>${here ? ' <span class="status-pill current">here now</span>' : ''}</li>`;
    }).join('') + '</ul>';
    const v = Object.entries(x.verdicts || {});
    if (v.length) h += '<h3>Review verdicts</h3><dl class="kv">' + v.map(([k, val]) => `<dt>${esc(k)}</dt><dd>${esc(val)}</dd>`).join('') + '</dl>';
    const files = [];
    CAT.stages.filter((s) => s.per_slice).forEach((s) => (stState(s.id).files || []).forEach((f) => { if (f.slice === id) files.push(f); }));
    h += '<h3>Files for this piece</h3>' + (files.length ? filesList(files) : '<p class="sub">None yet.</p>');
    const runs = runsFor((r) => r.slice === id).sort((a, b) => Date.parse(b.start || b.end) - Date.parse(a.start || a.end));
    h += `<h3>Helpers that worked on it${runs.length ? ` (${runs.length})` : ''}</h3>` + (runs.length ? `<ul class="list">${runs.map(runItem).join('')}</ul>` : '<p class="sub">None yet.</p>');
    return h;
  }

  // ───────── file viewer ─────────
  async function showFile(v, push) {
    if (push) history.push({ sel, viewer, scroll: $('panel').scrollTop });
    viewer = v;
    openPanel();
    $('panel-back').hidden = history.length === 0;
    const body = $('panel-body');
    const href = fileHref(v.path, v.base);
    const abs = absPath(v);
    body.innerHTML = `<h2>${esc(v.label && v.label !== v.path ? v.label : v.path.split('/').pop())}</h2>
      <div class="viewer-head"><span class="viewer-path">${esc(v.path)}</span>
        <a class="ghost" href="${esc(href)}" target="_blank" rel="noopener">Open raw ↗</a>
        <button class="ghost" type="button" data-copy="${esc(abs)}">Copy path</button></div>
      <p class="viewer-hint">To open it on your computer, ask Claude in the chat: “show me ${esc(v.path)}”.</p>
      <div id="viewer-content" class="md"><p class="sub">Loading…</p></div>`;
    $('panel').scrollTop = 0;
    let text;
    try {
      const r = await fetch(href, { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status === 404 ? 'not found (maybe moved or deleted)' : 'HTTP ' + r.status);
      text = await r.text();
    } catch (e) {
      $('viewer-content').innerHTML = `<p class="now-note">Could not load this file: ${esc(e.message)}.</p>`;
      return;
    }
    if (viewer !== v) return;
    const box = $('viewer-content');
    if (/\.md$/i.test(v.path) && window.marked && window.DOMPurify) {
      box.innerHTML = window.DOMPurify.sanitize(window.marked.parse(text));
    } else if (/\.json$/i.test(v.path)) {
      try { text = JSON.stringify(JSON.parse(text), null, 2); } catch (e) { /* show as is */ }
      box.innerHTML = `<pre class="raw">${esc(text)}</pre>`;
    } else {
      box.innerHTML = `<pre class="raw">${esc(text)}</pre>`;
    }
    box.querySelectorAll('a[href]').forEach((a) => {
      const href2 = a.getAttribute('href');
      if (/^[a-z]+:/i.test(href2) || href2.startsWith('//')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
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

  function onClick(ev) {
    const t = ev.target.closest('[data-stage],[data-slice],[data-file],[data-copy],#viewer-content a[href]');
    if (!t) return;
    if (t.matches('#viewer-content a[href]')) {
      const href = t.getAttribute('href');
      if (/^[a-z]+:/i.test(href) || href.startsWith('//') || href.startsWith('#')) return;
      if (/\.(md|txt|json|ya?ml)(#.*)?$/i.test(href)) {
        ev.preventDefault();
        showFile({ path: resolveRel(viewer.path, href), label: '', base: viewer.base }, true);
      }
      return;
    }
    if (t.dataset.copy !== undefined) {
      copy(t.dataset.copy).then((ok) => { const old = t.textContent; t.textContent = ok ? 'Copied ✓' : 'Copy failed'; setTimeout(() => { t.textContent = old; }, 1500); });
      return;
    }
    if (t.dataset.file) { showFile({ path: t.dataset.file, label: t.dataset.label, base: t.dataset.base }, true); return; }
    if (t.dataset.slice) { select({ type: 'slice', id: t.dataset.slice }); return; }
    if (t.dataset.stage) { select({ type: 'stage', id: t.dataset.stage }); }
  }

  boot();
})();
