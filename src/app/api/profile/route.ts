import { asProfileApiError, getUserStore } from '@/lib/profile/user-store'
import {
  hydrateProfileStore,
  saveProfileStore,
  describePersistence,
  withProfileStoreLock,
} from '@/lib/profile/persistence'

type JsonRecord = Record<string, unknown>
const PROFILE_STORE_URL = process.env.PROFILE_STORE_URL?.trim() ?? ''

function badRequest(message: string): Response {
  return Response.json({ error: { code: 'INVALID_REQUEST', message } }, { status: 400 })
}

type ProfileAction =
  | 'health'
  | 'register'
  | 'login'
  | 'check-username'
  | 'friends'
  | 'search-users'
  | 'update-username'
  | 'update-presence'
  | 'change-password'
  | 'friend-request'
  | 'friend-respond'
  | 'friend-cancel-request'
  | 'friend-remove'
  | 'game-invite-send'
  | 'game-invite-respond'
  | 'notifications'
  | 'mark-notifications-read'

function normalizeAction(action: string): ProfileAction | null {
  const normalized = action.trim()
  if (!normalized) {
    return null
  }

  if (normalized === 'health') return 'health'
  if (normalized === 'register') return 'register'
  if (normalized === 'login') return 'login'
  if (normalized === 'check-username' || normalized === 'checkUsername') {
    return 'check-username'
  }
  if (normalized === 'friends' || normalized === 'friendsOverview') return 'friends'
  if (normalized === 'search-users' || normalized === 'searchUsers') return 'search-users'
  if (normalized === 'update-username' || normalized === 'updateUsername') return 'update-username'
  if (
    normalized === 'update-presence' ||
    normalized === 'updatePresence' ||
    normalized === 'setPresence'
  ) {
    return 'update-presence'
  }
  if (normalized === 'change-password' || normalized === 'changePassword') return 'change-password'
  if (normalized === 'friend-request' || normalized === 'friendRequest' || normalized === 'sendFriendRequest') {
    return 'friend-request'
  }
  if (normalized === 'friend-respond' || normalized === 'friendRespond' || normalized === 'respondFriendRequest') {
    return 'friend-respond'
  }
  if (
    normalized === 'friend-cancel-request' ||
    normalized === 'friendCancelRequest' ||
    normalized === 'cancelOutgoingRequest'
  ) {
    return 'friend-cancel-request'
  }
  if (normalized === 'friend-remove' || normalized === 'friendRemove' || normalized === 'removeFriend') {
    return 'friend-remove'
  }
  if (
    normalized === 'game-invite-send' ||
    normalized === 'gameInviteSend' ||
    normalized === 'sendGameInvite'
  ) {
    return 'game-invite-send'
  }
  if (
    normalized === 'game-invite-respond' ||
    normalized === 'gameInviteRespond' ||
    normalized === 'respondGameInvite'
  ) {
    return 'game-invite-respond'
  }
  if (normalized === 'notifications') return 'notifications'
  if (normalized === 'mark-notifications-read' || normalized === 'markNotificationsRead') {
    return 'mark-notifications-read'
  }
  return null
}

async function readJsonBody(request: Request): Promise<JsonRecord | Response> {
  try {
    return (await request.json()) as JsonRecord
  } catch {
    return Response.json(
      { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
      { status: 400 }
    )
  }
}

export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url)
  const action = normalizeAction(searchParams.get('action') ?? '')

  if (!action) {
    return badRequest('پارامتر action الزامی است.')
  }

  if (action === 'health') {
    // در همه حال OK برگردون - فایل JSON همیشه در دسترسه
    return Response.json({ status: 'ok', ...describePersistence() }, { status: 200 })
  }

  return withProfileStoreLock(() => handleGet(action, searchParams))
}

