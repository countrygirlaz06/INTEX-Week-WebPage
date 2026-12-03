/* SR&C top nav: hover or click dropdowns, plus smooth "See how we help" scroll. */
(function () {
  var nav = document.getElementById('sn');
  if (!nav) return;
  var dds = Array.prototype.slice.call(nav.querySelectorAll('.sn-dd'));
  var hoverOK = window.matchMedia('(hover: hover) and (pointer: fine)'); // a mouse (not a touch screen)
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var phone = window.matchMedia('(max-width: 1000px)');   // matches the CSS: tabs fold into a menu
  var burger = nav.querySelector('.sn-burger');
  var timers = new WeakMap(); // each dropdown's pending "close" timer

  // A dropdown's button.
  function btnOf(dd) { return dd.querySelector('.sn-dd-btn'); }
  // Opens or closes a dropdown. "Pinned" means it was opened by a click, so moving the mouse
  // away doesn't close it.
  function setOpen(dd, on, pinned) {
    dd.classList.toggle('open', on);
    dd.dataset.pinned = on && pinned ? '1' : '';
    btnOf(dd).setAttribute('aria-expanded', on ? 'true' : 'false');
  }
  // Closes every dropdown except one (or all of them).
  function closeAll(except) {
    dds.forEach(function (d) { if (d !== except && d.classList.contains('open')) setOpen(d, false); });
  }
  dds.forEach(function (dd) {
    var btn = btnOf(dd);
    dd.addEventListener('mouseenter', function () {
      if (!hoverOK.matches || phone.matches) return;
      clearTimeout(timers.get(dd));
      closeAll(dd);                                   // hovering another tab closes this one
      if (!dd.classList.contains('open')) setOpen(dd, true, false);
    });
    // A short delay before closing, so moving the mouse diagonally into the menu doesn't close it.
    dd.addEventListener('mouseleave', function () {
      if (!hoverOK.matches || phone.matches || dd.dataset.pinned === '1') return;
      timers.set(dd, setTimeout(function () { setOpen(dd, false); }, 140));
    });
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (dd.classList.contains('open') && dd.dataset.pinned === '1') { setOpen(dd, false); return; }
      closeAll(dd);
      setOpen(dd, true, true);                        // click keeps it open until a click elsewhere
    });
    // Tabbing out of a dropdown with the keyboard closes it.
    dd.addEventListener('focusout', function (e) {
      if (!dd.contains(e.relatedTarget) && dd.dataset.pinned !== '1') setOpen(dd, false);
    });
  });
  // Phone menu: the three-line button opens it; a click outside the header closes it.
  function setMenu(on) {
    nav.classList.toggle('menu-open', on);
    if (burger) { burger.setAttribute('aria-expanded', on ? 'true' : 'false'); burger.setAttribute('aria-label', on ? 'Close menu' : 'Open menu'); }
    if (!on) closeAll();
  }
  if (burger) burger.addEventListener('click', function (e) {
    e.stopPropagation();
    setMenu(!nav.classList.contains('menu-open'));
  });
  phone.addEventListener('change', function () { setMenu(false); });

  // A click anywhere outside a tab folds its sub-tabs; outside the header it also closes the phone menu.
  document.addEventListener('click', function (e) {
    if (!e.target.closest('.sn-dd')) closeAll();
    if (!e.target.closest('#sn') && nav.classList.contains('menu-open')) setMenu(false);
  });
  // Escape closes an open dropdown (focus returns to its button), or else the phone menu.
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (nav.classList.contains('menu-open') && !nav.querySelector('.sn-dd.open')) { setMenu(false); if (burger) burger.focus(); return; }
    var open = dds.filter(function (d) { return d.classList.contains('open'); });
    closeAll();
    if (open[0]) btnOf(open[0]).focus();
  });

  // Highlight the current page's tab.
  // Each tab lists the paths it covers in data-match; the last match wins, so a more specific
  // tab listed later beats a general one.
  var path = location.pathname.replace(/\/$/, '') || '/';
  var best = null;
  nav.querySelectorAll('[data-match]').forEach(function (el) {
    var m = el.getAttribute('data-match').split(' ');
    m.forEach(function (p) {
      var hit = p === '/' ? path === '/' : (path === p || path.indexOf(p + '/') === 0);
      if (hit) best = el;
    });
  });
  if (best) { best.classList.add('on'); best.setAttribute('aria-current', 'page'); }

  // "See how we help": smooth scroll, landing just under the sticky nav.
  var see = document.getElementById('seeHelp');
  if (see) see.addEventListener('click', function (e) {
    var t = document.getElementById('what-we-do');
    if (!t) return;
    e.preventDefault();
    var top = t.getBoundingClientRect().top + window.pageYOffset - nav.offsetHeight;
    window.scrollTo({ top: top, behavior: reduce.matches ? 'auto' : 'smooth' });
  });
})();
