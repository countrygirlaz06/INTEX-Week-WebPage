document.querySelectorAll('[data-view-group]').forEach(group => {
  const controls = [...group.querySelectorAll('[data-view-choice]')];
  const panels = [...group.querySelectorAll('[data-view-panel]')];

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
  select(group.dataset.initialView);
  group.querySelector('[data-view-controls]')?.removeAttribute('hidden');
});
