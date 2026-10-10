/* Research provenance: cards describe recorded questions, options, claims, sources and choices.
 * This is our own visual vocabulary, not UML and not an assessment of whether a claim is true.
 * Deterministic layout; no network fetches, text evaluation, navigation or provider calls. */
(function (scope) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg', INK = '#22252a', MUTED = '#686b70', AMBER = '#ad650b';
  const KINDS = ['question', 'option', 'finding', 'source', 'decision'];
  const EDGES = {investigates: [['question'], ['option']], records: [['option'], ['finding']],
    cites: [['finding', 'option', 'decision'], ['source']], informs: [['finding', 'option'], ['decision']],
    selects: [['decision'], ['option']]};
  const TEXT = {question: 'Question', option: 'Option', finding: 'Recorded claim', source: 'Source', decision: 'Decision'};
  const STATUS = {recorded: 'Recorded', unverified: 'Unverified', reasoning: 'Reasoning', selected: 'Selected'};
  const CHECK_STATUS = {pass: 'Caramel checks pass', review: 'Caramel review needed', stale: 'Caramel check stale', unavailable: 'Caramel checks unavailable'};
  const str = v => typeof v === 'string' ? v : '';
  // These fields are projected by the state builder; provider filesystem locations are not UI evidence.
  const checkText = v => (typeof v === 'string' ? v : typeof v === 'boolean' ? String(v) : '')
    .replace(/\b[A-Za-z]:[\\/][^\s,;)]*|(^|[\s(])\/(?:Users|home|tmp|var|private|opt|root|workspace|mnt|srv|etc|run)\/[^\s,;)]*/g, (match, prefix) => (prefix || '') + '[local path omitted]');
  function checkValue(value) {
    if (Array.isArray(value)) return value.map(checkValue).filter(Boolean).join('; ');
    if (value && typeof value === 'object') return Object.entries(value).map(([key, v]) => {
      const text = checkValue(v); return text ? checkText(key.replace(/_/g, ' ')) + ': ' + text : '';
    }).filter(Boolean).join('; ');
    return checkText(value);
  }
  function assessmentOf(item) {
    return item && item.kind === 'finding' && item.assessment && Object.hasOwn(CHECK_STATUS, item.assessment.status) ? item.assessment : null;
  }
  function assessmentLabel(item) {
    const a = assessmentOf(item);
    if (!a) return '';
    if (a.applicability === 'excluded' && ['pass', 'review'].includes(a.status)) return 'Outside selected scope';
    return CHECK_STATUS[a.status];
  }
  function assessmentText(item) {
    const a = assessmentOf(item);
    if (!a) return '';
    const lines = [assessmentLabel(item)];
    if (a.status === 'stale' || a.status === 'unavailable') lines.push('These details describe the saved assessment; its result is not current.');
    const add = (label, value) => { const text = checkValue(value); if (text) lines.push(label + ': ' + text); };
    add('Claim ID', a.claim_id); add('Claim', a.claim_text);
    add('Check failures', a.failing_items); add('Review notes', a.review_notes);
    add('Reviewer', a.checked_by);
    lines.push('Review relationship: ' + (a.independent === true ? 'independent review' : a.independent === false && a.checked_by ? 'self-review' : 'not recorded'));
    if (a.applicability === 'excluded') lines.push('Applicability: excluded from this task or scope');
    else if (a.applicability === 'unassessed') lines.push('Applicability: not assessed');
    add('Scope exclusion', a.scope_exclusion); add('Task', a.task); add('Scope', a.scope);
    add('Conditions', a.conditions); add('Assumptions', a.assumptions); add('Checked at', a.checked_at); add('Diagnostics', a.diagnostics);
    for (const [index, support] of (Array.isArray(a.evidence) ? a.evidence : []).entries()) {
      if (!support || typeof support !== 'object') continue;
      lines.push('\nSupport ' + (index + 1));
      add('Source ID', support.source_id); add('Locator', support.locator);
      lines.push('Support passage: ' + (checkValue(support.passage) || 'not recorded'));
      lines.push('Recorded entailment: ' + (checkValue(support.entailment) || 'not recorded'));
    }
    return lines.join('\n');
  }
  function el(tag, attrs = {}, text) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== undefined) n.setAttribute(k, String(v));
    if (text !== undefined) n.textContent = String(text);
    return n;
  }
  function wrap(text, cap = 28) {
    const out = [];
    for (const paragraph of str(text).split('\n')) {
      let line = '';
      for (let word of paragraph.split(/\s+/).filter(Boolean)) {
        if (line && line.length + word.length + 1 > cap) { out.push(line); line = ''; }
        while (word.length > cap) { out.push(word.slice(0, cap)); word = word.slice(cap); }
        if (word) line += (line ? ' ' : '') + word;
      }
      if (line) out.push(line);
    }
    return out;
  }
  const hits = (a, b, pad = 0) => a.x < b.x + b.width + pad && b.x < a.x + a.width + pad && a.y < b.y + b.height + pad && b.y < a.y + a.height + pad;
  const segments = pts => pts.slice(1).map((q, i) => [pts[i], q]);
  function segmentHits(p, q, b, pad = 0) {
    return Math.max(p[0], q[0]) > b.x - pad && Math.min(p[0], q[0]) < b.x + b.width + pad &&
      Math.max(p[1], q[1]) > b.y - pad && Math.min(p[1], q[1]) < b.y + b.height + pad;
  }
  function validate(view) {
    if (!view || view.notation !== 'research.network' || !Array.isArray(view.elements) || !Array.isArray(view.edges)) throw Error('Expected a research network with elements and edges.');
    if (view.elements.length > 12 || view.edges.length > 40) throw Error('Research networks are limited to 12 cards and 40 relations.');
    const ids = new Set();
    for (const n of [...view.elements, ...view.edges]) {
      if (!n || !str(n.id).trim() || ids.has(n.id)) throw Error('Items need unique nonempty string IDs.');
      if (!Array.isArray(n.evidence) || !n.evidence.length) throw Error('Research cards and relations need evidence.');
      if (n.inferred && (!str(n.reason).trim() || !['low', 'med', 'high'].includes(n.confidence))) throw Error('Interpretations need a reason and confidence.');
      ids.add(n.id);
    }
    const nodes = new Map(view.elements.map(n => [n.id, n]));
    for (const n of view.elements) {
      if (!KINDS.includes(n.kind)) throw Error('Invalid research card kind.');
      if (!str(n.label).trim()) throw Error('Research cards need a label.');
      if (n.summary !== undefined && typeof n.summary !== 'string') throw Error('summary must be text.');
      if (n.status !== undefined && !Object.hasOwn(STATUS, n.status)) throw Error('Invalid research status.');
      if (n.status === 'selected' && !['decision', 'option'].includes(n.kind)) throw Error('Only a recorded decision or option can be selected.');
      if (n.url !== undefined && (n.kind !== 'source' || !/^https?:\/\/[^\s]+$/i.test(str(n.url)))) throw Error('Only a source can have an HTTP(S) URL.');
      if (n.accessed !== undefined && (n.kind !== 'source' || !/^\d{4}-\d{2}-\d{2}$/.test(str(n.accessed)))) throw Error('A source accessed date must be YYYY-MM-DD.');
    }
    for (const e of view.edges) {
      if (!nodes.has(e.from) || !nodes.has(e.to)) throw Error('Unknown edge endpoint.');
      const shape = EDGES[e.kind];
      if (!shape || !shape[0].includes(nodes.get(e.from).kind) || !shape[1].includes(nodes.get(e.to).kind)) throw Error('Invalid research relation or endpoint kinds.');
    }
    return nodes;
  }
  function evidenceText(item, facts) {
    return (item.evidence || []).map(e => {
      const id = typeof e === 'string' ? e : e.fact_id || e.fact;
      const rec = id ? facts.get(id) : e;
      return rec ? rec.path + ':' + rec.line + (rec.snippet ? '\n' + rec.snippet : '') : 'Unresolved fact reference: ' + id;
    }).join('\n\n') + (item.inferred ? '\n\nInterpretation (' + item.confidence + '): ' + item.reason : '')
      + (assessmentText(item) ? '\n\n' + assessmentText(item) : '');
  }
  function put(parent, lines, x, y, size, extra = {}) {
    const t = el('text', {x, y, fill: INK, 'font-size': size, 'font-family': 'Geist,sans-serif', ...extra});
    lines.forEach((line, i) => t.append(el('tspan', {x, dy: i ? 17 : 0}, line)));
    parent.append(t);
    return t;
  }
  function glyph(parent, kind, x, y) {
    const g = el('g', {transform: `translate(${x} ${y})`, fill: 'none', stroke: MUTED, 'stroke-width': 1.3, 'aria-hidden': 'true'});
    if (kind === 'question') { g.append(el('circle', {cx: 8, cy: 8, r: 7})); g.append(el('path', {d: 'M5.5 5.5C5.5 1.5 12 2.5 10 6L8 8V10M8 12v1'})); }
    else if (kind === 'option') g.append(el('path', {d: 'M1 2H15V14H1ZM5 2V14M8 6H12M8 10H12'}));
    else if (kind === 'finding') g.append(el('path', {d: 'M2 1H11L14 4V15H2ZM10 1V5H14M5 8H11M5 11H11'}));
    else if (kind === 'source') { g.append(el('circle', {cx: 8, cy: 8, r: 7})); g.append(el('path', {d: 'M1 8H15M8 1C3 5 3 11 8 15C13 11 13 5 8 1'})); }
    else g.append(el('path', {d: 'M2 8L6 12L14 3M1 1H15V15H1Z'}));
    parent.append(g);
  }
  // Orthogonal visibility grid. All node borders plus free gutter tracks form a small deterministic routing graph.
  function route(start, end, boxes, xs, ys, previous) {
    const X = [...new Set([...xs, start[0], end[0]])].sort((a, b) => a - b), Y = [...new Set([...ys, start[1], end[1]])].sort((a, b) => a - b);
    const xi = new Map(X.map((x, i) => [x, i])), yi = new Map(Y.map((y, i) => [y, i]));
    const key = (x, y, dir) => `${x},${y},${dir}`;
    const sx = xi.get(start[0]), sy = yi.get(start[1]), ex = xi.get(end[0]), ey = yi.get(end[1]);
    const first = key(sx, sy, 0), dist = new Map([[first, 0]]), parent = new Map(), heap = [];
    const push = n => { heap.push(n); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p].score <= n.score) break; heap[i] = heap[p]; i = p; } heap[i] = n; };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { let i = 0; while (i * 2 + 1 < heap.length) { let c = i * 2 + 1; if (c + 1 < heap.length && heap[c + 1].score < heap[c].score) c++; if (heap[c].score >= last.score) break; heap[i] = heap[c]; i = c; } heap[i] = last; } return top; };
    push({x: sx, y: sy, dir: 0, cost: 0, score: 0});
    let done = null;
    while (heap.length) {
      const n = pop(), nk = key(n.x, n.y, n.dir);
      if (n.cost !== dist.get(nk)) continue;
      if (n.x === ex && n.y === ey) { done = nk; break; }
      for (const [dx, dy, dir] of [[1, 0, 1], [-1, 0, 1], [0, 1, 2], [0, -1, 2]]) {
        const x = n.x + dx, y = n.y + dy;
        if (x < 0 || y < 0 || x >= X.length || y >= Y.length) continue;
        const p = [X[n.x], Y[n.y]], q = [X[x], Y[y]];
        if (boxes.some(b => segmentHits(p, q, b, 10))) continue;
        let cost = n.cost + Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) + (n.dir && n.dir !== dir ? 22 : 0);
        for (const rt of previous) for (const [a, b] of segments(rt.points)) {
          const horizontal = dir === 1 && a[1] === b[1], vertical = dir === 2 && a[0] === b[0];
          if (horizontal && Math.abs(p[1] - a[1]) < 7) cost += Math.max(0, Math.min(Math.max(p[0], q[0]), Math.max(a[0], b[0])) - Math.max(Math.min(p[0], q[0]), Math.min(a[0], b[0]))) * 4;
          if (vertical && Math.abs(p[0] - a[0]) < 7) cost += Math.max(0, Math.min(Math.max(p[1], q[1]), Math.max(a[1], b[1])) - Math.max(Math.min(p[1], q[1]), Math.min(a[1], b[1]))) * 4;
        }
        const next = key(x, y, dir);
        if (cost >= (dist.get(next) ?? Infinity)) continue;
        dist.set(next, cost); parent.set(next, nk);
        push({x, y, dir, cost, score: cost + Math.abs(X[x] - end[0]) + Math.abs(Y[y] - end[1])});
      }
    }
    if (!done) throw Error('Could not route a research relation around its cards.');
    const pts = [];
    for (let k = done; k; k = parent.get(k)) { const [x, y] = k.split(',').map(Number); pts.push([X[x], Y[y]]); }
    pts.reverse();
    return pts.filter((p, i) => !i || i === pts.length - 1 || !((pts[i - 1][0] === p[0] && p[0] === pts[i + 1][0]) || (pts[i - 1][1] === p[1] && p[1] === pts[i + 1][1])));
  }
  function render(view, options = {}) {
    const nodes = validate(view), facts = new Map((options.facts || []).map(f => [f.id, f]));
    const svg = el('svg', {xmlns: NS, role: 'group', class: 'view-svg', 'aria-label': view.question || 'Recorded research network'});
    svg.append(el('title', {}, view.question || 'Recorded research network'));
    const edgeLayer = el('g'), nodeLayer = el('g'); svg.append(edgeLayer, nodeLayer);
    const boxes = [], labels = [], routes = [], diagnostics = [], measured = [];
    const columns = KINDS.filter(k => view.elements.some(n => n.kind === k)), details = new Map(), W = 258, GAP = 100;
    const sourceHost = n => { try { return n.url ? new URL(n.url).hostname : ''; } catch (_) { return ''; } };
    for (const n of view.elements) {
      const title = wrap(n.label, 27), summary = wrap(n.summary, 31), host = wrap(sourceHost(n), 31);
      const badge = n.status ? STATUS[n.status] : n.kind === 'finding' ? 'Recorded claim' : null;
      const footer = [...host, ...(n.accessed ? ['Accessed ' + n.accessed] : []), ...(badge ? [badge] : [])];
      const assessment = wrap(assessmentLabel(n), 31);
      const degree = view.edges.filter(e => e.from === n.id || e.to === n.id).length;
      const height = Math.max(76 + (title.length + summary.length + footer.length + assessment.length) * 17 + (assessment.length ? 8 : 0), 48 + degree * 10);
      details.set(n.id, {title, summary, footer, assessment, height});
    }
    columns.forEach((kind, col) => {
      let y = 52;
      for (const n of view.elements.filter(n => n.kind === kind)) { const d = details.get(n.id); boxes.push({id: n.id, x: 32 + col * (W + GAP), y, width: W, height: d.height}); y += d.height + 64; }
    });
    const byId = new Map(boxes.map(b => [b.id, b]));
    const width = Math.max(360, ...boxes.map(b => b.x + b.width + 52)), height = Math.max(200, ...boxes.map(b => b.y + b.height + 52));
    const xs = [16, width - 16], ys = [16, 30, height - 16];
    for (const b of boxes) { xs.push(b.x - 14, b.x - 28, b.x + b.width + 14, b.x + b.width + 28); ys.push(b.y - 14, b.y - 28, b.y + b.height + 14, b.y + b.height + 28); }
    const inspect = (item, layer) => {
      const g = el('g', {'data-view-item': item.id, tabindex: 0, role: 'button', class: 'view-item', 'aria-label': (item.label || item.kind) + '. Inspect recorded evidence.'});
      const text = evidenceText(item, facts); g.append(el('title', {}, (item.label || item.kind) + '\n\n' + text));
      const act = () => { if (options.onInspect) options.onInspect(item, text); };
      const select = () => { act(); if (options.onSelect) options.onSelect(item); };
      g.addEventListener('click', e => { if (e && e.stopPropagation) e.stopPropagation(); select(); }); g.addEventListener('focus', act);
      g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { if (e.preventDefault) e.preventDefault(); select(); } });
      layer.append(g); return g;
    };
    const portCounts = new Map();
    function port(id, side) {
      const b = byId.get(id), incident = view.edges.filter(e => e.from === id || e.to === id).length;
      const count = portCounts.get(id) || 0; portCounts.set(id, count + 1);
      return [side === 1 ? b.x + b.width : b.x, b.y + b.height / 2 + (count - (incident - 1) / 2) * 10];
    }
    for (const e of view.edges) {
      const a = byId.get(e.from), b = byId.get(e.to), side = b.x > a.x ? 1 : -1;
      const S = port(e.from, side), E = port(e.to, -side), p = [S[0] + side * 14, S[1]], q = [E[0] - side * 14, E[1]];
      const pts = [S, ...route(p, q, boxes, xs, ys, routes), E]; routes.push({id: e.id, points: pts});
    }
    for (const e of view.edges) {
      const pts = routes.find(r => r.id === e.id).points, E = pts[pts.length - 1];
      const side = byId.get(e.to).x > byId.get(e.from).x ? 1 : -1;
      const g = inspect(e, edgeLayer), color = e.inferred ? AMBER : MUTED;
      g.append(el('path', {d: 'M' + pts.map(p => p.join(' ')).join('L'), fill: 'none', stroke: 'transparent', 'stroke-width': 10, 'pointer-events': 'stroke'}));
      g.append(el('path', {d: 'M' + pts.map(p => p.join(' ')).join('L'), fill: 'none', stroke: color, 'stroke-width': 1.3, 'stroke-linejoin': 'round', 'stroke-dasharray': e.inferred ? '5 4' : undefined}));
      g.append(el('path', {d: `M${E[0] - side * 7} ${E[1] - 4}L${E[0]} ${E[1]}L${E[0] - side * 7} ${E[1] + 4}`, fill: 'none', stroke: color, 'stroke-width': 1.3}));
      const text = str(e.label) || e.kind, lines = wrap(text, 20), lw = Math.max(...lines.map(l => l.length), 1) * 6.5, lh = lines.length * 17;
      let chosen = null;
      for (const [a, b] of segments(pts).sort((a, b) => (Math.abs(b[1][0] - b[0][0]) + Math.abs(b[1][1] - b[0][1])) - (Math.abs(a[1][0] - a[0][0]) + Math.abs(a[1][1] - a[0][1])))) {
        const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        const candidates = a[1] === b[1] ? [{x: mx - lw / 2, y: my - lh - 5}, {x: mx - lw / 2, y: my + 5}] : [{x: mx + 5, y: my - lh / 2}, {x: mx - lw - 5, y: my - lh / 2}];
        for (const pos of candidates) { const r = {...pos, width: lw, height: lh}; if (r.x >= 0 && r.y >= 0 && r.x + lw <= width && r.y + lh <= height && !boxes.some(n => hits(r, n, 4)) && !labels.some(l => hits(r, l, 4)) && !routes.some(rt => segments(rt.points).some(([p, q]) => segmentHits(p, q, r, 1)))) { chosen = r; break; } }
        if (chosen) break;
      }
      if (chosen) {
        const t = put(g, lines, chosen.x, chosen.y + 12, 11, {fill: color, stroke: 'white', 'stroke-width': 3, 'paint-order': 'stroke'});
        labels.push({id: e.id, ...chosen}); measured.push({id: e.id, text: t, box: chosen, edge: true});
      }
    }
    for (const n of view.elements) {
      const b = byId.get(n.id), d = details.get(n.id), g = inspect(n, nodeLayer);
      const uncertain = n.status === 'unverified', color = uncertain || n.inferred ? AMBER : INK;
      g.append(el('rect', {x: b.x, y: b.y, width: b.width, height: b.height, rx: n.kind === 'question' ? 14 : 5, fill: '#fff', stroke: color, 'stroke-width': 1.3, 'stroke-dasharray': n.inferred ? '5 4' : undefined}));
      glyph(g, n.kind, b.x + 14, b.y + 12);
      put(g, [TEXT[n.kind]], b.x + 38, b.y + 25, 10, {fill: MUTED, 'letter-spacing': '.4'});
      let y = b.y + 49;
      const title = put(g, d.title, b.x + 14, y, 13, {'font-weight': 600}); measured.push({id: n.id, text: title, box: b}); y += d.title.length * 17 + 8;
      if (d.summary.length) { const summary = put(g, d.summary, b.x + 14, y, 11, {fill: MUTED}); measured.push({id: n.id, text: summary, box: b}); y += d.summary.length * 17 + 8; }
      if (d.footer.length) { const footer = put(g, d.footer, b.x + 14, y, 10, {fill: uncertain ? AMBER : MUTED}); measured.push({id: n.id, text: footer, box: b}); y += d.footer.length * 17 + 8; }
      if (d.assessment.length) {
        const check = put(g, d.assessment, b.x + 14, y, 10, {fill: n.assessment.status === 'review' ? AMBER : MUTED, 'data-research-assessment': n.assessment.status});
        measured.push({id: n.id, text: check, box: b});
      }
    }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (hits(boxes[i], boxes[j])) diagnostics.push('Overlapping research cards: ' + boxes[i].id + ', ' + boxes[j].id);
    for (const rt of routes) { const e = view.edges.find(e => e.id === rt.id); for (const b of boxes) if (b.id !== e.from && b.id !== e.to && segments(rt.points).some(([p, q]) => segmentHits(p, q, b))) diagnostics.push('Research relation crosses card: ' + rt.id + ', ' + b.id); }
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`); svg.setAttribute('width', width); svg.setAttribute('height', height);
    const verify = () => {
      const out = [], edgeLabels = [];
      for (const m of measured) if (m.text.getBBox) {
        const b = m.text.getBBox();
        if (!m.edge && (b.x < m.box.x + 5 || b.x + b.width > m.box.x + m.box.width - 5 || b.y < m.box.y || b.y + b.height > m.box.y + m.box.height)) out.push('Research text exceeds card (measured): ' + m.id);
        if (m.edge && boxes.some(n => hits(b, n))) out.push('Research label crosses card (measured): ' + m.id);
        if (m.edge) edgeLabels.push({id: m.id, x: b.x, y: b.y, width: b.width, height: b.height});
      }
      for (let i = 0; i < edgeLabels.length; i++) for (let j = i + 1; j < edgeLabels.length; j++) if (hits(edgeLabels[i], edgeLabels[j])) out.push('Research labels overlap (measured): ' + edgeLabels[i].id + ', ' + edgeLabels[j].id);
      for (const b of edgeLabels) for (const r of routes) if (segments(r.points).some(([p, q]) => segmentHits(p, q, b))) out.push('Research label crosses relation (measured): ' + b.id + ', ' + r.id);
      return out;
    };
    const inferred = [...view.elements, ...view.edges].filter(item => item.inferred);
    const inferredNote = inferred.length ? `${inferred.length} research item${inferred.length === 1 ? ' is' : 's are'} interpreted from the cited documents (confidence: ${[...new Set(inferred.map(item => item.confidence))].join('/')}). Reasons are available with each item's evidence; an interpretation does not verify a claim.` : '';
    return {svg, width, height, boxes, labels, routes, diagnostics, verify, inferredNote};
  }
  scope.ItineraryResearch = {render, assessmentText};
})(typeof window !== 'undefined' ? window : globalThis);
