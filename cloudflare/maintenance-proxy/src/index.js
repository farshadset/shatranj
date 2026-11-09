// Reverse proxy in front of the Raspberry-origin tunnel.
//
// chillichess.ir carries a live taste of a home server behind a Cloudflare
// Tunnel: every second the box loses its own uplink (VPN hop changes in
// Iran last under ten seconds) the tunnel drops and the edge reports 52x.
// Rather than show Cloudflare's raw error page this worker serves a small
// static maintenance screen with a retry button, then forwards everything
// again as soon as the tunnel is back — traffic never has to know.

const ORIGIN_HOST = 'chillichess-origin.chilligame.ir'

export default {
  async fetch(request, env) {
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
      return resp
    } catch {
      return serveMaintenance(env)
    }
  },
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
