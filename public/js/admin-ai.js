(function () {
  const panel = document.querySelector('[data-ai-panel]');
  const toggle = document.querySelector('[data-ai-toggle]');
  if (!panel || !toggle) return;
  toggle.hidden = false;
  const form = panel.querySelector('form');
  let busy = false, summaryLoaded = false;
  function position() {
    if (panel.hidden) return;
    const anchor = toggle.getBoundingClientRect();
    const top = Math.max(12, Math.min(anchor.bottom + 8, innerHeight - 120));
    panel.style.left = Math.max(12, Math.min(anchor.right - panel.offsetWidth, innerWidth - panel.offsetWidth - 12)) + 'px';
    panel.style.top = top + 'px';
    panel.style.maxHeight = Math.max(100, Math.min(520, innerHeight - top - 12)) + 'px';
  }
  function open(value) { panel.hidden = !value; toggle.setAttribute('aria-expanded', String(value)); if (value) position(); }
  toggle.addEventListener('click', () => {
    open(panel.hidden);
    if (!panel.hidden) { panel.focus({ preventScroll: true }); if (!summaryLoaded && !busy) run('summary'); }
  });
  panel.querySelector('[data-ai-close]').addEventListener('click', () => { open(false); toggle.focus(); });
  document.addEventListener('pointerdown', event => { if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) open(false); });
  document.addEventListener('focusin', event => { if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) open(false); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !panel.hidden) { event.preventDefault(); open(false); toggle.focus(); } });
  window.addEventListener('resize', position);
  window.addEventListener('scroll', position, { passive: true, capture: true });
  const when = (value) => new Date(value).toLocaleString('en-GB', { timeZone: 'Pacific/Guadalcanal', dateStyle: 'medium', timeStyle: 'short' });
  function element(tag, value, className) { const el = document.createElement(tag); el.textContent = value; if (className) el.className = className; return el; }
  function sourceLink(record, label) { const a = element('a', label); a.href = record.href; return a; }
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
      if (response.redirected || !response.headers.get('content-type')?.includes('application/json')) throw new Error('Your session could not be verified. Refresh the page and sign in again if needed.');
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not complete this request. Please try again.');
      output.querySelector('[data-ai-selection]').textContent = result.selection;
      const bullets = panel.querySelector('[data-ai-bullets]'); if (!search) bullets.replaceChildren();
      for (const bullet of result.bullets) {
        const li = element('li', bullet.text);
        for (const [index, key] of [...new Set(bullet.sources)].entries()) {
          const record = result.records.find(item => item.key === key);
          if (record) { const link = sourceLink(record, `Source ${index + 1}`); link.setAttribute('aria-label', `View source: ${record.title}`); li.append(' ', link); }
        }
        bullets.append(li);
      }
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
        panel.querySelector('[data-ai-result-heading]').textContent = `Source records (${result.sampled})`;
        summaryLoaded = true;
      }
      output.hidden = false; status.textContent = search ? 'Search complete.' : result.total ? 'Summary ready.' : 'No records to summarize.';
      status.classList.toggle('sr-only', !search && result.total > 0);
    } catch (failure) { status.textContent = 'Request not completed.'; error.textContent = failure.message; error.hidden = false; }
    finally { busy = false; panel.removeAttribute('aria-busy'); panel.querySelectorAll('form button, [data-ai-generate]').forEach(button => { button.disabled = false; }); position(); }
  }
  form.addEventListener('submit', event => { event.preventDefault(); run('search'); });
  panel.querySelector('[data-ai-generate]').addEventListener('click', () => run('summary'));
})();
