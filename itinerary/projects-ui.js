/* Project entry, visible software/workflow navigation, and the shared diagram library. */
(() => {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let config = null, api = null, library = null, help = null, libraryNavigating = false;
  async function post(body) {
    config = api ? api.config() : config;
    if (!config?.token) throw Error('The local Grex server is unavailable. Restart Grex from the desktop shortcut.');
    const response = await fetch('/__projects', {method:'POST', headers:{'Content-Type':'application/json','X-Itinerary-Token':config.token}, body:JSON.stringify(body)});
    const result = await response.json();
    if (!response.ok || !result.ok) throw Error(result.error || 'Could not open the project.');
    return result;
  }
  function dialog(label) {
    const element = document.createElement('dialog');
    element.className = 'project-dialog'; element.setAttribute('aria-label',label);
    document.body.append(element);
    element.addEventListener('click', event => { if(event.target === element) element.close(); });
    return element;
  }
  async function home() {
    const status = document.getElementById('project-status');
    const picker = document.getElementById('project-pick');
    const form = document.getElementById('project-open-form');
    const input = document.getElementById('project-path');
    let busy = false;
    function working(value, message) {
      busy=value; picker.disabled=value; input.disabled=value;
      form.querySelector('[type=submit]').disabled=value; status.textContent=message;
      document.querySelectorAll('#project-create-form input,#project-create-form textarea,#project-create-form button,.project-recent').forEach(element=>{
        if (element.dataset.unavailable!=='true') element.disabled=value;
      });
    }
    async function open(path) {
      working(true,'Reading the project locally… Large folders may take a moment.');
      try { const result=await post({operation:'open',path}); location.assign(result.url); }
      catch(error) { working(false,error.message); }
    }
    picker.addEventListener('click',async()=>{
      if(busy)return;
      working(true,'Choose the software folder in the folder window…');
      try {
        const result=await post({operation:'pick'});
        if(result.cancelled) { working(false,'No folder selected.');return; }
        input.value=result.path; await open(result.path);
      } catch(error) { working(false,error.message); form.querySelector('details').open=true; }
    });
    form.addEventListener('submit',event=>{event.preventDefault();if(!busy)open(input.value);});
    const createForm=document.getElementById('project-create-form');
    createForm.addEventListener('submit',async event=>{
      event.preventDefault();if(busy)return;
      const submit=createForm.querySelector('[type=submit]');submit.disabled=true;
      working(true,'Creating your new workspace…');
      try {
        const result=await post({operation:'create',path:document.getElementById('project-new-path').value,idea:document.getElementById('project-idea').value});
        location.assign(result.url);
      } catch(error) { working(false,error.message);submit.disabled=false; }
    });
    try {
      const response=await fetch('/__config',{cache:'no-store'}); config=await response.json();
      const result=await post({operation:'list'});
      const list=document.getElementById('project-recent-list');
      for(const record of result.projects) {
        const button=document.createElement('button'); button.type='button';button.className='project-recent';button.disabled=!record.available;
        button.dataset.unavailable=String(!record.available);
        const name=document.createElement('strong');name.textContent=record.name;
        const path=document.createElement('span');path.textContent=record.path+(record.available?'':' · unavailable');
        button.append(name,path);button.addEventListener('click',()=>{if(!busy)open(record.path);});list.append(button);
      }
      document.getElementById('project-recents').hidden=!result.projects.length;
    } catch(error) { status.textContent=error.message; }
  }
  function collections() {
    const state=api.state() || {};
    const region=new URLSearchParams(location.search).get('region');
    const automatic=[...(state.automatic_views || [])].sort((a,b)=>Number(b.region===region)-Number(a.region===region));
    return [...automatic.map(p=>({...p,collectionKind:'stage'})), ...(state.design_views || []).map(p=>({...p,collectionKind:'stage'})), ...(state.problems || []).map(p=>({...p,collectionKind:'problem'}))];
  }
  function evidenceLabel(view) {
    if (!view.valid) return 'Needs attention';
    if (view.automatic) return 'Code-derived · local';
    const perspective=view.spec?.perspective;
    return perspective==='planned'?'Planned design':perspective==='research'?'Research record':perspective==='implemented'?'Implementation view':'Evidence-backed interpretation';
  }
  function showLibrary() {
    if (!library) {
      library=dialog('Diagrams');
      library.classList.add('project-library');
      library.addEventListener('close',()=>{
        api.refreshHeader();
        if(!libraryNavigating && !document.querySelector('dialog[open]')) document.querySelector('#hero [data-diagrams]')?.focus({preventScroll:true});
      });
      library.addEventListener('click',event=>{
        if(event.target.closest('.pb-menu button:not([role="menuitemcheckbox"])')) { libraryNavigating=true; library.close(); }
      },true);
    }
    const groups=collections();
    libraryNavigating=false;
    library.innerHTML=`<header><h2>Diagrams</h2><button type="button" data-close aria-label="Close diagrams">×</button></header>
      <p>Local code views update automatically. Questions and planned designs sit alongside them. Each view carries its sources.</p>
      <div class="project-library-tools"><span>Questions & stage views</span><span class="pb-slot"></span></div>
      <div class="project-diagram-list">${groups.filter(p=>(p.views || []).length).map(p=>`<section><h3>${esc(p.title)}</h3>${p.views.map(v=>`<button type="button" class="project-diagram" data-collection="${esc(p.id)}" data-kind="${p.collectionKind}" data-view="${esc(v.id)}"><strong>${esc(v.title || v.question || v.view_id)}</strong><span>${esc(v.notation_name || v.notation)} · ${evidenceLabel(v)}</span></button>`).join('')}</section>`).join('') || '<p>No saved diagrams yet. The Software map already shows locally extracted structure. Ask about a specific behaviour to compose an explanatory diagram.</p>'}
      <details class="project-diagram-coverage"><summary>Activity, sequence and execution logs</summary><p>UML activity and sequence, state machines and BPMN can be drawn from a reviewed behaviour investigation. Select a behaviour using “Explain a behaviour…” below. File dependencies alone do not describe its control flow.</p><p>Execution-log import is not implemented yet. The Jacquard workflow shows recorded development stages, not your application’s runtime activity.</p></details></div>
      <footer><button type="button" data-investigate class="project-primary">Explain a behaviour…</button><small>Uses Claude · review the request before sending</small></footer>`;
    library.querySelector('[data-close]').onclick=()=>library.close();
    window.ItineraryProblems.mount(library.querySelector('.pb-slot'));
    library.querySelectorAll('[data-view]').forEach(button=>button.onclick=()=>{
      libraryNavigating=true; library.close(); window.ItineraryProblems.openCollection(button.dataset.collection,button.dataset.kind,button.dataset.view);
    });
    library.querySelector('[data-investigate]').onclick=()=>{libraryNavigating=true;library.close();window.ItineraryProblems.newFromBasket(document.activeElement);};
    library.showModal();
    library.querySelector('[data-close]').focus();
  }
  function showHelp() {
    help ||= dialog('Local analysis and AI');
    help.setAttribute('aria-label','Local analysis and AI');
    const stats=api.state()?.structure?.stats || {};
    const truncation=api.state()?.structure?.truncated || {};
    help.innerHTML=`<header><h2>Local analysis and AI</h2><button type="button" data-close aria-label="Close analysis information">×</button></header>
      <h3>Local analysis · no API key</h3><p>The Software map reads files, imports, supported calls and references. It does not run your software or contact an AI service. ${Number(stats.files || 0)} files are indexed.</p>
      ${Object.keys(truncation).some(k=>k!=='limits')?'<p>Scan limits were reached. The map is a partial index; details are recorded in the analysis state.</p>':''}
      <p>Python uses syntax-tree extraction; JavaScript and TypeScript use a limited lexical index. A static call is not proof that it ran.</p>
      <h3>AI-assisted explanation</h3><p>Claude chooses relevant evidence and composes a diagram for your question. Validation and drawing then happen locally. A diagram with citations can still contain an interpretation; citations do not prove the interpretation correct.</p>
      <p>Ask, Brief and Investigate queue a reviewed request for your Claude Code session. They do not start an agent on their own. The project needs the Grex inbox hook, or you can copy the prepared request into your session.</p>
      <button type="button" data-check>Check Claude setup</button><p data-ai-status role="status">AI setup has not been checked. Local browsing works independently.</p>`;
    help.querySelector('[data-close]').onclick=()=>help.close();
    help.querySelector('[data-check]').onclick=async event=>{
      const button=event.currentTarget, status=help.querySelector('[data-ai-status]');button.disabled=true;status.textContent='Checking installed Claude Code and the project handoff…';
      try { const result=await post({operation:'ai-status',state:api.stateParam()});status.textContent=result.message; }
      catch(error) { status.textContent=error.message; }
      finally { button.disabled=false; }
    };
    help.showModal();help.querySelector('[data-close]').focus();
  }
  function showStart() {
    help ||= dialog('Start Jacquard');
    help.setAttribute('aria-label','Start Jacquard');
    const root=api.state()?.repo_path || '';
    const prompt='Read CLAUDE.md and input/idea.md in this project and start the Jacquard new-project welcome. Follow the normal questions and approval gates.';
    help.innerHTML=`<header><h2>Start Jacquard</h2><button type="button" data-close aria-label="Close Jacquard setup">×</button></header><p>Your workspace is ready. No build or AI session has started.</p><ol><li>Open Claude Code in <code>${esc(root)}</code>.</li><li>Use your usual Claude Code login.</li><li>Say <strong>Go</strong>, or paste the instruction below. Jacquard will welcome you and ask the first questions.</li></ol><p>Grex will show stage records and diagrams as Jacquard creates them. The architecture, specifications and implementation still go through their normal gates.</p><pre>${esc(prompt)}</pre><button type="button" data-copy>Copy start instruction</button><p data-status role="status"></p>`;
    help.querySelector('[data-close]').onclick=()=>help.close();
    help.querySelector('[data-copy]').onclick=async()=>{try{await navigator.clipboard.writeText(prompt);help.querySelector('[data-status]').textContent='Copied. Paste it into Claude Code in your project folder.';}catch{help.querySelector('[data-status]').textContent='Select and copy the instruction above.';}};
    help.showModal();
  }
  function showWorkflowInfo() {
    help ||= dialog('Jacquard workflow');
    help.setAttribute('aria-label','Jacquard workflow');
    help.innerHTML=`<header><h2>Jacquard workflow</h2><button type="button" data-close aria-label="Close workflow information">×</button></header><p>This software folder has no Jacquard stage records. There is no recorded build workflow to display yet.</p><p>This view follows research, architecture, specifications and implementation as Jacquard builds a project. It is separate from your software’s own business processes and runtime logs.</p><p>To understand an existing behaviour, open Diagrams and choose “Explain a behaviour…”. To begin a new build, start a Jacquard project from Home.</p><footer><button type="button" data-diagrams>Explore diagrams</button><a href="/itinerary/home.html">Home · choose or create a project</a></footer>`;
    help.querySelector('[data-close]').onclick=()=>help.close();
    help.querySelector('[data-diagrams]').onclick=()=>{help.close();showLibrary();};
    help.showModal();help.querySelector('[data-close]').focus();
  }
  window.ItineraryProjects={
    init(value){api=value;},
    get libraryOpen(){return !!library?.open;},
    mount(slot){
      if(!api || !slot)return;
      const workflow=api.state()?.mode!=='plain';
      const active=window.ItineraryProblems?.where();
      slot.innerHTML=`<nav class="project-nav" aria-label="Project views"><div class="project-view-tabs vtoggle" role="group" aria-label="Workspace"><button type="button" class="vt" data-software aria-pressed="${api.software()}">Software</button><button type="button" class="vt" data-workflow aria-pressed="${!api.software()}" title="${workflow?'Jacquard stages and recorded work':'About Jacquard workflow · no stage records in this folder'}">Workflow</button></div><button type="button" class="project-nav-action" data-diagrams>Diagrams <span class="project-count">${collections().reduce((n,p)=>n+(p.views || []).length,0)}</span></button><a class="project-nav-action" href="/itinerary/home.html">Home</a><button type="button" class="project-analysis-info" data-info aria-label="Local analysis and AI" title="What runs locally, and what uses Claude"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5h.01"/></svg><span class="project-info-label">Analysis & AI</span></button>${active?'<div class="project-context"><span class="pb-slot"></span></div>':''}</nav>`;
      slot.querySelector('[data-software]').onclick=()=>api.switchView('software');
      slot.querySelector('[data-workflow]').onclick=()=>workflow?api.switchView('workflow'):showWorkflowInfo();
      slot.querySelector('[data-diagrams]').onclick=showLibrary;slot.querySelector('[data-info]').onclick=showHelp;
      if(api.software() && api.graphMode() && !active?.view) {
        const note=document.createElement('p');note.className='project-map-note';
        note.textContent='File connections · dots are files, lines are detected dependencies. Select a file to inspect its neighbours; use List to browse by name.';
        slot.append(note);
      }
      if(api.state()?.mode_reason?.startsWith('new Jacquard workspace')) {
        const start=document.createElement('button');start.type='button';start.className='project-start';start.textContent='Start Jacquard…';start.onclick=showStart;
        slot.querySelector('nav').append(start);
      }
    }
  };
  if(document.getElementById('project-home'))home();
})();
