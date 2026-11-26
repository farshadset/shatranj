'use client'

import { useEffect } from 'react'

import { installSoundEffects } from '@/lib/sound/sound-effects'

/**
 * Mounted once at the root, like the toast and the telemetry beacon.
 *
 * The sounds are played from timers and polled snapshots, which browsers do not treat
 * as user gestures; this is the one listener that spends the first real gesture on
 * permission, so those later sounds are allowed.
 */
export function SoundEffectsInstaller() {
  useEffect(() => installSoundEffects(), [])
  return null
}