async function handleGet(action: ProfileAction, searchParams: URLSearchParams): Promise<Response> {
  try {
    const hydrationError = await hydrateProfileStore()
    if (hydrationError) {
      return hydrationError
    }

    if (action === 'check-username') {
      // Read-only: a suggestion being shown is not a claim on the name, so the
      // store is hydrated but never written.
      const result = getUserStore().checkUsername({
        username: searchParams.get('username') ?? '',
      })
      return Response.json(result, { status: 200 })
    }

    if (action === 'friends') {
      const username = searchParams.get('username') ?? ''
      // `viewer` present means this is a look at someone else's account. The
      // target must not be marked active by being read; the reader is.
      const viewer = searchParams.get('viewer')
      const result = getUserStore().getFriendsOverview({
        username,
        viewer: viewer ?? undefined,
        touch: viewer === null,
      })
      return Response.json(result, { status: 200 })
    }

    if (action === 'search-users') {
      const username = searchParams.get('username') ?? ''
      const query = searchParams.get('query') ?? ''
      const result = getUserStore().searchUsers({ username, query })
      return Response.json(result, { status: 200 })
    }

    if (action === 'notifications') {
      const username = searchParams.get('username') ?? ''
      const result = getUserStore().getNotifications({ username })
      return Response.json(result, { status: 200 })
    }

    return badRequest('مقدار action نامعتبر است.')
  } catch (error: unknown) {
    const apiError = asProfileApiError(error)
    return Response.json(
      { error: { code: apiError.code, message: apiError.message } },
      { status: apiError.status }
    )
  }
}

export async function POST(request: Request): Promise<Response> {
  // The body is drained before taking the lock so a slow client cannot hold up
  // every other profile request.
  const parsedBody = await readJsonBody(request)
  if (parsedBody instanceof Response) {
    return parsedBody
  }
  const body = parsedBody
  const { searchParams } = new URL(request.url)
  const actionFromQuery = searchParams.get('action') ?? ''
  const actionFromBody = typeof body.action === 'string' ? body.action : ''
  const action = normalizeAction(actionFromQuery || actionFromBody)
  if (!action) {
    return badRequest('پارامتر action الزامی است.')
  }

  return withProfileStoreLock(() => handlePost(action, body))
}

