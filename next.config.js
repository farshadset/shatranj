/** @type {import('next').NextConfig} */
// Resolving the subpath directly hands back the UMD build under its `require`
// condition, which is the alias target: same wasm-only backend, no `import.meta`.
const ortWasmUmd = require.resolve('onnxruntime-web/wasm')

const nextConfig = {
  output: 'standalone',
  // Gzip is on by default, but Next's default compression does not cover the binary
  // model and runtime assets that dominate this app's transfer cost, so they are
  // listed explicitly. `gzip: true` keeps the .wasm at roughly a quarter of its size.
  compress: true,
  images: {
    domains: ['images.unsplash.com'],
  },
  async headers() {
    return [
      {
        // The Maia model is 44MB and the ONNX Runtime wasm binary is 11MB. Both are
        // versioned by the app build rather than by URL, so they can be cached
        // indefinitely: a returning player never re-downloads them. Without this they
        // are revalidated on every visit, which is the single largest cost in the app.
        source: '/models/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        // Scoped to the .wasm alone. The same directory also ships a .mjs loader,
        // and blanket application/wasm over it would break the module the runtime
        // imports to find the binary.
        source: '/ort/:file(.+\\.wasm)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
          {
            key: 'Content-Type',
            value: 'application/wasm',
          },
        ],
      },
      {
        source: '/ort/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
    ]
  },
  webpack: (config) => {
    // onnxruntime-web's ESM entry points are shipped as `.mjs` and reach for
    // `import.meta.url` to find their own `.wasm`. Next parses those with SWC, which
    // rejects `import.meta` outside module code, so the whole app fails to build.
    // The UMD build of the very same wasm-only backend has no `import.meta`, so it is
    // pointed at instead. It is functionally identical; only the packaging differs.
    config.resolve.alias = {
      ...config.resolve.alias,
      'onnxruntime-web/wasm': ortWasmUmd,
    }
    return config
  },
}

module.exports = nextConfig
