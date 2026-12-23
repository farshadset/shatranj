/** @type {import('next').NextConfig} */

// The browser bundle and the server must be looking at the same Supabase project.
//
// `next build` loads `.env.local` as well as `.env.production`, and this checkout keeps
// the local stack written into `.env.local` (that is what `npm run db:local:on` writes,
// so the E2E suites never touch the hosted project). For a production build that wins
// over `.env.production`, and `NEXT_PUBLIC_*` is inlined at build time — so every build
// shipped a client pointed at http://127.0.0.1:54321.
//
// The symptom was invisible from the server: the API routes read `.env.production` at
// runtime and kept working, the page loaded, and only the browser's Realtime socket was
// aimed at a machine the visitor does not have. A bot game looked frozen because the
// bot's move was written and never announced to the board.
//
// Refusing the build is the only version of this that cannot be missed. A deliberate
// local build can say so: ALLOW_LOCAL_SUPABASE_BUILD=1 npm run build.
const publicSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
const pointsAtThisMachine =
  /(^https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/.test(publicSupabaseUrl)
if (
  process.env.NODE_ENV === 'production' &&
  process.env.ALLOW_LOCAL_SUPABASE_BUILD !== '1' &&
  pointsAtThisMachine
) {
  throw new Error(
    `Refusing to build a production bundle against ${publicSupabaseUrl}.\n` +
      'NEXT_PUBLIC_SUPABASE_URL is inlined into the browser bundle and must name the ' +
      'hosted project for a production build. Put the hosted values in ' +
      '.env.production.local (they outrank .env.local), or set ' +
      'ALLOW_LOCAL_SUPABASE_BUILD=1 if a local bundle is really what you want.'
  )
}

// Two deployment problems, both found by deploying and reading the queue rather than by
// reading the code.
//
// The engine's wasm and Emscripten glue are reached through a specifier computed at
// runtime, which file tracing cannot follow, so they have to be listed explicitly.
// Without this the engine is absent from the deployment while games play perfectly and
// the only symptom is an analysis queue filling with load failures.
//
// Both locations are covered: `engine/` is what the build copies them to and
// node_modules is what it falls back to, and which one survives tracing differs between
// platforms.
const stockfishFiles = ['./node_modules/stockfish/**/*', './engine/**/*']

const nextConfig = {
  // Self-hosting: `next build` emits a self-contained server in `.next/standalone`, which
  // is what the Docker image runs.
  output: 'standalone',
  // One less line of fingerprint for every response.
  poweredByHeader: false,
  // The dev server is started on localhost, so a browser at 127.0.0.1 is a different
  // origin: Next blocks its /_next/hmr websocket and the page never hydrates.
  allowedDevOrigins: ['127.0.0.1'],
  // The avatar filter runs TensorFlow.js (pure JavaScript, CPU backend) and NSFWJS.
  // Both are loaded from node_modules as written: NSFWJS has to stay beside its model
  // files, and the two must resolve the same TensorFlow instance. Since Next 15 these
  // are top-level options; the old `experimental.*` spellings are ignored (and are an
  // error in Next 16).
  serverExternalPackages: ['@tensorflow/tfjs', 'nsfwjs', 'geoip-lite'],
  outputFileTracingIncludes: {
    // Every chess route can reach the engine: the review, the live evaluation,
    // the best-move key and the bot move. The worker-thread entry point is in
    // `engine/` too, so a route that only listed the WASM would start a pool
    // with no worker file and silently fall back to the main thread.
    '/api/chess/**': stockfishFiles,
    // geoip-lite reads its .dat tables through fs at runtime, which file
    // tracing cannot follow; without this the visit route ships without the
    // data and every lookup answers "unknown".
    '/api/visits/**': ['./node_modules/geoip-lite/**/*'],
    // The model is reached through a require built from a relative string,
    // which file tracing cannot follow; without this the route ships without
    // its weights and every avatar upload fails closed.
    '/api/profile/avatar': ['./node_modules/nsfwjs/dist/models/mobilenet_v2_mid/**/*'],
  },
  images: {
    // Next 16 blocks local image query strings unless the exact query is configured.
    // Unversioned local images stay allowed by the first entry; the club banner keeps
    // its cache-busting version without opening arbitrary query strings.
    localPatterns: [
      { pathname: '/**', search: '' },
      { pathname: '/club-banner.png', search: '?v=4' },
    ],
    // Next.js defaults images.contentSecurityPolicy to
    // "script-src 'none'; frame-src 'none'; sandbox;" when unset, which blocks
    // every script and turns the page into plain HTML. Override it with a
    // policy that allows same-origin scripts and styles so the UI renders.
    contentSecurityPolicy:
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self';",
  },
  async headers() {
    // The model and the ONNX runtime, together about fifty-five megabytes, are the
    // largest thing a player against the bot ever downloads. Without a header they
    // carried whatever the platform defaults to, which is to say nothing worth the
    // name: every cold load pulled all of it again, on a phone, over a connection
    // that may be a bar of signal. A year and `immutable` lets the browser keep
    // them and send nothing at all on the second game.
    //
    // `immutable` is only safe because the contents are pinned to the app build.
    // Replacing the model means changing its filename — `maia3.onnx` is already
    // the versioned one — or every player who has the old one keeps it, which is
    // the cheaper mistake to make deliberately than by accident.
    const immutable = [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }]
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          // Only framing is locked down here; a full script/worker policy needs nonces
          // for Next's inline bootstraps and the engine's blob workers.
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      { source: '/models/:path*', headers: immutable },
      { source: '/ort/:path*', headers: immutable },
      // The in-browser Stockfish: 1.8MB the player downloads once per device. The file
      // names are not versioned, so not `immutable`, but a day is far longer than an
      // engine ever changes and the stale-while-revalidate window means a returning
      // player never waits on the network for it.
      {
        source: '/engine/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' },
        ],
      },
    ]
  },
}

module.exports = nextConfig
