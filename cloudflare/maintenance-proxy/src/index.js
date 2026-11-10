// Reverse proxy in front of the Raspberry-origin tunnel.
//
// chillichess.ir carries a live taste of a home server behind a Cloudflare
// Tunnel: every second the box loses its own uplink (VPN hop changes in
// Iran last under ten seconds) the tunnel drops and the edge reports 52x.
// Rather than show Cloudflare's raw error page this worker serves a small
// static maintenance screen with a retry button, then forwards everything
// again as soon as the tunnel is back — traffic never has to know.
//
// It also keeps the site's big files at the edge.
//
// Cloudflare's default cache only understands a short list of extensions, and
// `.wasm` and `.onnx` are not on it: the engine (1.8MB), its runtime (12–25MB) and
// Maia's weights (25–45MB) answered DYNAMIC on every request, so every new visitor
// pulled tens of megabytes through the home uplink in Iran at a few hundred
// kilobytes a second. The zone's Cache Rules could not be used from here (the
// deployment credentials carry zone read only), so the Worker caches them itself
// through the Cache API — which is per data centre, exactly where the files were
// meant to be served from.

const ORIGIN_HOST = 'chillichess-origin.chilligame.ir'

/**
 * The file kinds that may be cached, and nothing the app computes.
 *
 * Build-hashed chunks, icons, piece art, faces, fonts, model and engine binaries.
 * Pages and `/api/` are deliberately absent: a cached room snapshot or a cached HTML
 * shell is the exact staleness this project has already paid for twice.
 */
const STATIC_PATH =
  /^\/(?:_next\/static|icons|models|ort|engine|bot-faces|chess|fonts)\//

/** A day at the edge. These files change with a deploy, not with use. */
const STATIC_CACHE_SECONDS = 86_400

const cache = caches.default

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    // Range requests are left alone: some browsers fetch a model in pieces, and a 206
    // stored as the whole file would hand every later reader a fragment.
    const cacheable =
      request.method === 'GET' &&
      STATIC_PATH.test(url.pathname) &&
      !request.headers.has('range')

    // Keyed by the path alone, on a name no request carries: `?v=2` on a static file
    // must not fill a second edge slot with the same bytes, and `www` and the apex are
    // the same file. Only the static paths reach this, so dropping the query loses
    // nothing they use.
    const cacheKey = new Request(`https://edge-cache.chillichess.internal${url.pathname}`, {
      method: 'GET',
    })

    if (cacheable) {
      const hit = await cache.match(cacheKey)
      if (hit) return stamped(hit, 'hit')
    }

    const origin = new URL(request.url)
    origin.hostname = ORIGIN_HOST
    origin.protocol = 'https:'

    try {
      const resp = await fetch(
        new Request(origin.toString(), new Request(request), { redirect: 'manual' })
      )
      // 520-530 are the edge statuses behind which the tunnel being gone
      // hides (530 is what "tunnel not connected" actually reports). A
      // healthy origin never produces them on its own.
      if (resp.status >= 520 && resp.status <= 530) return serveMaintenance(env)

      if (cacheable && resp.ok) {
        // Kept alive after the response is returned so the edge finishes storing the
        // file even while the client is still downloading it. A cache that fails must
        // cost nothing, hence the catch.
        const toStore = resp.clone()
        const headers = new Headers(toStore.headers)
        headers.set('cache-control', `public, max-age=${STATIC_CACHE_SECONDS}`)
        // A stored Set-Cookie would be replayed to every later reader.
        headers.delete('set-cookie')
        ctx.waitUntil(
          cache
            .put(cacheKey, new Response(toStore.body, { status: 200, headers }))
            .catch(() => undefined)
        )
      }

      return resp
    } catch {
      return serveMaintenance(env)
    }
  },
}

/** The cached copy, with a header that says where it came from. */
function stamped(response, state) {
  const headers = new Headers(response.headers)
  headers.set('x-edge-cache', state)
  return new Response(response.body, { status: response.status, headers })
}

function serveMaintenance(env) {
  return env.ASSETS.fetch(new URL('/maintenance.html', 'https://assets.internal')).then(
    (asset) =>
      new Response(asset.body, {
        status: 503,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Retry-After': '20',
        },
      })
  )
}
