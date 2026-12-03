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

  const focusTarget = document.querySelector('[data-focus-on-load]');
  if (focusTarget) focusTarget.focus();

  const form = document.querySelector('[data-site-editor]');
  if (!form) return;
  const editable = form.dataset.editable === 'yes';
  const status = document.querySelector('[data-save-status]');
  const rev = form.querySelector('[data-rev]');

  // ---- counters and growing text boxes ------------------------------------------------------
  function count(input) {
    const out = document.querySelector(`[data-count-for="${input.id}"]`);
    if (!out) return;
    const max = Number(out.dataset.max);
    out.textContent = `${input.value.length.toLocaleString('en-US')} / ${max.toLocaleString('en-US')}`;
    out.classList.toggle('over', input.value.length > max);
    out.classList.toggle('near', input.value.length <= max && input.value.length > max * 0.9);
  }
  function grow(area) {
    area.style.height = 'auto';
    area.style.height = `${Math.min(area.scrollHeight + 2, 900)}px`;
  }
  form.querySelectorAll('input[type=text], textarea').forEach((input) => count(input));
  form.querySelectorAll('textarea[data-autogrow]').forEach((area) => { grow(area); area.addEventListener('input', () => grow(area)); });
  form.querySelectorAll('textarea[data-single-line]').forEach((area) => {
    area.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
    area.addEventListener('input', () => { if (/\n/.test(area.value)) area.value = area.value.replace(/\s*\n\s*/g, ' '); });
  });

  // ---- fields shown only for some choices (e.g. the business profile when Type = business) --------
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

  // ---- photo framing (stories, news): drag the preview to move, slider to zoom ------------------
  // Saved as "x y zoom" in a hidden field; the public pages apply it with object-position + scale.
  form.querySelectorAll('[data-adjust]').forEach((panel) => {
    const field = panel.closest('[data-image-field]');
    const input = panel.querySelector('[data-frame-input]');
    const box = field.querySelector('[data-adjust-frame]');
    const img = field.querySelector('[data-image-preview]');
    const zoomInput = panel.querySelector('[data-adjust-zoom]');
    let shown = img.getAttribute('src') || '';
    const CENTRE = { x: 50, y: 50, zoom: 100 };
    const parts = (input.value || '').split(' ').map(Number);
    let fr = parts.length === 3 && parts.every(Number.isFinite) ? { x: parts[0], y: parts[1], zoom: parts[2] } : { ...CENTRE };
    const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Math.round(n)));

    function paint(announce) {
      const at = `${fr.x}% ${fr.y}%`;
      img.style.objectPosition = at;
      img.style.transformOrigin = at;
      img.style.transform = fr.zoom > 100 ? `scale(${fr.zoom / 100})` : '';
      zoomInput.value = fr.zoom;
      const plain = fr.x === 50 && fr.y === 50 && fr.zoom === 100;
      input.value = plain ? '' : `${fr.x} ${fr.y} ${fr.zoom}`;
      if (announce) input.dispatchEvent(new Event('change', { bubbles: true })); // autosave
    }
    paint(false);

    // a different photo starts centred again
    field.querySelector('[data-image-select]').addEventListener('change', (event) => {
      const opt = event.target.selectedOptions[0];
      const src = opt && opt.dataset.src;
      panel.hidden = !src;
      if (src && src !== shown) { shown = src; fr = { ...CENTRE }; paint(true); }
    });
    if (!editable) return;

    // How far the photo can move inside the frame, in pixels, at the current zoom.
    function overflow() {
      const r = box.getBoundingClientRect();
      const s = fr.zoom / 100;
      const ia = (img.naturalWidth / img.naturalHeight) || (r.width / r.height);
      const wide = ia > r.width / r.height;
      return { x: (wide ? r.height * ia : r.width) * s - r.width, y: (wide ? r.height : r.width / ia) * s - r.height };
    }
    let drag = null;
    box.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || box.classList.contains('empty')) return;
      e.preventDefault(); // no text selection or native image drag, which would cancel the drag
      drag = { x: e.clientX, y: e.clientY, fx: fr.x, fy: fr.y, room: overflow() };
      try { box.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      box.classList.add('dragging');
    });
    box.addEventListener('pointermove', (e) => {
      if (!drag) return;
      // dragging the photo right brings its left side into view
      if (drag.room.x > 1) fr.x = clamp(drag.fx - ((e.clientX - drag.x) / drag.room.x) * 100, 0, 100);
      if (drag.room.y > 1) fr.y = clamp(drag.fy - ((e.clientY - drag.y) / drag.room.y) * 100, 0, 100);
      paint(false);
    });
    const end = () => { if (!drag) return; drag = null; box.classList.remove('dragging'); paint(true); };
    box.addEventListener('pointerup', end);
    box.addEventListener('pointercancel', end);
    box.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 10 : 3;
      const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (!move) return;
      e.preventDefault();
      fr.x = clamp(fr.x + move[0], 0, 100); fr.y = clamp(fr.y + move[1], 0, 100);
      paint(true);
    });
    zoomInput.addEventListener('input', () => { fr.zoom = clamp(Number(zoomInput.value), 100, 250); paint(false); });
    panel.querySelector('[data-adjust-reset]').addEventListener('click', () => { fr = { ...CENTRE }; paint(true); });
  });

  if (!editable) return;

  // ---- autosave ---------------------------------------------------------------------------------
  let timer = null;
  let saving = false;
  let again = false;
  let dirty = false;
  let blocked = false; // after a conflict: stop autosaving so nobody's work is overwritten silently
  let submitting = false;
  const say = (text, tone = '') => { status.textContent = text; status.dataset.tone = tone; };
  const pill = document.querySelector('[data-state-pill]');
  const stateHelp = document.querySelector('[data-state-help]');
  const pendingCount = document.querySelector('[data-pending-count]');
  const pendingList = document.querySelector('[data-pending-list]');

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

  async function save() {
    if (blocked) return;
    if (saving) { again = true; return; }
    saving = true; again = false;
    say('Saving…');
    try {
      const body = new URLSearchParams(new FormData(form));
      body.delete('note');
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
  function schedule(ms = 1800) { clearTimeout(timer); timer = setTimeout(save, ms); }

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
  const picker = document.querySelector('[data-picker]');
  if (!picker || typeof picker.showModal !== 'function') return;
  let target = null; // the image field being chosen for
  const tabs = picker.querySelectorAll('[data-picker-tab]');
  const panels = { browse: picker.querySelector('#pick-browse'), upload: picker.querySelector('#pick-upload') };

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
