// Account forms and in-place row editing. Normal links/forms work without JavaScript.
// Fills the name, phone and email boxes when the admin picks a recent inquiry contact.
(function () {
  const pick = document.querySelector('[data-prefill]');
  if (pick) pick.addEventListener('change', function () {
    const option = pick.options[pick.selectedIndex];
    if (!option.value) return;
    document.getElementById('am').value = option.value;
    document.getElementById('an').value = option.dataset.first || '';
    document.getElementById('amid').value = option.dataset.middle || '';
    document.getElementById('al').value = option.dataset.last || '';
    document.getElementById('aph').value = option.dataset.phone || '';
  });

  // ---- Users & Roles: edit an account's email and type right in its table row ----
  // Switches a row between showing values and showing edit boxes. Locked fields (e.g. your own
  // account type) stay disabled.
  function setEditing(row, editing) {
    row.classList.toggle('is-editing', editing);
    row.querySelector('[data-account-manage]').hidden = editing;
    row.querySelector('[data-account-save]').hidden = !editing;
    row.querySelectorAll('[data-display-email], [data-display-role]').forEach(el => { el.hidden = editing; });
    row.querySelectorAll('.account-edit-field').forEach(el => {
      el.hidden = !editing;
      el.disabled = !editing || el.hasAttribute('data-locked');
    });
  }

  // Puts an account's saved values into the row: what's shown, and the "original" values the form
  // sends so the server can tell if someone else changed it meanwhile.
  function savedValues(row, account) {
    row.dataset.savedEmail = account.email;
    row.dataset.savedRole = account.role_key;
    row.querySelector('[data-display-email]').textContent = account.email;
    row.querySelector('[data-display-role]').textContent = account.label;
    const form = row.querySelector('[data-account-save]');
    form.elements.original_email.value = account.email;
    form.elements.original_role.value = account.role_key;
  }

  // Hides / shows the error line under a row. With `current` (someone else changed the account),
  // it also shows the values that are saved now.
  function clearError(row) {
    document.getElementById('account-error-' + row.dataset.accountId).hidden = true;
  }

  function showError(row, message, current) {
    const errorRow = document.getElementById('account-error-' + row.dataset.accountId);
    errorRow.querySelector('[role=alert]').textContent = message;
    const baseline = errorRow.querySelector('[data-current-record]');
    if (current) {
      savedValues(row, current);
      baseline.textContent = 'Current saved email: ' + current.email + ' · Account type: ' + current.label;
    }
    baseline.hidden = !current;
    errorRow.hidden = false;
  }

  // "Manage" opens a row for editing; "Cancel" closes it and restores the saved values.
  // Ctrl/Cmd/Shift-clicks are left alone so the link can still open in a new tab.
  document.addEventListener('click', function (event) {
    const manage = event.target.closest('[data-account-manage]');
    const cancel = event.target.closest('[data-account-cancel]');
    const control = manage || cancel;
    if (!control || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const row = control.closest('[data-account-id]');
    event.preventDefault();
    if (row.dataset.saving) return;
    row.querySelector('[data-edit-email]').value = row.dataset.savedEmail;
    row.querySelector('[data-edit-role]').value = row.dataset.savedRole;
    clearError(row);
    setEditing(row, Boolean(manage));
    row.querySelector(manage ? '[data-edit-email]' : '[data-account-manage]').focus();
  });

  // Form submits: "Disable" asks first; "Save" sends the row's form in the background and updates
  // the row in place (or shows the error), instead of reloading the page.
  document.addEventListener('submit', async function (event) {
    const statusForm = event.target.closest('[data-account-status]');
    if (statusForm) {
      if (statusForm.closest('[data-account-id]').dataset.saving ||
          (statusForm.elements.action.value === 'disable' && !window.confirm('Disable ' + statusForm.dataset.accountName + '? They will lose sign-in access. Their existing records will be kept.'))) event.preventDefault();
      return;
    }
    const form = event.target.closest('[data-account-save]');
    if (!form) return;
    event.preventDefault();
    const row = form.closest('[data-account-id]');
    if (row.dataset.saving) return;
    const body = new URLSearchParams(new FormData(form));
    row.dataset.saving = 'true';
    form.setAttribute('aria-busy', 'true');
    const save = form.querySelector('button[type=submit]');
    save.disabled = true;
    row.querySelectorAll('.account-edit-field').forEach(el => { el.disabled = true; });
    clearError(row);
    try {
      const response = await fetch(form.action, {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body,
      });
      if (response.redirected || !response.headers.get('content-type')?.includes('application/json')) {
        showError(row, 'Could not save. Reload the page and check that you are still signed in.');
        return;
      }
      const result = await response.json();
      if (!response.ok) { showError(row, result.error || 'Could not save this account.', result.current); return; }
      savedValues(row, result.account);
      row.querySelector('[data-edit-email]').value = result.account.email;
      row.querySelector('[data-edit-role]').value = result.account.role_key;
      setEditing(row, false);
      const message = document.querySelector('[data-account-message]');
      message.textContent = result.message;
      message.hidden = false;
      // If the saved account no longer matches the page's filters (e.g. its type changed while
      // filtering by type), remove its row and update the count.
      const params = new URL(window.location.href).searchParams;
      const role = params.get('role') || '';
      const query = (params.get('q') || '').trim().toLowerCase();
      const searchable = [row.dataset.fullName, result.account.email, row.dataset.organization].join(' ').toLowerCase();
      if ((role && role !== result.account.role_key) || (query && !searchable.includes(query))) {
        document.getElementById('account-error-' + row.dataset.accountId).remove();
        row.remove();
        const count = document.querySelectorAll('[data-account-id]').length;
        document.querySelector('[data-account-count]').textContent = count;
        document.querySelector('[data-account-empty]').hidden = count !== 0;
        document.querySelector('[data-account-table]').hidden = count === 0;
      } else row.querySelector('[data-account-manage]').focus();
    } catch {
      showError(row, 'Could not save this account. Your changes are still here; please try again.');
    } finally {
      delete row.dataset.saving;
      form.removeAttribute('aria-busy');
      save.disabled = false;
      if (row.classList.contains('is-editing')) row.querySelectorAll('.account-edit-field').forEach(el => { el.disabled = el.hasAttribute('data-locked'); });
    }
  });
})();
