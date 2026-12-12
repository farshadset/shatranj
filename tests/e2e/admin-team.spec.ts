import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { requireDataApi } from './data-api-guard'

test.beforeAll(requireDataApi)

// WebAuthn rejects an IP address as an RP ID; the suite's default 127.0.0.1 is only
// reachable by the password session, so this spec drives the same server as localhost.
test.use({ baseURL: 'http://localhost:3001' })

/**
 * The whole administrator pairing, through the real UI and a virtual authenticator.
 *
 * The point of these routes is not that they store rows but that a person with no
 * password can only get in on the device the super administrator invited, after the
 * super administrator has read a code off that device. A virtual authenticator is the
 * only way to test that end to end: it produces real attestations and assertions, so
 * the server's WebAuthn verification runs exactly as it would on a phone.
 */

const env = (key: string): string => {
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

const signInOwner = async (page: Page) => {
  const password = env('ADMIN_PASSWORD')
  test.skip(!password, 'ADMIN_PASSWORD is not set in .env.local')
  const response = await page.request.post('/api/admin/session', { data: { password } })
  expect(response.ok(), await response.text()).toBe(true)
}

async function addVirtualAuthenticator(context: BrowserContext, page: Page): Promise<string> {
  const client = await context.newCDPSession(page)
  await client.send('WebAuthn.enable')
  const { authenticatorId } = (await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })) as { authenticatorId: string }
  return authenticatorId
}

test('an invited administrator registers a device, is activated, and gets only their permissions', async ({
  page,
  context,
}) => {
  await signInOwner(page)
  const authenticatorId = await addVirtualAuthenticator(context, page)

  const username = `e2e-adm-${Date.now().toString(36).slice(-7)}`
  let inviteId: string | null = null

  try {
    const created = await page.request.post('/api/admin/users', {
      data: {
        username,
        displayName: `آزمایش ${username}`,
        role: 'moderator',
        expiresInMinutes: 15,
      },
    })
    expect(created.ok(), await created.text()).toBe(true)
    const invite = (await created.json()) as { inviteId: string; url: string }
    inviteId = invite.inviteId

    await page.goto(invite.url)
    await expect(page.getByTestId('admin-join')).toBeVisible()
    await page.getByRole('button', { name: 'ثبت اثر انگشت و ساخت حساب' }).click()

    const codeElement = page.getByTestId('activation-code')
    await expect(codeElement).toBeVisible({ timeout: 20_000 })
    const activationCode = (await codeElement.textContent())?.trim() ?? ''
    expect(activationCode).toMatch(/^\d{6}$/)

    await page.goto('/admin/admins')
    await expect(page.getByText(username, { exact: true }).first()).toBeVisible()
    await page.getByRole('button', { name: 'وارد کردن کد' }).click()
    await page.locator('input[placeholder="000000"]').fill(activationCode)
    await page.getByRole('button', { name: 'تأیید و فعال‌سازی' }).click()
    await expect(page.getByText(/فعال شد و حالا می‌تواند/)).toBeVisible()

    const signedOut = await page.request.delete('/api/admin/session')
    expect(signedOut.ok()).toBe(true)

    await page.goto('/admin')
    await expect(page.getByTestId('admin-passkey-signin')).toBeVisible()
    await page.getByTestId('admin-passkey-signin').click()

    await expect(page).toHaveURL(/\/admin\/games$/, { timeout: 20_000 })
    await expect(page.getByTestId('admin-section-nav')).toContainText('بازی‌ها')
    await expect(page.getByTestId('admin-section-nav')).not.toContainText('تنظیمات')
    await expect(page.getByTestId('admin-section-nav')).not.toContainText('ادمین‌ها')

    await page.goto('/admin/settings')
    await expect(page).toHaveURL(/\/admin\/games$/, { timeout: 20_000 })

    const forbidden = await page.request.get('/api/admin/users')
    expect(forbidden.status()).toBe(403)
  } finally {
    await signInOwner(page).catch(() => undefined)
    if (inviteId) {
      await page.request.delete(`/api/admin/users/invites/${inviteId}`).catch(() => undefined)
    }
    const client = await context.newCDPSession(page)
    await client.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId }).catch(() => undefined)
  }
})
