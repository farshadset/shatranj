import { expect, test } from '@playwright/test'
import { fingerprintOf, normaliseMessage } from '../../src/lib/telemetry/fingerprint'
import { redactRoute, redactText } from '../../src/lib/telemetry/redact'

test.describe('telemetry fingerprint and redaction', () => {
  test('durations attached to a unit normalise to one fingerprint', () => {
    expect(normaliseMessage('timeout after 1204ms')).toBe('timeout after <n>ms')
    expect(normaliseMessage('timeout after 1198ms')).toBe('timeout after <n>ms')
    expect(
      fingerprintOf('network', 'network-error', '/online', 'timeout after 1204ms')
    ).toBe(fingerprintOf('network', 'network-error', '/online', 'timeout after 1198ms'))
  })

  test('a room id and a profile slug do not split the same route group', () => {
    expect(redactRoute('/game/site/653f6c79aa')).toBe('/game/[source]/[id]')
    expect(redactRoute('/api/chess/rooms/653f6c79aa/events')).toBe(
      '/api/chess/rooms/[id]/events'
    )
    expect(redactRoute('/profile/ali')).toBe('/profile/[user]')
    expect(redactRoute('/profile/ali?tab=games#top')).toBe('/profile/[user]')
    expect(redactRoute('/news/hello-world')).toBe('/news/[slug]')
    expect(redactRoute(redactRoute('/game/site/653f6c79aa'))).toBe('/game/[source]/[id]')
    expect(redactRoute(redactRoute('/profile/ali'))).toBe('/profile/[user]')
    expect(
      fingerprintOf('error', 'window-error', '/game/site/653f6c79aa', 'boom')
    ).toBe(fingerprintOf('error', 'window-error', '/game/site/aaaaaa', 'boom'))
  })

  test('emails, bearer tokens, URLs and query values are redacted', () => {
    const text = redactText(
      [
        'mail ali@example.com',
        'Authorization: Bearer abcdefghijklmnop',
        'token=supersecret',
        'https://example.test/path?token=supersecret',
        'id 653f6c79-79aa-4b4e-8f3b-2f0f6f3a1c2d',
        'postgres://user:pass@db.example.test/app',
        '500 /api/chess/rooms/653f6c79aa/events',
        'https://chillichess.ir/profile/ali?tab=games',
        'eyJabcdefgh.abcdefgh.abcdefgh-',
        'x-api-key: zzzzzzzzzzzzzzzz',
        '{"authorization":"Bearer jsonsecret123"}',
        'AKIAABCDEFGHIJKLMNOP',
      ].join('\n')
    )
    expect(text).toContain('<email>')
    expect(text).toContain('<redacted>')
    expect(text).toContain('<uuid>')
    expect(text).toContain('<credentials>')
    expect(text).not.toContain('ali@example.com')
    expect(text).not.toContain('abcdefghijklmnop')
    expect(text).not.toContain('supersecret')
    expect(text).not.toContain('653f6c79-79aa')
    expect(text).not.toContain('user:pass')
    expect(text).toContain('/api/chess/rooms/[id]/events')
    expect(text).not.toContain('profile/ali')
    expect(text).toContain('/profile/[user]')
    expect(text).not.toContain('eyJabcdefgh')
    expect(text).toContain('<token>')
    expect(text).not.toContain('zzzzzzzzzzzzzzzz')
    expect(text).not.toContain('jsonsecret123')
    expect(text).not.toContain('AKIAABCDEFGHIJKLMNOP')
    expect(redactText(text)).toBe(text)
  })

  test('the broken control, not just the page, is part of the fingerprint', () => {
    const close = fingerprintOf('frustration', 'dead-click', '/online', null, {
      target: 'button[game-over-close-btn]',
    })
    const square = fingerprintOf('frustration', 'dead-click', '/online', null, {
      target: 'button[chess-square-f5]',
    })
    expect(close).not.toBe(square)

    expect(
      fingerprintOf('frustration', 'dead-click', '/online', null, {
        target: 'button#player-1',
      })
    ).toBe(
      fingerprintOf('frustration', 'dead-click', '/online', null, {
        target: 'button#player-2',
      })
    )

    const roomEvents = fingerprintOf('network', 'network-error', '/online', 'Failed to fetch', {
      endpoint: '/api/chess/rooms/653f6c79aa/events',
    })
    const usage = fingerprintOf('network', 'network-error', '/online', 'Failed to fetch', {
      endpoint: '/api/chess/usage',
    })
    expect(roomEvents).not.toBe(usage)
    expect(roomEvents).toBe(
      fingerprintOf('network', 'network-error', '/online', 'Failed to fetch', {
        endpoint: '/api/chess/rooms/aaaaaaaaaa/events',
      })
    )

    expect(
      fingerprintOf(
        'network',
        'api-failed',
        '/game/[id]',
        '500 /api/chess/rooms/653f6c79aa/events'
      )
    ).toBe(
      fingerprintOf(
        'network',
        'api-failed',
        '/game/[id]',
        '500 /api/chess/rooms/aaaaaaaaaa/events'
      )
    )
  })
})
