// Add Paper Records (admin site): shows only the fields for the chosen record type (like the field
// app), shows consent when there's a story or photos, and turns each chosen photo into a small
// JPEG before it's sent (longest side 1600px), the same size the field app sends. Without
// JavaScript every field shows and the server still checks everything.
(function () {
  const form = document.querySelector('[data-paper-form]');
  if (!form) return;
  const photos = form.querySelector('[data-paper-photos]');
  const status = form.querySelector('[data-paper-photo-status]');
  const consent = form.querySelector('[data-paper-consent]');
  const guardian = form.querySelector('[data-paper-guardian]');
  const children = form.querySelector('[data-paper-children]');
  const project = form.querySelector('[name=project]');
  const MAX_SIDE = 1600;
  const QUALITY = 0.8;

  const type = () => (form.querySelector('[data-paper-type]:checked') || {}).value || 'visit';

  // Which fields show and are required for this type; business numbers only for a business.
  function showType() {
    const t = type();
    form.querySelectorAll('[data-show]').forEach((n) => { n.hidden = !n.dataset.show.split(' ').includes(t); });
    form.querySelectorAll('[data-required-for]').forEach((i) => { i.required = i.dataset.requiredFor === t; });
    [...project.options].forEach((o) => { o.hidden = t === 'business' && o.dataset.business === 'no'; });
    if (project.selectedOptions[0] && project.selectedOptions[0].hidden) project.value = '';
    showConsent();
  }
  function showConsent() {
    consent.hidden = type() !== 'story' && !(photos.files && photos.files.length);
    guardian.hidden = !children.checked;
  }

  // Photo -> JPEG Blob no bigger than MAX_SIDE on its longest side.
  function toJpeg(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('convert'))), 'image/jpeg', QUALITY);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('read')); };
      img.src = url;
    });
  }

  // Replace the chosen files with their small JPEG versions, so the form posts those.
  let converting = false;
  photos.addEventListener('change', async () => {
    if (converting || !photos.files.length || typeof DataTransfer === 'undefined') return showConsent();
    const max = 6;
    const chosen = [...photos.files].slice(0, max);
    converting = true;
    status.textContent = 'Preparing photos…';
    try {
      const out = new DataTransfer();
      let total = 0;
      for (const [i, file] of chosen.entries()) {
        const blob = await toJpeg(file);
        total += blob.size;
        out.items.add(new File([blob], `photo-${i + 1}.jpg`, { type: 'image/jpeg' }));
      }
      const dropped = photos.files.length > max;
      photos.files = out.files;
      status.textContent = `${chosen.length} photo${chosen.length > 1 ? 's' : ''} ready (${Math.round(total / 1024)} KB)` +
        (dropped ? `. Only the first ${max} were kept.` : '.');
    } catch {
      photos.value = '';
      status.textContent = "One of those files couldn't be read as a photo. Choose JPEG, PNG or WebP photos.";
    } finally {
      converting = false;
      showConsent();
    }
  });

  form.querySelectorAll('[data-paper-type]').forEach((r) => r.addEventListener('change', showType));
  children.addEventListener('change', showConsent);
  showType();
}());
