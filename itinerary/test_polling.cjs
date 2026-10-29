/* Exercise the production refresh gate: slow scans must not fill the browser's connection pool. */
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
function harness(){
  const source=fs.readFileSync(require.resolve('./app.js'),'utf8');
  const start=source.indexOf('  let pollPending = null;'), end=source.indexOf('  async function pollState()',start);
  assert.ok(start>0 && end>start);
  const pending=[];
  const context=vm.createContext({pollState(){return new Promise((resolve,reject)=>pending.push({resolve,reject}));}});
  vm.runInContext(source.slice(start,end)+'this.refresh=poll;',context);
  return {refresh:context.refresh,pending};
}
test('slow state requests are shared by interval ticks and explicit refreshes until completion',async()=>{
  const h=harness(), first=h.refresh();
  for(let i=0;i<20;i++)assert.equal(h.refresh(),first);
  assert.equal(h.pending.length,1);
  h.pending[0].resolve();await first;
  const next=h.refresh();assert.notEqual(next,first);assert.equal(h.pending.length,2);
  h.pending[1].resolve();await next;
});
test('an unexpected refresh failure releases the gate for a subsequent attempt',async()=>{
  const h=harness(), first=h.refresh();h.pending[0].reject(new Error('render failed'));
  await assert.rejects(first,/render failed/);
  const next=h.refresh();assert.equal(h.pending.length,2);h.pending[1].resolve();await next;
});
