// The "reply sent" pop-up on the inquiry page: closes itself after 10 seconds, but waits while the
// mouse is over it or it has keyboard focus, so nobody loses it mid-read. It has a close button too.
(() => {
  const toast = document.querySelector('[data-reply-toast]');
  if (!toast) return;

  const dismiss = toast.querySelector('[data-dismiss-reply-toast]');
  let timer;
  const pause = () => window.clearTimeout(timer);
  // Removes the pop-up. If focus was inside it, focus moves to the reply section so keyboard
  // users aren't left nowhere.
  const close = () => {
    pause();
    if (toast.contains(document.activeElement)) {
      const target = document.querySelector('#inquiry-reply > summary') || document.getElementById('main');
      target?.focus({ preventScroll: true });
    }
    toast.remove();
  };
  // (Re)starts the 10-second timer, unless the pop-up is hovered or focused.
  const scheduleDismiss = () => {
    pause();
    if (toast.isConnected && !toast.matches(':hover') && !toast.contains(document.activeElement)) {
      timer = window.setTimeout(close, 10000);
    }
  };

  dismiss.hidden = false;
  dismiss.addEventListener('click', close);
  toast.addEventListener('pointerenter', pause);
  toast.addEventListener('pointerleave', scheduleDismiss);
  toast.addEventListener('focusin', pause);
  toast.addEventListener('focusout', () => window.setTimeout(scheduleDismiss, 0));
  scheduleDismiss();
})();
