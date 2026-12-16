'use strict';

// One native confirmation per explicit tap. Some browsers only offer
// installation through their own menu. Never prompt on launch or play.
(() => {
  const button = document.getElementById('install');
  const help = document.getElementById('install-help');
  const mode = window.matchMedia('(display-mode: standalone)');
  if (!button || !help || globalThis.empiApp?.postMessage || navigator.standalone || mode.matches || !window.isSecureContext) return;
  let invitation;
  const installed = () => {
    invitation = null;
    button.hidden = true;
    help.hidden = true;
    help.textContent = '';
  };
  button.hidden = false;
  window.addEventListener('appinstalled', installed);
  mode.addEventListener?.('change', () => { if (mode.matches) installed(); });
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    invitation = e;
    help.hidden = true;
    button.hidden = false;
  });
  button.addEventListener('click', async () => {
    const event = invitation;
    invitation = null;
    if (event && !button.disabled) {
      button.disabled = true;
      try {
        await event.prompt();
        if ((await event.userChoice).outcome === 'accepted') installed();
        return;
      } catch { /* The browser can withdraw the offer between taps. */ }
      finally { button.disabled = false; }
    }
    const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    help.textContent = apple ? 'In Safari, tap Share, then Add to Home Screen and Add.'
      : /Android/.test(navigator.userAgent) ? 'In Chrome, open the ⋮ menu, tap Add to Home screen, then Install.'
      : 'Open the browser menu and choose Install EMPI’s Studio. If you already installed it, open it from your apps.';
    help.hidden = false;
  });
})();
