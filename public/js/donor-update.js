// Donor Update Draft: copy the (possibly edited) draft text to the clipboard.
(() => {
  const button = document.querySelector('[data-copy-donor]');
  const text = document.querySelector('[data-donor-text]');
  const status = document.querySelector('[data-copy-status]');
  if (!button || !text) return;
  button.hidden = false; // the Copy button needs JavaScript, so it's hidden until now
  // Copy to the clipboard; if the browser refuses, select the text so it can be copied by hand.
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text.value);
      status.textContent = 'Copied. Review it once more before sending.';
    } catch {
      text.focus();
      text.select();
      status.textContent = 'Select the text and copy it with Ctrl+C or Cmd+C.';
    }
  });
})();
