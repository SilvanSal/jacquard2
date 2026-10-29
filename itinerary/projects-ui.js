/* Project entry, visible software/workflow navigation, and the shared diagram library. */
(() => {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let config = null, api = null, library = null, help = null, switcher = null, functions = null, libraryNavigating = false;
  let switchEpoch = 0, libraryScope = null;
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
      window.ItineraryLoading?.set(true,'Building the local source index and diagrams…');
      try { const result=await post({operation:'open',path}); location.assign(result.url); }
      catch(error) { window.ItineraryLoading?.set(false); working(false,error.message); }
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
      window.ItineraryLoading?.set(true,'Preparing the workspace and its local index…');
      try {
        const result=await post({operation:'create',path:document.getElementById('project-new-path').value,idea:document.getElementById('project-idea').value});
        location.assign(result.url);
      } catch(error) { window.ItineraryLoading?.set(false);working(false,error.message);submit.disabled=false; }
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
  async function showSwitcher() {
    if (!switcher) {
      switcher=dialog('Switch project');
      switcher.addEventListener('close',()=>{
        switchEpoch++;
        document.querySelector('[data-project-switch]')?.focus({preventScroll:true});
      });
    }
    const epoch=++switchEpoch;
    const current=api.state()?.repo_path || '';
    switcher.innerHTML=`<header><h2>Switch project</h2><button type="button" data-close aria-label="Close project switcher">×</button></header>
      <p>Choose a recent project or open another software folder.</p>
      <div class="project-switch-list" data-recents></div>
      <button type="button" class="project-primary" data-pick>Choose another folder…</button>
      <form data-path-form><details class="project-path-entry"><summary>Or enter a folder path</summary>
        <label for="switch-project-path">Software folder</label><div class="project-path-row"><input id="switch-project-path" autocomplete="off" placeholder="Absolute folder path" required><button type="submit">Open</button></div>
      </details></form><div data-project-loading hidden></div><p data-status role="status" aria-live="polite">Loading recent projects…</p>
      <footer><a href="/itinerary/home.html">Home · create a project or explore the example</a></footer>`;
    let busy=false;
    const fresh=()=>switcher.open && epoch===switchEpoch;
    const status=switcher.querySelector('[data-status]');
    const working=(value,message)=>{
      busy=value;status.textContent=message;
      switcher.querySelectorAll('button:not([data-close]),input').forEach(element=>{
        element.disabled=value || element.dataset.unavailable==='true';
      });
    };
    const open=async path=>{
      if(busy)return;
      if(path===current){switcher.close();return;}
      working(true,'Reading the project locally… Large folders may take a moment.');
      const loading=switcher.querySelector('[data-project-loading]');
      window.ItineraryLoading?.set(true,'Building the local source index and diagrams…',loading);
      try{const result=await post({operation:'open',path});if(fresh())location.assign(result.url);}
      catch(error){if(fresh()){window.ItineraryLoading?.set(false,'',loading);working(false,error.message);}}
    };
    switcher.querySelector('[data-close]').onclick=()=>switcher.close();
    switcher.querySelector('[data-path-form]').onsubmit=event=>{event.preventDefault();open(switcher.querySelector('input').value);};
    switcher.querySelector('[data-pick]').onclick=async()=>{
      if(busy)return;
      working(true,'Choose the software folder in the folder window…');
      try{
        const result=await post({operation:'pick',initial:current});
        if(!fresh())return;
        working(false,result.cancelled?'No folder selected.':'');
        if(!result.cancelled)await open(result.path);
      }catch(error){if(fresh()){working(false,error.message);switcher.querySelector('details').open=true;}}
    };
    switcher.showModal();switcher.querySelector('[data-close]').focus();
    try{
      const result=await post({operation:'list'});
      if(!fresh())return;
      const list=switcher.querySelector('[data-recents]');
      for(const record of result.projects){
        const button=document.createElement('button');button.type='button';button.className='project-recent';
        const selected=record.path===current;
        button.dataset.unavailable=String(!record.available);button.disabled=busy || !record.available;
        if(selected)button.setAttribute('aria-current','true');
        const name=document.createElement('strong');name.textContent=record.name+(selected?' · Current':'');
        const path=document.createElement('span');path.textContent=record.path+(record.available?'':' · unavailable');
        button.append(name,path);button.onclick=()=>open(record.path);list.append(button);
      }
      if(!busy)status.textContent=result.projects.length?'':'No recent projects yet.';
    }catch(error){if(fresh() && !busy)status.textContent=error.message;}
  }
  function showFunctions(scope) {
    if(!functions){
      functions=dialog('Functions and methods');functions.classList.add('project-functions');
      functions.addEventListener('close',()=>document.querySelector('#hero [data-diagrams]')?.focus({preventScroll:true}));
    }
    const groups=collections().filter(group=>group.functions?.length && (!scope || group.id===scope));
    functions.innerHTML=`<header><h2>Functions & methods</h2><button type="button" data-close aria-label="Close functions">×</button></header>
      <p>${scope?esc(groups[0]?.title || '')+' · ':''}Locally indexed definitions, including standalone functions and class methods. Properties are fields in UML. Select a definition to read its source.</p>
      <label for="function-search">Find by name or file</label><input id="function-search" class="project-search" type="search" autocomplete="off" placeholder="e.g. as_row, geometry.py…">
      <p data-count role="status"></p><div class="project-function-list"></div>`;
    const records=groups.flatMap(group=>group.functions);
    const list=functions.querySelector('.project-function-list'), count=functions.querySelector('[data-count]');
    const render=()=>{
      const terms=functions.querySelector('input').value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
      const matched=records.filter(f=>terms.every(term=>`${f.qualified_name || f.name} ${f.path}`.toLocaleLowerCase().includes(term)));
      count.textContent=`${matched.length} of ${records.length} indexed definitions${matched.length>100?' · first 100 shown; narrow your search':''}`;
      list.replaceChildren();
      for(const record of matched.slice(0,100)){
        const button=document.createElement('button');button.type='button';button.className='project-diagram project-function';
        const name=document.createElement('strong');name.textContent=record.qualified_name || record.name;
        const source=document.createElement('span');source.textContent=`${record.path}:${record.line}`;
        const code=document.createElement('code');code.textContent=record.snippet || '';
        button.append(name,source,code);button.onclick=()=>{functions.close();api.readFile(record.path,record.line);};list.append(button);
      }
      if(!matched.length){const empty=document.createElement('p');empty.textContent='No matching definitions in the current index.';list.append(empty);}
    };
    functions.querySelector('[data-close]').onclick=()=>functions.close();functions.querySelector('input').oninput=render;
    render();functions.showModal();functions.querySelector('input').focus();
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
    const automatic=groups.filter(p=>p.automatic), saved=groups.filter(p=>!p.automatic);
    const overview=automatic.find(p=>!p.region), folders=automatic.filter(p=>p.region);
    const region=new URLSearchParams(location.search).get('region');
    if(!folders.some(p=>p.id===libraryScope))libraryScope=folders.find(p=>p.region===region)?.id || folders.find(p=>p.region==='src' || p.region.startsWith('src/'))?.id || folders[0]?.id;
    const stats=api.state()?.structure?.stats || {}, limited=api.state()?.structure?.truncated?.files;
    const row=(p,v,title,detail)=>`<button type="button" class="project-diagram" data-collection="${esc(p.id)}" data-kind="${p.collectionKind}" data-view="${esc(v.id)}"><strong>${esc(title || v.title || v.question || v.view_id)}</strong><span>${esc(detail || `${v.notation_name || v.notation} · ${evidenceLabel(v)}`)}</span></button>`;
    libraryNavigating=false;
    library.innerHTML=`<header><h2>Diagrams</h2><button type="button" data-close aria-label="Close diagrams">×</button></header>
      <p>Start with the folder overview, then explore one folder’s files, classes or data.</p>
      <p class="project-index-coverage">${limited?`Partial index · ${Number(limited.kept).toLocaleString()} of ${Number(limited.total).toLocaleString()} discovered files`:`${Number(stats.files || 0).toLocaleString()} files indexed locally`}${stats.fact_errors?` · ${Number(stats.fact_errors)} extraction errors`:''}. Static source relationships; runtime activity is not recorded here.</p>
      <div class="project-diagram-list">
      ${overview?.views?.length?`<section><h3>1 · Project overview</h3>${overview.views.map(v=>row(overview,v,'Folder dependencies','Folders and their static connections · explore details below')).join('')}</section>`:''}
      ${folders.length?`<section><h3>2 · Explore a folder</h3><label class="project-folder-label" for="diagram-folder">Folder</label><select id="diagram-folder" class="project-folder-select">${folders.map(p=>`<option value="${esc(p.id)}"${p.id===libraryScope?' selected':''}>${esc(p.region==='.'?'Project root':p.region)}</option>`).join('')}</select><div data-folder-views></div></section>`:'<p>No supported local diagrams yet. Use the Software map to explore indexed files.</p>'}
      <details class="project-saved-views"${!automatic.length?' open':''}><summary>Questions & planned designs${saved.length?` · ${saved.length}`:''}</summary><div class="project-library-tools"><span>Saved investigations and Jacquard stages</span><span class="pb-slot"></span></div>${saved.filter(p=>p.views?.length).map(p=>`<section><h3>${esc(p.title)}</h3>${p.views.map(v=>row(p,v)).join('')}</section>`).join('') || '<p>No saved interpretations or planned designs yet.</p>'}</details>
      <details class="project-diagram-coverage"><summary>Activity, sequence and execution logs</summary><p>UML activity and sequence, state machines and BPMN can be drawn from a reviewed behaviour investigation. Select a behaviour using “Explain a behaviour…” below. File dependencies alone do not describe its control flow.</p><p>Execution-log import is not implemented yet. The Jacquard workflow shows recorded development stages, not your application’s runtime activity.</p></details></div>
      <footer><button type="button" data-investigate class="project-primary">Explain a behaviour…</button><small>Uses Claude · review the request before sending</small></footer>`;
    library.querySelector('[data-close]').onclick=()=>library.close();
    window.ItineraryProblems.mount(library.querySelector('.pb-slot'));
    const bindViews=()=>library.querySelectorAll('[data-view]').forEach(button=>button.onclick=()=>{
        libraryNavigating=true; library.close(); window.ItineraryProblems.openCollection(button.dataset.collection,button.dataset.kind,button.dataset.view);
      });
    const renderFolder=()=>{
      const group=folders.find(p=>p.id===libraryScope), host=library.querySelector('[data-folder-views]');
      if(!host || !group)return;
      const classes=group.views.filter(v=>v.notation==='uml.class');
      const files=group.views.filter(v=>v.notation==='code.dependencies');
      const data=group.views.filter(v=>v.notation!=='uml.class' && v.notation!=='code.dependencies');
      host.innerHTML=`<p class="project-folder-note">${esc(group.region)} · ${group.file_count ?? 'Indexed'} files · ${group.functions?.length || 0} function and method definitions</p>`+
        files.map(v=>row(group,v)).join('')+(classes.length?row(group,classes[0],'UML classes',`${classes.length} ${classes.length===1?'page':'pages'} · relationships, fields and methods · change pages inside the diagram`):'')+data.map(v=>row(group,v)).join('')+
        (group.functions?.length?'<button type="button" class="project-diagram" data-functions><strong>Browse functions & methods</strong><span>Search definitions and open source, including standalone functions</span></button>':'');
      host.querySelector('[data-functions]')?.addEventListener('click',()=>{libraryNavigating=true;library.close();showFunctions(group.id);});
      bindViews();
    };
    library.querySelector('#diagram-folder')?.addEventListener('change',event=>{libraryScope=event.target.value;renderFolder();});
    renderFolder();bindViews();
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
      const projectButton=document.querySelector('[data-project-switch]');
      if(projectButton)projectButton.onclick=showSwitcher;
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
