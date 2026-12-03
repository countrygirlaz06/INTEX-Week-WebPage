// The AI panel on the admin pages (Overview, Field Entries, Inquiry CRM). Opening it fetches a
// summary of the records on the page; the search box asks for records in plain English. Both
// call POST /admin/ai (routes/adminAi.js) and draw the answer here. The AI button is hidden in
// the HTML and only shown once this script runs, since it needs JavaScript.
(function () {
  const panel = document.querySelector('[data-ai-panel]');
  const toggle = document.querySelector('[data-ai-toggle]');
  if (!panel || !toggle) return; // not an AI page
  toggle.hidden = false;
  const form = panel.querySelector('form');
  // busy: a request is running (ignore more clicks). summaryLoaded: only auto-summarise once.
  let busy = false, summaryLoaded = false;
  // Opens or closes the panel, keeping aria-expanded in step for screen readers.
  function open(value) {
    panel.hidden = !value;
    toggle.setAttribute('aria-expanded', String(value));
  }
  toggle.addEventListener('click', () => {
    open(panel.hidden);
    if (!panel.hidden) { panel.focus({ preventScroll: true }); if (!summaryLoaded && !busy) run('summary'); }
  });
  panel.querySelector('[data-ai-close]').addEventListener('click', () => { open(false); toggle.focus(); });
  // Escape closes the panel and puts focus back on the AI button.
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    open(false);
    toggle.focus();
  });
  // A date in Solomon Islands time, e.g. "3 Dec 2026, 14:05".
  const when = (value) => new Date(value).toLocaleString('en-GB', { timeZone: 'Pacific/Guadalcanal', dateStyle: 'medium', timeStyle: 'short' });
  // Makes an element with text in it. textContent (never innerHTML) means AI or record text can't
  // add HTML to the page.
  function element(tag, value, className) { const el = document.createElement(tag); el.textContent = value; if (className) el.className = className; return el; }
  // A link to a record's page.
  function sourceLink(record, label) { const a = element('a', label); a.href = record.href; return a; }
  // Runs 'summary' or 'search': shows a status message, disables the buttons, sends the request
  // (with the page's current filters), then draws the bullets and matching records, or the error.
  async function run(action) {
    if (busy) return;
    const search = action === 'search';
    const status = panel.querySelector(search ? '[data-ai-search-status]' : '[data-ai-status]');
    const error = panel.querySelector(search ? '[data-ai-search-error]' : '[data-ai-error]');
    const output = panel.querySelector(search ? '[data-ai-search-output]' : '[data-ai-output]');
    busy = true; panel.setAttribute('aria-busy', 'true'); error.hidden = true; output.hidden = true;
    status.classList.remove('sr-only');
    panel.querySelectorAll('form button, [data-ai-generate]').forEach(button => { button.disabled = true; });
    status.textContent = action === 'search' ? 'Finding matching records…' : 'Preparing your summary…';
    try {
      const params = new URLSearchParams(location.search);
      const response = await fetch('/admin/ai', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ _csrf: form.elements._csrf.value, page: panel.dataset.page, action,
          query: action === 'search' ? form.elements.query.value : '', filters: Object.fromEntries(params) }) });
      // A redirect or a non-JSON answer usually means the session ran out (sent to the log-in page).
      if (response.redirected || !response.headers.get('content-type')?.includes('application/json')) throw new Error('Your session could not be verified. Refresh the page and sign in again if needed.');
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not complete this request. Please try again.');
      output.querySelector('[data-ai-selection]').textContent = result.selection;
      const bullets = panel.querySelector('[data-ai-bullets]'); if (!search) bullets.replaceChildren();
      // Each bullet, followed by "Source 1", "Source 2", ... links to the records it cites.
      for (const bullet of result.bullets) {
        const li = element('li', bullet.text);
        for (const [index, key] of [...new Set(bullet.sources)].entries()) {
          const record = result.records.find(item => item.key === key);
          if (record) { const link = sourceLink(record, `Source ${index + 1}`); link.setAttribute('aria-label', `Source ${index + 1}: ${record.title}`); li.append(' ', link); }
        }
        bullets.append(li);
      }
      // The matching records: title link, status badge, type and date, and a short excerpt.
      const records = output.querySelector('[data-ai-results]'); records.replaceChildren();
      for (const record of result.records) {
        const li = element('li', '');
        li.append(sourceLink(record, record.title), element('span', record.status, 'admin-badge'),
          element('p', `${record.kind === 'inquiries' ? 'Inquiry' : 'Field entry'} · ${record.type.replace(/_/g, ' ')} · Received ${when(record.received_at)}`, 'hint'));
        if (record.excerpt) li.append(element('p', record.excerpt, 'ai-excerpt'));
        records.append(li);
      }
      output.querySelector('[data-ai-coverage]').textContent = result.total
        ? `${result.sampled} of ${result.total} matching records · ${when(result.generatedAt)} (Solomon Islands time)`
        : 'No matching records. Try a broader search.';
      if (!search) {
        const matches = panel.querySelector('[data-ai-matches]');
        matches.hidden = result.total === 0; matches.open = false;
        panel.querySelector('[data-ai-result-heading]').textContent = `Source Records (${result.sampled})`;
        summaryLoaded = true;
      }
      output.hidden = false; status.textContent = search ? 'Search complete.' : result.total ? 'Summary ready.' : 'No records to summarize.';
      status.classList.toggle('sr-only', !search && result.total > 0);
    } catch (failure) { status.textContent = 'Request not completed.'; error.textContent = failure.message; error.hidden = false; }
    finally { busy = false; panel.removeAttribute('aria-busy'); panel.querySelectorAll('form button, [data-ai-generate]').forEach(button => { button.disabled = false; }); }
  }
  // The search form and the "Generate summary" button.
  form.addEventListener('submit', event => { event.preventDefault(); run('search'); });
  panel.querySelector('[data-ai-generate]').addEventListener('click', () => run('summary'));
})();
