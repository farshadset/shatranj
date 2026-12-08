import { asProfileApiError, getUserStore, type UserStore } from '@/lib/profile/user-store'
import {
  hydrateProfileStore,
  saveProfileStore,
  describePersistence,
  withProfileStoreLock,
  withProfileStoreWrite,
  withProfileUserRead,
} from '@/lib/profile/persistence'
import { guardCredentialAuth } from '@/lib/auth/login-guard'
import { passwordSignupRefusal } from '@/lib/auth/password-signup'
import { remapOAuthAccountsOnRename } from '@/lib/auth/google-account'
import { attachPlayerSession } from '@/lib/auth/session'
import {
  guardPlayerSession,
  noSessionResponse,
  playerSessionUsername,
  sessionMismatchResponse,
} from '@/lib/auth/player-session-guard'
import {
  checkCredentialRateLimit,
  consumeRegistrationBudget,
  recordCredentialFailure,
  recordCredentialSuccess,
  tooManyRequests,
} from '@/lib/security/rate-limit'
import {
  getProfileIdByUsername,
  listDiscountNotifications,
  markDiscountNotificationsRead,
} from '@/lib/discounts/service'
import { findPhoneForProfile } from '@/lib/auth/phone-account'
import { maskPhone } from '@/lib/auth/phone'
import { stableProfileId } from '@/lib/profile/profile-id'

type JsonRecord = Record<string, unknown>
const PROFILE_STORE_URL = process.env.PROFILE_STORE_URL?.trim() ?? ''

function badRequest(message: string): Response {
  return Response.json({ error: { code: 'INVALID_REQUEST', message } }, { status: 400 })
}

