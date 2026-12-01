// Shows or hides the inquiry fields that only apply to some inquiry types or to "Other" countries.
(function () {
  var form = document.querySelector('form[action="/inquiry"]');
  if (!form) return;
  function update() {
    var checked = form.querySelector('input[name="type"]:checked');
    var type = checked ? checked.value : '';
    var country = form.querySelector('#country').value;
    form.querySelectorAll('[data-show-types]').forEach(function (el) {
      el.hidden = el.getAttribute('data-show-types').split(' ').indexOf(type) === -1;
    });
    form.querySelectorAll('[data-show-country]').forEach(function (el) {
      el.hidden = el.getAttribute('data-show-country') !== country;
    });
  }
  form.addEventListener('change', update);
  update();
})();
