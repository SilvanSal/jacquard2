/* Curved connection search never runs on the UI thread. One request at a time; a new camera/hover cancels the old
 * worker rather than queuing stale searches behind it. Plain message data also makes this testable without a DOM. */
(() => {
  'use strict';
  const workerURL = typeof document !== 'undefined' ? new URL('routing-worker.js', document.currentScript.src).href : 'routing-worker.js';
  function create(factory = (url) => new Worker(url), timeoutMs = 4000) {
    let worker = null, serial = 0, timer = null;
    const cancel = () => { serial++; clearTimeout(timer); if (worker) worker.terminate(); worker = null; };
    return {
      cancel,
      request(input, done) {
        cancel();
        const id = serial;
        try { worker = factory(workerURL); } catch (e) { done(null); return; }
        const current = worker;
        const finish = (result) => {
          if (serial !== id || worker !== current) return;
          cancel(); done(result);
        };
        current.onmessage = (e) => finish(e.data.error ? null : e.data.result);
        current.onerror = () => finish(null);
        timer = setTimeout(() => finish(null), timeoutMs);
        try { current.postMessage(input); } catch (e) { finish(null); }
      },
    };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { create };
  if (typeof window !== 'undefined') window.ItineraryRouting = { create };
})();
