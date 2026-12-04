// Admin dropdowns built on <details>: the phone section picker (views/admin/_picker.ejs) and any
// menu marked data-dropdown (e.g. Site Content's New menu). Close them on a click outside or Escape.
(function () {
  const menus = document.querySelectorAll('[data-admin-picker], [data-dropdown]');
  if (!menus.length) return;
  document.addEventListener('click', function (event) {
    menus.forEach(function (menu) {
      if (menu.open && !menu.contains(event.target)) menu.open = false;
    });
  });
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    menus.forEach(function (menu) {
      if (menu.open) { menu.open = false; menu.querySelector('summary').focus(); }
    });
  });
})();
