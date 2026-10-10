/* grex — set before the first paint (loaded synchronously in <head>). One look: the white sheet; there are no themes.
 * ?mode=light|dark forces a colour scheme (data-mode) for the few surfaces that still follow the system. */
(function () {
  'use strict';
  var root = document.documentElement;
  root.setAttribute('data-theme', 'clean');
  var params = new URLSearchParams(location.search);
  var mode = params.get('mode');
  if (mode === 'light' || mode === 'dark') root.setAttribute('data-mode', mode);
  try { localStorage.removeItem('itinerary.theme'); } catch (e) { /* storage blocked: fine */ }
  // the graph view is one white sheet: flag it before the first paint, so a dark system shows no dark flash
  // while app.js is still loading (style.css: html[data-graph-boot])
  var view = params.get('view');
  try { if (view ? view === 'graph' : localStorage.getItem('itinerary.view') === 'graph') root.setAttribute('data-graph-boot', ''); } catch (e) { /* fine */ }
})();
