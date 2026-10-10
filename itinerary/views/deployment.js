/* C4 and UML deployment diagrams. Deterministic nested layout; no source or spec evaluation. */
(function (scope) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const INK = '#22252a', BLUE = '#315ea8', AMBER = '#ad650b', MUTED = '#696b70';
  const textOf = v => typeof v === 'string' ? v : '';
  function el(tag, attrs = {}, text) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) n.setAttribute(k, String(v));
    if (text !== undefined) n.textContent = String(text);
    return n;
  }
  function wrap(value, limit = 26) {
    const out = [];
    for (const paragraph of textOf(value).split('\n')) {
      let line = '';
      for (const word0 of paragraph.split(/\s+/)) {
        let word = word0;
        while (word.length > limit) { if (line) { out.push(line); line = ''; } out.push(word.slice(0, limit)); word = word.slice(limit); }
        if (line && line.length + word.length + 1 > limit) { out.push(line); line = ''; }
        line += (line ? ' ' : '') + word;
      }
      out.push(line);
    }
    return out;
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
  function validate(view) {
    if (!view || !['c4.deployment', 'uml.deployment'].includes(view.notation)) throw Error('The deployment renderer supports c4.deployment and uml.deployment.');
    if (!Array.isArray(view.elements) || !Array.isArray(view.edges)) throw Error('A view needs elements and edges.');
    if (view.elements.length > 12 || view.edges.length > 40) throw Error('The view exceeds the standalone renderer limits.');
    const all = new Map();
    for (const item of [...view.elements, ...view.edges]) {
      if (!item || typeof item.id !== 'string' || !item.id || all.has(item.id)) throw Error('Items need unique string IDs.');
      if (!Array.isArray(item.evidence) || !item.evidence.length) throw Error('Diagram items need evidence.');
      if (item.inferred && (!textOf(item.reason).trim() || !['low', 'med', 'high'].includes(item.confidence))) throw Error('Interpretations need a reason and confidence.');
      all.set(item.id, item);
    }
    const nodes = new Map(view.elements.map(n => [n.id, n]));
    for (const n of view.elements) {
      if (!['deployment_node', 'container_instance', 'artifact'].includes(n.kind)) throw Error('Invalid deployment element kind: ' + n.kind);
      if (n.kind === 'deployment_node' && (!textOf(n.technology).trim() || !textOf(n.environment).trim())) throw Error('Deployment nodes need technology and environment.');
      if (n.parent !== undefined && n.parent !== null) {
        const p = nodes.get(n.parent);
        if (!p || p.kind !== 'deployment_node') throw Error('Deployment children must belong to a deployment_node.');
        if (n.kind === 'deployment_node' && n.id === n.parent) throw Error('Containment cycle.');
      } else if (n.kind !== 'deployment_node') throw Error(n.kind + ' must belong to a deployment_node.');
      let p = n, seen = new Set();
      while (p && p.parent) { if (seen.has(p.id)) throw Error('Containment cycle.'); seen.add(p.id); p = nodes.get(p.parent); }
    }
    for (const e of view.edges) {
      const expected = view.notation === 'c4.deployment' ? 'relationship' : 'communication_path';
      if (e.kind !== expected) throw Error('Invalid deployment edge kind for this notation.');
      if (!nodes.has(e.from) || !nodes.has(e.to)) throw Error('Unknown edge endpoint.');
      if (!['deployment_node', 'container_instance'].includes(nodes.get(e.from).kind) || !['deployment_node', 'container_instance'].includes(nodes.get(e.to).kind)) throw Error('Deployment links must connect deployment nodes or container instances.');
      if (view.notation === 'uml.deployment' && !textOf(e.label).trim() && !textOf(e.protocol).trim()) throw Error('Communication paths need a label or protocol.');
    }
    return nodes;
  }
  function render(view, options = {}) {
    const nodes = validate(view), facts = new Map((options.facts || []).map(f => [f.id, f]));
    const prefix = 'deployment-' + (++render.serial) + '-';
    const highlights = new Map((view.highlight || []).map(h => [h.ref, h]));
    const children = new Map(view.elements.map(n => [n.id, []]));
    for (const n of view.elements) if (n.parent) children.get(n.parent).push(n);
    for (const list of children.values()) list.sort((a, b) => a.id.localeCompare(b.id));
    const roots = view.elements.filter(n => !n.parent).sort((a, b) => a.id.localeCompare(b.id));
    const boxesById = new Map();
    const W = 260, PAD_X = 22, PAD_BOTTOM = 20, GAP_X = 22, GAP_Y = 22;
    const leafLayout = node => {
      const title = wrap(node.label, node.kind === 'artifact' ? 22 : 24);
      const technology = node.kind === 'container_instance' ? wrap(node.technology, 32) : [];
      return {title, technology, h: Math.max(68, 50 + title.length * 16 + technology.length * 14)};
    };
    function measure(node) {
      const kids = children.get(node.id) || [];
      const headerH = Math.max(60, 36 + wrap(node.environment, 30).length * 12 + wrap(node.label || node.environment, 25).length * 16 + wrap(node.technology, 30).length * 14);
      const nested = kids.filter(c => c.kind === 'deployment_node');
      const leaves = kids.filter(c => c.kind !== 'deployment_node');
      const childSizes = nested.map(measure);
      const leafRows = Math.ceil(leaves.length / 2);
      const cols = Math.max(1, Math.min(2, nested.length));
      const colWidths = Array(cols).fill(0);
      childSizes.forEach((s, i) => { colWidths[i % cols] = Math.max(colWidths[i % cols], s.w); });
      const nestedW = colWidths.reduce((a, b) => a + b, 0) + GAP_X * Math.max(0, cols - 1);
      const leafW = leaves.length ? 2 * W + GAP_X : 0;
      const innerW = Math.max(W, nestedW, leafW);
      const nestedRows = Math.ceil(nested.length / cols);
      let nestedH = 0;
      for (let row = 0; row < nestedRows; row++) nestedH += Math.max(...childSizes.slice(row * cols, (row + 1) * cols).map(s => s.h));
      if (nestedRows > 1) nestedH += GAP_Y * (nestedRows - 1);
      const leafLayouts = leaves.map(leafLayout);
      const leafRowHeights = Array.from({length: leafRows}, (_, row) => Math.max(...leafLayouts.slice(row * 2, row * 2 + 2).map(l => l.h)));
      const leafH = leafRowHeights.reduce((a, b) => a + b, 0) + GAP_Y * Math.max(0, leafRows - 1);
      const divider = nested.length && leaves.length ? 18 : 0;
      const contentTop = headerH + 16;
      return {w: innerW + PAD_X * 2, h: contentTop + nestedH + divider + leafH + PAD_BOTTOM, innerW, nestedH, nestedRows, cols, colWidths, nested, leaves, leafH, leafRowHeights, divider, headerH, contentTop};
    }
    const rootSizes = roots.map(measure);
    const rootGap = 48, connectionTop = 82, laneGap = 52, top = connectionTop + Math.max(1, view.edges.length) * laneGap + 42;
    let width = 64, height = top;
    for (const s of rootSizes) width += s.w + rootGap;
    width = Math.max(520, width + 30);
    height += Math.max(1, ...rootSizes.map(s => s.h)) + 40;
    const svg = el('svg', {xmlns: NS, role: 'group', 'aria-label': textOf(view.question), class: 'view-svg'});
    svg.append(el('title', {}, view.question));
    svg.append(el('desc', {}, 'Schematic deployment diagram. Focus or select an item or connection to inspect its evidence.'));
    const defs = el('defs');
    for (const [color, name] of [[INK, 'ink'], [BLUE, 'blue'], [AMBER, 'amber']]) {
      const marker = el('marker', {id: prefix + name, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: 'auto', markerUnits: 'userSpaceOnUse'});
      marker.append(el('path', {d: 'M 0 0 L 10 5 L 0 10 Z', fill: color, stroke: color})); defs.append(marker);
    }
    svg.append(defs);
    const halos = el('g', {'pointer-events': 'none'}), edgesLayer = el('g'), nodeLayer = el('g'); svg.append(halos, nodeLayer, edgesLayer);
    const allItems = [...view.elements, ...view.edges], allInferred = allItems.length > 0 && allItems.every(i => i.inferred);
    const inferredNote = allInferred ? 'All deployment nodes, instances, artifacts and links in this view are inferred from cited sources; inspect each reason and confidence.' : '';
    const color = item => highlights.has(item.id) ? AMBER : item.inferred && !allInferred ? BLUE : INK;
    function interactive(item, parent, fallback) {
      const description = textOf(item.label) || textOf(item.description) || fallback || item.id;
      const g = el('g', {'data-view-item': item.id, tabindex: 0, role: 'button', 'aria-label': description + (item.inferred ? ' (inferred)' : '') + '. Inspect evidence.', class: 'view-item'});
      const h = highlights.get(item.id), spoken = evidenceText(item, facts) + (h ? '\n\nHighlighted: ' + h.reason : '');
      g.append(el('title', {}, spoken));
      const show = () => options.onInspect && options.onInspect(item, spoken, h);
      g.addEventListener('mouseenter', show); g.addEventListener('focus', show); g.addEventListener('click', () => { show(); options.onSelect && options.onSelect(item); });
      g.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); show(); options.onSelect && options.onSelect(item); } });
      parent.append(g); return g;
    }
    const boxes = [], measuredText = [];
    const trackText = (text, id, box, edge = false) => { measuredText.push({text, id, box, edge}); return text; };
    function drawNode(node, x, y, dim) {
      if (node.kind === 'deployment_node') {
        const g = interactive(node, nodeLayer, node.label || node.environment);
        const environmentLines = wrap(node.environment, 30), labelLines = wrap(node.label || node.environment, 25), techLines = wrap(node.technology, 30);
        const lineColor = color(node), rect = el('rect', {x, y, width: dim.w, height: dim.h, rx: 10, fill: '#fff', 'fill-opacity': .72, stroke: lineColor, 'stroke-width': node.inferred && !allInferred ? 1.5 : 1.2, 'stroke-dasharray': node.inferred && !allInferred ? '5 3' : undefined});
        g.append(rect, el('rect', {x, y, width: dim.w, height: dim.headerH, rx: 10, fill: '#f5f5f3', stroke: lineColor, 'stroke-width': 1.1}));
        const title = trackText(el('text', {x: x + 14, y: y + 17, 'font-family': 'Geist Mono,monospace', 'font-size': 10, fill: MUTED, 'text-anchor': 'start'}), node.id, {x, y, width: dim.w, height: dim.headerH});
        environmentLines.forEach((l, i) => title.append(el('tspan', {x: x + 14, dy: i ? 12 : 0}, l)));
        const labelY = y + 19 + environmentLines.length * 12 + 5;
        const labelText = trackText(el('text', {x: x + 14, y: labelY, 'font-family': 'Geist,sans-serif', 'font-size': 14, 'font-weight': 600, fill: lineColor, 'text-anchor': 'start'}), node.id, {x, y, width: dim.w, height: dim.headerH});
        labelLines.forEach((l, i) => labelText.append(el('tspan', {x: x + 14, dy: i ? 16 : 0}, l)));
        const techY = labelY + labelLines.length * 16 + 2;
        const tech = trackText(el('text', {x: x + 14, y: techY, 'font-family': 'Geist,sans-serif', 'font-size': 11, fill: MUTED, 'text-anchor': 'start'}), node.id, {x, y, width: dim.w, height: dim.headerH});
        techLines.forEach((l, i) => tech.append(el('tspan', {x: x + 14, dy: i ? 14 : 0}, l)));
        g.append(title, labelText, tech);
        if (view.notation === 'uml.deployment') {
          const cube = el('g', {'data-uml-node-glyph': 'node', 'aria-label': 'UML node symbol'}), gx = x + dim.w - 34, gy = y + 12;
          cube.append(el('path', {d: `M ${gx} ${gy+5} L ${gx+6} ${gy} H ${gx+18} L ${gx+12} ${gy+5} Z M ${gx} ${gy+5} V ${gy+18} L ${gx+12} ${gy+22} V ${gy+5} M ${gx+12} ${gy+5} L ${gx+18} ${gy} V ${gy+14} L ${gx+12} ${gy+22}`, fill: 'none', stroke: lineColor, 'stroke-width': 1.2}));
          cube.append(el('title', {}, 'UML Node symbol; the specification does not distinguish device from execution environment.')); g.append(cube);
        }
        if (node.inferred && !allInferred) g.append(el('text', {x: x + dim.w - 10, y: y + 18, 'text-anchor': 'end', fill: BLUE, 'font-size': 10, 'font-style': 'italic'}, 'inferred'));
        boxesById.set(node.id, {x, y, w: dim.w, h: dim.h, kind: node.kind}); boxes.push({id: node.id, parent: node.parent, x, y, width: dim.w, height: dim.h});
        const nested = dim.nested, cols = dim.cols, colWidths = dim.colWidths;
        let y0 = y + dim.contentTop;
        for (let i = 0; i < nested.length;) {
          const batch = nested.slice(i, i + cols), rowHeight = Math.max(...batch.map(c => measureCache.get(c.id).h));
          let x0 = x + PAD_X;
          for (let j = 0; j < batch.length; j++) {
            const c = batch[j], childDim = measureCache.get(c.id); drawNode(c, x0, y0, childDim); x0 += colWidths[j] + GAP_X;
          }
          y0 += rowHeight; i += cols;
          if (i < nested.length) y0 += GAP_Y;
        }
        if (dim.leaves.length) {
          if (nested.length) { y0 += dim.divider; g.append(el('line', {x1: x + PAD_X, y1: y0 - 9, x2: x + dim.w - PAD_X, y2: y0 - 9, stroke: '#d7d8d6', 'stroke-width': 1})); }
          dim.leaves.forEach((leaf, i) => {
            const row = Math.floor(i / 2), rowY = y0 + dim.leafRowHeights.slice(0, row).reduce((a, b) => a + b + GAP_Y, 0);
            drawLeaf(leaf, x + PAD_X + (i % 2) * (W + GAP_X), rowY);
          });
        }
      }
    }
    const measureCache = new Map();
    function cache(node) { const d = measure(node); measureCache.set(node.id, d); d.nested.forEach(cache); }
    roots.forEach(cache);
    function drawLeaf(node, x, y) {
      const g = interactive(node, nodeLayer, node.kind === 'artifact' ? 'Artifact' : 'Container instance');
      const c = color(node), inferred = node.inferred && !allInferred;
      const info = leafLayout(node), leafH = info.h;
      if (node.kind === 'container_instance') {
        g.append(el('rect', {x: x + 5, y: y + 5, width: W - 10, height: leafH - 10, rx: 8, fill: '#fff', stroke: c, 'stroke-width': 1.3, 'stroke-dasharray': inferred ? '5 3' : undefined}));
        g.append(trackText(el('text', {x: x + 17, y: y + 22, fill: MUTED, 'font-family': 'Geist Mono,monospace', 'font-size': 9, 'text-anchor': 'start'}, 'CONTAINER INSTANCE'), node.id, {x, y, width: W, height: leafH}));
        const titleY = y + 42, t = trackText(el('text', {x: x + 17, y: titleY, fill: c, 'font-size': 13, 'font-family': 'Geist,sans-serif', 'font-weight': 600, 'text-anchor': 'start'}), node.id, {x, y, width: W, height: leafH});
        info.title.forEach((l, i) => t.append(el('tspan', {x: x + 17, dy: i ? 16 : 0}, l))); g.append(t);
        if (info.technology.length) {
          const tech = trackText(el('text', {x: x + 17, y: titleY + info.title.length * 16 + 4, fill: MUTED, 'font-size': 10, 'font-family': 'Geist,sans-serif', 'text-anchor': 'start'}), node.id, {x, y, width: W, height: leafH});
          info.technology.forEach((l, i) => tech.append(el('tspan', {x: x + 17, dy: i ? 14 : 0}, l))); g.append(tech);
        }
      } else {
        g.append(el('path', {d: `M ${x+16} ${y+9} h 150 l 18 18 v ${leafH-18} h -168 z M ${x+166} ${y+9} v 18 h 18`, fill: '#fff', stroke: c, 'stroke-width': 1.3, 'stroke-dasharray': inferred ? '5 3' : undefined}));
        g.append(trackText(el('text', {x: x + 100, y: y + 26, fill: MUTED, 'font-family': 'Geist Mono,monospace', 'font-size': 9, 'text-anchor': 'middle'}, 'ARTIFACT'), node.id, {x, y, width: W, height: leafH}));
        const t = trackText(el('text', {x: x + 100, y: y + 47, fill: c, 'font-size': 13, 'font-family': 'Geist,sans-serif', 'text-anchor': 'middle'}), node.id, {x, y, width: W, height: leafH});
        info.title.forEach((l, i) => t.append(el('tspan', {x: x + 100, dy: i ? 16 : 0}, l))); g.append(t);
      }
      if (inferred) g.append(el('text', {x: x + W - 12, y: y + 14, 'text-anchor': 'end', fill: BLUE, 'font-size': 9, 'font-style': 'italic'}, 'inferred'));
      boxesById.set(node.id, {x, y, w: W, h: leafH, kind: node.kind}); boxes.push({id: node.id, parent: node.parent, x, y, width: W, height: leafH});
    }
    let rootX = 32;
    roots.forEach((root, i) => { drawNode(root, rootX, top, rootSizes[i]); rootX += rootSizes[i].w + rootGap; });
    // Routed links use separate deterministic lanes above the containment tree. UML communication paths are undirected;
    // C4 relationships use an arrow to show direction. Connections are accepted only between nodes/instances.
    const diagnostics = [], routes = [], labels = [];
    const isAncestor = (ancestorId, id) => {
      let p = nodes.get(id), seen = new Set();
      while (p && p.parent && !seen.has(p.id)) { seen.add(p.id); if (p.parent === ancestorId) return true; p = nodes.get(p.parent); }
      return false;
    };
    const hitSegment = (p, q, r) => p[0] === q[0]
      ? (p[0] > r.x && p[0] < r.x + r.width && Math.max(Math.min(p[1],q[1]),r.y) < Math.min(Math.max(p[1],q[1]),r.y+r.height))
      : (p[1] > r.y && p[1] < r.y + r.height && Math.max(Math.min(p[0],q[0]),r.x) < Math.min(Math.max(p[0],q[0]),r.x+r.width));
    const edgeOrder = [...view.edges].sort((a, b) => a.id.localeCompare(b.id));
    edgeOrder.forEach((edge, i) => {
      const a = boxesById.get(edge.from), b = boxesById.get(edge.to), laneY = connectionTop + i * laneGap;
      const startX = a.x + a.w / 2, endX = b.x + b.w / 2;
      // A self-connection is a visible loop at the node's right edge, not a retraced zero-width line.
      const pts = edge.from === edge.to
        ? [[a.x + a.w, a.y + a.h * .34], [a.x + a.w + 26, a.y + a.h * .34], [a.x + a.w + 26, a.y + a.h * .66], [a.x + a.w, a.y + a.h * .66]]
        : [[startX, a.y], [startX, laneY], [endX, laneY], [endX, b.y]];
      const pathData = pts.map((p, j) => (j ? 'L ' : 'M ') + p[0] + ' ' + p[1]).join(' ');
      const g = interactive(edge, edgesLayer, edge.label || edge.description || edge.protocol || 'Connection');
      const c = color(edge), path = el('path', {d: pathData, fill: 'none', stroke: c, 'stroke-width': 1.5,
        'stroke-dasharray': edge.inferred && !allInferred ? '5 3' : undefined,
        'marker-end': view.notation === 'c4.deployment' ? `url(#${prefix}${c === AMBER ? 'amber' : c === BLUE ? 'blue' : 'ink'})` : undefined});
      if (highlights.has(edge.id)) halos.append(el('path', {d: pathData, fill: 'none', stroke: AMBER, 'stroke-width': 8, 'stroke-opacity': .14}));
      g.append(path);
      const caption = textOf(edge.label) || textOf(edge.description) || textOf(edge.protocol);
      if (caption) {
        const lines = wrap(caption, 32), labelWidth = Math.max(...lines.map(x => x.length)) * 6.2;
        const labelX = edge.from === edge.to ? a.x + a.w + 34 + labelWidth / 2 : (startX + endX) / 2;
        const labelY = edge.from === edge.to ? (a.y + a.h / 2) : laneY - 5;
        const t = trackText(el('text', {x: labelX, y: labelY, 'text-anchor': 'middle', fill: c, 'font-family': 'Geist,sans-serif', 'font-size': 11, stroke: '#fff', 'stroke-width': 4, 'paint-order': 'stroke'}), edge.id, null, true);
        lines.forEach((line, j) => t.append(el('tspan', {x: labelX, dy: j ? -13 : 0}, line)));
        g.append(t); labels.push({id: edge.id, x: labelX - labelWidth / 2, y: labelY - (lines.length - 1) * 13 - 11, width: labelWidth, height: lines.length * 13});
      }
      routes.push({id: edge.id, points: pts});
    });
    const allLabelsInferred = allInferred;
    if (boxes.some(b => !Number.isFinite(b.x + b.y + b.width + b.height))) diagnostics.push('A deployment item has invalid geometry.');
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (isAncestor(a.id,b.id) || isAncestor(b.id,a.id)) continue;
      if (a.x < b.x+b.width && b.x < a.x+a.width && a.y < b.y+b.height && b.y < a.y+a.height) diagnostics.push('Overlapping deployment items: ' + a.id + ', ' + b.id);
    }
    for (const route of routes) {
      const edge = view.edges.find(e => e.id === route.id);
      for (const box of boxes) {
        if (box.id === edge.from || box.id === edge.to || isAncestor(box.id,edge.from) || isAncestor(box.id,edge.to)) continue;
        if (route.points.slice(1).some((q,i) => hitSegment(route.points[i],q,box))) diagnostics.push('Deployment link crosses unrelated item: ' + route.id + ', ' + box.id);
      }
    }
    for (const label of labels) for (const box of boxes) {
      if (label.x < box.x + box.width && box.x < label.x + label.width && label.y < box.y + box.height && box.y < label.y + label.height) diagnostics.push('Deployment link label overlaps item: ' + label.id + ', ' + box.id);
    }
    for (let i=0;i<labels.length;i++) for(let j=i+1;j<labels.length;j++) {
      const a=labels[i],b=labels[j]; if(a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height) diagnostics.push('Deployment link labels overlap: '+a.id+', '+b.id);
    }
    const verify = () => {
      const out = [], measured = [];
      for (const m of measuredText) if (m.text.getBBox) {
        const b=m.text.getBBox(); measured.push({...m,x:b.x,y:b.y,width:b.width,height:b.height});
      }
      for (const m of measured) {
        if (m.edge) {
          if (boxes.some(n => n.id!==m.id&&m.x<n.x+n.width&&n.x<m.x+m.width&&m.y<n.y+n.height&&n.y<m.y+m.height)) out.push('Deployment link label crosses an item (measured): '+m.id);
          for (const route of routes) if (route.points.slice(1).some((q,i)=>hitSegment(route.points[i],q,{x:m.x,y:m.y,width:m.width,height:m.height}))) out.push('Deployment link label crosses a route (measured): '+m.id+', '+route.id);
        } else if (m.x < m.box.x+5 || m.x+m.width > m.box.x+m.box.width-5 || m.y < m.box.y || m.y+m.height > m.box.y+m.box.height) out.push('Deployment text exceeds its item (measured): '+m.id);
      }
      for(let i=0;i<measured.length;i++) for(let j=i+1;j<measured.length;j++) {
        const a=measured[i],b=measured[j]; if(a.id!==b.id&&a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height) out.push('Deployment text overlaps (measured): '+a.id+', '+b.id);
      }
      return [...new Set(out)];
    };
    const selfLabelRight = edgeOrder.reduce((right, edge) => {
      if (edge.from !== edge.to) return right;
      const box = boxesById.get(edge.from), caption = textOf(edge.label) || textOf(edge.description) || textOf(edge.protocol);
      const labelWidth = Math.max(...wrap(caption,32).map(line => line.length * 6.2));
      return Math.max(right, box.x + box.w + 34 + labelWidth + 20);
    }, 0);
    const finalWidth = Math.ceil(Math.max(width, selfLabelRight));
    const finalHeight = Math.ceil(Math.max(height, top + Math.max(1, ...rootSizes.map(s => s.h)) + 40));
    svg.setAttribute('width', finalWidth);
    svg.setAttribute('height', finalHeight);
    svg.setAttribute('viewBox', `0 0 ${finalWidth} ${finalHeight}`);
    return {svg, width: finalWidth, height: finalHeight, boxes, labels, routes, diagnostics, verify, inferredNote, allLabelsInferred};
  }
  render.serial = 0;
  scope.ItineraryDeployment = {render, validate};
})(typeof window !== 'undefined' ? window : globalThis);
