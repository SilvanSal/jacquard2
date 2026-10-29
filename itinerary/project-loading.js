/* Small local-analysis indicator: an isometric Menger sponge dissolves and reforms. */
(() => {
  'use strict';
  const NS='http://www.w3.org/2000/svg';
  const mounted=new WeakSet();
  function polygon(points, className) {
    const element=document.createElementNS(NS,'polygon');
    element.setAttribute('points',points.map(p=>p.join(',')).join(' '));
    element.setAttribute('class',className);
    return element;
  }
  function sponge() {
    const svg=document.createElementNS(NS,'svg');
    svg.setAttribute('viewBox','-58 -48 116 96');
    svg.setAttribute('class','project-loading-figure');
    svg.setAttribute('aria-hidden','true');
    svg.setAttribute('focusable','false');
    // Remove the middle cross of a 3×3×3 cube: twenty retained cells.
    const cells=[];
    for(let x=0;x<3;x++)for(let y=0;y<3;y++)for(let z=0;z<3;z++){
      if([x,y,z].filter(n=>n===1).length<2)cells.push({x,y,z});
    }
    cells.sort((a,b)=>(a.x+a.y)-(b.x+b.y) || a.z-b.z);
    cells.forEach(({x,y,z},index)=>{
      const cx=(x-y)*10, cy=(x+y-2)*5-(z-1)*11;
      const group=document.createElementNS(NS,'g');
      group.setAttribute('class','project-loading-voxel');
      const driftX=cx*1.05+(index%2?-8:8), driftY=cy*.85+(index%3-1)*8;
      group.style.setProperty('--sponge-x',`${driftX.toFixed(1)}px`);
      group.style.setProperty('--sponge-y',`${driftY.toFixed(1)}px`);
      group.style.setProperty('--sponge-delay',`${(-index*.026).toFixed(3)}s`);
      const top=[cx,cy-10], right=[cx+9,cy-5], middle=[cx,cy], left=[cx-9,cy-5];
      group.append(
        polygon([top,right,middle,left],'project-loading-top'),
        polygon([left,middle,[cx,cy+10],[cx-9,cy+5]],'project-loading-left'),
        polygon([middle,right,[cx+9,cy+5],[cx,cy+10]],'project-loading-right'));
      svg.append(group);
    });
    return svg;
  }
  function mount(host) {
    if(mounted.has(host))return;
    host.classList.add('project-loading');
    host.setAttribute('role','status');host.setAttribute('aria-live','polite');host.setAttribute('aria-atomic','true');
    const copy=document.createElement('div');copy.className='project-loading-copy';
    const title=document.createElement('div');title.className='project-loading-title';title.textContent='Reading your project';
    const detail=document.createElement('div');detail.className='project-loading-detail';
    copy.append(title,detail);host.replaceChildren(sponge(),copy);mounted.add(host);
  }
  window.ItineraryLoading={
    set(active,message='',host=document.querySelector('[data-project-loading]')) {
      if(!host)return;
      if(!active){host.hidden=true;host.removeAttribute('aria-busy');return;}
      mount(host);host.querySelector('.project-loading-detail').textContent=message;
      host.hidden=false;host.setAttribute('aria-busy','true');
    }
  };
})();
