// Inquiry form behaviour: shows the fields that apply, fills the state list from the country,
// and on submit checks every required field. Anything missing is highlighted in red with a
// message, and the page scrolls to the first one. (The server checks everything again.)
(function () {
  var form = document.getElementById('inquiry-form');
  if (!form) return;
  var regions = JSON.parse(form.dataset.regions || '{}'); // country -> list of states (from lib/regions.js)
  // People who turned off animations in their system settings get instant scrolling.
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // The ticked inquiry type ('donor', 'university', ...), and every field box on the form.
  var currentType = function () { var c = form.querySelector('input[name="type"]:checked'); return c ? c.value : ''; };
  var fields = function () { return Array.prototype.slice.call(form.querySelectorAll('[data-field]')); };

  // ---- which fields are required right now ----
  // Each field says when it's required in data-required: "always", "types:partner university"
  // (only for those types), or "country:Other" (only when that country is picked).
  function isRequired(field) {
    var rule = field.dataset.required || '';
    if (rule === 'always') return true;
    if (rule.indexOf('types:') === 0) return rule.slice(6).split(' ').indexOf(currentType()) !== -1;
    if (rule.indexOf('country:') === 0) return form.elements.country.value === rule.slice(8);
    return false;
  }
  // Hidden fields (or ones inside a hidden section) are never checked.
  function isHidden(field) { return field.hidden || !!field.closest('[hidden]'); }

  // Shows only the fields that apply to the chosen type and country (data-show-types), and
  // relabels Organization as University for university partners.
  function updateVisibility() {
    var type = currentType();
    form.querySelectorAll('[data-show-types]').forEach(function (el) {
      el.hidden = el.dataset.showTypes.split(' ').indexOf(type) === -1;
    });
    var loc = form.querySelector('[data-field="otherCountry"]');
    loc.hidden = form.elements.country.value !== 'Other';
    var label = form.querySelector('[data-org-label]');
    if (label) label.textContent = type === 'university' ? 'University' : 'Organization';
    var org = form.querySelector('#organization');
    org.placeholder = type === 'university' ? 'Enter the name of your university' : 'Enter the name of your organization';
    fields().forEach(function (f) { // show an asterisk only on fields that are required now
      var mark = f.querySelector('.req');
      if (mark) mark.hidden = !isRequired(f);
    });
  }

  // ---- state list follows the country ----
  // Rebuilds the State dropdown for the chosen country, keeping the old choice if it still fits.
  function updateStates() {
    var country = form.elements.country.value;
    var select = form.elements.state;
    var keep = select.value;
    var list = regions[country] || [];
    select.innerHTML = '';
    var first = document.createElement('option');
    first.value = '';
    first.textContent = country ? 'Select your state, province or region…' : 'Select your country first…';
    select.appendChild(first);
    list.forEach(function (name) {
      var o = document.createElement('option');
      o.textContent = name;
      select.appendChild(o);
    });
    if (list.indexOf(keep) !== -1) select.value = keep;
    else if (list.length === 1) select.value = list[0]; // "Other": nothing to choose
  }

  // ---- checking ----
  // True when a field has an acceptable answer. data-kind says what sort of field it is: radio
  // buttons, a checkbox group (at least one ticked), a single checkbox, or a text/select box.
  function valueOk(field) {
    var kind = field.dataset.kind;
    if (kind === 'radio') return !!field.querySelector('input:checked');
    if (kind === 'group') return !!field.querySelector('input:checked');
    if (kind === 'single') return field.querySelector('input').checked;
    var control = field.querySelector('input, select, textarea');
    var v = (control.value || '').trim();
    if (!v) return false;
    if (control.type === 'email') return EMAIL.test(v);
    return true;
  }

  // Marks a field red with its error message (role=alert so screen readers read it out), or clears that.
  function setInvalid(field, text) {
    field.classList.add('invalid');
    var p = field.querySelector('[data-error-for]');
    if (p) { p.textContent = text || field.dataset.error; p.hidden = false; p.setAttribute('role', 'alert'); }
    var control = field.querySelector('input, select, textarea');
    if (control) control.setAttribute('aria-invalid', 'true');
  }
  function clearInvalid(field) {
    field.classList.remove('invalid');
    var p = field.querySelector('[data-error-for]');
    if (p) { p.hidden = true; p.textContent = ''; }
    field.querySelectorAll('[aria-invalid]').forEach(function (c) { c.removeAttribute('aria-invalid'); });
  }

  // Scrolls a field to the middle of the screen and puts the cursor in it.
  function goTo(field) {
    var target = field.querySelector('input, select, textarea') || field;
    field.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
  }

  // On submit: find every visible required field without a good answer. If there are any, stop
  // the submit, mark them, show a summary at the top, and jump to the first one.
  form.addEventListener('submit', function (event) {
    updateVisibility();
    var missing = fields().filter(function (f) {
      clearInvalid(f);
      return !isHidden(f) && isRequired(f) && !valueOk(f);
    });
    if (!missing.length) return; // everything is filled in: let the form send
    event.preventDefault();
    missing.forEach(function (f) { setInvalid(f); });
    var summary = document.getElementById('form-error');
    summary.textContent = missing.length === 1
      ? 'One required field needs your attention (marked in red below).'
      : missing.length + ' required fields need your attention (marked in red below).';
    summary.hidden = false;
    goTo(missing[0]);
  });

  // clear a field's red state as soon as the person fixes it
  function onEdit(event) {
    var field = event.target.closest('[data-field]');
    if (field && field.classList.contains('invalid') && valueOk(field)) clearInvalid(field);
  }
  form.addEventListener('input', onEdit);
  form.addEventListener('change', function (event) {
    if (event.target.name === 'country') updateStates();
    if (event.target.name === 'country' || event.target.name === 'type') updateVisibility();
    onEdit(event);
  });

  // ---- call scheduler: one day at a time, with each time also shown in the visitor's own zone ----
  var daySelect = document.getElementById('slotDay');
  if (daySelect) {
    // Without JavaScript every day's times are listed. With it, a day dropdown shows one day at a time.
    var showDay = function () {
      form.querySelectorAll('.slot-day').forEach(function (day) { day.hidden = day.dataset.day !== daySelect.value; });
    };
    daySelect.hidden = false;
    form.querySelector('.slot-day-label').hidden = false;
    form.querySelectorAll('.slot-day-name').forEach(function (name) { name.hidden = true; });
    daySelect.addEventListener('change', showDay);
    showDay();
    // Visitors outside the Solomon Islands also see each time in their own time zone.
    try {
      var zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (zone && zone !== 'Pacific/Guadalcanal') {
        var fmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
        form.querySelectorAll('[data-local-time]').forEach(function (el) {
          el.textContent = fmt.format(new Date(el.dataset.localTime)) + ' your time';
        });
        var note = form.querySelector('[data-local-zone]');
        if (note) note.textContent = '. Your local time is shown under each one';
      }
    } catch (e) { /* older browsers: Solomon Islands times only */ }
  }

  // Set the form up for whatever is already chosen (e.g. after the server sent it back).
  updateStates();
  updateVisibility();

  // The server sends the form back with errors if something slipped through: jump to the first one.
  var first = form.querySelector('.field.invalid');
  if (first) goTo(first);
  else if (!document.getElementById('form-error').hidden) document.getElementById('form-error').scrollIntoView({ block: 'center' });
})();
