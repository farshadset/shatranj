import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    // `id` pins the identity so an install keeps its data across later deploys
    // even if the start_url moves.
    id: '/',
    name: 'ChilliChess - Realtime Chess Arena',
    short_name: 'ChilliChess',
    description: 'High-performance full-stack real-time chess web app',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#020617',
    theme_color: '#020617',
    orientation: 'portrait-primary',
    lang: 'fa',
    dir: 'rtl',
    categories: ['games', 'entertainment'],
    icons: [
      {
        src: '/icons/pwa/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
      },
      {
        src: '/icons/pwa/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
      },
      // Chrome uses the maskable layer of the launcher icon: it crops to the
      // inner 80% circle, so the knight is deliberately smaller there.
      {
        src: '/icons/pwa/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  }
}
