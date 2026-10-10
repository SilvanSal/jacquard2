/* Small, standards-shaped BPMN 2.0 renderer for process views. */
(function (scope) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const INK = '#22252a', BLUE = '#315ea8', AMBER = '#ad650b';
  let serial = 0;
  const TYPES = new Set(['pool', 'lane', 'start_event', 'intermediate_event', 'end_event', 'task', 'subprocess',
    'exclusive_gateway', 'parallel_gateway', 'inclusive_gateway', 'event_based_gateway', 'data_object', 'data_store']);
  const FLOW = new Set(['start_event', 'intermediate_event', 'end_event', 'task', 'subprocess', 'exclusive_gateway',
    'parallel_gateway', 'inclusive_gateway', 'event_based_gateway']);
  const GATEWAYS = new Set(['exclusive_gateway', 'parallel_gateway', 'inclusive_gateway', 'event_based_gateway']);
  const TASK_TYPES = new Set(['user', 'service', 'manual', 'send', 'receive', 'script']);
  const TRIGGERS = new Set(['none', 'message', 'timer', 'error', 'signal']);
  const textOf = v => typeof v === 'string' ? v : '';

  function el(tag, attrs = {}, text) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) n.setAttribute(k, String(v));
    if (text !== undefined) n.textContent = String(text);
    return n;
  }
  function wrapped(value, limit = 20) {
    const result = [];
    for (const paragraph of textOf(value).split('\n')) {
      let line = '';
      for (const word of paragraph.split(/\s+/)) {
        if (line && line.length + word.length + 1 > limit) { result.push(line); line = ''; }
        let rest = word;
        while (rest.length > limit) { if (line) { result.push(line); line = ''; } result.push(rest.slice(0, limit)); rest = rest.slice(limit); }
        line += (line ? ' ' : '') + rest;
      }
      result.push(line);
    }
    return result;
  }
  function label(parent, value, x, y, options = {}) {
    const lines = wrapped(value, options.limit || 20);
    const n = el('text', {x, y, 'text-anchor': options.anchor || 'middle', fill: options.color || INK,
      'font-family': options.mono ? 'Geist Mono,monospace' : 'Geist,sans-serif', 'font-size': options.size || 12});
    lines.forEach((line, i) => n.append(el('tspan', {x, dy: i ? 15 : 0}, line)));
    parent.append(n);
    return n;
  }
  function evidenceText(item, facts) {
    const lines = [];
    for (const entry of item.evidence || []) {
      const id = typeof entry === 'string' ? entry : entry.fact_id || entry.fact;
      const fact = id && facts.get(id);
      if (id && !fact) lines.push('Unresolved fact reference: ' + id);
      else {
        const record = fact || entry;
        lines.push((record.path || 'Evidence') + (record.line ? ':' + record.line : '') +
          (record.snippet ? '\n' + record.snippet : ''));
      }
    }
    if (item.inferred) lines.push('Interpretation (' + item.confidence + '): ' + item.reason);
    return lines.join('\n\n');
  }
  function fail(message) { throw new Error('BPMN: ' + message); }

  function validate(view) {
    if (!view || view.notation !== 'bpmn.process') fail('expected notation bpmn.process.');
    if (!Array.isArray(view.elements) || !Array.isArray(view.edges)) fail('a process needs elements and edges.');
    if (view.elements.length > 12 || view.edges.length > 40) fail('process exceeds the standalone limits.');
    const all = [...view.elements, ...view.edges], items = new Map(), nodes = new Map();
    for (const item of all) {
      if (!item || typeof item.id !== 'string' || items.has(item.id)) fail('items need unique string IDs.');
      if (!Array.isArray(item.evidence) || !item.evidence.length) fail('every diagram item needs evidence.');
      if (item.inferred && (!textOf(item.reason).trim() || !['low', 'med', 'high'].includes(item.confidence))) fail('inferred items need a reason and confidence.');
      items.set(item.id, item);
    }
    const elementById = new Map(view.elements.map(n => [n.id, n]));
    for (const n of view.elements) {
      const seen = new Set([n.id]);
      let parent = n.parent && elementById.get(n.parent);
      while (parent) {
        if (seen.has(parent.id)) fail('containment cycle involving ' + n.id + '.');
        seen.add(parent.id);
        parent = parent.parent && elementById.get(parent.parent);
      }
    }
    for (const n of view.elements) {
      if (!TYPES.has(n.kind)) {
        if (n.kind === 'boundary_event') fail('boundary events are unsupported by this renderer.');
        fail('unsupported BPMN element kind: ' + n.kind);
      }
      if (n.kind === 'task' && !TASK_TYPES.has(n.task_type || n.type)) fail('unsupported task type: ' + (n.task_type || n.type || '(missing)'));
      if (['start_event', 'intermediate_event', 'end_event'].includes(n.kind) && !TRIGGERS.has(n.trigger || 'none')) fail('unsupported event trigger: ' + n.trigger);
      const trigger = n.trigger || 'none';
      if (n.kind === 'start_event' && trigger === 'error') fail('error start events require an event-subprocess context, which is unsupported.');
      if (n.kind === 'start_event' && n.throwing) fail('start events cannot be throwing.');
      if (n.kind === 'end_event' && trigger === 'timer') fail('timer end events are invalid in BPMN.');
      if (n.kind === 'intermediate_event' && trigger === 'error') fail('intermediate error events are invalid in BPMN.');
      if (n.kind === 'intermediate_event' && trigger === 'timer' && n.throwing) fail('timer intermediate events are catching events.');
      if (n.parent && !view.elements.some(parent => parent.id === n.parent)) fail('unknown parent for ' + n.id + '.');
      if (n.kind === 'pool' && n.parent) fail('a pool cannot be nested.');
      if (n.kind === 'lane' && (!n.parent || !view.elements.some(p => p.id === n.parent && p.kind === 'pool'))) fail('a lane must be contained in a pool.');
      nodes.set(n.id, n);
    }
    for (const n of view.elements) {
      if (!n.parent) continue;
      const parentKind = elementById.get(n.parent).kind;
      if (n.kind === 'lane' && parentKind !== 'pool') fail('a lane must be contained directly in a pool.');
      if (n.kind === 'pool') fail('a pool cannot be nested.');
      if (['start_event', 'intermediate_event', 'end_event', 'task', 'subprocess', 'exclusive_gateway',
        'parallel_gateway', 'inclusive_gateway', 'event_based_gateway', 'data_object', 'data_store'].includes(n.kind)) {
        if (!['lane', 'pool'].includes(parentKind)) {
          if (parentKind === 'subprocess') fail('expanded subprocess contents are unsupported.');
          fail(n.kind + ' must be contained directly in a lane or pool.');
        }
      }
    }
    const pools = view.elements.filter(n => n.kind === 'pool');
    if (!pools.length) fail('a process needs at least one pool.');
    const poolOf = new Map(), laneOf = new Map();
    for (const pool of pools) poolOf.set(pool.id, pool.id);
    function owner(n) {
      if (n.kind === 'pool') return n.id;
      let parent = n.parent && view.elements.find(p => p.id === n.parent);
      let lane = null;
      while (parent) {
        if (parent.kind === 'lane') lane = parent.id;
        if (parent.kind === 'pool') return {pool: parent.id, lane};
        parent = parent.parent && view.elements.find(p => p.id === parent.parent);
      }
      return null;
    }
    for (const n of view.elements) {
      if (n.kind === 'lane') continue;
      const place = owner(n);
      if (!place) fail(n.kind + ' must belong to a pool.');
      if (n.kind !== 'pool') {
        poolOf.set(n.id, place.pool);
        if (place.lane) laneOf.set(n.id, place.lane);
        const parent = view.elements.find(p => p.id === n.parent);
        if (parent && parent.kind === 'subprocess') fail('expanded subprocess contents are unsupported.');
      }
    }
    for (const e of view.edges) {
      if (!['sequence_flow', 'message_flow', 'association'].includes(e.kind)) fail('unsupported BPMN connection kind: ' + e.kind);
      if (!nodes.has(e.from) || !nodes.has(e.to)) fail('connection endpoints must name diagram elements.');
      if (e.kind === 'sequence_flow') {
        if (!FLOW.has(nodes.get(e.from).kind) || !FLOW.has(nodes.get(e.to).kind)) fail('sequence flows connect flow nodes only.');
        if (poolOf.get(e.from) !== poolOf.get(e.to)) fail('sequence flows must stay within one pool.');
      } else if (e.kind === 'message_flow') {
        if (!poolOf.has(e.from) || !poolOf.has(e.to) || poolOf.get(e.from) === poolOf.get(e.to)) fail('message flows must connect flow nodes in different pools.');
        const allowedEndpoint = n => n.kind === 'pool' || ['start_event', 'intermediate_event', 'end_event', 'task', 'subprocess'].includes(n.kind);
        if (!allowedEndpoint(nodes.get(e.from)) || !allowedEndpoint(nodes.get(e.to))) fail('message flows connect pools or message-capable events/tasks only.');
      } else {
        if (e.direction && e.direction !== 'none') fail('directed associations are unsupported; use the standard undirected association.');
        if (poolOf.get(e.from) !== poolOf.get(e.to)) fail('associations stay within one pool.');
        if (!(nodes.get(e.from).kind.startsWith('data_') || nodes.get(e.to).kind.startsWith('data_'))) fail('associations must connect a data object/store and a flow node.');
      }
    }
    for (const pool of pools) {
      const flowNodes = view.elements.filter(n => FLOW.has(n.kind) && poolOf.get(n.id) === pool.id);
      if (!flowNodes.length) {
        const hasMessage = view.edges.some(e => e.kind === 'message_flow' && (poolOf.get(e.from) === pool.id || poolOf.get(e.to) === pool.id));
        if (!hasMessage) fail('an empty black-box pool must participate in a message flow.');
        continue;
      }
      const starts = flowNodes.filter(n => n.kind === 'start_event');
      const ends = flowNodes.filter(n => n.kind === 'end_event');
      if (starts.length !== 1) fail('pool ' + pool.id + ' needs exactly one start event; event-triggered alternatives are not inferred.');
      if (!ends.length) fail('pool ' + pool.id + ' needs an end event.');
      const flows = view.edges.filter(e => e.kind === 'sequence_flow' && poolOf.get(e.from) === pool.id);
      const out = new Map(flowNodes.map(n => [n.id, []])), rev = new Map(flowNodes.map(n => [n.id, []]));
      for (const e of flows) { out.get(e.from).push(e); rev.get(e.to).push(e.from); }
      if (out.get(starts[0].id).length === 0) fail('start event has no outgoing sequence flow.');
      for (const end of ends) if (out.get(end.id).length) fail('end events cannot have outgoing sequence flows.');
      const reached = new Set(), todo = [starts[0].id];
      while (todo.length) { const id = todo.pop(); if (reached.has(id)) continue; reached.add(id); for (const e of out.get(id) || []) todo.push(e.to); }
      for (const n of flowNodes) if (!reached.has(n.id)) fail('flow node ' + n.id + ' is not reachable from the pool start.');
      const reachesEnd = new Set(ends.map(n => n.id)), back = [...reachesEnd];
      while (back.length) { const id = back.pop(); for (const prev of rev.get(id) || []) if (!reachesEnd.has(prev)) { reachesEnd.add(prev); back.push(prev); } }
      for (const n of flowNodes) {
        if (!reachesEnd.has(n.id)) fail('a path from ' + n.id + ' cannot reach an end event.');
        if (n.kind !== 'end_event' && !out.get(n.id).length) fail('non-end flow node ' + n.id + ' has no outgoing sequence flow.');
      }
      for (const gateway of flowNodes.filter(n => n.kind === 'exclusive_gateway')) {
        const outgoing = out.get(gateway.id);
        if (outgoing.length < 2) continue;
        const defaults = outgoing.filter(e => e.default === true);
        if (defaults.length !== 1 || outgoing.some(e => e !== defaults[0] && !textOf(e.guard || e.condition).trim())) fail('exclusive gateways need guards on all branches and exactly one default flow.');
      }
      for (const gateway of flowNodes.filter(n => n.kind === 'event_based_gateway')) {
        if (out.get(gateway.id).some(e => nodes.get(e.to).kind !== 'intermediate_event' || !['message', 'timer', 'signal'].includes(nodes.get(e.to).trigger || 'none'))) {
          fail('event-based gateways must lead to message, timer or signal intermediate events.');
        }
      }
    }
    return {items, nodes, pools, poolOf, laneOf};
  }

  function render(view, options = {}) {
    const model = validate(view), facts = new Map((options.facts || []).map(f => [f.id, f]));
    const prefix = 'bpmn-' + (++serial) + '-', highlighted = new Map((view.highlight || []).map(h => [h.ref, h]));
    const svg = el('svg', {xmlns: NS, role: 'group', 'aria-label': textOf(view.question), class: 'view-svg'});
    svg.append(el('title', {}, view.question || 'BPMN process'));
    svg.append(el('desc', {}, 'BPMN 2.0 process view. Focus or select a participant, flow node or connection to inspect its evidence.'));
    const defs = el('defs');
    svg.append(defs);
    const edgeLayer = el('g'), poolLayer = el('g'), nodeLayer = el('g');
    svg.append(poolLayer, edgeLayer, nodeLayer);
    const boxes = [], diagnostics = [];
    const colorOf = item => highlighted.has(item.id) ? AMBER : item.inferred ? BLUE : INK;
    function group(item, layer) {
      const g = el('g', {'data-view-item': item.id, tabindex: 0, role: 'button',
        'aria-label': (item.label || item.id) + '. Inspect evidence.', class: 'view-item'});
      const hi = highlighted.get(item.id);
      const detail = evidenceText(item, facts) + (hi ? '\n\nHighlighted: ' + hi.reason : '');
      g.append(el('title', {}, detail));
      const inspect = () => options.onInspect && options.onInspect(item, detail, hi);
      g.addEventListener('mouseenter', inspect); g.addEventListener('focus', inspect);
      g.addEventListener('click', () => { inspect(); options.onSelect && options.onSelect(item); });
      g.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); inspect(); options.onSelect && options.onSelect(item); } });
      layer.append(g); return g;
    }
    function stroked(g, shape, item, attrs = {}) {
      const color = colorOf(item);
      if (item.inferred) g.append(el(shape, {...attrs, fill: 'none', stroke: BLUE, 'stroke-width': 7, 'stroke-opacity': .16, 'stroke-dasharray': '2 5'}));
      if (highlighted.has(item.id)) g.append(el(shape, {...attrs, fill: 'none', stroke: AMBER, 'stroke-width': 9, 'stroke-opacity': .14}));
      g.append(el(shape, {...attrs, fill: attrs.fill || 'white', stroke: color, 'stroke-width': attrs['stroke-width'] || 1.4}));
    }
    function path(g, d, item, lineStyle, arrow) {
      const c = colorOf(item);
      if (item.inferred) g.append(el('path', {d, fill: 'none', stroke: BLUE, 'stroke-width': 7, 'stroke-opacity': .16, 'stroke-dasharray': '2 5'}));
      if (highlighted.has(item.id)) g.append(el('path', {d, fill: 'none', stroke: AMBER, 'stroke-width': 9, 'stroke-opacity': .14}));
      g.append(el('path', {d, fill: 'none', stroke: c, 'stroke-width': 1.4, 'stroke-dasharray': lineStyle,
        'marker-end': arrow ? `url(#${prefix}openArrow)` : undefined}));
    }
    // Open arrow for message flows only; sequence flow heads are filled path polygons.
    const openArrow = el('marker', {id: prefix + 'openArrow', viewBox: '0 0 10 10', refX: 9, refY: 5,
      markerWidth: 8, markerHeight: 8, orient: 'auto', markerUnits: 'userSpaceOnUse'});
    openArrow.append(el('path', {d: 'M1 1 L9 5 L1 9', fill: 'none', stroke: INK, 'stroke-width': 1.4})); defs.append(openArrow);

    const lanesByPool = new Map(model.pools.map(p => [p.id, view.elements.filter(n => n.kind === 'lane' && n.parent === p.id)]));
    const flowByPool = new Map(model.pools.map(p => [p.id, view.elements.filter(n => FLOW.has(n.kind) && model.poolOf.get(n.id) === p.id)]));
    const datumByPool = new Map(model.pools.map(p => [p.id, view.elements.filter(n => ['data_object', 'data_store'].includes(n.kind) && model.poolOf.get(n.id) === p.id)]));
    const positions = new Map();
    let yCursor = 36, totalWidth = 980;
    const processX = 250, flowGap = 180, nodeW = 132, nodeH = 68, laneH = 166, poolHead = 28;
    for (const pool of model.pools) {
      const lanes = lanesByPool.get(pool.id);
      const rowLanes = lanes.length ? lanes : [{id: pool.id + ':default-lane', label: '', kind: 'lane'}];
      const laneNodes = new Map(rowLanes.map(l => [l.id, []]));
      for (const n of flowByPool.get(pool.id)) {
        const laneId = model.laneOf.get(n.id) || rowLanes[0].id;
        if (!laneNodes.has(laneId)) fail('flow node ' + n.id + ' references a lane outside its pool.');
        laneNodes.get(laneId).push(n);
      }
      for (const d of datumByPool.get(pool.id)) {
        const laneId = model.laneOf.get(d.id) || rowLanes[0].id;
        if (!laneNodes.has(laneId)) fail('data item ' + d.id + ' references a lane outside its pool.');
      }
      let colCount = Math.max(2, ...[...laneNodes.values()].map(list => list.length));
      const width = Math.max(650, 280 + (colCount - 1) * flowGap + 170);
      totalWidth = Math.max(totalWidth, width);
      const height = poolHead + rowLanes.length * laneH;
      const poolG = group(pool, poolLayer), pc = colorOf(pool);
      stroked(poolG, 'rect', pool, {x: 24, y: yCursor, width, height, fill: 'white'});
      label(poolG, pool.label || pool.name || pool.id, 40, yCursor + 19, {anchor: 'start', size: 12, limit: 40, color: pc});
      boxes.push({id: pool.id, x: 24, y: yCursor, width, height});
      positions.set(pool.id, {x: 24, y: yCursor, width, height, cx: 24 + width / 2, cy: yCursor + height / 2});
      rowLanes.forEach((lane, li) => {
        const top = yCursor + poolHead + li * laneH;
        if (li) poolG.append(el('line', {x1: 24, y1: top, x2: 24 + width, y2: top, stroke: INK, 'stroke-width': 1}));
        poolG.append(el('line', {x1: processX - 18, y1: top, x2: processX - 18, y2: top + laneH, stroke: '#8b8c8d', 'stroke-width': 1}));
        if (lanes.length) {
          const laneItem = lanes.find(n => n.id === lane.id);
          const lg = group(laneItem, poolLayer);
          stroked(lg, 'rect', laneItem, {x: 24, y: top, width: processX - 48, height: laneH, fill: 'white'});
          label(lg, lane.label || lane.name || lane.id, 42, top + 25, {anchor: 'start', size: 12, limit: 18, color: colorOf(lane)});
          boxes.push({id: lane.id, parent: pool.id, x: 24, y: top, width: processX - 48, height: laneH});
        }
        const list = laneNodes.get(lane.id);
        list.forEach((n, i) => {
          const x = processX + i * flowGap, cy = top + laneH / 2;
          const lines = wrapped(n.label || n.name || n.id, 17).length;
          const height = n.kind === 'task' ? Math.max(nodeH, 50 + lines * 15) : nodeH;
          positions.set(n.id, {x, y: cy - height / 2, width: nodeW, height, cx: x + nodeW / 2, cy,
            laneId: lane.id, laneTop: top, column: i});
        });
      });
      yCursor += height + 46;
    }
    const totalHeight = Math.max(230, yCursor + 18);

    function horizontalPort(item, box, right) {
      if (item.kind === 'pool') return {x: right ? box.x + box.width : box.x, y: box.cy};
      if (GATEWAYS.has(item.kind)) return {x: box.cx + (right ? 31 : -31), y: box.cy};
      if (['start_event', 'intermediate_event', 'end_event'].includes(item.kind)) return {x: box.cx + (right ? 22 : -22), y: box.cy};
      return {x: right ? box.x + box.width : box.x, y: box.cy};
    }

    function poolOffset(id) { let y = 0; for (const p of model.pools) { if (p.id === id) return y; y += poolHead + (lanesByPool.get(p.id).length || 1) * laneH + 46; } return 0; }
    // Data objects/stores sit below their lane flow and keep a visible association.
    for (const datum of view.elements.filter(n => n.kind === 'data_object' || n.kind === 'data_store')) {
      const pool = model.poolOf.get(datum.id), lane = model.laneOf.get(datum.id);
      const row = lanesByPool.get(pool).findIndex(l => l.id === lane);
      const effectiveRow = Math.max(0, row), list = flowByPool.get(pool).filter(n => !lane || model.laneOf.get(n.id) === lane);
      const edge = view.edges.find(e => e.kind === 'association' && (e.from === datum.id || e.to === datum.id));
      const peer = edge && (edge.from === datum.id ? edge.to : edge.from);
      const peerPos = positions.get(peer), x = peerPos ? peerPos.cx - 30 : processX + Math.min(0, Math.max(0, list.length - 1)) * flowGap + 45;
      const y = 36 + poolOffset(pool) + poolHead + effectiveRow * laneH + laneH - 51;
      positions.set(datum.id, {x: x - 24, y, width: 48, height: 38, cx: x, cy: y + 19});
    }
    // Edges render over white pool backgrounds and beneath flow objects.
    const edgeOrder = [...view.edges].sort((a, b) => ({sequence_flow: 0, message_flow: 1, association: 2}[a.kind] - {sequence_flow: 0, message_flow: 1, association: 2}[b.kind]));
    edgeOrder.forEach((edge, index) => {
      const g = group(edge, edgeLayer), a = positions.get(edge.from), b = positions.get(edge.to);
      if (!a || !b) fail('cannot lay out edge endpoint ' + edge.from + ' or ' + edge.to + '.');
      let d, style = undefined, arrow = false, sx, sy, tx, ty;
      if (edge.kind === 'sequence_flow') {
        const forward = b.cx > a.cx;
        const sourceNode = model.nodes.get(edge.from);
        const defaultGateway = edge.default === true && sourceNode.kind === 'exclusive_gateway';
        const source = defaultGateway ? {x: a.cx, y: a.cy + 31} : horizontalPort(sourceNode, a, forward);
        const target = horizontalPort(model.nodes.get(edge.to), b, !forward);
        sx = source.x; sy = source.y; tx = target.x; ty = target.y;
        const direct = a.laneId && a.laneId === b.laneId && b.column === a.column + 1;
        if (defaultGateway) {
          const channel = a.laneTop + laneH - 12;
          d = `M${sx} ${sy} V${channel} H${tx} V${ty}`;
        } else if (direct) d = sy === ty ? `M${sx} ${sy} H${tx}` : `M${sx} ${sy} H${(sx + tx) / 2} V${ty} H${tx}`;
        else {
          const channel = a.laneTop + (index % 2 ? laneH - 12 : 12);
          d = `M${sx} ${sy} V${channel} H${tx} V${ty}`;
        }
        const dx = forward ? -9 : 9;
        g.append(el('path', {d: `M${tx + dx} ${ty - 5} L${tx} ${ty} L${tx + dx} ${ty + 5} Z`, fill: colorOf(edge), stroke: colorOf(edge), 'stroke-width': 1}));
      } else if (edge.kind === 'message_flow') {
        const forward = b.cx >= a.cx;
        const source = horizontalPort(model.nodes.get(edge.from), a, forward);
        const target = horizontalPort(model.nodes.get(edge.to), b, !forward);
        sx = source.x; sy = source.y; tx = target.x; ty = target.y;
        const bend = (sx + tx) / 2;
        d = sy === ty ? `M${sx} ${sy} H${tx}` : `M${sx} ${sy} H${bend} V${ty} H${tx}`;
        style = '7 5'; arrow = false;
      } else {
        sx = a.cx; sy = a.cy; tx = b.cx; ty = b.cy;
        d = `M${sx} ${sy} L${tx} ${ty}`; style = '2 4';
      }
      path(g, d, edge, style, arrow);
      if (edge.kind === 'message_flow') {
        const c = colorOf(edge), forward = tx >= sx, dx = forward ? -8 : 8;
        g.append(el('circle', {cx: sx, cy: sy, r: 4, fill: 'white', stroke: c, 'stroke-width': 1.4}));
        g.append(el('path', {d: `M${tx + dx} ${ty - 5} L${tx} ${ty} L${tx + dx} ${ty + 5}`, fill: 'none', stroke: c, 'stroke-width': 1.4}));
      }
      if (edge.kind === 'sequence_flow' && edge.default) {
        if (model.nodes.get(edge.from).kind === 'exclusive_gateway') {
          g.append(el('path', {d: `M${sx - 4} ${sy + 19} L${sx + 4} ${sy + 5}`, stroke: colorOf(edge), 'stroke-width': 1.4}));
        } else {
          const slashX = sx + (tx >= sx ? 12 : -12);
          g.append(el('path', {d: `M${slashX - 4} ${sy + 7} L${slashX + 4} ${sy - 7}`, stroke: colorOf(edge), 'stroke-width': 1.4}));
        }
      }
      const caption = edge.guard || edge.condition || (edge.default ? 'default' : edge.label || edge.name || '');
      if (caption) {
        const defaultGateway = edge.kind === 'sequence_flow' && edge.default === true && model.nodes.get(edge.from).kind === 'exclusive_gateway';
        const captionY = defaultGateway ? a.laneTop + laneH - 22 : (sy + ty) / 2 - 10 - (index % 2) * 11;
        label(g, caption, (sx + tx) / 2, captionY, {size: 11, limit: 24, color: colorOf(edge)});
      }
      boxes.push({id: edge.id, x: Math.min(sx, tx), y: Math.min(sy, ty), width: Math.max(1, Math.abs(tx - sx)), height: Math.max(1, Math.abs(ty - sy))});
    });

    for (const n of view.elements.filter(n => FLOW.has(n.kind) || n.kind === 'data_object' || n.kind === 'data_store')) {
      const b = positions.get(n.id), g = group(n, nodeLayer), c = colorOf(n), labelText = n.label || n.name || n.id;
      if (n.kind === 'start_event' || n.kind === 'intermediate_event' || n.kind === 'end_event') {
        const r = 22, width = n.kind === 'end_event' ? 4 : 1.5;
        stroked(g, 'circle', n, {cx: b.cx, cy: b.cy, r, fill: 'white', 'stroke-width': width});
        if (n.kind === 'intermediate_event') g.append(el('circle', {cx: b.cx, cy: b.cy, r: 17, fill: 'none', stroke: c, 'stroke-width': 1.1}));
        drawEventMarker(g, n.trigger || 'none', b.cx, b.cy, c, n.kind === 'end_event' || (n.kind === 'intermediate_event' && n.throwing === true));
        label(g, labelText, b.cx, b.y + b.height + 18, {size: 11, limit: 18, color: c});
        boxes.push({...b, id: n.id});
      } else if (GATEWAYS.has(n.kind)) {
        const cx = b.cx, cy = b.cy, rx = 31, ry = 31;
        stroked(g, 'path', n, {d: `M${cx} ${cy - ry} L${cx + rx} ${cy} L${cx} ${cy + ry} L${cx - rx} ${cy} Z`, fill: 'white'});
        if (n.kind === 'exclusive_gateway') g.append(el('path', {d: `M${cx - 8} ${cy - 8} L${cx + 8} ${cy + 8} M${cx + 8} ${cy - 8} L${cx - 8} ${cy + 8}`, stroke: c, 'stroke-width': 1.6}));
        if (n.kind === 'parallel_gateway') g.append(el('path', {d: `M${cx - 10} ${cy} H${cx + 10} M${cx} ${cy - 10} V${cy + 10}`, stroke: c, 'stroke-width': 1.8}));
        if (n.kind === 'inclusive_gateway') g.append(el('circle', {cx, cy, r: 10, fill: 'none', stroke: c, 'stroke-width': 1.8}));
        if (n.kind === 'event_based_gateway') {
          g.append(el('path', {d: `M${cx} ${cy - 15} L${cx + 13} ${cy - 5} L${cx + 8} ${cy + 11} L${cx - 8} ${cy + 11} L${cx - 13} ${cy - 5} Z`, fill: 'none', stroke: c, 'stroke-width': 1.4}));
          g.append(el('circle', {cx, cy, r: 20, fill: 'none', stroke: c, 'stroke-width': 1.1}));
          g.append(el('circle', {cx, cy, r: 17, fill: 'none', stroke: c, 'stroke-width': 1.1}));
        }
        const hasDefault = n.kind === 'exclusive_gateway' && view.edges.some(e => e.kind === 'sequence_flow' && e.from === n.id && e.default === true);
        label(g, labelText, cx, hasDefault ? b.y - 8 : b.y + b.height + 15, {size: 11, limit: 20, color: c}); boxes.push({...b, id: n.id});
      } else if (n.kind === 'task' || n.kind === 'subprocess') {
        stroked(g, 'rect', n, {x: b.x, y: b.y, width: b.width, height: b.height, rx: 10, fill: 'white'});
        label(g, labelText, b.cx, b.y + (n.kind === 'task' ? 40 : 24), {size: 12, limit: 17, color: c});
        if (n.kind === 'subprocess') {
          g.append(el('rect', {x: b.cx - 8, y: b.y + b.height - 19, width: 16, height: 13, fill: 'white', stroke: c, 'stroke-width': 1}));
          g.append(el('path', {d: `M${b.cx - 5} ${b.y + b.height - 12.5} H${b.cx + 5} M${b.cx} ${b.y + b.height - 17.5} V${b.y + b.height - 7.5}`, stroke: c, 'stroke-width': 1}));
        } else drawTaskMarker(g, n.task_type || n.type, b.x + 18, b.y + 18, c);
        boxes.push({...b, id: n.id});
      } else {
        drawData(g, n, b, c);
        label(g, labelText, b.cx, b.y + b.height + 15, {size: 11, limit: 18, color: c});
        boxes.push({...b, id: n.id});
      }
    }
    svg.setAttribute('viewBox', `0 0 ${totalWidth} ${totalHeight}`);
    svg.setAttribute('width', totalWidth); svg.setAttribute('height', totalHeight);
    return {svg, boxes, diagnostics, width: totalWidth, height: totalHeight};

    function drawEventMarker(g, trigger, cx, cy, c, throwing = false) {
      if (trigger === 'none') return;
      if (trigger === 'message') {
        g.append(el('rect', {x: cx - 7, y: cy - 5, width: 14, height: 10, fill: throwing ? c : 'white', stroke: c, 'stroke-width': 1.2}));
        g.append(el('path', {d: `M${cx - 6} ${cy - 4} L${cx} ${cy + 1} L${cx + 6} ${cy - 4}`, fill: 'none', stroke: throwing ? 'white' : c, 'stroke-width': 1}));
      } else if (trigger === 'timer') {
        g.append(el('circle', {cx, cy, r: 7, fill: 'white', stroke: c, 'stroke-width': 1.2}));
        g.append(el('path', {d: `M${cx} ${cy - 5} V${cy} L${cx + 4} ${cy + 2}`, fill: 'none', stroke: c, 'stroke-width': 1.2}));
        for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; g.append(el('circle', {cx: cx + Math.cos(a) * 5.7, cy: cy + Math.sin(a) * 5.7, r: .6, fill: c})); }
      } else if (trigger === 'error') {
        g.append(el('path', {d: `M${cx + 2} ${cy - 8} L${cx - 4} ${cy + 1} H${cx} L${cx - 2} ${cy + 8} L${cx + 5} ${cy - 2} H${cx + 1} Z`, fill: c, stroke: c, 'stroke-width': 1}));
      } else if (trigger === 'signal') {
        g.append(el('path', {d: `M${cx} ${cy - 8} L${cx + 8} ${cy + 6} H${cx - 8} Z`, fill: throwing ? c : 'white', stroke: c, 'stroke-width': 1.2}));
      }
    }
    function drawTaskMarker(g, type, cx, cy, c) {
      if (type === 'user') {
        g.append(el('circle', {cx, cy: cy - 5, r: 3, fill: 'none', stroke: c, 'stroke-width': 1.2}));
        g.append(el('path', {d: `M${cx - 6} ${cy + 5} C${cx - 5} ${cy - 1},${cx + 5} ${cy - 1},${cx + 6} ${cy + 5} M${cx - 6} ${cy + 5} H${cx + 6}`, fill: 'none', stroke: c, 'stroke-width': 1.2}));
      } else if (type === 'service') {
        const pts = [];
        for (let i = 0; i < 24; i++) { const a = i * Math.PI / 12, r = i % 3 === 0 ? 8 : 6; pts.push(`${cx + Math.cos(a) * r},${cy + Math.sin(a) * r}`); }
        g.append(el('polygon', {points: pts.join(' '), fill: 'none', stroke: c, 'stroke-width': 1.1}));
        g.append(el('circle', {cx, cy, r: 2.2, fill: 'white', stroke: c, 'stroke-width': 1}));
      } else if (type === 'manual') {
        // Open hand mark used by BPMN manual tasks.
        g.append(el('path', {d: `M${cx - 6} ${cy + 6} L${cx - 7} ${cy - 2} Q${cx - 7} ${cy - 5} ${cx - 4} ${cy - 4} L${cx - 4} ${cy - 8} Q${cx - 4} ${cy - 10} ${cx - 2} ${cy - 8} L${cx - 2} ${cy - 3} L${cx - 2} ${cy - 9} Q${cx - 2} ${cy - 11} ${cx} ${cy - 9} L${cx} ${cy - 3} L${cx} ${cy - 8} Q${cx} ${cy - 10} ${cx + 2} ${cy - 8} L${cx + 2} ${cy - 2} L${cx + 2} ${cy - 6} Q${cx + 2} ${cy - 8} ${cx + 4} ${cy - 6} L${cx + 5} ${cy + 1} Q${cx + 5} ${cy + 7} ${cx - 1} ${cy + 7} Z`, fill: 'none', stroke: c, 'stroke-width': 1.1, 'stroke-linejoin': 'round'}));
      } else if (type === 'send' || type === 'receive') {
        g.append(el('rect', {x: cx - 7, y: cy - 5, width: 14, height: 10, fill: type === 'send' ? c : 'white', stroke: c, 'stroke-width': 1.1}));
        g.append(el('path', {d: `M${cx - 6} ${cy - 4} L${cx} ${cy + 1} L${cx + 6} ${cy - 4}`, fill: 'none', stroke: type === 'send' ? 'white' : c, 'stroke-width': 1}));
      } else if (type === 'script') {
        g.append(el('path', {d: `M${cx - 5} ${cy - 8} H${cx + 2} L${cx + 6} ${cy - 4} V${cy + 8} H${cx - 5} Z M${cx + 2} ${cy - 8} V${cy - 4} H${cx + 6} M${cx - 3} ${cy} H${cx + 3} M${cx - 3} ${cy + 3} H${cx + 3}`, fill: 'white', stroke: c, 'stroke-width': 1}));
      }
    }
    function drawData(g, n, b, c) {
      if (n.kind === 'data_object') {
        g.append(el('path', {d: `M${b.x + 9} ${b.y + 2} H${b.x + b.width - 13} L${b.x + b.width - 2} ${b.y + 13} V${b.y + b.height - 2} H${b.x + 9} Z M${b.x + b.width - 13} ${b.y + 2} V${b.y + 13} H${b.x + b.width - 2}`, fill: 'white', stroke: c, 'stroke-width': 1.2}));
      } else {
        g.append(el('ellipse', {cx: b.cx, cy: b.y + 6, rx: 19, ry: 5, fill: 'white', stroke: c, 'stroke-width': 1.2}));
        g.append(el('path', {d: `M${b.cx - 19} ${b.y + 6} V${b.y + b.height - 7} C${b.cx - 19} ${b.y + b.height} ${b.cx + 19} ${b.y + b.height} ${b.cx + 19} ${b.y + b.height - 7} V${b.y + 6}`, fill: 'white', stroke: c, 'stroke-width': 1.2}));
        g.append(el('path', {d: `M${b.cx - 19} ${b.y + 15} C${b.cx - 19} ${b.y + 22} ${b.cx + 19} ${b.y + 22} ${b.cx + 19} ${b.y + 15}`, fill: 'none', stroke: c, 'stroke-width': 1}));
      }
      if (n.inferred) g.append(el('rect', {x: b.x - 4, y: b.y - 3, width: b.width + 8, height: b.height + 6,
        fill: 'none', stroke: BLUE, 'stroke-opacity': .55, 'stroke-width': 1.4, 'stroke-dasharray': '2 5'}));
      if (highlighted.has(n.id)) g.append(el('rect', {x: b.x - 5, y: b.y - 4, width: b.width + 10, height: b.height + 8,
        fill: 'none', stroke: AMBER, 'stroke-opacity': .65, 'stroke-width': 2}));
    }
  }

  scope.ItineraryBPMN = {render, validate};
})(typeof window !== 'undefined' ? window : globalThis);
