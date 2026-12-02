(function () {
  const panel = document.querySelector('[data-ai-panel]');
  const toggle = document.querySelector('[data-ai-toggle]');
  if (!panel || !toggle) return;
  toggle.hidden = false;
  const form = panel.querySelector('form');
  const status = panel.querySelector('[data-ai-status]');
  const error = panel.querySelector('[data-ai-error]');
  const output = panel.querySelector('[data-ai-output]');
  let busy = false;
  function open(value) { panel.hidden = !value; toggle.setAttribute('aria-expanded', String(value)); }
  toggle.addEventListener('click', () => { open(panel.hidden); if (!panel.hidden) panel.querySelector('#ai-query').focus(); });
  panel.querySelector('[data-ai-close]').addEventListener('click', () => { open(false); toggle.focus(); });
  const when = (value) => new Date(value).toLocaleString('en-GB', { timeZone: 'Pacific/Guadalcanal', dateStyle: 'medium', timeStyle: 'short' });
  function element(tag, value, className) { const el = document.createElement(tag); el.textContent = value; if (className) el.className = className; return el; }
  function sourceLink(record, label) { const a = element('a', label); a.href = record.href; return a; }
  async function run(action) {
    if (busy) return;
    busy = true; panel.setAttribute('aria-busy', 'true'); error.hidden = true; output.hidden = true;
    panel.querySelectorAll('form button').forEach(button => { button.disabled = true; });
    status.textContent = action === 'search' ? 'Finding matching records…' : 'Preparing your summary…';
    try {
      const params = new URLSearchParams(location.search);
      const response = await fetch('/admin/ai', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ _csrf: form.elements._csrf.value, page: panel.dataset.page, action,
          query: action === 'search' ? form.elements.query.value : '', filters: Object.fromEntries(params) }) });
      if (response.redirected || !response.headers.get('content-type')?.includes('application/json')) throw new Error('Your session could not be verified. Refresh the page and sign in again if needed.');
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not complete this request. Please try again.');
      panel.querySelector('[data-ai-selection]').textContent = result.selection;
      const bullets = panel.querySelector('[data-ai-bullets]'); bullets.replaceChildren();
      for (const bullet of result.bullets) {
        const li = element('li', bullet.text);
        for (const [index, key] of [...new Set(bullet.sources)].entries()) {
          const record = result.records.find(item => item.key === key);
          if (record) { const link = sourceLink(record, `Source ${index + 1}`); link.setAttribute('aria-label', `View source: ${record.title}`); li.append(' ', link); }
        }
        bullets.append(li);
      }
      const records = panel.querySelector('[data-ai-results]'); records.replaceChildren();
      for (const record of result.records) {
        const li = element('li', '');
        li.append(sourceLink(record, record.title), element('span', record.status, 'admin-badge'),
          element('p', `${record.kind === 'inquiries' ? 'Inquiry' : 'Field entry'} · ${record.type.replace(/_/g, ' ')} · Received ${when(record.received_at)}`, 'hint'));
        if (record.excerpt) li.append(element('p', record.excerpt, 'ai-excerpt'));
        records.append(li);
      }
      panel.querySelector('[data-ai-coverage]').textContent = result.total
        ? `Showing ${result.sampled} of ${result.total} matching records (up to 30 per record type). ${action === 'summary' ? 'Bullets use these records and the full matching status counts. ' : ''}Generated ${when(result.generatedAt)} · Solomon Islands time.`
        : `No matching records. Try a broader search. Checked ${when(result.generatedAt)} · Solomon Islands time.`;
      const matches = panel.querySelector('[data-ai-matches]');
      matches.hidden = result.total === 0; matches.open = action === 'search';
      panel.querySelector('[data-ai-result-heading]').textContent = `View matching records (${result.sampled})`;
      output.hidden = false; status.textContent = action === 'search' ? 'Search complete.' : result.total ? 'Summary ready. Review the source records for details.' : 'No records to summarize.';
    } catch (failure) { status.textContent = 'Request not completed.'; error.textContent = failure.message; error.hidden = false; }
    finally { busy = false; panel.removeAttribute('aria-busy'); panel.querySelectorAll('form button').forEach(button => { button.disabled = false; }); }
  }
  form.addEventListener('submit', event => { event.preventDefault(); run('search'); });
  panel.querySelector('[data-ai-generate]').addEventListener('click', () => run('summary'));
})();
