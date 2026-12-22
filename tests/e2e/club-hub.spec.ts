import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { requireDataApi } from './data-api-guard'
import { registerUserViaApi } from './register-via-api'

const supabaseEnv = (key: string): string => {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess
  try {
    for (const line of readFileSync(resolve(process.cwd(), '.env.local'), 'utf8').split('\n')) {
      const [name, ...rest] = line.trim().split('=')
      if (name?.trim() === key) return rest.join('=').trim().replace(/^["']|["']$/g, '')
    }
  } catch {
    // no .env.local
  }
  return ''
}

const serviceHeaders = () => {
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  return { url, headers: { apikey: key, Authorization: `Bearer ${key}` } }
}

const trackedCleanup = new Set<{ clubName: string; usernames: string[] }>()

const trackCleanup = (clubName: string, usernames: string[]) => {
  const entry = { clubName, usernames }
  trackedCleanup.add(entry)
  return entry
}

const cleanupClubHubTest = async (clubName: string, usernames: string[]) => {
  const { url, headers } = serviceHeaders()
  if (!url || !headers.Authorization || headers.Authorization === 'Bearer ') return
  try {
    if (clubName) {
      const lookup = await fetch(
        `${url}/rest/v1/club_hub_clubs?normalized_name=eq.${encodeURIComponent(clubName.trim().toLowerCase())}&select=id`,
        { headers, signal: AbortSignal.timeout(15_000) },
      )
      const rows = (await lookup.json()) as Array<{ id: string }>
      for (const row of rows) {
        await fetch(`${url}/rest/v1/club_hub_clubs?id=eq.${row.id}`, {
          method: 'DELETE',
          headers,
          signal: AbortSignal.timeout(15_000),
        })
      }
    }
    if (usernames.length > 0) {
      const filter = usernames.map((name) => name.trim().toLowerCase()).join(',')
      await fetch(
        `${url}/rest/v1/profiles?normalized_username=in.(${filter})`,
        {
          method: 'DELETE',
          headers,
          signal: AbortSignal.timeout(15_000),
        },
      )
    }
  } catch (error) {
    console.warn('[club-hub cleanup] failed', error)
  }
}

test.describe('club hub persistence', () => {
  test.beforeAll(requireDataApi)

  test.afterEach(async () => {
    const entries = [...trackedCleanup]
    trackedCleanup.clear()
    for (const entry of entries) {
      await cleanupClubHubTest(entry.clubName, entry.usernames)
    }
  })

  test('creating and joining a club persists across reload and in the database', async ({
    page: leaderPage,
    browser,
  }) => {
    const suffix = String(Date.now()).slice(-6)
    const leaderName = `chlead${suffix}`
    const memberName = `chmem${suffix}`
    const clubName = `Cl${suffix.slice(-5)}`
    const description = 'کلاب تستی ماندگاری'
    const memberContext = await browser.newContext({
      baseURL: 'http://127.0.0.1:3001',
    })
    const memberPage = await memberContext.newPage()
    const tracked = trackCleanup(clubName, [leaderName, memberName])

    try {
      await registerUserViaApi(leaderPage, leaderName)
      await leaderPage.goto('/club', { waitUntil: 'load' })

      const createOpen = leaderPage.getByTestId('club-hub-create-open')
      const createForm = leaderPage.getByTestId('club-hub-create-form')
      await expect(async () => {
        await createOpen.click()
        await expect(createForm).toBeVisible({ timeout: 1_500 })
      }).toPass({ timeout: 30_000 })
      await leaderPage.getByTestId('club-hub-create-name').fill(clubName)
      await leaderPage.getByTestId('club-hub-create-description').fill(description)
      await leaderPage.getByTestId('club-hub-create-submit').click()

      await expect(createForm).toBeHidden({ timeout: 30_000 })
      await expect(leaderPage.getByTestId('club-hub-title')).toHaveText(clubName)
      await expect(leaderPage.getByTestId('club-hub-overview')).toContainText(description)

      await leaderPage.reload({ waitUntil: 'load' })
      await expect(leaderPage.getByTestId('club-hub-title')).toHaveText(clubName)
      await leaderPage.getByTestId('club-hub-tab-members').click()
      await expect(leaderPage.getByTestId('club-hub-members')).toContainText(leaderName)

      await registerUserViaApi(memberPage, memberName)
      await memberPage.goto('/club', { waitUntil: 'load' })
      const row = memberPage
        .locator('[data-testid="club-hub-list"] [data-testid^="club-hub-row-"]')
        .filter({ hasText: clubName })
      await expect(row).toHaveCount(1)
      await expect(async () => {
        if (
          await memberPage
            .getByTestId('club-hub-title')
            .isVisible()
            .catch(() => false)
        ) {
          return
        }
        await row.locator('[data-testid^="club-hub-join-"]').click({ timeout: 2_000 })
        await expect(memberPage.getByTestId('club-hub-title')).toHaveText(clubName, {
          timeout: 1_500,
        })
      }).toPass({ timeout: 30_000 })

      await memberPage.reload({ waitUntil: 'load' })
      await expect(memberPage.getByTestId('club-hub-title')).toHaveText(clubName)
      await memberPage.getByTestId('club-hub-tab-members').click()
      await expect(memberPage.getByTestId('club-hub-members')).toContainText(leaderName)
      await expect(memberPage.getByTestId('club-hub-members')).toContainText(memberName)

      const { url, headers } = serviceHeaders()
      const clubResponse = await fetch(
        `${url}/rest/v1/club_hub_clubs?normalized_name=eq.${encodeURIComponent(clubName.toLowerCase())}&select=id,name,tag,description,emblem,leader_profile_id,disbanded_at`,
        { headers, signal: AbortSignal.timeout(15_000) },
      )
      const clubs = (await clubResponse.json()) as Array<{
        id: string
        name: string
        tag: string
        description: string
        emblem: string
        leader_profile_id: string
        disbanded_at: string | null
      }>
      expect(clubs).toHaveLength(1)
      const club = clubs[0]
      expect(club.name).toBe(clubName)
      expect(club.tag).toBe('BOLT')
      expect(club.description).toBe(description)
      expect(club.emblem).toBe('bolt')
      expect(club.disbanded_at).toBeNull()

      const leaderResponse = await fetch(
        `${url}/rest/v1/profiles?id=eq.${club.leader_profile_id}&select=username`,
        { headers, signal: AbortSignal.timeout(15_000) },
      )
      const leaders = (await leaderResponse.json()) as Array<{ username: string }>
      expect(leaders).toHaveLength(1)
      expect(leaders[0].username).toBe(leaderName)

      const memberResponse = await fetch(
        `${url}/rest/v1/club_hub_members?club_id=eq.${club.id}&select=profile_id`,
        { headers, signal: AbortSignal.timeout(15_000) },
      )
      const members = (await memberResponse.json()) as Array<{ profile_id: string }>
      expect(members).toHaveLength(2)
    } finally {
      await memberContext.close().catch(() => {})
      await cleanupClubHubTest(tracked.clubName, tracked.usernames)
      trackedCleanup.delete(tracked)
    }
  })
})
