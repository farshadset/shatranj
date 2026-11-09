/* eslint-disable */

// ChilliChess service worker.
//
// The rules this worker keeps to matter more than its size:
//
// 1. never touch /api/. Realtime chess correctness depends on every request
//    reaching the room server; one cached poll could show a move that was
//    taken back and freeze the board for both players.
// 2. never cache HTML navigations. The project already carries a scar from
//    stale bundles serving old code (.next silent staleness), and a worker
//    holding yesterday's document would look exactly the same way, but only
//    offline-lucky clients.
// 3. cache-first is reserved for content-pinned assets: build-hashed chunks,
//    fonts, piece art, the engine wasm. Those never change under the same
//    URL, so a hit is always correct.

const VERSION = 'chilli-v2'
const SHELL_CACHE = `${VERSION}-shell`
const ASSET_CACHE = `${VERSION}-assets`

// The offline chess room plays against a bundled, scripted bot, so the shell
// keeps only what that page needs — no engine download is required to play
// with zero bars of signal.
const SHELL_ASSETS = [
  '/',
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

  // Pages go to the network first and fall back to the offline room, which
  // itself lives in the shell cache. Nothing about an online document is
  // pinned here, per the staleness rule above.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() =>
        caches
          .match(request)
          .then((hit) => hit || caches.match('/offline'))
          .then((hit) => hit || Response.error())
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
