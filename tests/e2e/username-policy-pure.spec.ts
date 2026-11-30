import { expect, test } from '@playwright/test'

import {
  isStoredUsername,
  normalizeUsername,
  profileHrefForName,
} from '../../src/lib/profile/constants'
import { usernameValidationMessage } from '../../src/lib/profile/username'

test.describe('username policy', () => {
  test('new names accept the shapes registration now offers', () => {
    expect(usernameValidationMessage('Bardia.m.a')).toBeNull()
    expect(usernameValidationMessage('علی.رضا')).toBeNull()
    expect(usernameValidationMessage('a_b-c.d')).toBeNull()
    expect(usernameValidationMessage('abc')).toBeNull()
    expect(usernameValidationMessage('a'.repeat(24))).toBeNull()
  })

  test('new names reject spaces, bad edges, reserved prefixes and wrong lengths', () => {
    expect(usernameValidationMessage('bad name')).not.toBeNull()
    expect(usernameValidationMessage('ab')).not.toBeNull()
    expect(usernameValidationMessage('a'.repeat(25))).not.toBeNull()
    expect(usernameValidationMessage('.ali')).not.toBeNull()
    expect(usernameValidationMessage('ali.')).not.toBeNull()
    expect(usernameValidationMessage('guest-abc12345')).not.toBeNull()
  })

  test('stored names stay readable even when they predate the new policy', () => {
    expect(normalizeUsername('  Bardia.M.A  ')).toBe('bardia.m.a')
    expect(isStoredUsername('Bardia.m.a')).toBe(true)
    expect(isStoredUsername('old name with spaces')).toBe(true)
    expect(isStoredUsername('ab')).toBe(false)
    expect(isStoredUsername('a'.repeat(129))).toBe(false)
  })

  test('profile links follow the same shape as registration', () => {
    expect(profileHrefForName('Bardia.m.a')).toBe('/profile/Bardia.m.a')
    expect(profileHrefForName('علی.رضا')).toBe(
      `/profile/${encodeURIComponent('علی.رضا')}`,
    )
    expect(profileHrefForName('bad name')).toBeNull()
    expect(profileHrefForName('guest-abc12345')).toBeNull()
    expect(profileHrefForName('ab')).toBeNull()
  })
})
