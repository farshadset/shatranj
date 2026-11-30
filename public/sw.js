/* eslint-disable */

// ChilliChess service worker.
//
// The rules this worker keeps to matter more than its size:
//
// 1. never touch /api/. Realtime chess correctness depends on every request
//    reaching the room server; one cached poll could show a move that was
//    taken back and freeze the board for both players.
// 2. no HTML navigation is ever pinned. The install-time `addAll` once held the
//    homepage, which froze yesterday's document (and yesterday's chunk hashes)
//    in the cache until the worker reinstalled — served exactly when the network
//    flaked, so the page crashed with dead chunk URLs. HTML is network-first;
//    the shell cache only ever holds the newest successful document as the
//    offline fallback, refreshed on every visit.
// 3. stale-while-revalidate is for the engine and its sounds: the reader gets
//    the copy already downloaded while the next version is fetched in the
//    background. These URLs are not build-hashed, so cache-first would pin an
//    old engine forever; network-first would make every board wait for a
//    download it already has.

const VERSION = 'chilli-v3'
const SHELL_CACHE = `${VERSION}-shell`
const ASSET_CACHE = `${VERSION}-assets`

// The offline chess room plays against a bundled, scripted bot, so the shell
// keeps only what that page needs — no engine download is required to play
// with zero bars of signal. The offline page itself is re-saved on every
// successful visit to it (rule 2), so this list is a first-run seed only.
const SHELL_ASSETS = [
  '/offline',
  '/manifest.webmanifest',
  '/icons/pwa/icon-192.png',
  '/icons/pwa/icon-512.png',
]

const CACHEABLE_PREFIXES = [
  '/_next/static/',
  '/icons/',
  '/chess/pieces/',
  '/bot-faces/',
]

const REVALIDATING_PREFIXES = ['/engine/', '/sounds/']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SHELL_CACHE && key !== ASSET_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request

  if (request.method !== 'GET') {
    return
  }

  const url = new URL(request.url)

  if (url.origin !== self.location.origin) {
    return
  }

  if (url.pathname.startsWith('/api/')) {
    return
  }

  // Pages go to the network first. Every successful response refreshes this
  // page's copy in the shell cache, so the offline fallback is always the
  // newest document this browser has actually seen — never an install-time
  // fossil pointing at chunk hashes a later deploy deleted.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            caches
              .open(SHELL_CACHE)
              .then((cache) => cache.put(request, copy))
              .catch(() => {})
          }
          return response
        })
        .catch(() =>
          caches
            .match(request)
            .then((hit) => hit || caches.match('/offline'))
            .then((hit) => hit || Response.error())
        )
    )
    return
  }

  const revalidating = REVALIDATING_PREFIXES.some((prefix) =>
    url.pathname.startsWith(prefix)
  )

  if (revalidating) {
    event.respondWith(
      caches.open(ASSET_CACHE).then((cache) =>
        cache.match(request).then((cached) => {
          const network = fetch(request)
            .then((response) => {
              if (response.ok) {
                cache.put(request, response.clone()).catch(() => {})
              }
              return response
            })
            .catch(() => cached || Response.error())
          return cached || network
        })
      )
    )
    return
  }

  const cacheable = CACHEABLE_PREFIXES.some((prefix) =>
    url.pathname.startsWith(prefix)
  )

  if (cacheable) {
    // Network-first for versioned static assets (CSS, JS chunks, images).
    // A hard-refresh must always reach the network so the fresh hashed
    // bundle is served instead of a stale cached copy; cache is only the
    // offline fallback. HTML navigations stay network-first too (rule 2).
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy))
          }
          return response
        })
        .catch(() =>
          caches.match(request).then((hit) => hit || Response.error())
        )
    )
  }
})
