// Impact Map: a zoomable map (Leaflet + OpenStreetMap) with the same behaviour as the static
// picture it replaces. Numbered island markers filter the "Projects by Area" list; zooming in
// swaps them for one pin per project area. If Leaflet or the tiles can't load, the static
// picture and its marker links stay in place.
(function () {
  var live = document.querySelector('[data-impact-map]');
  if (!live || !window.L) return;
  var regions = JSON.parse(live.dataset.impactMap || '[]');
  var group = live.closest('[data-view-group]');
  var fallback = document.querySelector('[data-impact-map-fallback]');

  live.hidden = false;
  if (fallback) fallback.hidden = true;
  document.querySelectorAll('[data-map-caption-live]').forEach(function (el) { el.hidden = false; });
  document.querySelectorAll('[data-map-caption-fallback]').forEach(function (el) { el.hidden = true; });

  var COUNTRY = L.latLngBounds([-11.9, 155.5], [-6.4, 167.1]); // Shortland Is. to Santa Cruz Is.
  // On phones the whole country is too small to tell the markers apart, so the starting (and
  // 'Show All') view frames the areas that have projects instead.
  var HOME = window.matchMedia('(max-width: 700px)').matches && regions.length
    ? L.latLngBounds(regions.map(function (a) { return [a.lat, a.lng]; })).pad(0.35)
    : COUNTRY;
  var PROJECT_ZOOM = 9; // at this zoom and closer, show each project area instead of island totals

  var map = L.map(live.querySelector('.impact-map-canvas'), {
    minZoom: 5, maxZoom: 16, maxBounds: COUNTRY.pad(0.6), maxBoundsViscosity: 0.8,
    scrollWheelZoom: false, // don't trap the page scroll; turned on once someone clicks the map
  });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  map.fitBounds(HOME);
  map.on('click focus', function () { map.scrollWheelZoom.enable(); });
  map.getContainer().addEventListener('mouseleave', function () { map.scrollWheelZoom.disable(); });

  // Makes text safe to put in the map's HTML labels and pop-ups.
  function esc(text) {
    return String(text).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
  }

  var regionMarkers = {};
  var regionLayer = L.layerGroup();
  var projectLayer = L.layerGroup();

  regions.forEach(function (area) {
    var count = area.projects.length;
    var marker = L.marker([area.lat, area.lng], {
      keyboard: true,
      title: area.name + ': ' + count + ' published ' + (count === 1 ? 'project' : 'projects'),
      icon: L.divIcon({
        className: 'map-pin-region' + (area.labelLeft ? ' label-left' : ''),
        html: '<strong>' + count + '</strong><span>' + esc(area.name) + '</span>',
        iconSize: null, iconAnchor: [17, 17],
      }),
    });
    marker.on('click', function () { chooseArea(area.key); });
    regionMarkers[area.key] = marker;
    regionLayer.addLayer(marker);

    area.projects.forEach(function (project) {
      if (project.lat == null || project.lng == null) return;
      var pin = L.marker([project.lat, project.lng], {
        keyboard: true,
        title: project.name + ', ' + project.label,
        icon: L.divIcon({ className: 'map-pin-project', html: '<span></span>', iconSize: [22, 22], iconAnchor: [11, 11] }),
      });
      pin.bindTooltip(esc(project.name), { direction: 'top', offset: [0, -10] });
      // Details from approved field reports: a photo (consent given), the type, and the results.
      pin.bindPopup(
        (project.photo ? '<img class="map-popup-photo" src="/impact-map/photos/' + encodeURIComponent(project.photo) +
          '" alt="Field photo from ' + esc(project.name) + '" width="260" height="160">' : '') +
        '<p class="map-popup-kind">' + esc(project.kind) + (project.pillar ? ' · ' + esc(project.pillar) : '') + '</p>' +
        '<p class="map-popup-name">' + esc(project.name) + '</p><p class="map-popup-area">' + esc(project.label) + '</p>' +
        '<ul class="map-popup-facts">' + (project.facts || []).map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ul>' +
        '<a href="/our-work/projects/' + encodeURIComponent(project.slug) + '">About this ' + esc(project.kind.toLowerCase()) + ' &rarr;</a>',
        { maxWidth: 280, minWidth: 240 });
      pin.on('click', function () { selectInList(area.key); });
      projectLayer.addLayer(pin);
    });
  });

  // Zoomed out: island markers with project counts. Zoomed in: one pin per project.
  function showLayers() {
    var close = map.getZoom() >= PROJECT_ZOOM;
    if (close) { map.removeLayer(regionLayer); projectLayer.addTo(map); }
    else { map.removeLayer(projectLayer); regionLayer.addTo(map); }
  }
  map.on('zoomend', showLayers);
  showLayers();

  // The map area that fits all of an island's project pins (or just its marker if none have a place).
  function boundsFor(key) {
    var area = regions.filter(function (a) { return a.key === key; })[0];
    if (!area) return null;
    var points = area.projects.filter(function (p) { return p.lat != null; }).map(function (p) { return [p.lat, p.lng]; });
    return points.length ? L.latLngBounds(points) : L.latLngBounds([[area.lat, area.lng], [area.lat, area.lng]]);
  }

  // Smoothly zooms to an island, or back out to the whole country for 'all'.
  function flyTo(key) {
    var bounds = key === 'all' ? null : boundsFor(key);
    if (!bounds) { map.flyToBounds(HOME, { duration: 0.8 }); return; }
    map.flyToBounds(bounds.pad(0.4), { maxZoom: 11, duration: 0.8 });
  }

  // Marks the selected island's marker.
  function highlight(key) {
    Object.keys(regionMarkers).forEach(function (k) {
      var el = regionMarkers[k].getElement();
      if (el) el.classList.toggle('is-selected', k === key);
    });
  }

  // The list's filter buttons (public-views.js) are the single source of truth for the selection.
  function selectInList(key) {
    var button = group && group.querySelector('[data-view-controls] [data-view-choice="' + key + '"]');
    if (button && button.getAttribute('aria-pressed') !== 'true') button.click();
    else highlight(key);
  }
  // Clicking an island marker: filter the list and zoom to it.
  function chooseArea(key) { selectInList(key); flyTo(key); }

  if (group) {
    group.querySelectorAll('[data-view-controls] [data-view-choice]').forEach(function (button) {
      button.addEventListener('click', function () { highlight(button.dataset.viewChoice); flyTo(button.dataset.viewChoice); });
    });
    var initial = group.dataset.initialView;
    if (initial && initial !== 'all') { map.fitBounds(boundsFor(initial).pad(0.4), { maxZoom: 11 }); highlight(initial); }
  }

  var reset = live.querySelector('[data-map-reset]');
  if (reset) reset.addEventListener('click', function () { selectInList('all'); flyTo('all'); });
})();
