/** @type {import('next').NextConfig} */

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

// The Maia neural network ships an onnxruntime bundle as ESM. Terser in this Next
// version rejects `import.meta` outside module code and fails the whole build, which is
// why the deployment looked fine on one run and not the next: the bundle only reached
// the minifier once the engine files changed the trace. Excluded so it ships as written.
const nextConfig = {
  experimental: {
    // The avatar filter runs TensorFlow through its native binding. Bundling
    // that into the route breaks the `.node` load, and the NSFWJS model has to
    // stay beside it, so both are served from node_modules as written.
    serverComponentsExternalPackages: ['@tensorflow/tfjs-node', 'nsfwjs'],
    outputFileTracingIncludes: {
      '/api/chess/analyse': stockfishFiles,
      '/api/chess/rooms/**': stockfishFiles,
      // The model is reached through a require built from a relative string,
      // which file tracing cannot follow; without this the route ships without
      // its weights and every avatar upload fails closed.
      '/api/profile/avatar': ['./node_modules/nsfwjs/dist/models/mobilenet_v2_mid/**/*']
    }
  },
  // Terser in this Next version rejects `import.meta` outside module code, and the
  // onnxruntime bundle Maia ships is ESM, so the build fails outright. Turning off the
  // minifier's module-mode assumption is the documented switch for this.
  swcMinify: false,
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
      { source: '/models/:path*', headers: immutable },
      { source: '/ort/:path*', headers: immutable },
    ]
  },
}

module.exports = nextConfig
