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
    const node = el('text', {x, y, 'text-anchor': options.anchor || 'middle', fill: options.color || INK,
      'font-size': options.size || 13, 'font-family': options.mono ? 'Geist Mono,monospace' : 'Geist,sans-serif'});
    lines.forEach((line, i) => node.append(el('tspan', {x, dy: i ? 17 : 0}, line)));
    parent.append(node);
    return {node, lines: lines.length, height: lines.length * 17};
  }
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
    if (!kinds[view.notation]) throw Error('This standalone renderer supports sequence, state machine and C4 views.');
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
    if(view && view.notation === 'bpmn.process') {
      if(!scope.ItineraryBPMN)throw Error('The BPMN renderer is not loaded.');
      const result=scope.ItineraryBPMN.render(view, options);
      const checked=measuredBoxes(result.boxes,view.elements);
      return {...result,boxes:checked.boxes,diagnostics:[...new Set([...result.diagnostics,...checked.diagnostics])]};
    }
    view=sequenceSpec(view);
    const nodes = supported(view), facts = new Map((options.facts || []).map(f => [f.id, f]));
    const prefix = 'view-' + (++serial) + '-', selected = new Map((view.highlight || []).map(h => [h.ref, h]));
    const svg = el('svg', {xmlns: NS, role: 'group', 'aria-label': textOf(view.question), class: 'view-svg'});
    svg.append(el('title', {}, view.question));
    svg.append(el('desc', {}, 'Schematic ' + view.notation + '. Focus or select an item to inspect its evidence. Dashed blue overlays identify interpretations.'));
    const defs = el('defs');
    for (const color of [INK, BLUE, AMBER]) for (const type of ['filled', 'open']) {
      const marker = el('marker', {id: prefix + type + color.slice(1), viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: 'auto-start-reverse', markerUnits: 'userSpaceOnUse'});
      marker.append(el('path', {d: type === 'filled' ? 'M 0 0 L 10 5 L 0 10 Z' : 'M 0 0 L 10 5 L 0 10', fill: type === 'filled' ? color : 'none', stroke: color, 'stroke-width': 1.4}));
      defs.append(marker);
    }
    svg.append(defs);
    const edgesLayer = el('g'), nodeLayer = el('g'); svg.append(edgesLayer, nodeLayer);
    const boxes = [], diagnostics = [];
    const arrow = (type, color) => 'url(#' + prefix + type + color.slice(1) + ')';
    function itemGroup(item, parent) {
      const spoken = item.label || (item.kind === 'transition' ? stateText(item) || 'Completion transition' : item.id);
      const g = el('g', {'data-view-item': item.id, tabindex: 0, role: 'button', 'aria-label': spoken + '. Inspect evidence.', class: 'view-item'});
      const h = selected.get(item.id);
      const title = evidenceText(item, facts) + (h ? '\n\nHighlighted: ' + h.reason : '');
      g.append(el('title', {}, title));
      const show = () => options.onInspect && options.onInspect(item, title, h);
      g.addEventListener('mouseenter', show); g.addEventListener('focus', show); g.addEventListener('click', () => { show(); options.onSelect && options.onSelect(item); });
      g.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); show(); options.onSelect && options.onSelect(item); } });
      parent.append(g); return g;
    }
    const colorOf = item => selected.has(item.id) ? AMBER : item.inferred ? BLUE : INK;
    function path(g, d, item, sort = 'filled') {
      const color = colorOf(item);
      // Inference colour + a separate dotted halo preserve the message sort's UML line meaning.
      if (item.inferred) g.append(el('path', {d, fill: 'none', stroke: BLUE, 'stroke-width': 6, 'stroke-opacity': .16, 'stroke-dasharray': '2 5'}));
      if (selected.has(item.id)) g.append(el('path', {d, fill: 'none', stroke: AMBER, 'stroke-width': 8, 'stroke-opacity': .13}));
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
      const gap = Math.max(205, ...view.edges.map(m => Math.min(440, textOf(m.label).length * 6.2 + 38)));
      width = Math.max(440, life.length * gap + 60);
      const xs = new Map(life.map((n, i) => [n.id, 30 + gap / 2 + i * gap]));
      const headHeight = Math.max(53, ...life.map(n => wrapped(n.label, 23).length * 17 + 23));
      const yAt = new Map(); let cursor = headHeight + 85;
      for (const m of view.edges) {
        if(fragments.some(f => f.operands.some(o => o.from_order === m.order))) cursor += 35;
        yAt.set(m.order, cursor); cursor += m.from === m.to ? 95 : 70;
      }
      if(view.edges.some(m => m.from === m.to && m.from === life[life.length-1]?.id))width += 220;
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
        g.append(el('rect', {x: x - 86, y: head, width: 172, height: headHeight, fill: 'white', stroke: colorOf(n), rx: 0}));
        label(g, n.label, x, head + 20, {limit: 23, size: 12});
        g.append(el('line', {x1: x, x2: x, y1: head + headHeight, y2: dead.get(n.id) || height - 25, stroke: colorOf(n), 'stroke-dasharray': '5 5'}));
        boxes.push({id: n.id, x: x - 86, y: head, width: 172, height: headHeight});
      }
      for (const m of view.edges.filter(m => m.sort === 'synch')) {
        const x = xs.get(m.to), y = yAt.get(m.order);
        const reply = view.edges.find(r => r.order > m.order && r.sort === 'reply' && r.from === m.to && r.to === m.from);
        const nextSenderEvent = view.edges.find(r => r.order > m.order && r.from === m.from);
        const end = Math.min(reply ? yAt.get(reply.order) : nextSenderEvent ? yAt.get(nextSenderEvent.order)-16 : height - 28, dead.get(m.to) || height - 28);
        nodeLayer.append(el('rect', {x: x - 5, y, width: 10, height: Math.max(20, end - y), fill: 'white', stroke: colorOf(m), 'stroke-width': 1}));
      }
      for (const m of view.edges) {
        const g = itemGroup(m, nodeLayer), y = yAt.get(m.order), x1 = xs.get(m.from), x2 = xs.get(m.to);
        const endX = m.sort === 'create' ? x2 + (x1 < x2 ? -86 : 86) : x2 + (m.sort === 'synch' ? (x1 < x2 ? -5 : 5) : 0);
        const d = m.from === m.to ? `M${x1+5} ${y} H${x1+75} V${y+39} H${x1+5}` : `M${x1} ${y} H${endX}`;
        path(g, d, m, m.sort === 'synch' ? 'filled' : 'open');
        const caption = /^\s*\d+\s*:/.test(m.label || '') ? m.label : m.order + ': ' + textOf(m.label);
        label(g, caption, m.from === m.to ? x1+85 : (x1+endX)/2, y-11,
          {bottom:true,anchor: m.from === m.to ? 'start' : 'middle', color: colorOf(m), limit: Math.floor((gap-35)/6.5), size: 12});
        if (m.sort === 'delete') g.append(el('path', {d: `M${x2-9} ${y-9} L${x2+9} ${y+9} M${x2+9} ${y-9} L${x2-9} ${y+9}`, stroke: INK, 'stroke-width': 2}));
      }
    } else {
      const isState = view.notation === 'uml.state_machine';
      const positions = new Map();
      function pack(parent, ox, oy) {
        const children = view.elements.filter(n => (n.parent || null) === parent);
        const cols = Math.min(3, Math.max(1, children.length));
        let x = ox, y = oy, rowHeight = 0, usedWidth = 0, count = 0;
        for (const n of children) {
          const descendants = view.elements.some(c => c.parent === n.id);
          let w = isState ? (['initial','final','choice','junction'].includes(n.kind) ? 46 : 226) : 246;
          let h = isState ? (['initial','final','choice','junction'].includes(n.kind) ? 46 : 91 + 17 * [n.entry,n.do,n.exit].filter(Boolean).length) : 126;
          if (descendants) { const nested = pack(n.id, 0, 0); w = Math.max(w, nested.width + 48); h = nested.height + 72; }
          if(!descendants && n.kind==='state')h = Math.max(h, wrapped(n.label,29).length*17+65+17*['entry','do','exit'].filter(k=>n[k]).length);
          if (count && count % cols === 0) { x = ox; y += rowHeight + 112; rowHeight = 0; }
          positions.set(n.id, {x, y, width: w, height: h});
          if (descendants) offset(n.id, x + 24, y + 53);
          x += w + 138; usedWidth = Math.max(usedWidth, x - ox - 138); rowHeight = Math.max(rowHeight, h); count++;
        }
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
        }
        if(n.inferred) g.append(el('rect',{x:b.x-5,y:b.y-5,width:b.width+10,height:b.height+10,rx:isState?15:0,fill:'none',stroke:BLUE,'stroke-opacity':.5,'stroke-dasharray':'2 5'}));
        if(selected.has(n.id))g.append(el('rect',{x:b.x-8,y:b.y-8,width:b.width+16,height:b.height+16,rx:isState?16:0,fill:'none',stroke:AMBER,'stroke-width':3,'stroke-opacity':.45}));
        boxes.push({id:n.id,parent:n.parent,...b});
      }
      view.edges.forEach((edge, i) => {
        const anchorBox = id => { const v=positions.get(id), kind=nodes.get(id).kind, r=kind==='initial'?9:kind==='final'?13:kind==='junction'?6:kind==='choice'?19:0; return r?{x:v.x+v.width/2-r,y:v.y+v.height/2-r,width:r*2,height:r*2}:v; };
        const a=anchorBox(edge.from),b=anchorBox(edge.to),g=itemGroup(edge,edgesLayer);
        const ay=a.y+a.height/2,by=b.y+b.height/2;
        let d,lx,ly, captionLimit=32;
        if(edge.from===edge.to){const x=a.x+a.width;const lane=x+50+i*7;d=`M${x} ${ay-16} H${lane} V${ay+26} H${x}`;lx=lane+7;ly=ay-28;}
        else if(Math.abs(ay-by)<60){const forward=a.x<b.x;const start=forward?a.x+a.width:a.x,end=forward?b.x:b.x+b.width;d=`M${start} ${ay} H${end}`;lx=(start+end)/2;ly=Math.min(ay,by)-14;captionLimit=Math.max(10,Math.floor(Math.abs(end-start)/6)-2);}
        else {const down=by>ay;const ax=a.x+a.width/2,bx=b.x+b.width/2;const sy=down?a.y+a.height:a.y,ey=down?b.y:b.y+b.height;const lane=down?sy+40+(i%4)*14:sy-40-(i%4)*14;d=`M${ax} ${sy} V${lane} H${bx} V${ey}`;lx=(ax+bx)/2;ly=lane-10;}
        path(g,d,edge,isState?'open':'filled');label(g,isState?stateText(edge):edge.description||edge.label,lx,ly,{bottom:true,size:11,limit:captionLimit,color:colorOf(edge),anchor:edge.from===edge.to?'start':'middle'});
      });
      for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){
        const a=boxes[i],b=boxes[j]; let p=nodes.get(b.id), related=false;
        while(p&&p.parent){if(p.parent===a.id)related=true;p=nodes.get(p.parent);}p=nodes.get(a.id);while(p&&p.parent){if(p.parent===b.id)related=true;p=nodes.get(p.parent);}
        if(!related&&a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height)diagnostics.push('Overlapping nodes: '+a.id+', '+b.id);
      }
    }
    svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svg.setAttribute('width',width);svg.setAttribute('height',height);
    return {svg,diagnostics,boxes,width,height};
  }
  scope.ItineraryViews = {render, supported};
})(typeof window !== 'undefined' ? window : globalThis);