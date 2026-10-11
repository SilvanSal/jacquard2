/* Same deterministic geometry as the tests, isolated from input, layout and animation. */
'use strict';
importScripts('helix.js');
self.onmessage = (e) => {
  try {
    const R = e.data.rels.length ? self.ItineraryHelix.starRoutes(e.data) : { routes: [], drawn: [], crossings: 0 };
    const { rim, ...result } = R; // functions cannot cross the worker boundary
    self.postMessage({ result });
  } catch (error) { self.postMessage({ error: String(error.message || error) }); }
};
