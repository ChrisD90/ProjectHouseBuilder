/* Retired service worker. Only the removed classic pages registered it; the React app does
   not. Browsers that still have it installed fetch this version on their next update check:
   it clears every cache it created and unregisters itself, so no stale classic assets stay. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .then(() => self.registration.unregister()),
  );
});
