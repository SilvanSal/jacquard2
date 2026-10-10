(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  let facts = [], spec = null, active = 0, generation = 0;
  function report(error) { $('error').textContent = error.message || String(error); $('error').hidden = false; }
  function evidenceReferences(view) {
    const ids = new Set(facts.map(f => f.id));
    for (const item of [...view.elements, ...view.edges, ...(view.highlight || [])]) for (const e of item.evidence || []) {
      const id = typeof e === 'string' ? e : e.fact_id || e.fact;
      if (id && !ids.has(id)) throw Error('Unknown fact reference: ' + id + '. Load the matching fact JSON first.');
      if (!id && (!e || typeof e.path !== 'string' || !Number.isInteger(e.line) || e.line < 1 || !e.snippet)) throw Error('Inline evidence needs a path, positive line and snippet.');
    }
  }
  function show() {
    $('sheet').replaceChildren(); $('error').hidden = true;
    if (!spec || !Array.isArray(spec.views) || !spec.views.length || spec.views.length>3) throw Error('A problem spec needs 1 to 3 views.');
    $('view').replaceChildren();$('view').hidden=spec.views.length===1;$('view-label').hidden=spec.views.length===1;
    spec.views.forEach((v,i)=>{const option=document.createElement('option');option.value=String(i);option.textContent=v.question;$('view').append(option);});$('view').value=String(active);
    const view = spec.views[active]; evidenceReferences(view);
    const result = ItineraryViews.render(view, {facts, onSelect() { $('evidence').open=true; }, onInspect(item, text, highlight) {
      $('evidence-name').textContent = item.label || item.id;
      $('evidence-body').textContent = text;
    }});
    $('question').textContent = view.question; $('explanation').textContent = view.why_this_notation;
    $('sheet').append(result.svg); $('evidence-name').textContent = '';
    $('inferred-note').textContent = result.inferredNote || ''; $('inferred-note').hidden = !result.inferredNote;
    const measured = result.verify ? result.verify() : []; if (measured.length) result.diagnostics.push(...measured);
    $('evidence-body').textContent = 'Hover, focus or select a diagram item; expand Evidence to read its source.';
    const scope = $('scope'); scope.replaceChildren();
    for (const [title, records] of [['Interpretations', [...view.elements,...view.edges].filter(i => i.inferred).map(i => ({what:i.label||i.id,why:i.reason}))], ['Excluded', view.excluded || []], ['Open questions', view.uncertainties || []], ['Worth checking next', spec.likely_missing || []]]) {
      if (!records.length) continue;
      const heading = document.createElement('strong'); heading.textContent = title; scope.append(heading);
      for (const item of records) { const p = document.createElement('p'); p.textContent = item.what + ' — ' + item.why; scope.append(p); }
    }
    $('geometry').textContent = result.diagnostics.length ? result.diagnostics.join('; ') : result.boxes.length + ' nodes · no node overlaps';
    if(result.diagnostics.length)report(Error(result.diagnostics.join('\n')));
  }
  async function loadExample() {
    if($('example').value==='local')return;
    const ticket = ++generation;
    try {
      const [specResponse,factResponse] = await Promise.all([fetch('examples/'+$('example').value), fetch('../facts/demo-facts.json')]);
      if(!specResponse.ok||!factResponse.ok)throw Error('Could not read the local example files.');
      const [next,nextFacts] = await Promise.all([specResponse.json(),factResponse.json()]);
      if(ticket!==generation)return;spec=next;facts=nextFacts.facts||[];active=0;show();
    } catch(error){if(ticket===generation){$('sheet').replaceChildren();report(error);}}
  }
  async function readLocal(event, isFacts) {
    const file = event.target.files[0];if(!file)return;
    const ticket=++generation;
    try {
      if(file.size>1024*1024)throw Error('Please keep local preview files under 1 MB.');
      const parsed=JSON.parse(await file.text());if(ticket!==generation)return;
      if(isFacts){if(!Array.isArray(parsed.facts))throw Error('Fact JSON needs a facts array.');facts=parsed.facts;}else{spec=parsed;active=0;const old=$('example').querySelector('option[value=local]');if(old)old.remove();const option=document.createElement('option');option.value='local';option.textContent='Local view · '+file.name;$('example').append(option);$('example').value='local';}
      show();
    }catch(error){if(ticket===generation){$('sheet').replaceChildren();report(error);}}
  }
  $('view').addEventListener('change',()=>{active=Number($('view').value);try{show();}catch(error){report(error);}});
  $('example').addEventListener('change',loadExample);
  $('spec-file').addEventListener('change',e=>readLocal(e,false));$('facts-file').addEventListener('change',e=>readLocal(e,true));
  loadExample();
})();