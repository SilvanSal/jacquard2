/* Itinerary — the page's look (material theme). Loaded synchronously in <head> so the first paint already has it.
 * <html data-theme="clean|linen|card|riso">; ?theme=… in the URL wins, then the saved choice, then the default.
 * Light / dark follow the system; ?mode=light|dark forces one (data-mode). app.js draws the switcher. */
(function () {
  'use strict';
  var THEMES = [
    { id: 'linen', name: 'Linen', hint: 'Undyed linen, indigo and madder; at night, indigo cloth with weld-yellow thread' },
    { id: 'card', name: 'Card', hint: 'A punched loom card: manila stock, carbon ink, saffron flags' },
    { id: 'riso', name: 'Riso', hint: 'A risograph print: paper grain, blue / pink / green inks, halftone' },
    { id: 'clean', name: 'Clean', hint: 'Plain and neutral' },
  ];
  var DEFAULT = 'linen';
  var KEY = 'itinerary.theme';
  var root = document.documentElement;
  var known = function (t) { return THEMES.some(function (x) { return x.id === t; }); };
  var params = new URLSearchParams(location.search);
  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) { /* storage blocked: fine */ }
  var fromUrl = params.get('theme');
  var current = known(fromUrl) ? fromUrl : known(saved) ? saved : DEFAULT;
  root.setAttribute('data-theme', current);
  var mode = params.get('mode');
  if (mode === 'light' || mode === 'dark') root.setAttribute('data-mode', mode);
  // the graph view is one white sheet: flag it before the first paint, so a dark system shows no dark flash
  // while app.js is still loading (style.css: html[data-graph-boot])
  var view = params.get('view');
  try { if (view ? view === 'graph' : localStorage.getItem('itinerary.view') === 'graph') root.setAttribute('data-graph-boot', ''); } catch (e) { /* fine */ }

  window.ItineraryTheme = {
    list: THEMES,
    get: function () { return current; },
    set: function (t) {
      if (!known(t)) return;
      current = t;
      root.setAttribute('data-theme', t);
      try { localStorage.setItem(KEY, t); } catch (e) { /* not remembered: fine */ }
      // keep a ?theme= already in the address in step, so a reload shows the same look
      var p = new URLSearchParams(location.search);
      if (p.has('theme')) {
        p.set('theme', t);
        history.replaceState(history.state, '', location.pathname + '?' + p.toString().replace(/%2F/gi, '/'));
      }
    },
  };
})();
