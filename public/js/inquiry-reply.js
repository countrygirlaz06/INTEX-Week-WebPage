(() => {
  document.querySelectorAll('[data-cancel-inquiry-edit]').forEach(link => {
    const form = link.closest('form');
    const details = form.closest('details');
    link.addEventListener('click', event => {
      event.preventDefault();
      form.reset();
      details.open = false;
      details.querySelector('summary').focus();
    });
  });
  const form = document.querySelector('[data-reply-form]');
  if (!form) return;

  const button = form.querySelector('[data-generate-reply]');
  const status = form.querySelector('[data-draft-status]');
  const subject = form.elements.namedItem('subject');
  const message = form.elements.namedItem('body');
  let pendingDraft;
  const setStatus = (text) => {
    status.textContent = text;
    status.hidden = false;
  };

  form.addEventListener('reset', () => {
    pendingDraft?.abort();
    pendingDraft = undefined;
    button.disabled = false;
    status.hidden = true;
    status.textContent = '';
  });
  button.hidden = false;
  button.addEventListener('click', async () => {
    const previousSubject = subject.value;
    const previousMessage = message.value;
    if ((previousSubject || previousMessage) && !window.confirm('Replace the subject and message with a new AI draft?')) return;
    const draft = new AbortController();
    pendingDraft = draft;
    button.disabled = true;
    setStatus('Generating a draft…');
    try {
      const response = await fetch(`${form.action}/draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ _csrf: form.elements.namedItem('_csrf').value }),
        signal: draft.signal,
      });
      const result = response.headers.get('content-type')?.includes('application/json') ? await response.json() : {};
      if (draft.signal.aborted) return;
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
      if (!draft.signal.aborted) setStatus('Could not generate a draft. Please try again.');
    } finally {
      if (pendingDraft === draft) {
        pendingDraft = undefined;
        button.disabled = false;
      }
    }
  });
})();