async function handlePost(action: ProfileAction, body: JsonRecord): Promise<Response> {
  try {
    const hydrationError = await hydrateProfileStore()
    if (hydrationError) {
      return hydrationError
    }

    if (action === 'register') {
      const result = getUserStore().register({
        username: (body.username as string | undefined) ?? '',
        password: (body.password as string | undefined) ?? '',
        confirmPassword: (body.confirmPassword as string | undefined) ?? '',
      })
      const saveError = await saveProfileStore()
      if (saveError) {
        return saveError
      }
      return Response.json({ user: result }, { status: 201 })
    }

    if (action === 'login') {
      const result = getUserStore().login({
        username: (body.username as string | undefined) ?? '',
        password: (body.password as string | undefined) ?? '',
      })
      return Response.json({ user: result }, { status: 200 })
    }

    if (action === 'update-username') {
      const result = getUserStore().updateUsername({
        currentUsername: (body.currentUsername as string | undefined) ?? '',
        newUsername: (body.newUsername as string | undefined) ?? '',
      })
      const saveError = await saveProfileStore()
      if (saveError) {
        return saveError
      }
      return Response.json({ user: result }, { status: 200 })
    }

    if (action === 'update-presence') {
      const result = getUserStore().setPresenceVisibility({
        username: (body.username as string | undefined) ?? '',
        visibility: (body.visibility as string | undefined) ?? '',
      })
      const saveError = await saveProfileStore()
      if (saveError) {
        return saveError
      }
      return Response.json({ user: result }, { status: 200 })
    }

    if (action === 'change-password') {
      const result = getUserStore().changePassword({
        username: (body.username as string | undefined) ?? '',
        currentPassword: (body.currentPassword as string | undefined) ?? '',
        nextPassword: (body.newPassword as string | undefined) ?? '',
        confirmNextPassword: (body.confirmNewPassword as string | undefined) ?? '',
      })
      const saveError = await saveProfileStore()
      if (saveError) {
        return saveError
      }
      return Response.json({ user: result }, { status: 200 })
    }

    if (action === 'friend-request') {
      const result = getUserStore().sendFriendRequest({
        fromUsername: (body.fromUsername as string | undefined) ?? '',
        toUsername: (body.toUsername as string | undefined) ?? '',
      })
      const saveError = await saveProfileStore()
      if (saveError) {
        return saveError
      }
      return Response.json({ request: result }, { status: 200 })
    }

    if (action === 'friend-respond') {
      const maybeAction = body.action
      if (maybeAction !== 'accept' && maybeAction !== 'reject') {
        return badRequest('مقدار action برای پاسخ درخواست دوستی نامعتبر است.')
      }
      const friendAction = maybeAction
      const result = getUserStore().respondToFriendRequest({
        username: (body.username as string | undefined) ?? '',
        fromUsername: (body.fromUsername as string | undefined) ?? '',
        action: friendAction,
      })
      const saveError = await saveProfileStore()
      if (saveError) {
        return saveError
      }
      return Response.json({ request: result }, { status: 200 })
    }

    if (action === 'friend-cancel-request') {
      const result = getUserStore().cancelOutgoingRequest({
        username: (body.username as string | undefined) ?? '',
        toUsername: (body.toUsername as string | undefined) ?? '',
      })
      const saveError = await saveProfileStore()
      if (saveError) {
        return saveError
      }
      return Response.json({ request: result }, { status: 200 })
    }

    if (action === 'friend-remove') {
      const result = getUserStore().removeFriend({
        username: (body.username as string | undefined) ?? '',
        friendUsername: (body.friendUsername as string | undefined) ?? '',
      })
      const saveError = await saveProfileStore()
      if (saveError) {
        return saveError
      }
      return Response.json({ friend: result }, { status: 200 })
    }

    if (action === 'game-invite-send') {
      const result = getUserStore().sendGameInvite({
        fromUsername: (body.fromUsername as string | undefined) ?? '',
        toUsername: (body.toUsername as string | undefined) ?? '',
        roomId: (body.roomId as string | undefined) ?? '',
        timeControlMinutes: Number(body.timeControlMinutes ?? 0),
        incrementSeconds: Number(body.incrementSeconds ?? 0),
      })
      const saveError = await saveProfileStore()
      if (saveError) {
        return saveError
      }
      return Response.json({ invite: result }, { status: 200 })
    }

    if (action === 'game-invite-respond') {
      const maybeAction = body.action
      if (maybeAction !== 'accept' && maybeAction !== 'reject') {
        return badRequest('مقدار action برای پاسخ درخواست بازی نامعتبر است.')
      }

      const result = getUserStore().respondToGameInvite({
        username: (body.username as string | undefined) ?? '',
        inviteId: (body.inviteId as string | undefined) ?? '',
        action: maybeAction,
      })
      const saveError = await saveProfileStore()
      if (saveError) {
        return saveError
      }
      return Response.json({ response: result }, { status: 200 })
    }

    if (action === 'mark-notifications-read') {
      const notificationIds = Array.isArray(body.notificationIds)
        ? body.notificationIds.filter((item): item is string => typeof item === 'string')
        : []
      const result = getUserStore().markNotificationsRead({
        username: (body.username as string | undefined) ?? '',
        notificationIds,
      })
      const saveError = await saveProfileStore()
      if (saveError) {
        return saveError
      }
      return Response.json(result, { status: 200 })
    }

    return badRequest('مقدار action نامعتبر است.')
  } catch (error: unknown) {
    const apiError = asProfileApiError(error)
    return Response.json(
      { error: { code: apiError.code, message: apiError.message } },
      { status: apiError.status }
    )
  }
}
