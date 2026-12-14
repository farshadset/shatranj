/**
 * What a user agent says about the device, in the coarsest useful terms.
 *
 * Only a device class and an OS family are kept - never the agent string
 * itself - because that is all the visit counts need and the rest is
 * fingerprinting material. Pure, so a test can hold it to a handful of real
 * strings without a browser or a database.
 */
export interface DeviceFacts {
  device: 'mobile' | 'tablet' | 'desktop' | 'unknown'
  os: string
}

export function classifyUserAgent(userAgent: string | null | undefined): DeviceFacts {
  const ua = (userAgent ?? '').trim()
  if (!ua) return { device: 'unknown', os: 'unknown' }

  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iOS'
    : /\bAndroid\b/.test(ua)
      ? 'Android'
      : /\bWindows\b/.test(ua)
        ? 'Windows'
        : /Macintosh|Mac OS X/.test(ua)
          ? 'macOS'
          : /\bLinux\b|\bX11\b/.test(ua)
            ? 'Linux'
            : 'unknown'

  // Android tablets are the ones that do not say "Mobile"; an iPad says so in
  // its own name (and a newer one pretends to be a Mac, which reads desktop).
  const device =
    /iPad|Tablet|PlayBook|Silk/.test(ua) || (/\bAndroid\b/.test(ua) && !/Mobile/.test(ua))
      ? 'tablet'
      : /Mobi|iPhone|iPod|Android.*Mobile|Windows Phone/.test(ua)
        ? 'mobile'
        : 'desktop'

  return { device, os }
}
