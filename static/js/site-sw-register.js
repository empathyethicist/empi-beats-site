const SW_VERSION = '20260421a';

if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`/sw.js?v=${SW_VERSION}`).catch((err) => {
      console.warn('[empibeats] service worker registration failed:', err);
    });
  });
}
