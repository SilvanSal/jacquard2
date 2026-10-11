/* Quick testing notes. Local save, frozen page context, optional photo and offline speech.
 * Testing mode only: inert (no button, no DOM, no handlers) unless the page server runs with --testing. */
(() => {
  'use strict';
  const MAX_SECONDS = 120;
  let api, el, speech, css = '', readyCSS, opened = false, busy = false, recording = null;
  let clip = null, snapshot = null, photo = null, photoContext = null, entryId = null, pendingSave = null;
  const uuid = () => crypto.randomUUID();
  const b64 = (buffer) => {
    const bytes = new Uint8Array(buffer); let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(text);
  };
  function wav(chunks, rate) {
    const length = chunks.reduce((n, chunk) => n + chunk.length, 0);
    const buffer = new ArrayBuffer(44 + length * 2), view = new DataView(buffer);
    const word = (offset, text) => [...text].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
    word(0, 'RIFF'); view.setUint32(4, 36 + length * 2, true); word(8, 'WAVE'); word(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true);
    view.setUint16(34, 16, true); word(36, 'data'); view.setUint32(40, length * 2, true);
    let offset = 44;
    for (const chunk of chunks) for (const raw of chunk) {
      const value = Math.max(-1, Math.min(1, raw));
      view.setInt16(offset, Math.round(value * (value < 0 ? 32768 : 32767)), true); offset += 2;
    }
    return buffer;
  }
  async function post(body) {
    if (!api.config()) await api.reloadConfig();
    const config = api.config();
    if (!config) throw new Error('Saving needs the local page server. Your draft is still here.');
    const response = await fetch('/__feedback', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Itinerary-Token': config.token},
      body: JSON.stringify({state: api.stateParam(), ...body})});
    const result = await response.json();
    if (!response.ok || !result.ok) {
      if (response.status === 403) await api.reloadConfig();
      throw new Error(result.error || 'Feedback could not be saved. Your draft is still here.');
    }
    return result;
  }
  function status(text, error = false) {
    el.status.textContent = text; el.status.dataset.error = error ? 'true' : 'false';
  }
  function controls() {
    el.save.disabled = busy || !!recording || (!el.text.value.trim() && !clip);
    el.text.disabled = !!pendingSave;
    el.record.disabled = busy || !!clip || !speech || !speech.available;
    el.record.textContent = recording ? '■ Stop' : '● Record';
    el.record.setAttribute('aria-pressed', String(!!recording));
    el.photo.disabled = busy || !!recording;
    el.retry.hidden = !clip || clip.transcribed;
    el.retry.disabled = busy || !speech || !speech.available;
    el.download.hidden = !clip;
    el.removePhoto.hidden = !photo;
    el.photoPreview.hidden = !photo;
    if (photo) el.photoPreview.src = 'data:image/jpeg;base64,' + photo;
    el.text.maxLength = 16000;
  }
  async function styles() {
    let text = [...document.styleSheets].map((sheet) => {
      try { return [...sheet.cssRules].map(rule => rule.cssText).join('\n'); } catch (_) { return ''; }
    }).join('\n');
    // Bundle our small self-hosted fonts so snapshots open independently of the project.
    for (const filename of ['Geist-var.woff2', 'GeistMono-var.woff2']) {
      try {
        const response = await fetch('fonts/' + filename);
        if (response.ok) text = text.replaceAll('fonts/' + filename, 'data:font/woff2;base64,' + b64(await response.arrayBuffer()));
      } catch (_) { /* System font remains usable if offline assets are unavailable. */ }
    }
    css = text;
  }
  function freezePage() {
    const state = api.state();
    if (!state) throw new Error('The page is still loading. Try again in a moment.');
    const root = document.documentElement.cloneNode(true);
    root.querySelectorAll('#feedback-widget,script,link,base,meta,iframe,object,embed').forEach(node => node.remove());
    // Preserve what was visible, not live controls or executable attributes.
    const originals = [...document.querySelectorAll('input,textarea,select')].filter(node => !node.closest('#feedback-widget'));
    root.querySelectorAll('input,textarea,select').forEach((node, i) => {
      const original = originals[i], span = document.createElement('span');
      span.className = node.className;
      span.textContent = original ? (original.type === 'password' ? '[hidden]' : original.type === 'checkbox' ? (original.checked ? '☑' : '☐') : original.value) : '';
      node.replaceWith(span);
    });
    root.querySelectorAll('*').forEach(node => {
      for (const attr of [...node.attributes]) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on') || ['srcdoc', 'action', 'formaction', 'srcset'].includes(name)) node.removeAttribute(attr.name);
        if (['href', 'xlink:href', 'src'].includes(name) && !attr.value.startsWith('#') && !/^data:image\/(png|jpeg);base64,/.test(attr.value)) node.removeAttribute(attr.name);
      }
      if (node.tagName === 'BUTTON') node.setAttribute('disabled', '');
    });
    // Translate scrolled panels to retain the visible portion without snapshot JavaScript.
    const scrolls = [];
    for (const id of ['master', 'detail', 'pv-sheet', 'graph']) {
      const node = document.getElementById(id), clone = root.querySelector('#' + id);
      if (!node || !clone) continue;
      scrolls.push({id, x: node.scrollLeft, y: node.scrollTop});
      if ((node.scrollTop || node.scrollLeft) && clone.firstElementChild) {
        const wrapper = document.createElement('div');
        while (clone.firstChild) wrapper.appendChild(clone.firstChild);
        wrapper.style.transform = `translate(${-node.scrollLeft}px, ${-node.scrollTop}px)`;
        clone.appendChild(wrapper);
      }
    }
    const style = document.createElement('style'); style.textContent = css + '\n*{animation:none!important;transition:none!important}';
    root.querySelector('head').appendChild(style);
    const params = Object.fromEntries(new URLSearchParams(location.search));
    const context = {url: location.href, title: document.title, captured_at: new Date().toISOString(),
      view: document.getElementById('app')?.dataset.view, params, viewport: {width: innerWidth, height: innerHeight, device_pixel_ratio: devicePixelRatio},
      scroll: {x: scrollX, y: scrollY, panels: scrolls}, theme: document.documentElement.dataset.theme,
      mode: document.documentElement.dataset.mode, selected_elements: api.selection(), navigation: api.navigation(),
      visible_text: document.getElementById('app')?.innerText || ''};
    return {html: root.outerHTML, context, state: JSON.parse(JSON.stringify(state))};
  }
  async function refresh() {
    try {
      const result = await post({operation: 'status'}); speech = result.speech;
      el.folder.textContent = result.folder;
      el.history.replaceChildren();
      for (const item of result.history.slice(0, 5).reverse()) {
        const note = document.createElement('div'); note.className = 'fb-note';
        const text = document.createElement('p'); text.textContent = item.text || 'Audio feedback';
        const time = document.createElement('small'); time.textContent = 'Saved · ' + new Date(item.created_at).toLocaleString();
        const make = document.createElement('button'); make.type = 'button'; make.className = 'link'; make.textContent = 'make this a change';
        const detail = document.createElement('details'), summary = document.createElement('summary'); summary.textContent = 'reproduction';
        const label = document.createElement('label'), intermittent = document.createElement('input'); intermittent.type = 'checkbox';
        label.append(intermittent, document.createTextNode(' Happens intermittently')); detail.append(summary, label);
        make.addEventListener('click', async () => {
          make.disabled = true;
          try {
            const response = await fetch('/__changes', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Itinerary-Token': api.config().token},
              body: JSON.stringify({operation: 'feedback-change', feedback: item.id, state: api.stateParam(), intermittent: intermittent.checked})});
            const result = await response.json();
            if (!response.ok || !result.ok) throw new Error(result.error || 'Could not make the change');
            open(false); window.ItineraryChanges?.fromFeedback(result.change, make);
          } catch (error) { status(error.message, true); } finally { make.disabled = false; }
        });
        note.append(text, time, make, detail); el.history.appendChild(note);
      }
      el.speech.textContent = speech.available ? 'Offline speech · ' + speech.model : speech.error;
    } catch (error) { el.speech.textContent = error.message; }
    controls();
  }
  function open(value) {
    opened = value; el.panel.hidden = !value; el.launch.hidden = value;
    el.launch.setAttribute('aria-expanded', String(value));
    if (value) {
      refresh(); el.text.focus();
      // say so before the click when the browser will refuse the microphone anyway
      micBlocked().then((blocked) => { if (blocked && opened && !recording && !clip) status('The microphone is blocked in this browser. ' + ELSEWHERE); });
    } else el.launch.focus();
  }
  // Why recording cannot start, in words that do not blame the tester: a "denied" permission is often the browser's
  // own policy (the Claude app's built-in browser never grants the microphone), not a declined prompt.
  const ELSEWHERE = 'To record, open this page in Chrome or Edge: ' + location.href + ' — you can still type feedback here.';
  function micProblem(error) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') return 'The microphone is blocked in this browser. ' + ELSEWHERE;
    if (error.name === 'NotFoundError' || error.name === 'OverconstrainedError') return 'No microphone was found. Connect one and try again, or type feedback.';
    if (error.name === 'NotReadableError' || error.name === 'AbortError') return 'The microphone is in use by another app or blocked by Windows privacy settings. Close that app (or allow the microphone for this browser) and try again.';
    return 'Could not record: ' + error.message;
  }
  async function micBlocked() {
    try { return (await navigator.permissions.query({name: 'microphone'})).state === 'denied'; } catch (_) { return false; }
  }
  async function startRecording() {
    if (busy || clip || recording) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
      status('Recording is unavailable in this browser. Text feedback still works.', true); return;
    }
    busy = true; controls(); status('Waiting for microphone permission…');
    let stream, context;
    try {
      // Request from the click itself; retain the page being commented on before any navigation.
      await readyCSS;
      const frozen = freezePage();
      stream = await navigator.mediaDevices.getUserMedia({audio: {channelCount: 1, echoCancellation: true}, video: false});
      context = new AudioContext({sampleRate: 16000});
      await context.audioWorklet.addModule('feedback-audio.js');
      await context.resume();
      const source = context.createMediaStreamSource(stream), node = new AudioWorkletNode(context, 'feedback-pcm');
      const chunks = [], maxFrames = Math.floor(context.sampleRate * MAX_SECONDS);
      let count = 0;
      node.port.onmessage = (event) => {
        if (event.data.samples) {
          const chunk = event.data.samples.subarray(0, Math.max(0, maxFrames - count));
          if (chunk.length) { chunks.push(chunk); count += chunk.length; }
          if (count >= maxFrames && recording) stopRecording();
        } else if (event.data.done && recording?.flushed) recording.flushed();
      };
      source.connect(node); node.connect(context.destination); // Worklet output is silence.
      snapshot = frozen;
      recording = {stream, context, source, node, chunks, started: Date.now(), timer: null, stopping: false};
      recording.timer = setInterval(() => {
        if (!recording) return;
        const seconds = Math.floor((Date.now() - recording.started) / 1000);
        status(`Recording · ${seconds}s / 120s · page captured at start`);
        if (seconds >= MAX_SECONDS) stopRecording();
      }, 500);
      stream.getAudioTracks().forEach(track => track.addEventListener('ended', () => { if (recording && !recording.stopping) stopRecording(); }));
      status('Recording · speak your feedback, then Stop.');
    } catch (error) {
      if (stream) stream.getTracks().forEach(track => track.stop());
      if (context) context.close();
      status(micProblem(error), true);
    } finally { busy = false; controls(); }
  }
  async function stopRecording() {
    if (!recording || recording.stopping) return;
    const active = recording; active.stopping = true;
    busy = true; controls(); clearInterval(active.timer); status('Saving recording…');
    try {
      active.source.disconnect();
      await new Promise(resolve => {
        const timeout = setTimeout(resolve, 1000);
        active.flushed = () => { clearTimeout(timeout); resolve(); };
        active.node.port.postMessage('flush');
      });
      active.node.disconnect(); active.stream.getTracks().forEach(track => track.stop());
      await active.context.close(); recording = null;
      clip = {id: uuid(), buffer: wav(active.chunks, active.context.sampleRate), saved: false, transcribed: false};
      await uploadRecording();
      await transcribe();
    } catch (error) { status(error.message + ' The recording remains in this panel; download it before reloading.', true); }
    finally {
      active.stream.getTracks().forEach(track => track.stop());
      if (active.context.state !== 'closed') active.context.close();
      recording = null; busy = false; controls();
    }
  }
  async function uploadRecording() {
    if (!clip || clip.saved) return;
    await post({operation: 'record', id: clip.id, audio: b64(clip.buffer), snapshot});
    clip.saved = true;
  }
  async function transcribe() {
    if (!clip || clip.transcribed) return;
    status('Transcribing locally… your recording is saved.');
    const result = await post({operation: 'transcribe', recording: clip.id});
    el.text.value = [el.text.value.trim(), result.text.trim()].filter(Boolean).join('\n\n');
    clip.transcribed = true; status('Transcript ready. Edit it if needed, then Save.');
  }
  async function retry() {
    if (busy || !clip) return;
    busy = true; controls();
    try { await uploadRecording(); await transcribe(); } catch (error) { status(error.message, true); }
    finally { busy = false; controls(); }
  }
  async function takePhoto() {
    if (busy) return;
    if (!navigator.mediaDevices?.getDisplayMedia) { el.upload.click(); return; }
    let stream; busy = true; controls(); el.widget.style.visibility = 'hidden';
    try {
      // Native surface chooser is required by the browser; there is no continuous screen capture.
      stream = await navigator.mediaDevices.getDisplayMedia({video: true, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include'});
      const video = document.createElement('video'); video.muted = true; video.srcObject = stream;
      await video.play();
      if (!video.videoWidth) await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('No image arrived from the selected surface.')), 5000);
        video.onloadeddata = () => { clearTimeout(timer); resolve(); };
      });
      const canvas = document.createElement('canvas'), scale = Math.min(1, 1920 / video.videoWidth);
      canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale);
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      photo = canvas.toDataURL('image/jpeg', .85).split(',')[1];
      photoContext = {captured_at: new Date().toISOString(), page_url: location.href, kind: 'user-selected surface',
        surface: stream.getVideoTracks()[0]?.getSettings().displaySurface || 'unknown'};
      // Photo establishes the page context for a text note; recorded notes keep their start context.
      if (!clip) { await readyCSS; snapshot = freezePage(); }
      status('Photo attached. Check the preview, then Save.');
    } catch (error) {
      status(error.name === 'NotAllowedError' ? 'Photo capture cancelled. The page snapshot will still be saved.' : 'This browser could not capture a photo. Use Attach image instead.', true);
      el.attach.hidden = false;
    } finally { if (stream) stream.getTracks().forEach(track => track.stop()); el.widget.style.visibility = ''; busy = false; controls(); }
  }
  async function uploadPhoto(file) {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) {
      status('Choose a PNG, JPEG or WebP image up to 8 MB.', true); return;
    }
    busy = true; controls();
    let url;
    try {
      const image = new Image(); url = URL.createObjectURL(file); image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas'), scale = Math.min(1, 1920 / Math.max(image.width, image.height));
      canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      photo = canvas.toDataURL('image/jpeg', .85).split(',')[1];
      photoContext = {captured_at: new Date().toISOString(), page_url: location.href, kind: 'uploaded image; page association is user-reported'};
      if (!clip) { await readyCSS; snapshot = freezePage(); }
      status('Image attached. The page snapshot is also included.');
    } catch (error) { status('That image could not be opened. Your text is still here.', true); }
    finally { if (url) URL.revokeObjectURL(url); busy = false; el.upload.value = ''; controls(); }
  }
  async function save() {
    if (busy || recording) return;
    busy = true; controls(); status('Saving feedback…');
    try {
      if (!pendingSave) {
        await readyCSS;
        if (clip) await uploadRecording();
        if (!snapshot) snapshot = freezePage();
        entryId ||= uuid();
        pendingSave = {operation: 'save', id: entryId, text: el.text.value, snapshot,
          ...(clip ? {recording: clip.id} : {}), ...(photo ? {photo, photo_context: photoContext} : {})};
      }
      controls();
      await post(pendingSave);
      el.text.value = ''; clip = snapshot = photo = photoContext = entryId = pendingSave = null;
      status('Saved locally with the page snapshot.'); await refresh();
    } catch (error) { status(error.message + ' Retry Save to safely resend the same note.', true); }
    finally { busy = false; controls(); }
  }
  function init(input) {
    if (api || !input || !input.config || !(input.config() || {}).testing) return;
    api = input;
    const widget = document.createElement('aside'); widget.id = 'feedback-widget'; widget.className = 'fb-widget';
    widget.innerHTML = `<button class="fb-launch" type="button" aria-expanded="false" aria-controls="feedback-panel">Feedback</button>
      <section id="feedback-panel" class="fb-panel" role="region" aria-label="Testing feedback" hidden>
        <header><strong>Testing feedback</strong><button type="button" class="fb-close" aria-label="Minimize feedback">−</button></header>
        <div class="fb-history" aria-label="Recently saved feedback"></div>
        <label class="fb-label" for="feedback-text">What did you notice?</label>
        <textarea id="feedback-text" rows="3" placeholder="Something confusing, broken, or worth improving…"></textarea>
        <div class="fb-tools"><button type="button" class="fb-record" aria-pressed="false">● Record</button><button type="button" class="fb-photo">▣ Photo</button><button type="button" class="fb-save">Save</button></div>
        <p class="fb-status" role="status" aria-live="polite">Page snapshot included automatically. Nothing is sent to an agent.</p>
        <img class="fb-photo-preview" alt="Attached feedback photo" hidden>
        <div class="fb-extra"><button type="button" class="fb-retry" hidden>Retry transcription</button><button type="button" class="fb-download" hidden>Download recording</button><button type="button" class="fb-remove-photo" hidden>Remove photo</button><button type="button" class="fb-attach" hidden>Attach image</button></div>
        <details><summary>Saved context and recordings</summary><p>Text captures the current page when you Save; a recording captures it at Record, and a photo at capture. Notes stay local.</p><p class="fb-speech"></p><p class="fb-folder"></p><button type="button" class="fb-open-folder">Open feedback folder</button><button type="button" class="fb-upload-button">Attach image</button></details>
        <input class="fb-upload" type="file" accept="image/png,image/jpeg,image/webp" hidden>
      </section>`;
    document.body.appendChild(widget);
    const get = cls => widget.querySelector('.fb-' + cls);
    el = {widget, panel: get('panel'), launch: get('launch'), text: widget.querySelector('textarea'), status: get('status'),
      save: get('save'), record: get('record'), photo: get('photo'), retry: get('retry'), download: get('download'),
      removePhoto: get('remove-photo'), photoPreview: get('photo-preview'), upload: get('upload'), attach: get('attach'),
      history: get('history'), speech: get('speech'), folder: get('folder')};
    get('launch').onclick = () => open(true); get('close').onclick = () => open(false);
    el.save.onclick = save; el.record.onclick = () => recording ? stopRecording() : startRecording();
    el.photo.onclick = takePhoto; el.retry.onclick = retry; el.text.oninput = controls;
    el.removePhoto.onclick = () => { if (busy) return; photo = photoContext = null; if (!clip) snapshot = null; controls(); };
    el.upload.onchange = () => uploadPhoto(el.upload.files[0]);
    get('upload-button').onclick = el.attach.onclick = () => el.upload.click();
    get('open-folder').onclick = async () => { try { await post({operation: 'open'}); } catch (error) { status(error.message, true); } };
    el.download.onclick = () => {
      if (!clip) return; const url = URL.createObjectURL(new Blob([clip.buffer], {type: 'audio/wav'}));
      const link = document.createElement('a'); link.href = url; link.download = 'feedback-recording.wav'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    };
    widget.addEventListener('keydown', event => {
      if (event.key === 'Escape' && opened) { event.preventDefault(); event.stopPropagation(); open(false); }
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !el.save.disabled) { event.preventDefault(); save(); }
    });
    window.addEventListener('beforeunload', event => {
      if (recording || clip || el.text.value.trim() || pendingSave) { event.preventDefault(); event.returnValue = ''; }
    });
    readyCSS = styles(); controls();
  }
  window.ItineraryFeedback = {init};
})();
