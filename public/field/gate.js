// Runs first on both field pages (an external file because the site's
// Content-Security-Policy blocks inline scripts).
//
//   /field      download page. opened from the home screen (an older
//               install points here)? go straight into the app.
//   /field/app  the app only runs once installed (opened from the home
//               screen). in a normal browser tab, send people to the
//               download page: a tab gets closed or lost, and iPhone can
//               clear a website's saved data after 7 days unused, taking
//               unsynced entries with it. installed apps keep theirs.
//               ?dev=1 skips this on a laptop, outside production (the
//               server sets data-allow-browser).
(function () {
    var installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    var page = document.documentElement.dataset.fieldPage;
    if (page === "install" && installed) location.replace("/field/app");
    if (page === "app" && !installed) {
        var dev = document.documentElement.dataset.allowBrowser === "true" && /[?&]dev=1/.test(location.search);
        if (!dev) location.replace("/field");
    }
})();