function apiErrorResponse(error: unknown): Response {
  const apiError = asProfileApiError(error)
  return Response.json(
    { error: { code: apiError.code, message: apiError.message } },
    { status: apiError.status }
  )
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
  | 'update-game-history-visibility'
  | 'change-password'
  | 'set-password'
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
  if (
    normalized === 'update-game-history-visibility' ||
    normalized === 'updateGameHistoryVisibility' ||
    normalized === 'setGameHistoryVisibility'
  ) {
    return 'update-game-history-visibility'
  }
  if (normalized === 'change-password' || normalized === 'changePassword') return 'change-password'
  if (normalized === 'set-password' || normalized === 'setPassword') return 'set-password'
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

function guardedActorField(
  action: ProfileAction,
): 'username' | 'currentUsername' | 'fromUsername' | null {
  if (action === 'update-username') return 'currentUsername'
  if (action === 'friend-request' || action === 'game-invite-send') return 'fromUsername'
  if (
    action === 'update-presence' ||
    action === 'update-game-history-visibility' ||
    action === 'change-password' ||
    action === 'set-password' ||
    action === 'friend-respond' ||
    action === 'friend-cancel-request' ||
    action === 'friend-remove' ||
    action === 'game-invite-respond' ||
    action === 'mark-notifications-read'
  ) {
    return 'username'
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

  // Discount notifications live in a different table and are not part of the
  // in-memory graph. Reading them while holding the store lock made every poll
  // hold that lock for two extra database round trips.
  if (action === 'notifications') {
    return handleNotifications(searchParams, request)
  }

  if (action === 'friends') {
    return handleFriends(searchParams, request)
  }

  return withProfileStoreLock(() => handleGet(action, searchParams))
}

async function handleNotifications(
  searchParams: URLSearchParams,
  request: Request,
): Promise<Response> {
  const sessionUsername = await playerSessionUsername(request)
  if (!sessionUsername) {
    return noSessionResponse()
  }
  const requested = (searchParams.get('username') ?? '').trim()
  if (requested && requested.toLowerCase() !== sessionUsername.toLowerCase()) {
    return sessionMismatchResponse()
  }

  const profileIdPromise = getProfileIdByUsername(sessionUsername).catch(
    (error: unknown) => {
      console.warn('[profile] discount notifications unavailable', error)
      return null
    },
  )
  let result: ReturnType<UserStore['getNotifications']>
  try {
    const stored = await withProfileUserRead(
      { username: sessionUsername, includeNotifications: true },
      () => getUserStore().getNotifications({ username: sessionUsername }),
    )
    if (stored instanceof Response) {
      return stored
    }
    result = stored
  } catch (error) {
    return apiErrorResponse(error)
  }
  let discountUnreadCount = 0
  let notifications: Array<{
    id: string
    type: string
    actorUsername: string
    message: string
    createdAt: number
    read: boolean
    code?: string
  }> = result.notifications
  try {
    const profileId = await profileIdPromise
    if (profileId) {
      const discounts = await listDiscountNotifications(profileId)
      discountUnreadCount = discounts.unreadCount
      notifications = [...result.notifications, ...discounts.notifications].sort(
        (left, right) => right.createdAt - left.createdAt,
      )
    }
  } catch (error) {
    console.warn('[profile] discount notifications unavailable', error)
  }

  return Response.json(
    {
      ...result,
      unreadCount: result.unreadCount + discountUnreadCount,
      notifications,
    },
    { status: 200 },
  )
}

async function handleFriends(
  searchParams: URLSearchParams,
  request: Request,
): Promise<Response> {
  try {
    const username = searchParams.get('username') ?? ''
    // `viewer` present means this is a look at someone else's account. The
    // target must not be marked active by being read; the reader is.
    const viewer = searchParams.get('viewer')
    const result = await withProfileUserRead(
      { username, includeSocial: true },
      () => getUserStore().getFriendsOverview({
        username,
        viewer: viewer ?? undefined,
        touch: viewer === null,
      }),
    )
    if (result instanceof Response) {
      return result
    }

    // The phone is part of one's own account view only; a visitor never sees it.
    const sessionUsername = await playerSessionUsername(request)
    if (
      sessionUsername &&
      sessionUsername.trim().toLowerCase() === username.trim().toLowerCase()
    ) {
      const phone = await findPhoneForProfile(stableProfileId(username.trim().toLowerCase()))
      return Response.json({ ...result, phone: phone ? maskPhone(phone) : null }, { status: 200 })
    }
    return Response.json(result, { status: 200 })
  } catch (error: unknown) {
    return apiErrorResponse(error)
  }
}

async function handleGet(
  action: ProfileAction,
  searchParams: URLSearchParams,
): Promise<Response> {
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

    if (action === 'search-users') {
      const username = searchParams.get('username') ?? ''
      const query = searchParams.get('query') ?? ''
      const result = getUserStore().searchUsers({ username, query })
      return Response.json(result, { status: 200 })
    }

    return badRequest('مقدار action نامعتبر است.')
  } catch (error: unknown) {
    return apiErrorResponse(error)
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

  if (action === 'login' || action === 'change-password') {
    const rate = checkCredentialRateLimit({
      scope: action,
      request,
      username: body.username,
    })
    if (!rate.allowed) {
      return tooManyRequests(rate)
    }
  }

  if (action === 'register') {
    const refusal = passwordSignupRefusal()
    if (refusal) {
      return refusal
    }
    const budget = consumeRegistrationBudget({ scope: 'register', request })
    if (!budget.allowed) {
      return tooManyRequests(budget)
    }
  }

  if (action === 'login' || action === 'register') {
    const guard = await guardCredentialAuth(request, body, action)
    if (guard) {
      return guard
    }
  }

  const actorField = guardedActorField(action)
  if (actorField) {
    const guard = await guardPlayerSession(request, body[actorField], { mutation: true })
    if (guard) {
      return guard
    }
  }

  return withProfileStoreWrite(() => handlePost(action, body, request))
}

async function handlePost(
  action: ProfileAction,
  body: JsonRecord,
  request: Request,
): Promise<Response> {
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
      return attachPlayerSession(Response.json({ user: result }, { status: 201 }), result.username)
    }

    if (action === 'login') {
      let result: { username: string }
      try {
        result = getUserStore().login({
          username: (body.username as string | undefined) ?? '',
          password: (body.password as string | undefined) ?? '',
        })
      } catch (error: unknown) {
        const apiError = asProfileApiError(error)
        if (apiError.code === 'INVALID_CREDENTIALS' || apiError.code === 'USER_NOT_FOUND') {
          recordCredentialFailure({
            scope: 'login',
            request,
            username: body.username,
          })
        }
        return Response.json(
          { error: { code: apiError.code, message: apiError.message } },
          { status: apiError.status },
        )
      }
      recordCredentialSuccess({ scope: 'login', request, username: body.username })
      return attachPlayerSession(Response.json({ user: result }, { status: 200 }), result.username)
    }

    if (action === 'update-username') {
      const currentUsername = (body.currentUsername as string | undefined) ?? ''
      const result = getUserStore().updateUsername({
        currentUsername,
        newUsername: (body.newUsername as string | undefined) ?? '',
      })
      const saveError = await saveProfileStore()
      if (saveError) {
        return saveError
      }
      await remapOAuthAccountsOnRename({
        fromUsername: currentUsername,
        toUsername: result.username,
      })
      const response = Response.json({ user: result }, { status: 200 })
      if (currentUsername.trim().toLowerCase() !== result.username.trim().toLowerCase()) {
        return attachPlayerSession(response, result.username)
      }
      return response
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

    if (action === 'update-game-history-visibility') {
      const result = getUserStore().setGameHistoryVisibility({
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
      let result: { username: string }
      try {
        result = getUserStore().changePassword({
          username: (body.username as string | undefined) ?? '',
          currentPassword: (body.currentPassword as string | undefined) ?? '',
          nextPassword: (body.newPassword as string | undefined) ?? '',
          confirmNextPassword: (body.confirmNewPassword as string | undefined) ?? '',
        })
      } catch (error: unknown) {
        const apiError = asProfileApiError(error)
        if (apiError.code === 'INVALID_CREDENTIALS' || apiError.code === 'USER_NOT_FOUND') {
          recordCredentialFailure({
            scope: 'change-password',
            request,
            username: body.username,
          })
        }
        return Response.json(
          { error: { code: apiError.code, message: apiError.message } },
          { status: apiError.status },
        )
      }
      const saveError = await saveProfileStore()
      if (saveError) {
        return saveError
      }
      recordCredentialSuccess({ scope: 'change-password', request, username: body.username })
      return Response.json({ user: result }, { status: 200 })
    }

    if (action === 'set-password') {
      const result = getUserStore().setPassword({
        username: (body.username as string | undefined) ?? '',
        nextPassword: (body.newPassword as string | undefined) ?? '',
        confirmNextPassword: (body.confirmNewPassword as string | undefined) ?? '',
      })
      const saveError = await saveProfileStore()
      if (saveError) {
        return saveError
      }
      return Response.json({ user: result, hasPassword: true }, { status: 200 })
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
      const username =
        (await playerSessionUsername(request)) ??
        ((body.username as string | undefined) ?? '')
      const result = getUserStore().markNotificationsRead({
        username,
        notificationIds,
      })
      const saveError = await saveProfileStore()
      if (saveError) {
        return saveError
      }

      let unreadCount = result.unreadCount
      try {
        const profileId = await getProfileIdByUsername(username)
        if (profileId) {
          unreadCount += await markDiscountNotificationsRead(profileId, notificationIds)
        }
      } catch (error) {
        console.warn('[profile] discount notifications unavailable', error)
      }

      return Response.json({ ...result, unreadCount }, { status: 200 })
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
