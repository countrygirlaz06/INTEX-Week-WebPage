// Native dialogs provide focus trapping and Escape support for the two mobile menus.
// On phones, the site menu and the staff menu open as slide-out drawers (<dialog> elements).
// Also: the staff sidebar's fold-out groups (only one open at a time). Browsers without <dialog>
// keep the plain links.
(function () {
  if (typeof HTMLDialogElement === 'undefined') return;
  const mobile = window.matchMedia('(max-width: 760px)'); // matches the CSS phone breakpoint
  const dialogs = [...document.querySelectorAll('.mobile-drawer')];
  const brand = document.querySelector('.nav .brand[data-open-drawer]');
  const staffButton = document.querySelector('.mobile-staff-toggle');
  document.documentElement.classList.add('nav-enhanced');
  if (staffButton) staffButton.hidden = false;
  const siteButton = document.querySelector('.mobile-site-toggle');
  if (siteButton) siteButton.hidden = false;

  // On phones the logo acts as the menu button; on bigger screens it's a normal home link.
  function updateBrand() {
    if (!brand) return;
    // WCAG 2.5.3 (label in name): no custom aria-label, so the accessible name is the visible
    // text "SR&C Solomon Rise & Care" and voice-control users can say what they see. On phones the
    // logo opens the menu; role=button + aria-haspopup tells screen readers that instead.
    brand.removeAttribute('aria-label');
    if (mobile.matches) {
      brand.setAttribute('role', 'button');
      brand.setAttribute('aria-haspopup', 'dialog');
      brand.setAttribute('aria-controls', 'site-menu');
      brand.setAttribute('aria-expanded', 'false');
    } else {
      brand.removeAttribute('role');
      brand.removeAttribute('aria-haspopup');
      brand.removeAttribute('aria-controls');
      brand.removeAttribute('aria-expanded');
    }
  }
  updateBrand();

  // Tapping a menu button (on phones) opens its drawer and closes any other.
  document.addEventListener('click', function (event) {
    const trigger = event.target.closest('[data-open-drawer]');
    if (!trigger || !mobile.matches || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const drawer = document.getElementById(trigger.dataset.openDrawer);
    if (!drawer) return;
    event.preventDefault();
    dialogs.forEach(other => { if (other.open) other.close(); });
    trigger.setAttribute('aria-expanded', 'true');
    drawer.showModal();
    document.body.classList.add('drawer-open');
  });
  // Space presses a button (links only respond to Enter), so add it for the logo-as-button.
  if (brand) brand.addEventListener('keydown', function (event) {
    if (mobile.matches && event.key === ' ') { event.preventDefault(); brand.click(); }
  });
  // Each drawer closes with its X button or a tap on the dimmed area outside it, and its menu
  // button is told it's closed again.
  dialogs.forEach(drawer => {
    drawer.querySelector('[data-close-drawer]').addEventListener('click', () => drawer.close());
    drawer.addEventListener('click', event => {
      if (event.target !== drawer) return;
      const box = drawer.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) drawer.close();
    });
    drawer.addEventListener('close', () => {
      document.querySelectorAll('[data-open-drawer="' + drawer.id + '"]').forEach(trigger => trigger.setAttribute('aria-expanded', 'false'));
      if (!dialogs.some(other => other.open)) document.body.classList.remove('drawer-open');
    });
  });
  // Fold-out groups in the menu: opening one closes the others; a click outside or Escape closes them.
  const groups = [...document.querySelectorAll('.site-nav-group')];
  groups.forEach(group => group.addEventListener('toggle', () => {
    if (group.open) groups.filter(other => other !== group).forEach(other => { other.open = false; });
  }));
  document.addEventListener('click', event => {
    groups.filter(group => !group.contains(event.target)).forEach(group => { group.open = false; });
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || dialogs.some(dialog => dialog.open)) return;
    const group = groups.find(group => group.open);
    if (group) {
      group.open = false;
      group.querySelector('summary').focus();
    }
  });
  // Rotating a tablet or resizing the window past the breakpoint closes any open drawer.
  mobile.addEventListener('change', () => {
    dialogs.forEach(drawer => { if (drawer.open) drawer.close(); });
    updateBrand();
  });
})();
