/* Problem-scoped SVG views. No evaluation of source/spec text, no provider calls. */
(function (scope) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const INK = '#22252a', BLUE = '#315ea8', AMBER = '#ad650b';
  let serial = 0;
  const textOf = value => typeof value === 'string' ? value : '';
  function el(tag, attrs = {}, text) {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) if (value !== undefined) node.setAttribute(key, String(value));
    if (text !== undefined) node.textContent = String(text);
    return node;
  }
  function wrapped(value, limit = 28) {
    const result = [];
    for (const paragraph of textOf(value).split('\n')) {
      let line = '';
      for (const word of paragraph.split(/\s+/)) {
        if (line && line.length + word.length + 1 > limit) { result.push(line); line = ''; }
        // Long identifiers are wrapped, never silently truncated.
        let rest = word;
        while (rest.length > limit) { if (line) { result.push(line); line = ''; } result.push(rest.slice(0, limit)); rest = rest.slice(limit); }
        line += (line ? ' ' : '') + rest;
      }
      result.push(line);
    }
    return result;
  }
  function label(parent, value, x, y, options = {}) {
    const lines = wrapped(value, options.limit || 28);
    if(options.bottom)y -= (lines.length-1)*17;
    // A thin white halo (painted beneath the glyphs) keeps a label legible if a line ever passes behind it.
    const halo = options.halo ? {stroke: 'white', 'stroke-width': 3, 'stroke-linejoin': 'round', 'paint-order': 'stroke'} : {};
    const node = el('text', {x, y, 'text-anchor': options.anchor || 'middle', fill: options.color || INK,
      'font-size': options.size || 13, 'font-family': options.mono ? 'Geist Mono,monospace' : 'Geist,sans-serif', ...halo});
    lines.forEach((line, i) => node.append(el('tspan', {x, dy: i ? 17 : 0}, line)));
    parent.append(node);
    return {node, lines: lines.length, height: lines.length * 17};
  }
  // Conservative advance-width estimate (no DOM measuring in the pure layout step); verified against getBBox in the browser.
  const textWidth = (lines, size) => Math.max(0, ...lines.map(l => l.length)) * size * 0.56 + 4;
  function evidenceText(item, facts) {
    const lines = [];
    for (const entry of item.evidence || []) {
      const id = typeof entry === 'string' ? entry : entry.fact_id || entry.fact;
      const fact = id && facts.get(id);
      if (id && !fact) lines.push('Unresolved fact reference: ' + id);
      else { const record = fact || entry; lines.push(record.path + ':' + record.line + (record.snippet ? '\n' + record.snippet : '')); }
    }
    if (item.inferred) lines.push('Interpretation (' + item.confidence + '): ' + item.reason);
    return lines.join('\n\n');
  }
  function sequenceSpec(view) {
    if(!view || view.notation !== 'uml.sequence' || !Array.isArray(view.edges))return view;
    return {...view,edges:view.edges.map(m=>{
      if(!m || typeof m!=='object')return m;
      const prefix=/^\s*(\d+)\s*:\s*\S/.exec(m.label || '');
      return {...m,order:m.order===undefined&&prefix?Number(prefix[1]):m.order};
    })};
  }
  function measuredBoxes(boxes,elements) {
    const byId=new Map(elements.map(n=>[n.id,n]));
    const nodes=boxes.filter(b=>byId.has(b.id)),diagnostics=[];
    const ancestor=(a,b)=>{let p=byId.get(b),seen=new Set();while(p&&p.parent&&!seen.has(p.id)){seen.add(p.id);if(p.parent===a)return true;p=byId.get(p.parent);}return false;};
    for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++){
      const a=nodes[i],b=nodes[j];if(ancestor(a.id,b.id)||ancestor(b.id,a.id))continue;
      if(a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height)diagnostics.push('Overlapping nodes: '+a.id+', '+b.id);
    }
    return {boxes:nodes,diagnostics};
  }
  function supported(view) {
    view=sequenceSpec(view);
    if (!view || !Array.isArray(view.elements) || !Array.isArray(view.edges)) throw Error('A view needs elements and edges.');
    const kinds = {
      'uml.sequence': ['lifeline', 'fragment'],
      'uml.state_machine': ['initial', 'state', 'final', 'choice', 'junction'],
      'c4.container': ['person', 'software_system', 'container'],
      'c4.component': ['person', 'software_system', 'container', 'component']
    };
    if (!kinds[view.notation]) throw Error('This standalone renderer supports sequence, state machine, BPMN, C4, ER, class, activity and lineage views.');
    if (view.elements.length > 12 || view.edges.length > 40) throw Error('The view exceeds the standalone renderer limits.');
    const ids = new Map();
    for (const item of [...view.elements, ...view.edges]) {
      if (!item || typeof item.id !== 'string' || ids.has(item.id)) throw Error('Items need unique string IDs.');
      if (!Array.isArray(item.evidence) || !item.evidence.length) throw Error('Diagram items need evidence. Put unevidenced ideas in uncertainties.');
      if (item.inferred && (!textOf(item.reason).trim() || !['low', 'med', 'high'].includes(item.confidence))) throw Error('Interpretations need a reason and confidence.');
      ids.set(item.id, item);
    }
    const nodes = new Map(view.elements.map(n => [n.id, n]));
    for (const n of view.elements) {
      if (!kinds[view.notation].includes(n.kind)) throw Error('Invalid element kind for this notation: ' + n.kind);
      if (n.parent && !nodes.has(n.parent)) throw Error('Unknown parent.');
      let p = n, seen = new Set();
      while (p && p.parent) { if (seen.has(p.id)) throw Error('Containment cycle.'); seen.add(p.id); p = nodes.get(p.parent); }

    }
    if(view.notation === 'uml.state_machine') {
      const regions=new Map();
      for(const n of view.elements) { const key=n.parent||'';if(!regions.has(key))regions.set(key,new Set());regions.get(key).add(n.region||'default'); }
      if([...regions.values()].some(names=>names.size>1))throw Error('Multiple state regions per parent are not rendered yet.');
    }
    for (const edge of view.edges) {
      if (!nodes.has(edge.from) || !nodes.has(edge.to)) throw Error('Unknown edge endpoint.');
      const expected = view.notation === 'uml.sequence' ? 'message' : view.notation === 'uml.state_machine' ? 'transition' : 'relationship';
      if (edge.kind !== expected) throw Error('Invalid edge kind for this notation.');
    }
    if (view.notation === 'uml.sequence') {
      if (view.elements.filter(n => n.kind === 'lifeline').length > 8 || view.edges.length > 20) throw Error('Sequence limits: 8 lifelines, 20 messages.');
      view.edges.forEach((m, i) => { if (m.order !== i + 1 || !['synch', 'asynch', 'reply', 'create', 'delete'].includes(m.sort)) throw Error('Messages need ascending order and UML message sorts.'); });
      for (const f of view.elements.filter(n => n.kind === 'fragment')) {
        if (!['alt', 'opt', 'loop', 'par', 'break'].includes(f.operator) || !Array.isArray(f.operands) || !f.operands.length) throw Error('Invalid combined fragment.');
        for (const op of f.operands) if (!Number.isInteger(op.from_order) || !Number.isInteger(op.to_order) || op.from_order < 1 || op.to_order > view.edges.length || op.from_order > op.to_order) throw Error('Invalid fragment message range.');
      }
    } else if (view.notation === 'uml.state_machine') {
      if (view.elements.length > 12) throw Error('State views are limited to 12 nodes.');
      const parents = new Set([null, ...view.elements.filter(n => n.parent).map(n => n.parent)]);
      for (const parent of parents) if (view.elements.filter(n => (n.parent || null) === parent && n.kind === 'initial').length !== 1) throw Error('Each represented region needs exactly one initial pseudostate.');
      for (const n of view.elements) if (n.parent && nodes.get(n.parent).kind !== 'state') throw Error('Only a state can contain a state region.');
      for (const edge of view.edges) if (nodes.get(edge.from).kind === 'final') throw Error('A final state has no outgoing transitions.');
    }
    return nodes;
  }
  function render(view, options = {}) {
    if(view && view.notation === 'research.network') {
      if(!scope.ItineraryResearch)throw Error('The research renderer (research.js) is not loaded.');
      return scope.ItineraryResearch.render(view, options);
    }
    if(view && view.notation === 'bpmn.process') {
      if(!scope.ItineraryBPMN)throw Error('The BPMN renderer is not loaded.');
      const result=scope.ItineraryBPMN.render(view, options);
      const checked=measuredBoxes(result.boxes,view.elements);
      return {...result,boxes:checked.boxes,diagnostics:[...new Set([...result.diagnostics,...checked.diagnostics])]};
    }
    if(view && ['c4.deployment','uml.deployment'].includes(view.notation)) {
      if(!scope.ItineraryDeployment)throw Error('The deployment renderer (deployment.js) is not loaded.');
      return scope.ItineraryDeployment.render(view, options);
    }
    if(view && ['er.diagram','uml.class','uml.activity','lineage','code.dependencies'].includes(view.notation)) {
      if(!scope.ItineraryDiagrams)throw Error('The diagram renderer (diagrams.js) is not loaded.');
      return scope.ItineraryDiagrams.render(view, options);
    }
    view=sequenceSpec(view);
    const nodes = supported(view), facts = new Map((options.facts || []).map(f => [f.id, f]));
    const prefix = 'view-' + (++serial) + '-', selected = new Map((view.highlight || []).map(h => [h.ref, h]));
    const svg = el('svg', {xmlns: NS, role: 'group', 'aria-label': textOf(view.question), class: 'view-svg'});
    svg.append(el('title', {}, view.question));
    svg.append(el('desc', {}, 'Schematic ' + view.notation + '. Focus or select an item to inspect its evidence. Blue items marked inferred are interpretations.'));
    const defs = el('defs');
    for (const color of [INK, BLUE, AMBER]) for (const type of ['filled', 'open']) {
      const marker = el('marker', {id: prefix + type + color.slice(1), viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: 'auto-start-reverse', markerUnits: 'userSpaceOnUse'});
      marker.append(el('path', {d: type === 'filled' ? 'M 0 0 L 10 5 L 0 10 Z' : 'M 0 0 L 10 5 L 0 10', fill: type === 'filled' ? color : 'none', stroke: color, 'stroke-width': 1.4}));
      defs.append(marker);
    }
    svg.append(defs);
    // Highlight overlays live beneath every line so they never cover another edge.
    const haloLayer = el('g', {'pointer-events': 'none'}), edgesLayer = el('g'), nodeLayer = el('g'); svg.append(haloLayer, edgesLayer, nodeLayer);
    const boxes = [], diagnostics = [], labels = [], routes = [];
    let lifelines = [];
    // Inferred marking stays quiet: when everything is inferred one view-level note says so and nothing is marked
    // per item; otherwise inferred items are blue and nodes carry a small "inferred" tag. Amber highlights stay distinct.
    const everything = [...view.elements, ...view.edges];
    const allInferred = everything.length > 0 && everything.every(i => i.inferred);
    const marked = item => !!item.inferred && !allInferred;
    let inferredNote = '';
    if (allInferred) {
      const levels = [...new Set(everything.map(i => i.confidence))].join('/');
      const noun = view.notation === 'uml.state_machine' ? 'states and transitions' : view.notation === 'uml.sequence' ? 'participants and messages' : 'elements and relationships';
      inferredNote = 'All ' + noun + ' in this view are inferred from the cited code (confidence: ' + levels + '). They are interpretations, not recorded behaviour; the reasons are under Scope and open questions.';
    }
    const arrow = (type, color) => 'url(#' + prefix + type + color.slice(1) + ')';
    function itemGroup(item, parent) {
      const spoken = item.label || (item.kind === 'transition' ? stateText(item) || 'Completion transition' : item.id);
      const g = el('g', {'data-view-item': item.id, tabindex: 0, role: 'button', 'aria-label': spoken + (item.inferred ? ' (inferred)' : '') + '. Inspect evidence.', class: 'view-item'});
      const h = selected.get(item.id);
      const title = evidenceText(item, facts) + (h ? '\n\nHighlighted: ' + h.reason : '');
      g.append(el('title', {}, title));
      const show = () => options.onInspect && options.onInspect(item, title, h);
      g.addEventListener('mouseenter', show); g.addEventListener('focus', show); g.addEventListener('click', () => { show(); options.onSelect && options.onSelect(item); });
      g.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); show(); options.onSelect && options.onSelect(item); } });
      parent.append(g); return g;
    }
    const colorOf = item => selected.has(item.id) ? AMBER : marked(item) ? BLUE : INK;
    // Small "inferred" tag; edges rely on colour (their dash pattern belongs to the UML message/transition meaning).
    const tag = (g, x, y, anchor) => g.append(el('text', {x, y, 'text-anchor': anchor, fill: BLUE, 'font-size': 10, 'font-style': 'italic', 'font-family': 'Geist,sans-serif', 'pointer-events': 'none'}, 'inferred'));
    function path(g, d, item, sort = 'filled') {
      const color = colorOf(item);
      if (selected.has(item.id)) haloLayer.append(el('path', {d, fill: 'none', stroke: AMBER, 'stroke-width': 8, 'stroke-opacity': .13}));
      g.append(el('path', {d, fill: 'none', stroke: color, 'stroke-width': 1.4,
        'stroke-dasharray': ['reply', 'create'].includes(item.sort) ? '6 4' : undefined, 'marker-end': arrow(sort, color)}));
    }
    function stateText(edge) {
      if (typeof edge.label === 'string') return edge.label;
      return [edge.trigger || '', edge.guard ? '[' + edge.guard.replace(/^\[|\]$/g, '') + ']' : '', edge.effect ? '/ ' + edge.effect : ''].filter(Boolean).join(' ');
    }
    let width = 800, height = 500;
    if (view.notation === 'uml.sequence') {
      const life = view.elements.filter(n => n.kind === 'lifeline'), fragments = view.elements.filter(n => n.kind === 'fragment');
      const index = new Map(life.map((n, i) => [n.id, i]));
      // Message labels are centred above the arrow inside the span between the source and the NEXT lifeline, so a label can
      // never run across another lifeline. Each gap is widened to the longest label that must fit in it; very long labels wrap.
      const LABEL_SIZE = 12, WRAP = 44, SELF_LOOP = 80, MIN_GAP = 205, HALF_HEAD = 86;
      const info = new Map();
      for (const m of view.edges) {
        const caption = /^\s*\d+\s*:/.test(m.label || '') ? textOf(m.label) : m.order + ': ' + textOf(m.label);
        const lines = wrapped(caption, WRAP);
        info.set(m.order, {caption, lines, w: textWidth(lines, LABEL_SIZE)});
      }
      const gaps = life.slice(1).map(() => MIN_GAP);
      let extraRight = 0;
      for (const m of view.edges) {
        const i = index.get(m.from), j = index.get(m.to), w = info.get(m.order).w;
        if (i === j) { if (i < life.length - 1) gaps[i] = Math.max(gaps[i], SELF_LOOP + 10 + w + 24); else extraRight = Math.max(extraRight, SELF_LOOP + 10 + w + 12); continue; }
        const k = i < j ? i : i - 1;                      // gap adjacent to the source, in the direction of the target
        const reach = Math.abs(i - j) === 1 && m.sort === 'create' ? HALF_HEAD : 0;
        gaps[k] = Math.max(gaps[k], w + 26 + reach);
      }
      const x0 = 30 + MIN_GAP / 2 - 16, xs = new Map(); let acc = x0;
      life.forEach((n, i) => { xs.set(n.id, acc); acc += gaps[i] || 0; });
      width = Math.max(440, acc + HALF_HEAD + 30 + extraRight);
      const headHeight = Math.max(53, ...life.map(n => wrapped(n.label, 23).length * 17 + 23)) + (life.some(marked) ? 10 : 0);
      const yAt = new Map(); let cursor = headHeight + 85;
      for (const m of view.edges) {
        if(fragments.some(f => f.operands.some(o => o.from_order === m.order))) cursor += 35;
        cursor += 17 * (info.get(m.order).lines.length - 1);
        yAt.set(m.order, cursor); cursor += m.from === m.to ? 95 : 70;
      }
      height = cursor + 60;
      const born = new Map(), dead = new Map();
      for (const m of view.edges) { if (m.sort === 'create') born.set(m.to, yAt.get(m.order)); if (m.sort === 'delete') dead.set(m.to, yAt.get(m.order)); }
      for (const f of fragments) {
        const g = itemGroup(f, edgesLayer), start = Math.min(...f.operands.map(o => yAt.get(o.from_order))) - 59;
        const end = Math.max(...f.operands.map(o => yAt.get(o.to_order))) + 35;
        g.append(el('rect', {x: 18, y: start, width: width - 36, height: end - start, fill: 'none', stroke: colorOf(f), 'stroke-width': 1}));
        g.append(el('path', {d: `M18 ${start} H78 V${start+19} L68 ${start+29} H18`, fill: 'white', stroke: colorOf(f)}));
        label(g, f.operator, 28, start + 17, {anchor: 'start', size: 12, limit: 6});
        f.operands.forEach((op, i) => { const y = yAt.get(op.from_order) - 35;
          if (i) g.append(el('line', {x1: 18, x2: width - 18, y1: y - 14, y2: y - 14, stroke: INK, 'stroke-dasharray': '5 4'}));
          if (op.guard) label(g, '[' + op.guard.replace(/^\[|\]$/g, '') + ']', 91, y, {anchor: 'start', size: 12, limit: 75});
        });
      }
      for (const n of life) {
        const x = xs.get(n.id), head = born.has(n.id) ? born.get(n.id) - headHeight/2 : 36;
        const g = itemGroup(n, nodeLayer);
        g.append(el('rect', {x: x - HALF_HEAD, y: head, width: 2 * HALF_HEAD, height: headHeight, fill: 'white', stroke: colorOf(n), rx: 0}));
        label(g, n.label, x, head + 20, {limit: 23, size: 12});
        if (marked(n)) tag(g, x, head + headHeight - 6, 'middle');
        g.append(el('line', {x1: x, x2: x, y1: head + headHeight, y2: dead.get(n.id) || height - 25, stroke: colorOf(n), 'stroke-dasharray': '5 5'}));
        boxes.push({id: n.id, x: x - HALF_HEAD, y: head, width: 2 * HALF_HEAD, height: headHeight});
      }
      for (const m of view.edges.filter(m => m.sort === 'synch')) {
        const x = xs.get(m.to), y = yAt.get(m.order);
        const reply = view.edges.find(r => r.order > m.order && r.sort === 'reply' && r.from === m.to && r.to === m.from);
        const nextSenderEvent = view.edges.find(r => r.order > m.order && r.from === m.from);
        const end = Math.min(reply ? yAt.get(reply.order) : nextSenderEvent ? yAt.get(nextSenderEvent.order)-16 : height - 28, dead.get(m.to) || height - 28);
        nodeLayer.append(el('rect', {x: x - 5, y, width: 10, height: Math.max(20, end - y), fill: 'white', stroke: colorOf(m), 'stroke-width': 1}));
      }
      for (const m of view.edges) {
        const g = itemGroup(m, nodeLayer), y = yAt.get(m.order), x1 = xs.get(m.from), x2 = xs.get(m.to), cap = info.get(m.order);
        const endX = m.sort === 'create' ? x2 + (x1 < x2 ? -HALF_HEAD : HALF_HEAD) : x2 + (m.sort === 'synch' ? (x1 < x2 ? -5 : 5) : 0);
        const self = m.from === m.to;
        const d = self ? `M${x1+5} ${y} H${x1+SELF_LOOP} V${y+39} H${x1+5}` : `M${x1} ${y} H${endX}`;
        path(g, d, m, m.sort === 'synch' ? 'filled' : 'open');
        // Label span: from the source to the nearer of the arrow tip and the next lifeline (never past it).
        const i = index.get(m.from), j = index.get(m.to), next = Math.abs(i - j) > 1 ? xs.get(life[i + (j > i ? 1 : -1)].id) : endX;
        const lo = Math.min(x1, next) + 6, hi = Math.max(x1, next) - 6;
        const cx = self ? x1 + SELF_LOOP + 10 + cap.w / 2 : (lo + hi) / 2;
        const baseline = y - 11, first = baseline - (cap.lines.length - 1) * 17;
        label(g, cap.caption, self ? x1 + SELF_LOOP + 10 : cx, baseline, {bottom: true, anchor: self ? 'start' : 'middle', color: colorOf(m), limit: WRAP, size: LABEL_SIZE, halo: true});
        labels.push({id: m.id, x: cx - cap.w / 2, y: first - 11, width: cap.w, height: baseline + 4 - (first - 11)});
        if (m.sort === 'delete') g.append(el('path', {d: `M${x2-9} ${y-9} L${x2+9} ${y+9} M${x2+9} ${y-9} L${x2-9} ${y+9}`, stroke: INK, 'stroke-width': 2}));
      }
      // Geometry check: no message label may touch any lifeline (activation bar width 10 included).
      const lifelineX = life.map(n => ({id: n.id, x: xs.get(n.id)}));
      for (const l of labels) for (const ll of lifelineX)
        if (l.x < ll.x + 5 && ll.x - 5 < l.x + l.width) diagnostics.push('Label of ' + l.id + ' crosses lifeline ' + ll.id);
      lifelines = lifelineX;
    } else {
      const isState = view.notation === 'uml.state_machine';
      const positions = new Map();
      const PSEUDO = ['initial', 'final', 'choice', 'junction'];
      function pack(parent, ox, oy) {
        const children = view.elements.filter(n => (n.parent || null) === parent);
        const cols = Math.min(3, Math.max(1, children.length));
        let x = ox, y = oy, rowHeight = 0, usedWidth = 0, count = 0, row = [];
        // Nodes of different heights are centred on the row, so pseudostates and neighbours meet on straight lines.
        const settle = () => { for (const r of row) { const dy = (rowHeight - r.h) / 2; if (dy) { positions.get(r.id).y += dy; offset(r.id, 0, dy); } } row = []; };
        for (const n of children) {
          const descendants = view.elements.some(c => c.parent === n.id);
          let w = isState ? (PSEUDO.includes(n.kind) ? 46 : 226) : 246;
          let h = isState ? (PSEUDO.includes(n.kind) ? 46 : 91 + 17 * [n.entry,n.do,n.exit].filter(Boolean).length) : 126;
          if (descendants) { const nested = pack(n.id, 0, 0); w = Math.max(w, nested.width + 48); h = nested.height + 72; }
          if(!descendants && n.kind==='state')h = Math.max(h, wrapped(n.label,29).length*17+65+17*['entry','do','exit'].filter(k=>n[k]).length);
          if (count && count % cols === 0) { settle(); x = ox; y += rowHeight + 112; rowHeight = 0; }
          positions.set(n.id, {x, y, width: w, height: h}); row.push({id: n.id, h});
          if (descendants) offset(n.id, x + 24, y + 53);
          x += w + 138; usedWidth = Math.max(usedWidth, x - ox - 138); rowHeight = Math.max(rowHeight, h); count++;
        }
        settle();
        return {width: usedWidth, height: count ? y - oy + rowHeight : 0};
      }
      function offset(parent, dx, dy) { for (const n of view.elements.filter(n => n.parent === parent)) { const b = positions.get(n.id); b.x += dx; b.y += dy; offset(n.id, dx, dy); } }
      const packed = pack(null, 90, 90); width = Math.max(440, packed.width + 180); height = Math.max(300, packed.height + 180);
      for (const n of view.elements) {
        const b = positions.get(n.id), g = itemGroup(n, nodeLayer), c = colorOf(n), cx = b.x+b.width/2, cy = b.y+b.height/2;
        const hasChildren = view.elements.some(v => v.parent === n.id);
        if (n.kind === 'initial' || n.kind === 'junction') g.append(el('circle', {cx, cy, r: n.kind === 'initial' ? 9 : 6, fill: INK}));
        else if (n.kind === 'final') { g.append(el('circle',{cx,cy,r:13,fill:'white',stroke:INK,'stroke-width':1.6}),el('circle',{cx,cy,r:9,fill:INK})); }
        else if (n.kind === 'choice') g.append(el('path', {d:`M${cx} ${b.y+4} L${b.x+b.width-4} ${cy} L${cx} ${b.y+b.height-4} L${b.x+4} ${cy} Z`,fill:'white',stroke:c}));
        else {
          g.append(el('rect', {x:b.x,y:b.y,width:b.width,height:b.height,rx:isState?13:0,fill:hasChildren?'none':'white',stroke:c,'stroke-width':1.4, 'stroke-dasharray':!isState&&n.external?'6 4':undefined}));
          label(g,n.label,cx,b.y+25,{limit:isState?29:31,size:13,color:c});
          if (isState) { const actions = ['entry','do','exit'].filter(k=>n[k]); if(actions.length){g.append(el('line',{x1:b.x,x2:b.x+b.width,y1:b.y+45,y2:b.y+45,stroke:c})); actions.forEach((key,i)=>label(g,key+' / '+n[key],b.x+12,b.y+65+i*17,{anchor:'start',limit:31,size:11}));} }
          else { label(g,'['+n.kind.replace('_',' ')+(n.technology?' · '+n.technology:'')+']',cx,b.y+65,{size:11,limit:35}); if(n.description)label(g,n.description,cx,b.y+91,{size:11,limit:34}); }
          if (marked(n)) tag(g, b.x + b.width - 10, b.y + b.height - 8, 'end');
        }
        if(selected.has(n.id))haloLayer.append(el('rect',{x:b.x-8,y:b.y-8,width:b.width+16,height:b.height+16,rx:isState?16:0,fill:'none',stroke:AMBER,'stroke-width':3,'stroke-opacity':.45}));
        boxes.push({id:n.id,parent:n.parent,...b});
      }

      // ---- Edge routing: distinct ports per node side, then least-conflicting orthogonal route per edge. ----
      const MIN_SEP = 10, anchorBox = id => { const v = positions.get(id), kind = nodes.get(id).kind, r = kind === 'initial' ? 9 : kind === 'final' ? 13 : kind === 'junction' ? 6 : kind === 'choice' ? 19 : 0; return r ? {x: v.x + v.width / 2 - r, y: v.y + v.height / 2 - r, width: r * 2, height: r * 2, r, kind} : v; };
      const ancestorsOf = id => { const out = new Set(); let p = nodes.get(id); while (p && p.parent) { out.add(p.parent); p = nodes.get(p.parent); } return out; };
      const plans = view.edges.map((edge, i) => {
        const a = anchorBox(edge.from), b = anchorBox(edge.to), ay = a.y + a.height / 2, by = b.y + b.height / 2;
        if (edge.from === edge.to) return {edge, i, kind: 'self', a};
        if (Math.abs(ay - by) < 60) { const fwd = a.x < b.x; return {edge, i, kind: 'h', a, b, fwd, from: fwd ? 'r' : 'l', to: fwd ? 'l' : 'r'}; }
        const down = by > ay; return {edge, i, kind: 'v', a, b, down, from: down ? 'b' : 't', to: down ? 't' : 'b'};
      });
      // Ports: edges that share a side of a node are spread along it, ordered by where the other end lies (limits crossings).
      const sideUse = new Map();
      for (const p of plans) if (p.kind !== 'self') for (const [id, side, other, role] of [[p.edge.from, p.from, p.b, 'S'], [p.edge.to, p.to, p.a, 'E']]) {
        const key = id + '|' + side; if (!sideUse.has(key)) sideUse.set(key, []);
        sideUse.get(key).push({p, role, other: side === 't' || side === 'b' ? other.x + other.width / 2 : other.y + other.height / 2});
      }
      for (const [key, list] of sideUse) {
        const id = key.slice(0, key.lastIndexOf('|')), side = key.slice(key.lastIndexOf('|') + 1), box = anchorBox(id);
        list.sort((m, n) => m.other - n.other || m.p.i - n.p.i);
        list.forEach((use, k) => {
          const horizontalSide = side === 't' || side === 'b', n = list.length, extent = horizontalSide ? box.width : box.height;
          const along = box.r ? (k - (n - 1) / 2) * 8 : extent * (k + 1) / (n + 1) - extent / 2;
          const cxm = box.x + box.width / 2, cym = box.y + box.height / 2;
          let pt;
          if (box.r) { const d = box.kind === 'choice' ? box.r - Math.abs(along) : Math.sqrt(Math.max(0, box.r * box.r - along * along));
            pt = side === 't' ? [cxm + along, cym - d] : side === 'b' ? [cxm + along, cym + d] : side === 'l' ? [cxm - d, cym + along] : [cxm + d, cym + along]; }
          else pt = side === 't' ? [cxm + along, box.y] : side === 'b' ? [cxm + along, box.y + box.height] : side === 'l' ? [box.x, cym + along] : [box.x + box.width, cym + along];
          use.p[use.role] = pt;
        });
      }
      const segsOf = pts => pts.slice(1).map((q, k) => [pts[k], q]).filter(([p, q]) => p[0] !== q[0] || p[1] !== q[1]);
      const hitsRect = (seg, r, pad = 3) => { const [p, q] = seg, x1 = Math.min(p[0], q[0]), x2 = Math.max(p[0], q[0]), y1 = Math.min(p[1], q[1]), y2 = Math.max(p[1], q[1]);
        return x2 > r.x - pad && x1 < r.x + r.width + pad && y2 > r.y - pad && y1 < r.y + r.height + pad; };
      const overlap1 = (a1, a2, b1, b2) => Math.max(0, Math.min(Math.max(a1, a2), Math.max(b1, b2)) - Math.max(Math.min(a1, a2), Math.min(b1, b2)));
      function conflicts(pts, others, sep) {
        let shared = 0, crossings = 0;
        for (const s of segsOf(pts)) for (const o of others) for (const t of segsOf(o)) {
          const sh = s[0][1] === s[1][1], th = t[0][1] === t[1][1];
          if (sh && th) { if (Math.abs(s[0][1] - t[0][1]) < sep) shared += overlap1(s[0][0], s[1][0], t[0][0], t[1][0]); }
          else if (!sh && !th) { if (Math.abs(s[0][0] - t[0][0]) < sep) shared += overlap1(s[0][1], s[1][1], t[0][1], t[1][1]); }
          else { const [h, v] = sh ? [s, t] : [t, s]; if (v[0][0] > Math.min(h[0][0], h[1][0]) && v[0][0] < Math.max(h[0][0], h[1][0]) && h[0][1] > Math.min(v[0][1], v[1][1]) && h[0][1] < Math.max(v[0][1], v[1][1])) crossings++; }
        }
        return {shared, crossings};
      }
      function chooseRoute(p, placed) {
        const {edge, S, E} = p;
        const blockers = view.elements.filter(n => n.id !== edge.from && n.id !== edge.to && !ancestorsOf(edge.from).has(n.id) && !ancestorsOf(edge.to).has(n.id)).map(n => positions.get(n.id));
        const candidates = [];
        if (p.kind === 'v') {
          const dir = p.down ? 1 : -1;
          if (S[0] === E[0]) candidates.push({pts: [S, E], pen: 0});
          for (let k = 0; k < 9; k++) {
            const near = S[1] + dir * (24 + 12 * k), far = E[1] - dir * (24 + 12 * k);
            for (const [laneY, pen] of [[near, k * 2], [far, k * 2 + 4]]) if ((laneY - S[1]) * dir > 8 && (E[1] - laneY) * dir > 8) candidates.push({pts: [S, [S[0], laneY], [E[0], laneY], E], pen});
          }
        } else {
          const sgn = p.fwd ? 1 : -1;
          if (S[1] === E[1]) candidates.push({pts: [S, E], pen: 0});
          for (const off of [0, 14, -14, 28, -28, 42, -42]) { const mx = (S[0] + E[0]) / 2 + off; if ((mx - S[0]) * sgn > 8 && (E[0] - mx) * sgn > 8 && S[1] !== E[1]) candidates.push({pts: [S, [mx, S[1]], [mx, E[1]], E], pen: Math.abs(off) / 7 + 1}); }
          // Detour over/under the row when a node sits between the two ends.
          for (const up of [true, false]) for (let k = 0; k < 5; k++) {
            const sx = p.a.x + p.a.width / 2 + (k % 2 ? 14 : 0), ex = p.b.x + p.b.width / 2 - (k % 2 ? 14 : 0);
            const top = Math.min(p.a.y, p.b.y), bottom = Math.max(p.a.y + p.a.height, p.b.y + p.b.height), laneY = up ? top - 26 - 12 * k : bottom + 26 + 12 * k;
            candidates.push({pts: [[sx, up ? p.a.y : p.a.y + p.a.height], [sx, laneY], [ex, laneY], [ex, up ? p.b.y : p.b.y + p.b.height]], pen: 60 + k * 2});
          }
        }
        let best = null;
        for (const c of candidates) {
          const segs = segsOf(c.pts), hit = segs.some(s => blockers.some(r => hitsRect(s, r)));
          const bad = conflicts(c.pts, placed, MIN_SEP), len = segs.reduce((t, [u, w]) => t + Math.abs(u[0] - w[0]) + Math.abs(u[1] - w[1]), 0);
          const cost = (hit ? 1e6 : 0) + bad.shared * 100 + bad.crossings * 25 + c.pen + len * 0.01;
          if (!best || cost < best.cost) best = {pts: c.pts, cost};
        }
        return best.pts;
      }
      const selfCount = new Map();
      for (const p of plans) if (p.kind === 'self') {
        const n = selfCount.get(p.edge.from) || 0; selfCount.set(p.edge.from, n + 1);
        const x = p.a.x + p.a.width, ay = p.a.y + p.a.height / 2, lane = x + 50 + n * 14;
        p.pts = [[x, ay - 16], [lane, ay - 16], [lane, ay + 26], [x, ay + 26]];
      }
      // Greedy placement, then a few refinement passes that re-route each edge against all the others
      // (resolves order-dependent crossings, e.g. nested lanes below one source row).
      const others = p => plans.filter(q => q !== p && q.pts).map(q => q.pts);
      for (const p of plans) if (p.kind !== 'self') p.pts = chooseRoute(p, others(p));
      for (let pass = 0; pass < 4; pass++) {
        let changed = false;
        for (const p of plans) if (p.kind !== 'self') { const next = chooseRoute(p, others(p)); if (JSON.stringify(next) !== JSON.stringify(p.pts)) { p.pts = next; changed = true; } }
        if (!changed) break;
      }
      for (const p of plans) routes.push({id: p.edge.id, points: p.pts});
      const placed = plans.map(p => p.pts);
      const nodeRects = view.elements.map(n => ({id: n.id, ...positions.get(n.id)}));
      plans.forEach(p => {
        const edge = p.edge, g = itemGroup(edge, edgesLayer), d = 'M' + p.pts.map(q => q[0] + ' ' + q[1]).join(' L');
        path(g, d, edge, isState ? 'open' : 'filled');
        const text = isState ? stateText(edge) : edge.description || edge.label || '';
        if (!text) return;
        // Label: try the long runs first (above or below horizontals, beside verticals); pick the clearest spot.
        const span = p.kind === 'h' ? Math.abs(p.E[0] - p.S[0]) : 0;
        const limit = p.kind === 'h' ? Math.max(14, Math.floor(span / 6) - 2) : 32, size = 11, lines = wrapped(text, limit), w = textWidth(lines, size), h = (lines.length - 1) * 17 + 18;
        const own = [...ancestorsOf(edge.from), ...ancestorsOf(edge.to)], blockers = nodeRects.filter(r => !own.includes(r.id));
        const options = [];
        const segs = segsOf(p.pts).map(s => ({s, len: Math.abs(s[0][0] - s[1][0]) + Math.abs(s[0][1] - s[1][1]), horiz: s[0][1] === s[1][1]})).sort((m, n) => n.len - m.len);
        segs.forEach(({s, len, horiz}, rank) => {
          if (len < 24) return;
          const mx = (s[0][0] + s[1][0]) / 2, my = (s[0][1] + s[1][1]) / 2;
          if (horiz) for (const t of [0, -0.22, 0.22]) {
            const cx = mx + t * len, y = s[0][1], up = y - 8 - (lines.length - 1) * 17;
            options.push({anchor: 'middle', x: cx, first: up, box: [cx - w / 2, up - 13, w, h], pen: rank * 2 + Math.abs(t) * 6});
            options.push({anchor: 'middle', x: cx, first: y + 17, box: [cx - w / 2, y + 4, w, h], pen: rank * 2 + 4 + Math.abs(t) * 6});
          } else for (const side of [1, -1]) {
            const x = s[0][0] + side * 8, ty = my - h / 2 + 13;
            options.push({anchor: side > 0 ? 'start' : 'end', x, first: ty, box: [side > 0 ? x : x - w, ty - 13, w, h], pen: rank * 2 + 3 + (side < 0 ? 2 : 0)});
          }
        });
        let best = null;
        for (const o of options) {
          const [x, y, bw, bh] = o.box, rect = {x, y, width: bw, height: bh};
          let cost = o.pen;
          for (const r of blockers) if (rect.x < r.x + r.width + 3 && r.x - 3 < rect.x + bw && rect.y < r.y + r.height + 3 && r.y - 3 < rect.y + bh) cost += 1000;
          for (const l of labels) if (rect.x < l.x + l.width && l.x < rect.x + bw && rect.y < l.y + l.height && l.y < rect.y + bh) cost += 1000;
          for (const pts of placed) for (const sg of segsOf(pts)) if (hitsRect(sg, rect, 1)) cost += 400;
          if (!best || cost < best.cost) best = {...o, cost};
        }
        if (!best) return;
        label(g, text, best.x, best.first, {size, limit, color: colorOf(edge), anchor: best.anchor, halo: true});
        const [x, y, bw, bh] = best.box; labels.push({id: edge.id, x, y, width: bw, height: bh});
        if (best.cost >= 400) diagnostics.push('Label of ' + edge.id + ' overlaps another element');
      });
      for (const l of labels) width = Math.max(width, Math.ceil(l.x + l.width + 30));
      // Geometry check: no two edge paths may share a corridor (parallel runs closer than 6 px).
      for (let i = 0; i < routes.length; i++) for (let j = i + 1; j < routes.length; j++)
        if (conflicts(routes[i].points, [routes[j].points], 6).shared > 2) diagnostics.push('Edges share a corridor: ' + routes[i].id + ', ' + routes[j].id);
      for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){
        const a=boxes[i],b=boxes[j]; let p=nodes.get(b.id), related=false;
        while(p&&p.parent){if(p.parent===a.id)related=true;p=nodes.get(p.parent);}p=nodes.get(a.id);while(p&&p.parent){if(p.parent===b.id)related=true;p=nodes.get(p.parent);}
        if(!related&&a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height)diagnostics.push('Overlapping nodes: '+a.id+', '+b.id);
      }
    }
    svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svg.setAttribute('width',width);svg.setAttribute('height',height);
    // Once the SVG is attached, re-check the estimated label boxes against real glyph extents (getBBox).
    const verify = () => {
      const found = [], measured = [];
      for (const l of labels) {
        const group = [...svg.querySelectorAll('[data-view-item]')].find(g => g.getAttribute('data-view-item') === l.id), text = group && group.querySelector('text:not([font-style])');
        if (!text || !text.getBBox) continue;
        const b = text.getBBox(); measured.push({id: l.id, x: b.x, y: b.y, width: b.width, height: b.height});
      }
      for (const m of measured) {
        for (const ll of lifelines) if (m.x < ll.x + 5 && ll.x - 5 < m.x + m.width) found.push('Label of ' + m.id + ' crosses lifeline ' + ll.id + ' (measured)');
        for (const n of view.notation === 'uml.sequence' ? [] : boxes) { const own = new Set([...ancestorsOfId(n.id)]); if (own.has(m.id)) continue;
          const edge = view.edges.find(e => e.id === m.id); if (edge && (edge.from === n.id || edge.to === n.id || ancestorsOfId(edge.from).has(n.id) || ancestorsOfId(edge.to).has(n.id))) continue;
          if (m.x < n.x + n.width && n.x < m.x + m.width && m.y < n.y + n.height && n.y < m.y + m.height) found.push('Label of ' + m.id + ' overlaps node ' + n.id + ' (measured)'); }
        for (const o of measured) if (o.id < m.id && m.x < o.x + o.width && o.x < m.x + m.width && m.y < o.y + o.height && o.y < m.y + m.height) found.push('Labels of ' + o.id + ' and ' + m.id + ' overlap (measured)');
      }
      return found;
    };
    function ancestorsOfId(id) { const out = new Set(); let p = nodes.get(id); while (p && p.parent) { out.add(p.parent); p = nodes.get(p.parent); } return out; }
    return {svg,diagnostics,boxes,width,height,labels,lifelines,routes,inferredNote,verify};
  }
  scope.ItineraryViews = {render, supported};
})(typeof window !== 'undefined' ? window : globalThis);
