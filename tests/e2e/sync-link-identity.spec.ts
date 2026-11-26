import { expect, test } from '@playwright/test'
import { getSupabaseAdmin } from '../../src/lib/profile/supabase-persistence'
import { requireDataApi } from './data-api-guard'
import {
  listImportedGames,
  recordImportFinished,
  unlinkAccount,
  upsertImportedGames,
  upsertLinkedAccount,
} from '../../src/lib/sync/link-store'
import type { LinkedAccountProfile } from '../../src/lib/sync/types'

/**
 * What happens to a link's imported history when the profile behind it changes.
 *
 * The link row is keyed on the site owner and the provider, not on the provider's
 * username, so reconnecting is an update in place. That is what makes a second connect
 * cheap — and what made it possible for a different provider account to inherit the
 * previous one's games, which then looked like a duplicate history under one name.
 */

const owner = `guest-identity${Date.now().toString(36)}`

/**
 * Deletes the cooldown rows, which is what waiting out the 30 days leaves behind.
 *
 * The tests cannot wait a month, and the alternative — a test-only bypass in the store —
 * would leave the production path untested. This touches the same local database the
 * suite already writes to.
 */
async function clearLinkHistory(): Promise<void> {
  const client = getSupabaseAdmin()
  if (!client) return
  await client.from('sync_link_history').delete().eq('owner_username', owner)
}

function profile(username: string): LinkedAccountProfile {
  return {
    username,
    displayName: null,
    avatarUrl: null,
    country: null,
    title: null,
    joinedAt: null,
    lastOnlineAt: null,
    followCount: null,
  }
}

function lichessLink(externalId: string, externalUsername: string) {
  return {
    provider: 'lichess' as const,
    ownerUsername: owner,
    ownerKind: 'guest' as const,
    externalId,
    externalUsername,
    profile: profile(externalUsername),
    ratings: {},
    totalGames: 0,
    verified: true,
    verificationMethod: 'oauth' as const,
    accessToken: null,
  }
}

test.beforeAll(async () => {
  try {
    process.loadEnvFile('.env.local')
  } catch {
    // requireDataApi reports a missing database; a missing env file is not the failure.
  }
  await requireDataApi()
})

test.afterEach(async () => {
  await unlinkAccount(owner, 'lichess').catch(() => undefined)
  await clearLinkHistory()
})

test('the same provider account under another spelling keeps its games', async () => {
  const first = await upsertLinkedAccount(lichessLink('acc-1', 'alice'))
  await upsertImportedGames(first.id, 'lichess', [
    { link_id: first.id, provider: 'lichess', external_game_id: 'g1', result: 'win' },
    { link_id: first.id, provider: 'lichess', external_game_id: 'g2', result: 'loss' },
  ])

  const again = await upsertLinkedAccount(lichessLink('acc-1', 'Alice'))
  const { total } = await listImportedGames(again.id, { limit: 10, offset: 0 })

  expect(total, 'a rename or a case difference is not a different history').toBe(2)
})

test('a different provider account is refused inside the monthly window', async () => {
  await clearLinkHistory()
  await upsertLinkedAccount(lichessLink('acc-1', 'alice'))

  await expect(upsertLinkedAccount(lichessLink('acc-2', 'bob'))).rejects.toMatchObject({
    code: 'LINK_CHANGE_COOLDOWN',
    status: 429,
  })
})

test('a different provider account starts from an empty history once the window has passed', async () => {
  await clearLinkHistory()
  const first = await upsertLinkedAccount(lichessLink('acc-1', 'alice'))
  await upsertImportedGames(first.id, 'lichess', [
    { link_id: first.id, provider: 'lichess', external_game_id: 'g1', result: 'win' },
  ])
  await recordImportFinished(owner, 'lichess', 1)

  // Not a bypass: an elapsed window reads exactly like an empty history here.
  await clearLinkHistory()

  const swapped = await upsertLinkedAccount(lichessLink('acc-2', 'bob'))
  const { total } = await listImportedGames(swapped.id, { limit: 10, offset: 0 })

  expect(total, 'the previous account\'s games must not survive the switch').toBe(0)
  expect(swapped.importedGameCount).toBe(0)
  expect(swapped.lastImportedAt).toBeNull()
  expect(swapped.externalUsername).toBe('bob')
})
