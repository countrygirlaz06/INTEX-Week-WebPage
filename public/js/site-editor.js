// Site Content editor. Everything here is an enhancement: without JavaScript the form still saves,
// publishes and previews with ordinary buttons.
//  - Autosave: a couple of seconds after typing stops, the draft is saved (and the status says so).
//    The draft is never published by autosave; only the Publish button does that.
//  - A warning before leaving with unsaved typing; Ctrl/Cmd+S saves the draft.
//  - Character counters, growing text boxes, and fields that only apply sometimes (business profile).
//  - The photo picker: browse the library and the site's photos, or upload one, without leaving.
(function () {
  // Selects that apply as soon as they change (list status filter, history "compared with").
  document.querySelectorAll('select[data-autosubmit]').forEach((select) => {
    select.addEventListener('change', () => select.form.requestSubmit ? select.form.requestSubmit() : select.form.submit());
  });

  // Put the cursor in a chosen box when the page opens (e.g. the title of a new item).
  const focusTarget = document.querySelector('[data-focus-on-load]');
  if (focusTarget) focusTarget.focus();

  const form = document.querySelector('[data-site-editor]');
  if (!form) return; // not the editor page
  const editable = form.dataset.editable === 'yes'; // false for viewers: preview only, no saving
  // The save status line, and the hidden draft revision number sent with every save.
  const status = document.querySelector('[data-save-status]');
  const rev = form.querySelector('[data-rev]');

  // ---- counters and growing text boxes ------------------------------------------------------
  // Updates a box's "123 / 300" counter, turning it amber near the limit and red over it.
  function count(input) {
    const out = document.querySelector(`[data-count-for="${input.id}"]`);
    if (!out) return;
    const max = Number(out.dataset.max);
    out.textContent = `${input.value.length.toLocaleString('en-US')} / ${max.toLocaleString('en-US')}`;
    out.classList.toggle('over', input.value.length > max);
    out.classList.toggle('near', input.value.length <= max && input.value.length > max * 0.9);
  }
  // Makes a text box as tall as its text (up to 900px), so long stories don't need inner scrolling.
  function grow(area) {
    area.style.height = 'auto';
    area.style.height = `${Math.min(area.scrollHeight + 2, 900)}px`;
  }
  form.querySelectorAll('input[type=text], textarea').forEach((input) => count(input));
  form.querySelectorAll('textarea[data-autogrow]').forEach((area) => { grow(area); area.addEventListener('input', () => grow(area)); });
  // One-line fields shown as wrapping boxes: Enter does nothing, and pasted line breaks become spaces.
  form.querySelectorAll('textarea[data-single-line]').forEach((area) => {
    area.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
    area.addEventListener('input', () => { if (/\n/.test(area.value)) area.value = area.value.replace(/\s*\n\s*/g, ' '); });
  });

  // ---- fields shown only for some choices (e.g. the business profile when Type = business) --------
  // Each [data-show-if] holds a rule like {"kind":"business"}; hide fields whose rule doesn't
  // match, and hide a whole section when all its fields are hidden.
  function applyShowIf() {
    form.querySelectorAll('[data-show-if]').forEach((wrap) => {
      const rule = JSON.parse(wrap.dataset.showIf);
      wrap.hidden = !Object.entries(rule).every(([name, want]) => (form.elements[name] && form.elements[name].value) === want);
    });
    form.querySelectorAll('.site-section').forEach((section) => {
      const fields = section.querySelectorAll('.site-field');
      section.hidden = fields.length > 0 && [...fields].every((f) => f.hidden);
    });
  }
  applyShowIf();

  // ---- the title in the page heading follows the title field ----------------------------------
  const titleInput = form.querySelector('[data-title-input]');
  const liveTitle = document.querySelector('[data-live-title]');
  if (titleInput && liveTitle) titleInput.addEventListener('input', () => { liveTitle.textContent = titleInput.value.trim() || 'Untitled'; });

  // ---- photo fields: preview follows the menu ------------------------------------------------
  // Shows the preview of the photo chosen in a photo field's menu (or "no photo").
  function showPhoto(field) {
    const select = field.querySelector('[data-image-select]');
    const img = field.querySelector('[data-image-preview]');
    const none = field.querySelector('[data-image-none]');
    const opt = select.selectedOptions[0];
    const src = opt && opt.dataset.src;
    img.hidden = !src; none.hidden = Boolean(src);
    if (src) img.src = src;
    field.querySelector('[data-image-frame]').classList.toggle('empty', !src);
  }
  form.querySelectorAll('[data-image-field]').forEach((field) => {
    const select = field.querySelector('[data-image-select]');
    select.addEventListener('change', () => {
      showPhoto(field);
      const opt = select.selectedOptions[0];
      const alt = field.querySelector('[data-alt-input]');
      if (opt && opt.dataset.alt && alt && !alt.value) alt.value = opt.dataset.alt; // library photos bring their description
    });
  });

  // ---- photo framing (stories, news): drag the photo anywhere, zoom in or out ---------------------
  // Saved as "c x y zoom": the photo is first fitted whole inside the card shape (object-fit:
  // contain), then moved x% / y% of the box and scaled by zoom%. lib/format.js photoStyle draws
  // the same thing on the public cards and story page. Empty = the default (fills the card, centred).
  form.querySelectorAll('[data-adjust]').forEach((panel) => {
    const field = panel.closest('[data-image-field]');
    const input = panel.querySelector('[data-frame-input]');
    const box = field.querySelector('[data-adjust-frame]');
    const img = field.querySelector('[data-image-preview]');
    const zoomInput = panel.querySelector('[data-adjust-zoom]');
    const m = /^c (-?\d+) (-?\d+) (\d+)$/.exec(input.value || '');
    let fr = m ? { x: Number(m[1]), y: Number(m[2]), zoom: Number(m[3]) } : null; // null = default
    let shown = img.getAttribute('src') || '';
    const MIN_ZOOM = 60;

    // Zoom (of the whole photo) at which it just fills the box: what the default view shows.
    function coverZoom() {
      const r = box.getBoundingClientRect();
      const ia = img.naturalWidth / img.naturalHeight;
      const ba = r.width / r.height;
      if (!ia || !ba) return 100;
      return Math.round(100 * Math.max(ia / ba, ba / ia));
    }
    // How far the photo may go: its centre stays within the box plus half the photo.
    function clampMove() {
      const r = box.getBoundingClientRect();
      const ia = img.naturalWidth / img.naturalHeight || r.width / r.height;
      const fitW = Math.min(1, ia / (r.width / r.height)); // whole-photo width as a share of the box
      const fitH = Math.min(1, (r.width / r.height) / ia);
      const limX = 50 + (fitW * fr.zoom) / 2;
      const limY = 50 + (fitH * fr.zoom) / 2;
      fr.x = Math.round(Math.min(limX, Math.max(-limX, fr.x)));
      fr.y = Math.round(Math.min(limY, Math.max(-limY, fr.y)));
    }
    // Sets the zoom slider's range for this photo, starting at the current zoom.
    function setSliderRange() {
      const cover = coverZoom();
      zoomInput.min = MIN_ZOOM;
      zoomInput.max = Math.max(300, Math.round(cover * 2.5));
      zoomInput.value = fr ? fr.zoom : cover;
    }
    // Draws the photo at its framing and writes the framing into the hidden field. With
    // `announce`, also fires a change event so the draft autosaves.
    function paint(announce) {
      if (fr) {
        img.style.objectFit = 'contain';
        img.style.transform = `translate(${fr.x}%, ${fr.y}%) scale(${fr.zoom / 100})`;
        input.value = `c ${fr.x} ${fr.y} ${fr.zoom}`;
      } else {
        img.style.objectFit = '';
        img.style.transform = '';
        input.value = '';
      }
      if (announce) input.dispatchEvent(new Event('change', { bubbles: true })); // autosave
    }
    // Start adjusting from exactly what the default view shows.
    const begin = () => { if (!fr) fr = { x: 0, y: 0, zoom: coverZoom() }; };

    if (img.complete && img.naturalWidth) setSliderRange();
    img.addEventListener('load', setSliderRange);
    paint(false);

    // a different photo starts from the default again
    field.querySelector('[data-image-select]').addEventListener('change', (event) => {
      const opt = event.target.selectedOptions[0];
      const src = opt && opt.dataset.src;
      panel.hidden = !src;
      if (src && src !== shown) { shown = src; fr = null; paint(true); }
    });
    if (!editable) return;

    // Dragging the photo with a mouse or finger (pointer events cover both). `drag` remembers
    // where the drag started.
    let drag = null;
    box.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || box.classList.contains('empty')) return;
      e.preventDefault(); // no text selection or native image drag, which would cancel the drag
      begin();
      const r = box.getBoundingClientRect();
      drag = { x: e.clientX, y: e.clientY, fx: fr.x, fy: fr.y, w: r.width, h: r.height };
      try { box.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      box.classList.add('dragging');
    });
    box.addEventListener('pointermove', (e) => {
      if (!drag) return;
      // the photo follows the pointer
      fr.x = drag.fx + ((e.clientX - drag.x) / drag.w) * 100;
      fr.y = drag.fy + ((e.clientY - drag.y) / drag.h) * 100;
      clampMove();
      paint(false);
    });
    const end = () => { if (!drag) return; drag = null; box.classList.remove('dragging'); paint(true); };
    box.addEventListener('pointerup', end);
    box.addEventListener('pointercancel', end);
    // Keyboard users move the photo with the arrow keys (Shift for bigger steps).
    box.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 10 : 2;
      const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (!move) return;
      e.preventDefault();
      begin();
      fr.x += move[0]; fr.y += move[1];
      clampMove();
      paint(true);
    });
    // zoom around the middle of the box, so what's in the middle stays there
    zoomInput.addEventListener('input', () => {
      begin();
      const zoom = Math.round(Number(zoomInput.value));
      fr.x = (fr.x * zoom) / fr.zoom; fr.y = (fr.y * zoom) / fr.zoom; fr.zoom = zoom;
      clampMove();
      paint(false);
    });
    panel.querySelector('[data-adjust-reset]').addEventListener('click', () => { fr = null; setSliderRange(); paint(true); });
  });

  if (!editable) return;

  // ---- autosave ---------------------------------------------------------------------------------
  let timer = null;     // the pending autosave
  let saving = false;   // a save is in progress
  let again = false;    // more changes arrived during a save: save once more after it
  let dirty = false;    // there are changes not yet saved
  let blocked = false; // after a conflict: stop autosaving so nobody's work is overwritten silently
  let submitting = false; // a normal button (Save, Publish) was pressed: don't warn about leaving
  // Sets the save status line ('ok' green, 'err' red).
  const say = (text, tone = '') => { status.textContent = text; status.dataset.tone = tone; };
  const pill = document.querySelector('[data-state-pill]');
  const stateHelp = document.querySelector('[data-state-help]');
  const pendingCount = document.querySelector('[data-pending-count]');
  const pendingList = document.querySelector('[data-pending-list]');

  // Errors from an autosave are shown under the fields they belong to (and cleared on the next good save).
  function clearFieldErrors() {
    form.querySelectorAll('.site-field .err-text[data-live]').forEach((el) => el.remove());
    form.querySelectorAll('[aria-invalid="true"][data-live-invalid]').forEach((el) => { el.removeAttribute('aria-invalid'); el.removeAttribute('data-live-invalid'); });
  }
  function showFieldErrors(errors) {
    clearFieldErrors();
    Object.entries(errors).forEach(([name, message]) => {
      const input = form.elements[name];
      if (!input || !input.closest) return;
      input.setAttribute('aria-invalid', 'true'); input.setAttribute('data-live-invalid', '');
      const p = document.createElement('p');
      p.className = 'err-text'; p.dataset.live = ''; p.textContent = message;
      input.closest('.site-field, .site-image-controls').appendChild(p);
    });
  }

  // Saves the draft in the background (never publishes). On success, updates the status, the
  // item's state badge and the list of unpublished changes. On a conflict or ended session it
  // stops autosaving; on a network problem it tries again in 10 seconds.
  async function save() {
    if (blocked) return;
    if (saving) { again = true; return; }
    saving = true; again = false;
    say('Saving…');
    try {
      const body = new URLSearchParams(new FormData(form));
      body.delete('note'); // the "what changed" note belongs to a publish, not a draft
      const res = await fetch(form.action, { method: 'POST', body, headers: { Accept: 'application/json' }, credentials: 'same-origin' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        rev.value = data.rev;
        dirty = again; // more typing arrived while saving: it'll save next
        clearFieldErrors();
        say(`Draft saved ${new Date(data.savedAt || Date.now()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`, 'ok');
        if (data.state && pill) { pill.className = `site-pill state-${data.state.key}`; pill.textContent = data.state.label; stateHelp.textContent = data.state.help; }
        if (pendingCount && Array.isArray(data.pending) && data.state.key !== 'draft') {
          pendingCount.textContent = data.pending.length ? `${data.pending.length} unpublished ${data.pending.length === 1 ? 'change' : 'changes'}` : 'Everything is published';
          pendingList.replaceChildren(...data.pending.slice(0, 6).map((label) => { const li = document.createElement('li'); li.textContent = label; return li; }));
          pendingList.hidden = !data.pending.length;
        }
      } else if (res.status === 409 && data.conflict) {
        blocked = true;
        say(`Not saved: ${data.conflict.by} changed this draft too. Copy anything you need, then reload the page.`, 'err');
      } else if (res.status === 422 && data.errors) {
        showFieldErrors(data.errors);
        say('Not saved yet: fix the highlighted fields.', 'err');
      } else if (res.status === 403) {
        blocked = true;
        say('Not saved: your session has ended. Copy your text, then log in again.', 'err');
      } else {
        say('Not saved yet. Trying again shortly…', 'err');
        schedule(10000);
      }
    } catch {
      say('Offline: not saved yet. It will save when the connection returns.', 'err');
      schedule(10000);
    } finally {
      saving = false;
      if (again) schedule(400);
    }
  }
  // (Re)starts the autosave countdown: by default 1.8 seconds after the last keystroke.
  function schedule(ms = 1800) { clearTimeout(timer); timer = setTimeout(save, ms); }

  // Typing schedules an autosave; changing a menu or checkbox saves sooner. Coming back online
  // saves anything waiting.
  form.addEventListener('input', (event) => {
    if (event.target.name === 'note') return;
    if (event.target.matches('input[type=text], textarea')) count(event.target);
    if (blocked) return;
    dirty = true;
    say('Unsaved changes…');
    schedule();
  });
  form.addEventListener('change', (event) => {
    if (event.target.name === 'note') return;
    applyShowIf();
    if (blocked) return;
    dirty = true;
    schedule(600);
  });
  window.addEventListener('online', () => { if (dirty) schedule(200); });

  // Warn before leaving the page with unsaved changes, and make Ctrl/Cmd+S save the draft.
  form.addEventListener('submit', () => { submitting = true; clearTimeout(timer); });
  window.addEventListener('beforeunload', (event) => {
    if ((dirty || saving) && !submitting) { event.preventDefault(); event.returnValue = ''; }
  });
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); clearTimeout(timer); save(); }
  });

  // Preview shows the saved draft, so save first if there's unsaved typing.
  const previewLink = document.querySelector('[data-preview]');
  if (previewLink) previewLink.addEventListener('click', async (event) => {
    if (!dirty && !saving) return;
    event.preventDefault();
    const tab = window.open('about:blank', '_blank');
    clearTimeout(timer);
    await save();
    if (tab) tab.location = previewLink.href; else window.location = previewLink.href;
  });

  // ---- photo picker -------------------------------------------------------------------------------
  // A pop-up (<dialog>) with two tabs: Browse (library and built-in photos, with search) and Upload.
  const picker = document.querySelector('[data-picker]');
  if (!picker || typeof picker.showModal !== 'function') return;
  let target = null; // the image field being chosen for
  const tabs = picker.querySelectorAll('[data-picker-tab]');
  const panels = { browse: picker.querySelector('#pick-browse'), upload: picker.querySelector('#pick-upload') };

  // Switches tabs. Left/Right arrow keys move between tabs, as screen-reader users expect.
  function showTab(name) {
    tabs.forEach((t) => { const on = t.dataset.pickerTab === name; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; });
    Object.entries(panels).forEach(([k, p]) => { p.hidden = k !== name; });
  }
  tabs.forEach((t) => {
    t.addEventListener('click', () => showTab(t.dataset.pickerTab));
    t.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const next = [...tabs][([...tabs].indexOf(t) + 1) % tabs.length];
      next.focus(); showTab(next.dataset.pickerTab);
    });
  });

  // Uses a photo in the field the picker was opened for: adds it to that field's menu if it's new,
  // fills in its description, closes the picker and triggers an autosave.
  function choose(value, src, alt) {
    const select = target.querySelector('[data-image-select]');
    if (![...select.options].some((o) => o.value === value)) {
      const group = select.querySelector('optgroup') || select;
      const opt = new Option(alt || 'Uploaded photo', value);
      opt.dataset.src = src; opt.dataset.alt = alt || '';
      group.prepend(opt);
    }
    select.value = value;
    const altInput = target.querySelector('[data-alt-input]');
    if (alt) altInput.value = alt;
    showPhoto(target);
    picker.close();
    select.dispatchEvent(new Event('change', { bubbles: true }));
    (alt ? target.querySelector('[data-image-browse]') : altInput).focus();
  }

  // Each photo field's "Browse" button opens the picker for that field, with its current photo marked.
  form.querySelectorAll('[data-image-field]').forEach((field) => {
    const browse = field.querySelector('[data-image-browse]');
    if (!browse) return;
    browse.hidden = false;
    browse.addEventListener('click', () => {
      target = field;
      const current = field.querySelector('[data-image-select]').value;
      picker.querySelectorAll('[data-pick]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pick === current)));
      showTab('browse');
      picker.showModal();
      picker.querySelector('[data-picker-search]').focus();
    });
  });
  picker.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => choose(b.dataset.pick, b.dataset.src, b.dataset.alt)));
  picker.querySelector('[data-picker-close]').addEventListener('click', () => picker.close());
  picker.addEventListener('click', (e) => { if (e.target === picker) picker.close(); }); // click outside the box
  // Search filters the photo grid by description and file name.
  picker.querySelector('[data-picker-search]').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    let shown = 0;
    picker.querySelectorAll('[data-pick]').forEach((b) => { const on = !q || b.dataset.search.includes(q); b.hidden = !on; if (on) shown += 1; });
    picker.querySelector('[data-picker-empty]').hidden = shown > 0;
  });
  const uploadForm = picker.querySelector('[data-photo-upload]');
  if (uploadForm && window.SitePhoto) {
    window.SitePhoto.setup(uploadForm, {
      onUploaded: (photo) => {
        // Add it to the library grid and every photo menu, then use it here.
        form.querySelectorAll('[data-image-select]').forEach((select) => {
          let group = select.querySelector('optgroup[label="Photo library"]');
          if (!group) { group = document.createElement('optgroup'); group.label = 'Photo library'; select.insertBefore(group, select.querySelector('optgroup')); }
          const opt = new Option(photo.alt.length > 60 ? `${photo.alt.slice(0, 57)}…` : photo.alt, photo.value);
          opt.dataset.src = photo.src; opt.dataset.alt = photo.alt;
          group.prepend(opt);
        });
        choose(photo.value, photo.src, photo.alt);
      },
    });
  }
}());
