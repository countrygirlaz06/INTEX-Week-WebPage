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
