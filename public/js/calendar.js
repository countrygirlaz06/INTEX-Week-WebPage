// Admin calendar: ask before cancelling a booked call. Without JavaScript the form still works.
document.querySelectorAll('form[data-confirm]').forEach(function (form) {
  form.addEventListener('submit', function (event) {
    if (!window.confirm(form.dataset.confirm)) event.preventDefault();
  });
});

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
    } catch {
      setStatus('Could not save call hours. Please try again.', true);
    } finally {
      submit.removeAttribute('aria-disabled');
    }
  });
})();
