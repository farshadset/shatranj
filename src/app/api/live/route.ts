export const dynamic = 'force-dynamic'

/**
 * Whether this process is up and answering, and nothing else.
 *
 * Deliberately separate from `/api/health`, which reads the database. Two different
 * questions get two different answers:
 *
 *  - the container's restart check and the Cloudflare load balancer's failover monitor
 *    ask "is *this machine* serving?". If they asked the database instead, a Supabase
 *    outage would look like a dead origin on every machine at once, the load balancer
 *    would flap between two equally healthy servers, and Docker would restart a
 *    perfectly good process in a loop.
 *  - `/api/health` is for a human, or a dashboard, asking "is the whole site working?".
 */
export function GET(): Response {
  return new Response('ok', {
    status: 200,
    headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' },
  })
}
