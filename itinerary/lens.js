/* lens.js — the Document lens: one file in the centre, what it DRAWS ON to the left (the files it references),
 * what BUILDS ON it to the right (the files referencing it); a second hop on request. Every connection type and
 * its line style come from state.json (`connections.types`, declared in itinerary/connections.json) and the
 * `references` index build-state.py derives from it — nothing about a particular pipeline is known here.
 *
 * Used in two places: over the map (graph.js lays it on the white veil, in place of a step's cell) and in the list
 * view's detail pane (after the reader). The host hands it an `api` (data + actions); the lens owns its layout:
 * columns of neighbour cards, orthogonal connectors in lanes (nested, so connectors of one side never cross),
 * a breadcrumb of the files visited, layer chips, a hover / focus chip with the exact lines (snippet, line, ID).
 * No framework, no build step. */
(() => {
  'use strict';

  const CAP = 8;                         // neighbours shown per column; the rest fold into "+N more"
  const HEAD = 30;                       // column heading
  const CARD = { 1: 62, 2: 40 };         // card heights (fixed: the layout is computed, then measured)
  const GAP = { 1: 10, 2: 6 };
  const PREF_KEY = 'itinerary.lens';
  const COLOUR = { ink: 'var(--lz-ink)', accent: 'var(--lz-accent)', warm: 'var(--lz-warm)', muted: 'var(--lz-muted)',
    green: 'var(--lz-green)', violet: 'var(--lz-violet)' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const f1 = (n) => Math.round(n * 10) / 10;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const baseName = (p) => String(p).split('/').pop();
  const cleanTitle = (t) => String(t || '').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
  let UID = 0;
  const LIVE = new Set();      // every lens on the page (for the development checker)

  // ───────── the index (built once per state.json) ─────────
  let IDX = null;
  function index(st) {
    if (IDX && IDX.st === st) return IDX;
    const refs = (st && st.references) || {};
    const conn = (st && st.connections) || null;
    const inn = new Map();
    Object.keys(refs).forEach((from) => (refs[from] || []).forEach((r) => {
      if (!r.to_file) return;
      if (!inn.has(r.to_file)) inn.set(r.to_file, []);
      inn.get(r.to_file).push(Object.assign({ from }, r));
    }));
    const types = (conn && conn.types) || [];
    IDX = { st, refs, inn, conn, types, order: new Map(types.map((t, i) => [t.id, i])), byId: new Map(types.map((t) => [t.id, t])),
      files: (conn && conn.files) || {}, ids: (conn && conn.ids) || {} };
    return IDX;
  }
  // a file's connections (both directions), counted per type — for buttons like "Connections · 9"
  function countFor(st, path) {
    const I = index(st);
    const a = new Set((I.refs[path] || []).map((r) => r.to_file || r.to_url));
    const b = new Set((I.inn.get(path) || []).map((r) => r.from));
    return { out: a.size, in: b.size, total: a.size + b.size, configured: !!I.conn && I.types.length > 0 };
  }

  // ───────── line styles: one per type, from connections.json ─────────
  function lineStyle(I, tid) {
    if (tid === '__more') return { col: 'var(--lz-faint)', dash: '', dbl: false, cap: 'butt' };
    const st = ((I.byId.get(tid) || {}).style) || {};
    return { col: COLOUR[st.colour] || COLOUR.ink, dash: st.line === 'dotted' ? '0.1 3.4' : st.line === 'dashed' ? '5 3.5' : '',
      dbl: st.line === 'double', cap: st.line === 'dotted' ? 'round' : 'butt' };
  }
  function pathSvg(I, d, tid, cls, extra = '') {
    const a = lineStyle(I, tid);
    const base = `d="${d}" fill="none" stroke-linecap="${a.cap}" stroke-linejoin="round"`;
    if (a.dbl) return `<path ${base} class="${cls} lz-dbl-o" style="stroke:${a.col}" ${extra}/><path ${base} class="${cls} lz-dbl-i"/>`;
    return `<path ${base} class="${cls}" style="stroke:${a.col}${a.dash ? ';stroke-dasharray:' + a.dash : ''}" ${extra}/>`;
  }
  const sample = (I, tid, w = 22) => `<svg class="lz-smp" viewBox="0 0 ${w} 8" width="${w}" height="8" aria-hidden="true">${pathSvg(I, `M1 4H${w - 1}`, tid, 'lz-smp-l')}</svg>`;

  // a polyline with rounded right angles
  function roundPoly(pts, r) {
    let d = `M${f1(pts[0][0])} ${f1(pts[0][1])}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
      const l1 = Math.hypot(x1 - x0, y1 - y0), l2 = Math.hypot(x2 - x1, y2 - y1);
      const rr = Math.min(r, l1 / 2, l2 / 2);
      if (rr < 0.6) { d += ` L${f1(x1)} ${f1(y1)}`; continue; }
      d += ` L${f1(x1 - (x1 - x0) / l1 * rr)} ${f1(y1 - (y1 - y0) / l1 * rr)} Q${f1(x1)} ${f1(y1)} ${f1(x1 + (x2 - x1) / l2 * rr)} ${f1(y1 + (y2 - y1) / l2 * rr)}`;
    }
    const z = pts[pts.length - 1];
    return d + ` L${f1(z[0])} ${f1(z[1])}`;
  }

  function prefs() {
    try { const p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}'); return p && typeof p === 'object' ? p : {}; } catch (e) { return {}; }
  }
  function savePrefs(p) { try { localStorage.setItem(PREF_KEY, JSON.stringify(p)); } catch (e) { /* not remembered: fine */ } }

  /* create(host, api)
   *   api.state()            → state.json (references + connections)
   *   api.fileInfo(path)     → { title, abs, time } (optional)
   *   api.local()            → true when Open / Show in folder work (serve.py)
   *   api.revealLabel()      → "Show in folder" / "Show in Finder"
   *   api.act(action, path, btn)  action: open | reveal | copy
   *   api.read(path)         → read the file here
   *   api.back()             → leave the lens (Esc too);  api.backLabel() → "Back to …" (omit: no Back button)
   *   api.veil(svgEl, rects, seed)  → draw the white veil under the content (graph mode)
   *   api.onChange(centre, trail)   → the centre moved (to remember it) */
  function create(host, api) {
    const uid = ++UID;
    const inline = !!api.inline;
    const p0 = prefs();
    let trail = [], centre = null, hop2 = !!p0.hop2, expanded = {};
    let off = new Set(Array.isArray(p0.off) ? p0.off : []);
    let M = null, geo = null, lastState = null, raf = 0, tipFor = null;
    host.innerHTML = `<div class="lz${inline ? ' is-inline' : ''}" role="region" aria-label="Connections"></div>`;
    const root = host.firstElementChild;

    const I = () => index(api.state());
    const on = (tid) => !off.has(tid);
    const info = (path) => {
      const a = (api.fileInfo && api.fileInfo(path)) || {};
      const b = I().files[path] || {};
      return { title: cleanTitle(b.title || a.title) || baseName(path), abs: b.abs || a.abs || path, exists: b.exists !== false };
    };
    const titleOf = (n) => (n.url ? n.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') : info(n.path).title);
    const typeLabel = (tid) => (tid === '__more' ? 'more' : (I().byId.get(tid) || {}).label || tid);

    // ── the neighbourhood ──
    function collect(entries, keyOf) {
      const m = new Map();
      entries.forEach((r) => {
        if (!on(r.type) || !I().byId.has(r.type)) return;
        const k = keyOf(r);
        if (!k) return;
        if (!m.has(k)) m.set(k, { key: k, path: k.startsWith('url:') ? null : k, url: k.startsWith('url:') ? k.slice(4) : null, refs: [] });
        m.get(k).refs.push(r);
      });
      const order = I().order;
      return [...m.values()].map((n) => Object.assign(n, {
        types: [...new Set(n.refs.map((r) => r.type))].sort((a, b) => order.get(a) - order.get(b)),
        count: n.refs.length,
      }));
    }
    const outsOf = (path) => collect(I().refs[path] || [], (r) => (r.to_file ? r.to_file : r.to_url ? 'url:' + r.to_url : null));
    const insOf = (path) => collect(I().inn.get(path) || [], (r) => r.from);
    const byWeight = (a, b) => b.count - a.count || titleOf(a).localeCompare(titleOf(b));
    function split(list, side) {
      if (list.length <= CAP + 1) return { nodes: list, more: [], side };
      return { nodes: list.slice(0, CAP), more: list.slice(CAP), side };
    }
    // the second hop: what the visible neighbours draw on (left) / what builds on them (right); a file already in
    // the first column (or the centre) is not repeated; ordered by the mean position of its parents (fewer crossings)
    function second(first, side) {
      const seen = new Set([centre, ...first.nodes.map((n) => n.key), ...first.more.map((n) => n.key)]);
      const kids = new Map();
      first.nodes.forEach((p, pi) => {
        if (!p.path) return;
        (side === 'L' ? outsOf(p.path) : insOf(p.path)).forEach((c) => {
          if (seen.has(c.key)) return;
          if (!kids.has(c.key)) kids.set(c.key, { key: c.key, path: c.path, url: c.url, refs: [], parents: new Map() });
          const k = kids.get(c.key);
          k.refs.push(...c.refs);
          k.parents.set(pi, c.refs);
        });
      });
      const order = I().order;
      const list = [...kids.values()].map((n) => Object.assign(n, {
        types: [...new Set(n.refs.map((r) => r.type))].sort((a, b) => order.get(a) - order.get(b)),
        count: n.refs.length,
        bary: [...n.parents.keys()].reduce((s, v) => s + v, 0) / n.parents.size,
      }));
      list.sort((a, b) => a.bary - b.bary || b.count - a.count || titleOf(a).localeCompare(titleOf(b)));
      return split(list, side + '2');
    }
    function model() {
      const L = split(outsOf(centre).sort(byWeight), 'L');
      const R = split(insOf(centre).sort(byWeight), 'R');
      return { L, R, L2: hop2 ? second(L, 'L') : null, R2: hop2 ? second(R, 'R') : null };
    }

    // ── markup ──
    function vias(n) {
      const v = [...new Set(n.refs.map((r) => r.via))];
      return v.slice(0, 3).join(' · ') + (v.length > 3 ? ` · +${v.length - 3}` : '');
    }
    function cardAria(n, col) {
      const rel = col[0] === 'L' ? (col === 'L' ? 'This file draws on it' : 'A second-hop source') : (col === 'R' ? 'Builds on this file' : 'Builds on a file that builds on this one');
      const what = n.types.map((t) => `${typeLabel(t)}: ${n.refs.filter((r) => r.type === t).length}`).join(', ');
      return `${titleOf(n)}. ${rel}. ${n.count} reference${n.count === 1 ? '' : 's'} (${what}). ${n.url ? 'Opens the web page.' : 'Enter centres the lens on it.'}`;
    }
    function cardHtml(n, col, i) {
      const hop = col.length === 2 ? 2 : 1;
      const badges = n.types.map((t) => `<span class="lz-badge">${sample(I(), t, hop === 1 ? 18 : 14)}${hop === 1 ? `<span>${esc(typeLabel(t))}</span>` : ''}</span>`).join('');
      return `<button type="button" class="lz-card h${hop}${n.url ? ' is-url' : ''}" data-key="${esc(n.key)}" data-col="${col}" data-i="${i}"
          aria-label="${esc(cardAria(n, col))}" title="${esc(n.path || n.url)}">
        <span class="lz-card-t">${n.url ? '<span class="lz-ext" aria-hidden="true">↗ </span>' : ''}${esc(titleOf(n))}</span>
        <span class="lz-card-m">${badges}<span class="lz-n" aria-hidden="true">${n.count}</span></span>
        ${hop === 1 ? `<span class="lz-card-v" aria-hidden="true">${esc(vias(n))}</span>` : ''}</button>`;
    }
    function moreHtml(c) {
      if (!c.more.length) return '';
      const open = !!expanded[c.side];
      const rows = open ? `<ul class="lz-more-list">${c.more.map((n, i) => `<li><button type="button" class="lz-row" data-key="${esc(n.key)}" data-col="${c.side}" data-i="m${i}" aria-label="${esc(cardAria(n, c.side))}" title="${esc(n.path || n.url)}"><span class="lz-row-t">${esc(titleOf(n))}</span><span class="lz-row-s">${n.types.map((t) => sample(I(), t, 12)).join('')}</span><span class="lz-n">${n.count}</span></button></li>`).join('')}</ul>` : '';
      return `<div class="lz-more${open ? ' is-open' : ''}"><button type="button" class="lz-more-b" data-lz-more="${c.side}" aria-expanded="${open}">${open ? 'Show fewer' : `+${c.more.length} more`}</button>${rows}</div>`;
    }
    const EMPTY = { L: 'Draws on no other file', R: 'Nothing references this yet', L2: 'Nothing further back', R2: 'Nothing further on' };
    function colHtml(c, label) {
      if (!c) return '';
      const allOff = I().types.every((t) => !on(t.id));
      const empty = !c.nodes.length ? `<p class="lz-empty">${allOff ? 'All layers are off' : esc(EMPTY[c.side]) + (off.size ? ' <span>(on the layers shown)</span>' : '')}</p>` : '';
      const n = c.nodes.length + c.more.length;
      return `<h3 class="lz-head" data-head="${c.side}">${esc(label)}${n ? ` <span class="lz-head-n">${n}</span>` : ''}</h3>
        <div class="lz-col" data-col="${c.side}" role="list" aria-label="${esc(label.replace(/→/g, "").trim())}">${c.nodes.map((x, i) => `<div role="listitem">${cardHtml(x, c.side, i)}</div>`).join('')}${empty}${moreHtml(c)}</div>`;
    }
    const DOC = (kind) => `<svg class="lz-doc" viewBox="0 0 28 34" aria-hidden="true"><path d="M3.5 1.5h14l7 7v24h-21z" class="lz-doc-p"/><path d="M17.5 1.5v7h7" class="lz-doc-f"/>${kind === 'data'
      ? '<path d="M11 15c-2 0-2 1.5-2 3s-1 2-2 2c1 0 2 .5 2 2s0 3 2 3M17 15c2 0 2 1.5 2 3s1 2 2 2c-1 0-2 .5-2 2s0 3-2 3" class="lz-doc-l"/>'
      : '<path d="M8 15h12M8 19h12M8 23h8" class="lz-doc-l"/>'}</svg>`;
    function centreHtml() {
      const fi = info(centre);
      const kind = /\.json$/i.test(centre) ? 'data' : 'doc';
      const outs = M.L.nodes.length + M.L.more.length, ins = M.R.nodes.length + M.R.more.length;
      const b = (a, t, extra = '') => `<button type="button" class="lz-act" data-lz-act="${a}"${extra}>${esc(t)}</button>`;
      let acts = '';
      if (api.local && api.local()) acts += b('open', 'Open') + b('reveal', api.revealLabel ? api.revealLabel() : 'Show in folder');
      if (api.read && /\.(md|txt|json|ya?ml|csv)$/i.test(centre)) acts += b('read', 'Read here');
      acts += b('copy', 'Copy path', ` title="${esc(fi.abs)}"`);
      return `<div class="lz-centre" data-col="C">${DOC(kind)}
        <h2 class="lz-title" id="lz-title-${uid}" tabindex="-1">${esc(fi.title)}</h2>
        <p class="lz-path" title="${esc(fi.abs)}">${esc(centre)}</p>
        <p class="lz-sum"><span>Draws on <b>${outs}</b></span><span>Built on by <b>${ins}</b></span></p>
        <div class="lz-acts">${acts}</div></div>`;
    }
    function topHtml() {
      const T = I().types;
      const crumbs = trail.map((p, i) => {
        const t = esc(info(p).title);
        return i === trail.length - 1 ? `<li><span aria-current="page" title="${esc(p)}">${t}</span></li>` : `<li><button type="button" data-lz-crumb="${i}" title="${esc(p)}">${t}</button></li>`;
      });
      // a long walk keeps its start and its last three steps
      const shown = crumbs.length > 5 ? [crumbs[0], '<li><span class="lz-gap" aria-hidden="true">…</span></li>', ...crumbs.slice(-3)] : crumbs;
      const back = api.backLabel ? `<button type="button" class="lz-back" data-lz="back"><span aria-hidden="true">←</span> ${esc(api.backLabel())}</button>` : '';
      const chips = T.map((t) => `<button type="button" class="lz-chip" data-lz-layer="${esc(t.id)}" aria-pressed="${on(t.id)}" title="${esc(t.description || t.label)}">${sample(I(), t.id)}${esc(t.label)}</button>`).join('');
      return `<div class="lz-top"><svg class="lz-topveil" aria-hidden="true"></svg>
        <div class="lz-top-row">${back}<nav class="lz-trail" aria-label="Files you walked through"><ol>${shown.join('')}</ol></nav>
          <div class="lz-ctl"><div class="lz-layers" role="group" aria-label="Layers">${chips}</div>
          <button type="button" class="lz-chip lz-hop" data-lz="hop2" aria-pressed="${hop2}" title="Add what the neighbours draw on / what builds on them">2nd hop</button></div>
          ${api.backLabel ? '<button type="button" class="lz-x" data-lz="back" aria-label="Close the lens (Esc)" title="Close (Esc)">×</button>' : ''}</div></div>`;
    }

    // ── render + layout ──
    function render(opts = {}) {
      cancelAnimationFrame(raf);
      const st = api.state();
      lastState = st;
      const I0 = I();
      if (!I0.conn || !I0.types.length) {
        root.innerHTML = topHtml() + `<div class="lz-body"><p class="lz-none">No connection types are configured for this project (<code>itinerary/connections.json</code>), so there is nothing to trace yet.</p></div>`;
        return;
      }
      M = model();
      root.setAttribute('aria-label', `Connections of ${info(centre).title}`);
      root.innerHTML = topHtml() + `<div class="lz-body"><div class="lz-canvas">
          <svg class="lz-veil" aria-hidden="true"></svg>
          <svg class="lz-lines" aria-hidden="true"><defs><marker id="lz-arr-${uid}" viewBox="0 0 8 8" refX="6.4" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M1.4 1.6 L6.4 4 L1.4 6.4" fill="none" stroke="context-stroke" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></marker></defs><g class="lz-g"></g></svg>
          ${colHtml(M.L2, 'Further back')}${colHtml(M.L, 'Draws on →')}${centreHtml()}${colHtml(M.R, '→ Builds on it')}${colHtml(M.R2, 'Further on')}
        </div></div><div class="lz-tip" role="tooltip" id="lz-tip-${uid}" hidden></div>`;
      place();
      if (opts.anim && !reduced()) {
        const b = root.querySelector('.lz-canvas');
        b.classList.add('is-enter');
        requestAnimationFrame(() => requestAnimationFrame(() => b.classList.remove('is-enter')));
      }
      if (opts.focus === 'title') { const t = root.querySelector('.lz-title'); if (t) t.focus({ preventScroll: true }); }
      else if (opts.focus) {
        const el = root.querySelector(opts.focus);
        if (el) el.focus({ preventScroll: true });
      }
    }

    const rel = (el, base) => { const a = el.getBoundingClientRect(), b = base.getBoundingClientRect(); return { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height }; };

    function place(again) {
      const body = root.querySelector('.lz-body'), cv = root.querySelector('.lz-canvas');
      if (!body || !cv) return;
      const bw = body.clientWidth, bh = inline ? 0 : body.clientHeight;
      const stacked = bw < 620;
      root.classList.toggle('is-stacked', stacked);
      const cols = ['L2', 'L', 'R', 'R2'].filter((k) => M[k]);
      if (stacked) {
        cv.style.width = ''; cv.style.height = ''; body.style.overflowX = 'hidden';
        cv.querySelectorAll('.lz-head, .lz-col, .lz-centre').forEach((el) => { el.style.left = el.style.top = el.style.width = el.style.minHeight = ''; });
        root.querySelector('.lz-lines .lz-g').innerHTML = '';
        geo = { stacked: true, conns: [], boxes: [] };
        veil(cv, [rel(cv, cv)]);
        return;
      }
      // connectors per side decide how wide the gutters are (one lane per connector, ≥ 7 px apart)
      const nConn = (c) => (c ? c.nodes.reduce((s, n) => s + n.types.length, 0) + (c.more.length ? 1 : 0) : 0);
      const n2 = (c) => (c ? c.nodes.reduce((s, n) => s + n.parents.size * n.types.length, 0) : 0);
      // every part has a preferred and a smallest width; a narrow pane shrinks them all proportionally towards the
      // smallest (the gutters never below what their lanes need) and only then scrolls sideways
      const pad = 14;
      const empty2 = (c) => c && !c.nodes.length;
      const part = (pref, min) => ({ pref: Math.max(pref, min), min });
      const gMin = (c) => (nConn(c) ? Math.max(40, nConn(c) * 7 + 26) : 24);
      const P = {
        gL: part(clamp(nConn(M.L) * 7 + 36, nConn(M.L) ? 56 : 32, 156), gMin(M.L)),
        gR: part(clamp(nConn(M.R) * 7 + 36, nConn(M.R) ? 56 : 32, 156), gMin(M.R)),
        g2L: M.L2 ? part(clamp(n2(M.L2) * 6 + 28, 44, 120), empty2(M.L2) ? 24 : Math.min(120, Math.max(32, n2(M.L2) * 4 + 22))) : part(0, 0),
        g2R: M.R2 ? part(clamp(n2(M.R2) * 6 + 28, 44, 120), empty2(M.R2) ? 24 : Math.min(120, Math.max(32, n2(M.R2) * 4 + 22))) : part(0, 0),
        wc: part(clamp(bw * 0.22, 188, 250), 140),
      };
      const fixed = 2 * pad + P.gL.pref + P.gR.pref + P.g2L.pref + P.g2R.pref + P.wc.pref;
      const w1p = hop2 ? 230 : clamp((bw - fixed) / 2, 150, 290);
      P.wL = part(w1p, M.L.nodes.length ? 124 : 90);
      P.wR = part(w1p, M.R.nodes.length ? 124 : 90);
      P.w2L = M.L2 ? part(empty2(M.L2) ? 120 : 190, empty2(M.L2) ? 80 : 98) : part(0, 0);
      P.w2R = M.R2 ? part(empty2(M.R2) ? 120 : 190, empty2(M.R2) ? 80 : 98) : part(0, 0);
      const keys = ['gL', 'gR', 'g2L', 'g2R', 'wc', 'wL', 'wR', 'w2L', 'w2R'];
      const sum = (f) => 2 * pad + keys.reduce((s, k) => s + f(P[k]), 0);
      const over = sum((p) => p.pref) - bw, slack = sum((p) => p.pref - p.min) - 2 * pad;
      const t = over <= 0 ? 0 : Math.min(1, over / Math.max(1, slack));
      const V = {};
      Object.keys(P).forEach((k) => { V[k] = P[k].pref - t * (P[k].pref - P[k].min); });
      const { gL, gR, g2L, g2R, wc } = V;
      const total = sum((p) => p.pref - t * (p.pref - p.min));
      const cw = Math.max(bw, total);
      // sideways scrolling only when the parts truly do not fit (sub-pixel rounding must not show a scrollbar)
      body.style.overflowX = total > bw + 1 ? 'auto' : 'hidden';
      let x = (cw - total) / 2 + pad;
      const X = {}, Wd = { L: V.wL, R: V.wR, L2: V.w2L, R2: V.w2R, C: wc };
      if (M.L2) { X.L2 = x; x += V.w2L + g2L; }
      X.L = x; x += V.wL + gL; X.C = x; x += wc + gR; X.R = x; x += V.wR;
      if (M.R2) { x += g2R; X.R2 = x; }
      // widths first (heights follow), then measure, then the vertical placement
      const colEl = (k) => cv.querySelector(`.lz-col[data-col="${k}"]`), headEl = (k) => cv.querySelector(`.lz-head[data-head="${k}"]`);
      const cEl = cv.querySelector('.lz-centre');
      const ports = Math.max(nConn(M.L), nConn(M.R));
      Object.assign(cEl.style, { left: f1(X.C) + 'px', width: f1(wc) + 'px', minHeight: Math.max(150, ports * 8 + 44) + 'px' });
      cols.forEach((k) => { Object.assign(colEl(k).style, { left: f1(X[k]) + 'px', width: f1(Wd[k]) + 'px' }); Object.assign(headEl(k).style, { left: f1(X[k]) + 'px', width: f1(Wd[k]) + 'px' }); });
      const hC = cEl.offsetHeight;
      const hs = cols.map((k) => colEl(k).offsetHeight);
      const A = Math.max(hC, ...hs);
      const padY = 14;
      const contentH = padY + HEAD + A + padY;
      const ch = Math.max(bh, contentH);
      const y0 = (ch - contentH) / 2 + padY;
      cols.forEach((k, i) => { headEl(k).style.top = f1(y0) + 'px'; colEl(k).style.top = f1(y0 + HEAD + (A - hs[i]) / 2) + 'px'; });
      cEl.style.top = f1(y0 + HEAD + (A - hC) / 2) + 'px';
      cv.style.width = f1(cw) + 'px'; cv.style.height = f1(ch) + 'px';
      const svg = cv.querySelector('.lz-lines');
      svg.setAttribute('width', f1(cw)); svg.setAttribute('height', f1(ch)); svg.setAttribute('viewBox', `0 0 ${f1(cw)} ${f1(ch)}`);
      route(cv);
      const vb = [rel(cEl, cv)].concat(cols.map((k) => rel(colEl(k), cv)), cols.map((k) => rel(headEl(k), cv)));
      // the gutters the connectors run in are veiled too
      if (geo.conns.length) {
        const ys = geo.conns.flatMap((c) => [c.y1, c.y2]);
        const xs = vb.map((b) => b.x), xe = vb.map((b) => b.x + b.w);
        vb.push({ x: Math.min(...xs), y: Math.min(...ys) - 8, w: Math.max(...xe) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) + 16 });
      }
      veil(cv, vb);
      // a vertical scrollbar that just appeared (or went) changed the width: lay out once more
      if (!again && body.clientWidth !== bw) place(true);
    }

    function veil(cv, boxes) {
      const v = cv.querySelector('.lz-veil');
      if (!v || !api.veil) return;
      const w = cv.scrollWidth || cv.offsetWidth, h = cv.scrollHeight || cv.offsetHeight;
      v.setAttribute('width', f1(w)); v.setAttribute('height', f1(h)); v.setAttribute('viewBox', `0 0 ${f1(w)} ${f1(h)}`);
      api.veil(v, boxes.map((b) => ({ x: b.x - 14, y: b.y - 12, w: b.w + 28, h: b.h + 24 })), 'lens:' + centre);
      const top = root.querySelector('.lz-top'), tv = root.querySelector('.lz-topveil');
      if (top && tv) {
        const tw = top.offsetWidth, th = top.offsetHeight;
        tv.setAttribute('width', tw); tv.setAttribute('height', th + 40); tv.setAttribute('viewBox', `0 0 ${tw} ${th + 40}`);
        const parts = [...top.querySelectorAll('.lz-back, .lz-trail, .lz-x, .lz-ctl')].map((el) => rel(el, top)).filter((b) => b.w);
        api.veil(tv, parts.map((b) => ({ x: b.x - 10, y: b.y - 6, w: b.w + 20, h: b.h + 12 })), 'lens-top');
      }
    }

    /* Connectors. Hop 1: each neighbour (one connector per type it has) leaves its card's inner edge, runs level to
     * its own vertical LANE in the gutter, then level into a PORT on the centre card's edge. Ports keep the
     * neighbours' order (and sit level with them where the centre is tall enough: a straight line). Lanes are
     * nested so that no two connectors of a side cross: of those that go up to the centre, the lowest port takes
     * the lane farthest out; of those that go down, the highest. Hop 2: from the first column's outer edge to the
     * second column, lanes allotted so that no two vertical runs share a lane where they overlap. */
    function route(cv) {
      const cEl = cv.querySelector('.lz-centre');
      const C = rel(cEl, cv);
      const conns = [];
      const boxes = [{ col: 'C', key: centre, ...C }];
      const cardsOf = (k) => [...cv.querySelectorAll(`.lz-card[data-col="${k}"]`)];
      ['L', 'R', 'L2', 'R2'].forEach((k) => { if (M[k]) cardsOf(k).forEach((el) => boxes.push({ col: k, key: el.dataset.key, ...rel(el, cv) })); const mb = M[k] && cv.querySelector(`.lz-col[data-col="${k}"] .lz-more`); if (mb) boxes.push({ col: k, key: '__more', ...rel(mb, cv) }); });
      ['L', 'R'].forEach((side) => {
        const c = M[side];
        const els = cardsOf(side);
        const list = [];
        c.nodes.forEach((n, i) => {
          const r = rel(els[i], cv);
          n.types.forEach((t, k) => list.push({ side, hop: 1, n, i, tid: t, refs: n.refs.filter((x) => x.type === t),
            ye: r.y + r.h / 2 + (k - (n.types.length - 1) / 2) * 7, xe: side === 'L' ? r.x + r.w : r.x }));
        });
        const mb = cv.querySelector(`.lz-col[data-col="${side}"] .lz-more-b`);
        if (mb && c.more.length) { const r = rel(mb, cv); list.push({ side, hop: 1, more: true, tid: '__more', ye: r.y + r.h / 2, xe: side === 'L' ? r.x + r.w : r.x, refs: [] }); }
        if (!list.length) return;
        list.sort((a, b) => a.ye - b.ye);
        // ports: level with the neighbour where possible, ≥ 7 px apart, inside the centre card
        const lo = C.y + 16, hi = C.y + C.h - 16, sp = Math.min(8, (hi - lo) / Math.max(1, list.length - 1));
        const ps = list.map((q) => clamp(q.ye, lo, hi));
        for (let i = 1; i < ps.length; i++) ps[i] = Math.max(ps[i], ps[i - 1] + sp);
        for (let i = ps.length - 1; i >= 0; i--) ps[i] = Math.min(ps[i], i === ps.length - 1 ? hi : ps[i + 1] - sp);
        for (let i = 0; i < ps.length; i++) ps[i] = Math.max(ps[i], i ? ps[i - 1] + sp * 0.999 : lo);
        list.forEach((q, i) => { q.yp = ps[i]; q.xp = side === 'L' ? C.x : C.x + C.w; });
        const up = list.filter((q) => q.ye < q.yp - 0.8), down = list.filter((q) => q.ye > q.yp + 0.8).reverse();
        up.forEach((q, i) => { q.lane = i; });
        down.forEach((q, i) => { q.lane = i; });
        const lanes = Math.max(up.length, down.length);
        const edge = list[0].xe;      // the column's inner edge
        const room = Math.abs(C.x + (side === 'L' ? 0 : C.w) - edge) - 30;
        const ls = Math.min(9, room / Math.max(1, lanes));
        list.forEach((q) => {
          if (q.lane == null) { q.pts = [[q.xe, q.ye], [q.xp, q.yp]]; q.y1 = q.y2 = q.ye; return; }
          const lx = side === 'L' ? q.xp - 15 - q.lane * ls : q.xp + 15 + q.lane * ls;
          q.lx = lx;
          q.pts = side === 'L' ? [[q.xe, q.ye], [lx, q.ye], [lx, q.yp], [q.xp, q.yp]] : [[q.xp, q.yp], [lx, q.yp], [lx, q.ye], [q.xe, q.ye]];
          q.y1 = Math.min(q.ye, q.yp); q.y2 = Math.max(q.ye, q.yp);
        });
        list.forEach((q) => { if (q.lane == null) q.pts = side === 'L' ? [[q.xe, q.ye], [q.xp, q.ye]] : [[q.xp, q.ye], [q.xe, q.ye]]; });
        conns.push(...list);
      });
      // hop 2
      ['L2', 'R2'].forEach((col) => {
        const c = M[col];
        if (!c || !c.nodes.length) return;
        const side = col[0];
        const parents = cardsOf(side), kids = cardsOf(col);
        const list = [];
        c.nodes.forEach((n, j) => n.parents.forEach((refs, pi) => {
          [...new Set(refs.map((r) => r.type))].sort((a, b) => I().order.get(a) - I().order.get(b)).forEach((t) => {
            list.push({ side, hop: 2, n, j, pi, tid: t, refs: refs.filter((r) => r.type === t) });
          });
        }));
        // ports on the parent's outer edge (ordered by the kid's place), ends on the kid's inner edge (by the parent's)
        const P = parents.map((el) => rel(el, cv)), K = kids.map((el) => rel(el, cv));
        const spread = (box, items, keyFn) => {
          items.sort((a, b) => keyFn(a) - keyFn(b));
          const lo = box.y + 9, hi = box.y + box.h - 9;
          items.forEach((q, i) => { q._t = items.length === 1 ? box.y + box.h / 2 : lo + (hi - lo) * i / (items.length - 1); });
        };
        const byP = new Map(), byK = new Map();
        list.forEach((q) => { (byP.get(q.pi) || byP.set(q.pi, []).get(q.pi)).push(q); (byK.get(q.j) || byK.set(q.j, []).get(q.j)).push(q); });
        byP.forEach((items, pi) => { spread(P[pi], items, (q) => K[q.j].y + q.j * 0.01); items.forEach((q) => { q.yp = q._t; q.xp = side === 'L' ? P[pi].x : P[pi].x + P[pi].w; }); });
        byK.forEach((items, j) => { spread(K[j], items, (q) => P[q.pi].y + q.pi * 0.01); items.forEach((q) => { q.ye = q._t; q.xe = side === 'L' ? K[j].x + K[j].w : K[j].x; }); });
        // lanes: greedy, nearest the first column first; a lane is shared only where the vertical runs do not overlap
        // the same nesting as hop 1 (ordered by port: what goes up takes lanes outwards from the top, what goes down
        // from the bottom), so only pairs whose order is inverted between the two columns can cross; a lane is
        // shared only where the vertical runs do not overlap
        const laneRuns = [];
        list.sort((a, b) => a.yp - b.yp || a.ye - b.ye);
        const upq = list.filter((q) => q.ye < q.yp - 0.8), dnq = list.filter((q) => q.ye > q.yp + 0.8).reverse();
        list.forEach((q) => { if (Math.abs(q.ye - q.yp) < 0.8) q.lane = null; });
        const take = (q, k0) => {
          const a = Math.min(q.ye, q.yp) - 6, b = Math.max(q.ye, q.yp) + 6;
          let k = k0;
          while (laneRuns[k] && laneRuns[k].some(([s, e]) => a < e && b > s)) k++;
          (laneRuns[k] = laneRuns[k] || []).push([a, b]);
          q.lane = k;
        };
        upq.forEach((q, i) => take(q, i));
        dnq.forEach((q, i) => take(q, i));
        const xIn = list.length ? list[0].xp : 0, xOut = list.length ? list[0].xe : 0;
        const room = Math.abs(xIn - xOut) - 24, n = Math.max(1, laneRuns.length);
        const ls = Math.min(8, room / n);
        list.forEach((q) => {
          q.y1 = Math.min(q.ye, q.yp); q.y2 = Math.max(q.ye, q.yp);
          if (q.lane == null) { q.pts = side === 'L' ? [[q.xe, q.ye], [q.xp, q.ye]] : [[q.xp, q.yp], [q.xe, q.yp]]; return; }
          const lx = side === 'L' ? q.xp - 12 - q.lane * ls : q.xp + 12 + q.lane * ls;
          q.lx = lx;
          q.pts = side === 'L' ? [[q.xe, q.ye], [lx, q.ye], [lx, q.yp], [q.xp, q.yp]] : [[q.xp, q.yp], [lx, q.yp], [lx, q.ye], [q.xe, q.ye]];
        });
        conns.push(...list);
      });
      geo = { conns, boxes, stacked: false };
      // draw: every connector flows left → right (what is drawn on → what draws on it), arrowhead at the citing end
      const g = cv.querySelector('.lz-lines .lz-g');
      g.innerHTML = conns.map((q, i) => {
        const d = roundPoly(q.pts, 6);
        const key = q.more ? '__more' : q.n.key;
        return `<g class="lz-c h${q.hop}" data-c="${i}" data-key="${esc(key)}" data-col="${q.hop === 2 ? q.side + '2' : q.side}">${pathSvg(I(), d, q.tid, 'lz-l', q.more ? '' : `marker-end="url(#lz-arr-${uid})"`)}<path d="${d}" class="lz-hit"/></g>`;
      }).join('');
    }

    // ── the chip: the exact lines behind a connection ──
    const tip = () => root.querySelector('.lz-tip');
    function refsHtml(refs, citing) {
      const show = refs.slice(0, 5);
      const ids = I().ids;
      const noted = new Set();        // an ID's definition note once, under its first line
      const rows = show.map((r) => {
        const def = noted.has(r.via) ? null : (ids[r.via] || []).find((d) => d.file === (r.to_file || '')) || null;
        noted.add(r.via);
        return `<li>${sample(I(), r.type, 14)}<span class="lz-tv">${esc(r.via)}</span><span class="lz-tl">line ${r.line}</span>
          <q>${esc(r.snippet)}</q>${def && def.note ? `<span class="lz-tn">${esc(r.via)} · ${esc(def.note)}</span>` : ''}</li>`;
      }).join('');
      return `<p class="lz-tip-in">in <b>${esc(citing)}</b></p><ul>${rows}</ul>${refs.length > show.length ? `<p class="lz-tip-more">+${refs.length - show.length} more line${refs.length - show.length === 1 ? '' : 's'}</p>` : ''}`;
    }
    function tipForConn(q) {
      if (q.more) return `<p class="lz-tip-h">${q.side === 'L' ? 'and' : 'and'} ${M[q.side].more.length} more files</p>`;
      const n = q.n;
      let citing, cited;
      if (q.hop === 1) { if (q.side === 'L') { citing = centre; cited = n.key; } else { citing = n.key; cited = centre; } }
      else {
        const par = M[q.side].nodes[q.pi];
        if (q.side === 'L') { citing = par.key; cited = n.key; } else { citing = n.key; cited = par.key; }
      }
      const nm = (k) => (k.startsWith('url:') ? k.slice(4).replace(/^https?:\/\/(www\.)?/, '') : info(k).title);
      return `<p class="lz-tip-h"><b>${esc(nm(citing))}</b> <span class="lz-tip-v">${esc(typeLabel(q.tid).toLowerCase())} →</span> <b>${esc(nm(cited))}</b></p>${refsHtml(q.refs, baseName(citing))}`;
    }
    function tipForCard(el) {
      const col = el.dataset.col, key = el.dataset.key;
      const c = M[col];
      const n = c && (c.nodes.find((x) => x.key === key) || c.more.find((x) => x.key === key));
      if (!n) return '';
      if (col.length === 2) {
        const parts = [...n.parents.keys()].map((pi) => M[col[0]].nodes[pi]).filter(Boolean);
        return `<p class="lz-tip-h"><b>${esc(titleOf(n))}</b></p><p class="lz-tip-in">${col[0] === 'L' ? 'drawn on by' : 'builds on'} ${parts.map((p) => `<b>${esc(titleOf(p))}</b>`).join(', ')}</p>${refsHtml(n.refs, col[0] === 'L' ? baseName(parts[0] ? parts[0].key : '') : baseName(n.key))}`;
      }
      const citing = col === 'L' ? centre : n.key;
      return `<p class="lz-tip-h"><b>${esc(titleOf(n))}</b> <span class="lz-tip-v">${col === 'L' ? '— this file draws on it' : '— builds on this file'}</span></p>${refsHtml(n.refs, n.url ? baseName(centre) : baseName(citing))}`;
    }
    function showTip(html, anchor, pt) {
      const t = tip();
      if (!t || !html) return;
      t.innerHTML = html;
      t.hidden = false;
      const R = root.getBoundingClientRect();
      const w = t.offsetWidth, h = t.offsetHeight;
      let x, y;
      if (pt) { x = pt.x - R.left + 14; y = pt.y - R.top + 16; if (x + w > R.width - 8) x = pt.x - R.left - w - 14; }
      else {
        const a = anchor.getBoundingClientRect();
        const left = anchor.dataset.col && anchor.dataset.col[0] === 'L';
        x = left ? a.right - R.left + 10 : a.left - R.left - w - 10;
        if (x < 6 || x + w > R.width - 6) x = clamp(a.left - R.left, 6, R.width - w - 6);
        y = a.top - R.top;
        if (x === clamp(a.left - R.left, 6, R.width - w - 6)) y = a.bottom - R.top + 8;
      }
      if (y + h > R.height - 6) y = Math.max(6, (pt ? pt.y - R.top - h - 12 : R.height - h - 6));
      t.style.transform = `translate(${Math.round(clamp(x, 6, Math.max(6, R.width - w - 6)))}px, ${Math.round(Math.max(6, y))}px)`;
    }
    function hideTip() { const t = tip(); if (t) t.hidden = true; tipFor = null; }
    function hot(key, col) {
      root.classList.toggle('is-hot', !!key);
      root.querySelectorAll('.lz-c.on, .lz-card.on, .lz-row.on').forEach((e) => e.classList.remove('on'));
      if (!key) return;
      const side = col ? col[0] : null;
      root.querySelectorAll('.lz-c').forEach((e) => {
        const q = geo && geo.conns[+e.dataset.c];
        if (!q) return;
        const mine = e.dataset.key === key && (!col || e.dataset.col === col);
        // a first-hop card also lights its own second-hop connectors (and the reverse)
        const kin = q.hop === 2 && side === q.side && ((col === side && M[side].nodes[q.pi] && M[side].nodes[q.pi].key === key));
        if (mine || kin) e.classList.add('on');
      });
      root.querySelectorAll(`.lz-card[data-key="${CSS.escape(key)}"], .lz-row[data-key="${CSS.escape(key)}"]`).forEach((e) => e.classList.add('on'));
    }

    // ── interaction ──
    function recentre(path, opts = {}) {
      if (!path) return;
      hideTip();
      const i = trail.indexOf(path);
      if (i >= 0) trail = trail.slice(0, i + 1); else trail.push(path);
      centre = path; expanded = {};
      render({ anim: true, focus: 'title' });
      const body = root.querySelector('.lz-body'); if (body) body.scrollTop = 0;
      if (api.onChange) api.onChange(centre, trail.slice());
    }
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || !root.contains(b)) return;
      if (b.dataset.lz === 'back') { hideTip(); if (api.back) api.back(); return; }
      if (b.dataset.lzCrumb) { recentre(trail[+b.dataset.lzCrumb]); return; }
      if (b.dataset.lzLayer) {
        const t = b.dataset.lzLayer;
        if (off.has(t)) off.delete(t); else off.add(t);
        savePrefs({ off: [...off], hop2 });
        render({ focus: `[data-lz-layer="${CSS.escape(t)}"]` });
        return;
      }
      if (b.dataset.lz === 'hop2') { hop2 = !hop2; savePrefs({ off: [...off], hop2 }); render({ focus: '[data-lz="hop2"]' }); return; }
      if (b.dataset.lzMore) { const s = b.dataset.lzMore; expanded[s] = !expanded[s]; render({ focus: `[data-lz-more="${s}"]` }); return; }
      if (b.dataset.lzAct) {
        const a = b.dataset.lzAct;
        if (a === 'read') { if (api.read) api.read(centre); return; }
        if (api.act) api.act(a, info(centre).abs, b, centre);
        return;
      }
      if (b.dataset.key) {
        if (b.dataset.key.startsWith('url:')) { window.open(b.dataset.key.slice(4), '_blank', 'noopener,noreferrer'); return; }
        recentre(b.dataset.key);
      }
    });
    root.addEventListener('pointerover', (e) => {
      const c = e.target.closest('.lz-c');
      if (c && geo) { const q = geo.conns[+c.dataset.c]; hot(c.dataset.key, c.dataset.col); tipFor = 'c' + c.dataset.c; showTip(tipForConn(q), null, { x: e.clientX, y: e.clientY }); return; }
      const k = e.target.closest('.lz-card, .lz-row');
      if (k && tipFor !== 'k' + k.dataset.key + k.dataset.col) { tipFor = 'k' + k.dataset.key + k.dataset.col; hot(k.dataset.key, k.dataset.col); showTip(tipForCard(k), k); }
    });
    root.addEventListener('pointermove', (e) => {
      const c = e.target.closest('.lz-c');
      if (c && tipFor === 'c' + c.dataset.c) { const t = tip(); const R = root.getBoundingClientRect(); if (t && !t.hidden) { const w = t.offsetWidth, h = t.offsetHeight; let x = e.clientX - R.left + 14, y = e.clientY - R.top + 16; if (x + w > R.width - 8) x = e.clientX - R.left - w - 14; if (y + h > R.height - 6) y = e.clientY - R.top - h - 12; t.style.transform = `translate(${Math.round(Math.max(6, x))}px, ${Math.round(Math.max(6, y))}px)`; } }
    });
    root.addEventListener('pointerout', (e) => {
      const from = e.target.closest('.lz-c, .lz-card, .lz-row');
      if (!from || (e.relatedTarget && from.contains(e.relatedTarget))) return;
      const f = document.activeElement && document.activeElement.closest && document.activeElement.closest('.lz-card, .lz-row');
      if (f && root.contains(f)) { hot(f.dataset.key, f.dataset.col); showTip(tipForCard(f), f); tipFor = 'k' + f.dataset.key + f.dataset.col; return; }
      hot(null); hideTip();
    });
    root.addEventListener('focusin', (e) => {
      const k = e.target.closest && e.target.closest('.lz-card, .lz-row');
      if (!k) { if (!e.target.closest('.lz-tip')) { hot(null); hideTip(); } return; }
      hot(k.dataset.key, k.dataset.col); tipFor = 'k' + k.dataset.key + k.dataset.col; showTip(tipForCard(k), k);
      if (!inline) { const body = root.querySelector('.lz-body'); const r = k.getBoundingClientRect(), b = body.getBoundingClientRect(); if (r.top < b.top || r.bottom > b.bottom) k.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    });
    root.addEventListener('focusout', (e) => { if (!(e.relatedTarget && root.contains(e.relatedTarget))) { hot(null); hideTip(); } });
    // keyboard: arrows move between neighbours (Up / Down in a column, Left / Right across), Enter centres, Esc leaves
    root.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        if (!tip().hidden && tipFor && tipFor[0] === 'c') { hideTip(); hot(null); return; }
        hideTip(); if (api.back) api.back();
        return;
      }
      if (!/^Arrow(Up|Down|Left|Right)$/.test(e.key) && e.key !== 'Home' && e.key !== 'End') return;
      const cur = e.target.closest && e.target.closest('.lz-card, .lz-row, .lz-more-b, .lz-title');
      if (!cur) return;
      const order = ['L2', 'L', 'C', 'R', 'R2'];
      const itemsOf = (col) => (col === 'C' ? [root.querySelector('.lz-title')] : [...root.querySelectorAll(`.lz-col[data-col="${col}"] :is(.lz-card, .lz-row, .lz-more-b)`)]).filter(Boolean);
      const colOf = (el) => (el.classList.contains('lz-title') ? 'C' : el.dataset.col || el.dataset.lzMore || (el.closest('.lz-col') && el.closest('.lz-col').dataset.col));
      const col = colOf(cur);
      let items = itemsOf(col), i = items.indexOf(cur), next = null;
      if (e.key === 'ArrowDown') next = items[Math.min(items.length - 1, i + 1)];
      else if (e.key === 'ArrowUp') next = items[Math.max(0, i - 1)];
      else if (e.key === 'Home') next = items[0];
      else if (e.key === 'End') next = items[items.length - 1];
      else {
        const dir = e.key === 'ArrowLeft' ? -1 : 1;
        let ci = order.indexOf(col) + dir;
        while (ci >= 0 && ci < order.length && !itemsOf(order[ci]).length) ci += dir;
        if (ci >= 0 && ci < order.length) {
          const y = cur.getBoundingClientRect().top + cur.getBoundingClientRect().height / 2;
          next = itemsOf(order[ci]).reduce((best, el) => { const r = el.getBoundingClientRect(); const d = Math.abs(r.top + r.height / 2 - y); return !best || d < best.d ? { el, d } : best; }, null);
          next = next && next.el;
        }
      }
      if (next && next !== cur) { e.preventDefault(); next.focus(); }
    });
    // the pane changed size: lay out again (the HTML stays, so focus and scroll stay)
    const ro = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (centre && M && root.querySelector('.lz-canvas')) { hideTip(); place(); } }); });
    ro.observe(root);

    const self = {
      open(path, opts = {}) {
        trail = Array.isArray(opts.trail) && opts.trail.length && opts.trail[opts.trail.length - 1] === path ? opts.trail.slice() : [path];
        centre = path; expanded = {};
        render({ anim: !opts.instant, focus: opts.focus === false ? null : 'title' });
      },
      // state.json changed: draw again where we are (keeps the trail, the focus, the scroll)
      refresh() {
        if (!centre || api.state() === lastState) return;
        const a = document.activeElement;
        const sel = a && root.contains(a) ? (a.dataset.key ? `[data-key="${CSS.escape(a.dataset.key)}"][data-col="${a.dataset.col}"]` : a.dataset.lzLayer ? `[data-lz-layer="${CSS.escape(a.dataset.lzLayer)}"]` : a.classList.contains('lz-title') ? '.lz-title' : null) : null;
        const body = root.querySelector('.lz-body'), st = body ? body.scrollTop : 0;
        render({ focus: sel });
        const b2 = root.querySelector('.lz-body'); if (b2) b2.scrollTop = st;
      },
      relayout() { if (centre && M) place(); },
      close() { hideTip(); centre = null; trail = []; root.innerHTML = ''; },
      // gone for good (the host re-renders): stop observing and leave the checker's registry
      destroy() { this.close(); ro.disconnect(); LIVE.delete(self); },
      // the overlap / clearance checker (development): cards that overlap, connectors through a card, connectors
      // sharing a run, and how many perpendicular crossings there are
      check() {
        if (!geo || geo.stacked) return { stacked: !!(geo && geo.stacked) };
        const B = geo.boxes, out = { overlaps: [], through: [], shared: [], crossings: 0, connectors: geo.conns.length, minLaneGap: null };
        for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
          const a = B[i], b = B[j];
          if (a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5) out.overlaps.push([a.key, b.key]);
        }
        const segs = [];
        geo.conns.forEach((q, ci) => { for (let k = 0; k < q.pts.length - 1; k++) segs.push({ ci, a: q.pts[k], b: q.pts[k + 1] }); });
        segs.forEach((s) => {
          B.forEach((b) => {
            const x0 = Math.min(s.a[0], s.b[0]), x1 = Math.max(s.a[0], s.b[0]), y0 = Math.min(s.a[1], s.b[1]), y1 = Math.max(s.a[1], s.b[1]);
            if (x1 > b.x + 1 && x0 < b.x + b.w - 1 && y1 > b.y + 1 && y0 < b.y + b.h - 1) out.through.push([s.ci, b.key]);
          });
        });
        for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
          const s = segs[i], t = segs[j];
          if (s.ci === t.ci) continue;
          const sv = Math.abs(s.a[0] - s.b[0]) < 0.01, tv = Math.abs(t.a[0] - t.b[0]) < 0.01;
          const rng = (p, q, k) => [Math.min(p[k], q[k]), Math.max(p[k], q[k])];
          if (sv === tv) {
            const k = sv ? 0 : 1, o = sv ? 1 : 0;
            if (Math.abs(s.a[k] - t.a[k]) < 3) {
              const [a0, a1] = rng(s.a, s.b, o), [b0, b1] = rng(t.a, t.b, o);
              if (Math.min(a1, b1) - Math.max(a0, b0) > 1) out.shared.push([s.ci, t.ci]);
            }
          } else {
            const v = sv ? s : t, h = sv ? t : s;
            const [hx0, hx1] = rng(h.a, h.b, 0), [vy0, vy1] = rng(v.a, v.b, 1);
            if (v.a[0] > hx0 + 0.5 && v.a[0] < hx1 - 0.5 && h.a[1] > vy0 + 0.5 && h.a[1] < vy1 - 0.5) out.crossings++;
          }
        }
        const lx = geo.conns.filter((q) => q.lx != null && q.hop === 1).map((q) => q.side + ':' + f1(q.lx));
        const bySide = {};
        lx.forEach((s) => { const [k, v] = s.split(':'); (bySide[k] = bySide[k] || new Set()).add(+v); });
        Object.values(bySide).forEach((set) => { const v = [...set].sort((a, b) => a - b); for (let i = 1; i < v.length; i++) { const g = v[i] - v[i - 1]; out.minLaneGap = out.minLaneGap == null ? g : Math.min(out.minLaneGap, g); } });
        return out;
      },
      get centre() { return centre; },
      get trail() { return trail.slice(); },
    };
    LIVE.add(self);
    return self;
  }

  // ItineraryLens.check(): the measured checker for every lens open on the page (development / verification)
  const check = () => [...LIVE].filter((l) => l.centre).map((l) => Object.assign({ centre: l.centre }, l.check()));
  window.ItineraryLens = { create, countFor, index, check, instances: () => [...LIVE] };
})();
