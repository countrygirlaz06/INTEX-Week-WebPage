// Fills the name and email boxes when the admin picks a recent inquiry contact.
(function () {
  var pick = document.querySelector('[data-prefill]');
  if (!pick) return;
  pick.addEventListener('change', function () {
    var option = pick.options[pick.selectedIndex];
    if (!option.value) return;
    document.getElementById('am').value = option.value;
    if (option.dataset.name) document.getElementById('an').value = option.dataset.name;
  });
})();
