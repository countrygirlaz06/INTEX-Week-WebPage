// Admin calendar: ask before cancelling a booked call. Without JavaScript the form still works.
document.querySelectorAll('form[data-confirm]').forEach(function (form) {
  form.addEventListener('submit', function (event) {
    if (!window.confirm(form.dataset.confirm)) event.preventDefault();
  });
});

// Week grid: one call's details open at a time; a click elsewhere or Escape closes them.
(() => {
  const calls = Array.from(document.querySelectorAll('.calx-call'));
  if (!calls.length) return;
  calls.forEach(call => call.addEventListener('toggle', () => {
    if (call.open) calls.forEach(other => { if (other !== call) other.open = false; });
  }));
  document.addEventListener('click', event => {
    const close = event.target.closest('[data-pop-close]');
    if (close) { const call = close.closest('.calx-call'); call.open = false; call.querySelector('summary').focus(); return; }
    if (!event.target.closest('.calx-call')) calls.forEach(call => { call.open = false; });
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const open = calls.find(call => call.open);
    if (open) { open.open = false; open.querySelector('summary').focus(); }
  });
})();

// Weekly call hours form: saves in the background and updates each day's hours on the page.
(() => {
  const form = document.querySelector('[data-calendar-hours-form]');
  if (!form) return;

  const submit = form.querySelector('button[type="submit"]');
  const status = form.querySelector('[data-hours-status]');
  const setStatus = (message, failed = false) => {
    status.hidden = false;
    status.textContent = message;
    status.classList.toggle('err-text', failed);
  };

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.getAttribute('aria-disabled') === 'true') return;
    submit.setAttribute('aria-disabled', 'true');
    setStatus('Saving call hours…');
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: new URLSearchParams(new FormData(form)),
      });
      const result = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
      if (!response.ok || !result || !Array.isArray(result.hours)) {
        setStatus(result?.error || 'Could not save call hours. Check your session and try again.', true);
        return;
      }
      const hoursByWeekday = new Map(result.hours.map(({ weekday, label }) => [weekday, label]));
      document.querySelectorAll('[data-calendar-weekday]').forEach(day => {
        const hours = hoursByWeekday.get(Number(day.dataset.calendarWeekday));
        day.querySelector('[data-call-hours]').textContent = hours;
        day.classList.toggle('closed', hours === 'Closed' && !day.querySelector('.cal-calls'));
      });
      setStatus(result.message);
      // the week grid shades open hours on the server: redraw it with the new hours
      if (document.querySelector('.calx-grid')) setTimeout(() => window.location.reload(), 500);
    } catch {
      setStatus('Could not save call hours. Please try again.', true);
    } finally {
      submit.removeAttribute('aria-disabled');
    }
  });
})();
