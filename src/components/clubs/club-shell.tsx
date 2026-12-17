'use client'

import { PageRail } from '@/components/home/page-rail'
import type { ClubThemeId } from '@/components/clubs/club-theme-switcher'

export function ClubPageShell({
  children,
  sidebarVariant = 'default',
  wallpaper = false,
  theme,
  mobileBarVariant = 'default',
}: {
  children: React.ReactNode
  sidebarVariant?: 'default' | 'glass'
  wallpaper?: boolean | 'clubs' | 'club'
  theme?: ClubThemeId
  mobileBarVariant?: 'default' | 'clubs'
}) {
  const wallpaperVariant = wallpaper === 'club' ? 'club' : 'clubs'
  const mobileWallpaper =
    wallpaperVariant === 'club'
      ? '/paszamine-club-mobile.jpeg'
      : '/paszamine-clubs-mobile.jpeg'
  const desktopWallpaper =
    wallpaperVariant === 'club'
      ? '/paszamine-club-desktop.jpg'
      : '/paszamine-clubs-desktop.jpeg'

  return (
    <div
      data-club-theme={theme}
      className="flex min-h-[100dvh] flex-col bg-[#1e1e1e] text-[#f0f0f0] lg:flex-row"
      dir="rtl"
    >
      {wallpaper ? (
        <div aria-hidden="true" className="pointer-events-none fixed inset-0">
          <div
            className="absolute inset-0 bg-cover bg-center bg-no-repeat lg:hidden"
            style={{ backgroundImage: `url('${mobileWallpaper}')` }}
          />
          <div
            className="absolute inset-0 hidden bg-cover bg-center bg-no-repeat lg:block"
            style={{ backgroundImage: `url('${desktopWallpaper}')` }}
          />
          <div
            className="absolute inset-0"
            style={{
              backdropFilter: 'blur(3px)',
              WebkitBackdropFilter: 'blur(3px)',
            }}
          />
          {theme ? <div className="club-theme-tint absolute inset-0" /> : null}
          <div
            className="absolute inset-0"
            style={{ backgroundColor: 'rgba(0,0,0,0.04)' }}
          />
        </div>
      ) : null}
      <PageRail
        activeDestinationId="clubs"
        sidebarVariant={sidebarVariant}
        mobileBarVariant={mobileBarVariant}
      />
      <main
        className={[
          'mx-auto w-full max-w-6xl flex-1 overflow-x-clip px-3 py-5 lg:px-8 lg:py-10',
          wallpaper ? 'relative z-10' : '',
        ].join(' ')}
      >
        {children}
      </main>
    </div>
  )
}
