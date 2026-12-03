// Admin Field Entries page.
//
// "More" on a row unfolds that entry's details right under it (and becomes "Less").
// More stays a normal full-entry link if JavaScript is unavailable.
(function () {
  document.addEventListener('click', function (event) {
    const link = event.target.closest('[data-field-more]');
    if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const row = document.getElementById(link.getAttribute('aria-controls'));
    if (!row) return;
    event.preventDefault();
    const expanded = link.getAttribute('aria-expanded') !== 'true';
    row.hidden = !expanded;
    link.setAttribute('aria-expanded', String(expanded));
    link.textContent = expanded ? 'Less' : 'More';
  });
})();

// Quick review from the list: Approve / Reject / Reopen without reloading.
// The forms work as plain posts without JavaScript (the server sends you
// back to the list). With it: the row goes away, the count drops, focus
// moves to the next entry's Approve button, and Undo puts it back.
(function () {
  const toast = document.getElementById('review-toast');
  const toastText = document.getElementById('review-toast-text');
  const undoBtn = document.getElementById('review-undo');
  const pendingCount = document.querySelector('#pending-heading .field-count');
  let undo = null; // { id, csrf } for the last decision

  // Sends a review form in the background with the chosen decision. The X-Requested-With header
  // tells the server to answer with JSON. Rejects with a readable message on failure.
  function post(form, decision) {
    const body = new URLSearchParams(new FormData(form));
    body.set('decision', decision);
    return fetch(form.action, {
      method: 'POST',
      headers: { 'X-Requested-With': 'fetch', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body,
      credentials: 'same-origin',
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || !data.ok) throw new Error(data.error || 'Could not save the review. Refresh and try again.');
        return data;
      });
    });
  }

  // Shows a message in the pop-up at the bottom, with an Undo button when the action can be undone.
  function say(text, canUndo) {
    toastText.textContent = text;
    undoBtn.hidden = !canUndo;
    toast.hidden = false;
    toast.classList.toggle('err', !canUndo && /could not|refresh/i.test(text));
  }

  document.addEventListener('submit', function (event) {
    const form = event.target.closest('[data-quick-review]');
    if (!form) return;
    event.preventDefault();
    const button = event.submitter;
    const decision = button && button.value;
    if (!decision) return;
    const row = form.closest('tr');
    const details = row && row.nextElementSibling && row.nextElementSibling.classList.contains('field-entry-expand') ? row.nextElementSibling : null;
    form.querySelectorAll('button').forEach(function (b) { b.disabled = true; });

    post(form, decision).then(function (data) {
      if (decision === 'reopen') { location.reload(); return; } // moves between tables: simplest to redraw
      // the next pending entry, so the reviewer can keep going
      let next = row.nextElementSibling;
      while (next && !next.classList.contains('field-entry-row')) next = next.nextElementSibling;
      if (!next) { next = row.previousElementSibling; while (next && !next.classList.contains('field-entry-row')) next = next.previousElementSibling; }
      row.hidden = true;
      if (details) details.hidden = true;
      const left = document.querySelectorAll('#pending-review .field-entry-row:not([hidden])').length;
      if (pendingCount) pendingCount.textContent = left;
      if (!left) {
        document.querySelector('[data-pending-empty]').hidden = false;
        const wrap = document.querySelector('#pending-review .field-table-wrap');
        if (wrap) wrap.hidden = true;
      }
      undo = { id: data.id, form: form, row: row };
      say('Entry #' + data.id + (decision === 'approve' ? ' approved.' : ' rejected.'), true);
      const focus = next && next.querySelector('.field-approve');
      (focus || undoBtn).focus();
    }).catch(function (err) {
      form.querySelectorAll('button').forEach(function (b) { b.disabled = false; });
      say(err.message, false);
    });
  });

  // Undo: put the last reviewed entry back to Pending review, then reload the page.
  undoBtn.addEventListener('click', function () {
    if (!undo) return;
    const last = undo;
    undo = null;
    undoBtn.disabled = true;
    post(last.form, 'reopen').then(function () {
      location.reload();
    }).catch(function (err) {
      undoBtn.disabled = false;
      say(err.message, false);
    });
  });
})();
