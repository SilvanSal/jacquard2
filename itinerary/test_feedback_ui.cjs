const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');

// Run the actual widget and send/transcription handlers with local HTTP and DOM boundaries mocked.
function widgetHarness() {
  const nodes = new Map(), calls = [], listeners = {};
  const element = () => ({ value: '', hidden: false, disabled: false, dataset: {},
    setAttribute() {}, focus() {}, addEventListener(type, fn) { this[type] = fn; } });
  const widget = element();
  Object.defineProperty(widget, 'innerHTML', { set(html) {
    this.markup = html;
    for (const match of html.matchAll(/class="(fb-[\w-]+)"/g)) nodes.set('.' + match[1], element());
    nodes.set('textarea', element());
  } });
  widget.querySelector = selector => nodes.get(selector);
  const context = vm.createContext({
    window: { addEventListener(type, fn) { listeners[type] = fn; } },
    document: { styleSheets: [], createElement: () => widget, body: { appendChild() {} } },
    location: { href: 'http://127.0.0.1:8805/itinerary/', search: '' }, navigator: {},
    crypto: { randomUUID: () => 'note-id' }, URLSearchParams, ArrayBuffer, DataView, Uint8Array,
    btoa: s => Buffer.from(s, 'binary').toString('base64'), setTimeout, clearTimeout,
    fetch: async (url, options) => {
      if (!options) return { ok: false }; // font requests
      const body = JSON.parse(options.body); calls.push(body);
      if (body.operation === 'save' && context.failSend) {
        context.failSend = false;
        return { ok: false, status: 500, json: async () => ({ ok: false, error: 'Temporary write failure' }) };
      }
      return { ok: true, json: async () => ({ ok: true, text: 'Spoken feedback', speech: { available: true } }) };
    }
  });
  let source = fs.readFileSync(require.resolve('./feedback-ui.js'), 'utf8');
  source = source.replace('window.ItineraryFeedback = {init};', `window.ItineraryFeedback = {init, transcribe,
    seed(values) { clip=values.clip || null; snapshot=values.snapshot || null; speech={available:true}; controls(); }};`);
  vm.runInContext(source, context);
  const api = context.window.ItineraryFeedback;
  api.init({ config: () => ({ testing: true, token: 'local-token' }), stateParam: () => 'demo/state.json' });
  return { api, nodes, widget, calls, listeners, context };
}

test('transcription appears in the editable text field and Send stores the edited note with its context', async () => {
  const h = widgetHarness(), text = h.nodes.get('textarea'), send = h.nodes.get('.fb-send');
  const snapshot = { html: '<html>captured page</html>', context: { url: 'record-start' }, state: { stage: 'research' } };
  text.value = 'Typed feedback';
  h.api.seed({ clip: { id: 'recording-id', saved: true, transcribed: false }, snapshot });
  await h.api.transcribe();
  assert.equal(text.value, 'Typed feedback\n\nSpoken feedback');
  assert.equal(text.disabled, false);
  text.value = 'Edited transcription'; text.oninput();
  await send.onclick();
  const saved = h.calls.find(c => c.operation === 'save');
  assert.equal(saved.text, 'Edited transcription'); assert.equal(saved.recording, 'recording-id');
  assert.deepEqual(saved.snapshot, snapshot); assert.equal('photo' in saved, false);
  assert.equal(text.value, ''); assert.equal(send.disabled, true);
});

test('a failed Send retains the draft and retries the identical note rather than losing or duplicating it', async () => {
  const h = widgetHarness(), text = h.nodes.get('textarea'), send = h.nodes.get('.fb-send');
  text.value = 'Keep this feedback'; h.api.seed({ snapshot: { html: '<html>original page</html>' } });
  h.context.failSend = true;
  await send.onclick();
  assert.equal(text.value, 'Keep this feedback'); assert.equal(text.disabled, true); assert.equal(send.disabled, false);
  await send.onclick();
  const attempts = h.calls.filter(c => c.operation === 'save');
  assert.equal(attempts.length, 2); assert.deepEqual(attempts[0], attempts[1]);
  assert.equal(text.value, ''); assert.equal(text.disabled, false);
});

test('the Record button also retries a failed transcription without adding another control', async () => {
  const h = widgetHarness(), record = h.nodes.get('.fb-record');
  h.api.seed({ clip: { id: 'recording-id', saved: true, transcribed: false }, snapshot: {} });
  assert.equal(record.disabled, false); assert.equal(record.textContent, 'Retry transcription');
  await record.onclick();
  assert.equal(h.nodes.get('textarea').value, 'Spoken feedback');
  assert.equal(h.calls.filter(c => c.operation === 'transcribe').length, 1);
  assert.equal(record.disabled, true); // send this recording before starting another note
});
