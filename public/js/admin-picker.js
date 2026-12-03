// Phone admin section picker (views/admin/_picker.ejs): close it on a tap outside or Escape.
(function () {
  const picker = document.querySelector('[data-admin-picker]');
  if (!picker) return;
  document.addEventListener('click', function (event) {
    if (picker.open && !picker.contains(event.target)) picker.open = false;
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && picker.open) { picker.open = false; picker.querySelector('summary').focus(); }
  });
})();
