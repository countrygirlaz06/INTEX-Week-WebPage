// Inquiry CRM list: picking an owner saves straight away. Without JavaScript the Save button does it.
document.querySelectorAll('.owner-form').forEach(function (form) {
  var select = form.querySelector('[data-autosave]');
  var button = form.querySelector('button');
  if (!select || !button) return;
  button.hidden = true;
  // requestSubmit runs the form's normal submit steps; older browsers fall back to submit().
  select.addEventListener('change', function () { form.requestSubmit ? form.requestSubmit() : form.submit(); });
});
