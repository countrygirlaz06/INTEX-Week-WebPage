/* SR&C top nav: hover or click dropdowns, plus smooth "See how we help" scroll. */
(function () {
  var nav = document.getElementById('sn');
  if (!nav) return;
  var dds = Array.prototype.slice.call(nav.querySelectorAll('.sn-dd'));
  var hoverOK = window.matchMedia('(hover: hover) and (pointer: fine)');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var timers = new WeakMap();

  function btnOf(dd) { return dd.querySelector('.sn-dd-btn'); }
  function setOpen(dd, on, pinned) {
    dd.classList.toggle('open', on);
    dd.dataset.pinned = on && pinned ? '1' : '';
    btnOf(dd).setAttribute('aria-expanded', on ? 'true' : 'false');
  }
  function closeAll(except) {
    dds.forEach(function (d) { if (d !== except && d.classList.contains('open')) setOpen(d, false); });
  }
  dds.forEach(function (dd) {
    var btn = btnOf(dd);
    dd.addEventListener('mouseenter', function () {
      if (!hoverOK.matches) return;
      clearTimeout(timers.get(dd));
      closeAll(dd);                                   // hovering another tab closes this one
      if (!dd.classList.contains('open')) setOpen(dd, true, false);
    });
    dd.addEventListener('mouseleave', function () {
      if (!hoverOK.matches || dd.dataset.pinned === '1') return;
      timers.set(dd, setTimeout(function () { setOpen(dd, false); }, 140));
    });
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (dd.classList.contains('open') && dd.dataset.pinned === '1') { setOpen(dd, false); return; }
      closeAll(dd);
      setOpen(dd, true, true);                        // click keeps it open until a click elsewhere
    });
    dd.addEventListener('focusout', function (e) {
      if (!dd.contains(e.relatedTarget) && dd.dataset.pinned !== '1') setOpen(dd, false);
    });
  });
  document.addEventListener('click', function (e) { if (!e.target.closest('.sn-dd')) closeAll(); });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var open = dds.filter(function (d) { return d.classList.contains('open'); });
    closeAll();
    if (open[0]) btnOf(open[0]).focus();
  });

  // Highlight the current page's tab.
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
