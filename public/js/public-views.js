// Filter buttons on public pages (e.g. the Impact Map's "Projects by Area"): clicking one shows
// only the matching panels ('all' shows everything). Each [data-view-group] works on its own.
// The filter buttons are hidden in the HTML until this runs; without JavaScript every panel shows.
document.querySelectorAll('[data-view-group]').forEach(group => {
  const controls = [...group.querySelectorAll('[data-view-choice]')];
  const panels = [...group.querySelectorAll('[data-view-panel]')];

  // Shows the panels for `key`, and marks which button is selected (aria-pressed for buttons,
  // aria-current for links) so screen readers announce it.
  function select(key) {
    panels.forEach(panel => { panel.hidden = key !== 'all' && panel.dataset.viewPanel !== key; });
    controls.forEach(control => {
      const active = control.dataset.viewChoice === key;
      if (control.matches('button')) control.setAttribute('aria-pressed', String(active));
      else if (active) control.setAttribute('aria-current', 'location');
      else control.removeAttribute('aria-current');
    });
  }

  controls.forEach(control => control.addEventListener('click', event => {
    if (event.ctrlKey || event.shiftKey || event.metaKey || event.altKey) return;
    select(control.dataset.viewChoice);
    // Map markers are links so they can jump to project areas without JavaScript.
    // Keep that jump after filtering so the matching list is brought into view.
  }));
  // Start on the view the server chose (e.g. from ?area= in the URL).
  select(group.dataset.initialView);
  group.querySelector('[data-view-controls]')?.removeAttribute('hidden');
});
