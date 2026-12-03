// Donation form (/donate): shows the custom amount box only for "Other amount",
// and the "Your country" box only when the country is "Other". The form works without this.
(function () {
  var form = document.querySelector('form[action="/donate"]');
  if (!form) return;
  // Shows or hides the optional boxes to match the current choices. Runs on every change.
  function update() {
    var checked = form.querySelector('input[name="amount"]:checked');
    var amount = checked ? checked.value : '';
    var country = form.querySelector('#country').value;
    form.querySelectorAll('[data-show-amount]').forEach(function (el) {
      el.hidden = el.getAttribute('data-show-amount') !== amount;
    });
    form.querySelectorAll('[data-show-country]').forEach(function (el) {
      el.hidden = el.getAttribute('data-show-country') !== country;
    });
  }
  form.addEventListener('change', function (event) {
    update();
    if (event.target.name === 'amount' && event.target.value === 'other') form.querySelector('#customAmount').focus();
  });
  update();
})();
