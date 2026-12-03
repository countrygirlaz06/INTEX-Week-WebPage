// Phone boxes (data-phone-input): only numbers go in. Letters and symbols are dropped as they are
// typed or pasted; a leading + (country code) and spaces, dashes, dots and brackets are kept.
// The server checks the same rule (lib/phone.js), so this is a convenience, not the guard.
(function () {
  function clean(value) {
    var lead = /^\s*\+/.test(value) ? '+' : '';
    return lead + value.replace(/[^\d\s().-]/g, '');
  }
  document.querySelectorAll('[data-phone-input]').forEach(function (input) {
    input.addEventListener('input', function () {
      var cleaned = clean(input.value);
      if (cleaned === input.value) return;
      var pos = input.selectionStart - (input.value.length - cleaned.length);
      input.value = cleaned;
      try { input.setSelectionRange(pos, pos); } catch (e) { /* some input types don't allow it */ }
    });
  });
})();
