// Photo uploads for Site Content (library page and the editor's photo picker).
// Photos are made smaller in the browser before they're sent (longest side 1600px, JPEG), so a
// 5 MB phone photo becomes a few hundred KB: fast for staff to upload and for visitors on slow
// Solomon Islands connections to load (brief: pages under 1 MB, images resized on upload).
// Without JavaScript the form still posts the original file (server limit 1.5 MB).
(function () {
  const MAX_SIDE = 1600; // longest side in pixels after resizing
  const QUALITY = 0.82;  // JPEG quality (0-1): small files that still look sharp

  // A file size as "350 KB" or "2.4 MB".
  const kb = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);

  // Resize a File to a JPEG Blob. Resolves { blob, width, height } (or the original when it is small).
  function shrink(file) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        const width = Math.round(img.naturalWidth * scale);
        const height = Math.round(img.naturalHeight * scale);
        if (scale === 1 && file.size < 400 * 1024) return resolve({ blob: file, width, height });
        const canvas = document.createElement('canvas');
        canvas.width = width; canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height); // transparent PNGs get a white background
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob((blob) => resolve({ blob: blob && blob.size < file.size ? blob : file, width, height }), 'image/jpeg', QUALITY);
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve({ blob: file, width: 0, height: 0 }); };
      img.src = url;
    });
  }

  // Wires up one upload form: choosing or dragging in a photo, the preview, the consent questions,
  // and sending it. onUploaded (used by the editor's photo picker) receives the new photo instead
  // of reloading the page.
  function setup(form, { onUploaded } = {}) {
    const file = form.querySelector('[data-photo-file]');
    const preview = form.querySelector('[data-photo-preview]');
    const size = form.querySelector('[data-photo-size]');
    const drop = form.querySelector('[data-drop]');
    const detail = form.querySelector('[data-consent-detail]');
    const errorBox = form.querySelector('[data-upload-error]');
    const submit = form.querySelector('[data-upload-submit]');
    let prepared = null; // the resized photo, ready to send

    // "Can people be recognised?" Yes shows the consent questions.
    form.querySelectorAll('[data-people]').forEach((radio) => radio.addEventListener('change', () => {
      detail.hidden = form.querySelector('[data-people="yes"]').checked === false;
    }));

    // Checks the chosen file is an image, shrinks it, shows a preview and the size saved, and
    // records its width and height in hidden fields.
    async function prepare(selected) {
      if (!selected) return;
      if (!/^image\/(jpeg|png|webp)$/.test(selected.type)) {
        size.textContent = 'Choose a JPEG, PNG or WebP photo.';
        prepared = null; return;
      }
      size.textContent = 'Preparing photo…';
      prepared = await shrink(selected);
      prepared.name = selected.name.replace(/\.[a-z0-9]+$/i, '') + (prepared.blob === selected ? selected.name.slice(selected.name.lastIndexOf('.')) : '.jpg');
      preview.src = URL.createObjectURL(prepared.blob);
      preview.hidden = false;
      drop.classList.add('has-photo');
      form.querySelector('[data-photo-width]').value = prepared.width || '';
      form.querySelector('[data-photo-height]').value = prepared.height || '';
      size.textContent = prepared.blob === selected ? `Ready · ${kb(selected.size)}` : `Ready · made smaller from ${kb(selected.size)} to ${kb(prepared.blob.size)}`;
      const alt = form.querySelector('[name="alt_text"]');
      if (alt && !alt.value) alt.focus();
    }

    // A photo can be chosen with the file box or dragged onto the drop area.
    file.addEventListener('change', () => prepare(file.files[0]));
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('dragging'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('dragging'); }));
    drop.addEventListener('drop', (e) => {
      const f = e.dataTransfer.files[0];
      if (!f) return;
      try { const dt = new DataTransfer(); dt.items.add(f); file.files = dt.files; } catch { /* older browsers: we still upload `prepared` */ }
      prepare(f);
    });

    // Sending: the form is posted in the background with the resized photo in place of the
    // original. Errors from the server show above the button.
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorBox.hidden = true;
      form.querySelectorAll('.err-text:not([data-upload-error])').forEach((el) => el.remove());
      if (!prepared && file.files[0]) await prepare(file.files[0]);
      if (!prepared) { errorBox.textContent = 'Choose a photo to upload.'; errorBox.hidden = false; return; }
      const data = new FormData(form);
      data.set('photo', prepared.blob, prepared.name);
      submit.disabled = true;
      const label = submit.innerHTML;
      submit.textContent = 'Uploading…';
      try {
        const res = await fetch(form.action, { method: 'POST', body: data, headers: { Accept: 'application/json' }, credentials: 'same-origin' });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          const errors = body.errors || { photo: 'The upload didn’t work. Check your connection and try again.' };
          errorBox.textContent = Object.values(errors).join(' ');
          errorBox.hidden = false;
          return;
        }
        if (onUploaded) { onUploaded(body); form.reset(); preview.hidden = true; drop.classList.remove('has-photo'); size.textContent = ''; detail.hidden = true; prepared = null; return; }
        window.location.reload();
      } catch {
        errorBox.textContent = 'The upload didn’t work. Check your connection and try again.';
        errorBox.hidden = false;
      } finally {
        submit.disabled = false;
        submit.innerHTML = label;
      }
    });
  }

  window.SitePhoto = { setup }; // shared with site-editor.js
  // The library page: set up its form now. (The editor's picker sets up its own, with a callback.)
  document.querySelectorAll('[data-photo-upload]').forEach((form) => {
    if (!form.closest('[data-picker]')) setup(form);
  });
}());
