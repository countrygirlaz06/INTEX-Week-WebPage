(() => {
  const toast = document.querySelector('[data-reply-toast]');
  if (!toast) return;

  const dismiss = toast.querySelector('[data-dismiss-reply-toast]');
  let timer;
  const pause = () => window.clearTimeout(timer);
  const close = () => {
    pause();
    if (toast.contains(document.activeElement)) {
      const target = document.querySelector('#inquiry-reply > summary') || document.getElementById('main');
      target?.focus({ preventScroll: true });
    }
    toast.remove();
  };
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
