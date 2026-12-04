/* "Back" button, top left of the page. It shows after someone follows a link inside a page
   (a card, a button, a footer link), never after a tab in the header or the staff sidebar.
   It returns to the previous page at the exact spot they were reading.

   How: a link click saves { where it goes, the page it came from, the scroll position } in
   sessionStorage. The next page picks that up and stores it in its own history entry, so the
   button survives a refresh and the browser's back/forward buttons. */
(function () {
  var PENDING = 'srca-back';     // set by a click, read by the next page
  var RETURN = 'srca-return';    // set by the Back button, read by the page it returns to
  var TABS = '#sn, aside.side, .admin-picker, .skip, .back-link'; // navigation areas: no Back button after these
  var here = location.pathname + location.search;

  // sessionStorage helpers that never throw (storage can be blocked in private browsing).
  function read(key) {
    try { return JSON.parse(sessionStorage.getItem(key) || 'null'); } catch (e) { return null; }
  }
  function write(key, value) {
    try {
      if (value == null) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(value));
    } catch (e) { /* private mode or storage blocked: no Back button, nothing breaks */ }
  }

  // 1. A link click inside the page remembers where we were.
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var link = e.target.closest && e.target.closest('a[href]');
    if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return;
    var url = new URL(link.href, location.href);
    if (url.origin !== location.origin || (url.pathname + url.search === here)) return; // other sites, same-page anchors
    if (link.closest(TABS)) { write(PENDING, null); return; }
    write(PENDING, { from: location.href, y: Math.round(window.scrollY), t: Date.now() });
  });

  // 2. Arriving from such a click: keep it with this page's history entry.
  var state = history.state && history.state.srcaBack;
  var pending = read(PENDING);
  write(PENDING, null);
  // 15 seconds covers slow connections and server redirects (e.g. a link that lands on /login).
  if (!state && pending && Date.now() - pending.t < 15000 && pending.from !== location.href) {
    state = { from: pending.from, y: pending.y };
    try { history.replaceState(Object.assign({}, history.state, { srcaBack: state }), ''); } catch (e) {}
  }

  // 3. Show the button.
  var slot = document.querySelector('[data-back-slot]');
  if (state && slot) {
    var back = document.createElement('a');
    back.className = 'back-link';
    back.href = state.from;
    back.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>Back';
    back.addEventListener('click', function (e) {
      e.preventDefault();
      write(RETURN, { url: state.from, y: state.y });
      // The browser's own back keeps the earlier page exactly as it was (form entries, open menus).
      if (history.length > 1 && document.referrer && new URL(document.referrer).origin === location.origin) history.back();
      else location.href = state.from;
    });
    // Admin pages on desktop: the button goes at the top of the sidebar, above Notifications.
    // Phones (sidebar hidden, 760px and under) keep it in the slot under the header.
    var side = document.querySelector('.admin-shell > aside.side .side-pin');
    var wide = window.matchMedia('(min-width: 761px)');
    var place = function () {
      var inSide = Boolean(side && wide.matches);
      back.classList.toggle('side-back', inSide);
      if (inSide) side.insertBefore(back, side.firstChild);
      else slot.appendChild(back);
      slot.hidden = inSide;
    };
    place();
    if (side && wide.addEventListener) wide.addEventListener('change', place);
  }

  // 4. Returned with the Back button: put the reader back where they were. Browsers usually do
  //    this already; this covers pages that grow as photos and the map load.
  window.addEventListener('pageshow', function (e) {
    var ret = read(RETURN);
    if (!ret || ret.url !== location.href) return;
    write(RETURN, null);
    if (e.persisted) return; // restored from the browser's memory: already in place
    var go = function () { window.scrollTo(0, ret.y); };
    go();
    setTimeout(go, 250);
  });
})();
