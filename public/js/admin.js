// Fills the name, phone and email boxes when the admin picks a recent inquiry contact.
(function () {
  var pick = document.querySelector('[data-prefill]');
  if (!pick) return;
  pick.addEventListener('change', function () {
    var option = pick.options[pick.selectedIndex];
    if (!option.value) return;
    document.getElementById('am').value = option.value;
    document.getElementById('an').value = option.dataset.first || '';
    document.getElementById('amid').value = option.dataset.middle || '';
    document.getElementById('al').value = option.dataset.last || '';
    document.getElementById('aph').value = option.dataset.phone || '';
  });
})();
