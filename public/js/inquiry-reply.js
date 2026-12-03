(() => {
  const form = document.querySelector('[data-reply-form]');
  if (!form) return;

  const button = form.querySelector('[data-generate-reply]');
  const status = form.querySelector('[data-draft-status]');
  const subject = form.elements.namedItem('subject');
  const message = form.elements.namedItem('body');
  const setStatus = (text) => {
    status.textContent = text;
    status.hidden = false;
  };

  button.hidden = false;
  button.addEventListener('click', async () => {
    const previousSubject = subject.value;
    const previousMessage = message.value;
    if ((previousSubject || previousMessage) && !window.confirm('Replace the subject and message with a new AI draft?')) return;
    button.disabled = true;
    setStatus('Generating a draft…');
    try {
      const response = await fetch(`${form.action}/draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ _csrf: form.elements.namedItem('_csrf').value }),
      });
      const result = response.headers.get('content-type')?.includes('application/json') ? await response.json() : {};
      if (!response.ok || typeof result.subject !== 'string' || typeof result.body !== 'string') {
        setStatus(result.error || 'Could not generate a draft. Refresh the page and try again.');
      } else if (subject.value !== previousSubject || message.value !== previousMessage) {
        setStatus('Your edits were kept. Generate another draft to replace them.');
      } else {
        subject.value = result.subject;
        message.value = result.body;
        setStatus('Draft ready. Review and edit it before sending.');
        subject.focus();
      }
    } catch {
      setStatus('Could not generate a draft. Please try again.');
    } finally {
      button.disabled = false;
    }
  });
})();
