// Network-only service worker: never cache authenticated or tenant-specific content.
// Offline support will be implemented separately with explicit data isolation.
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', event => { event.waitUntil(self.clients.claim()); });
