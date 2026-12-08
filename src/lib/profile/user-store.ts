import { createHash } from "crypto";
import {
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  normalizeUsername,
} from "./constants";
import { usernameValidationMessage } from "./username";
import { stableProfileId } from "./profile-id";

type FriendRelation = "none" | "friend" | "incoming" | "outgoing";
type NotificationType =
  | "friend_request_received"
  | "friend_request_accepted"
  | "friend_request_rejected"
  | "friend_request_canceled"
  | "friend_removed"
  | "game_invite_received"
  | "game_invite_accepted"
  | "game_invite_rejected"
  | "account_link_required";

type GameInviteStatus = "pending";

interface GameInvite {
  id: string;
  from: string;
  roomId: string;
  timeControlMinutes: number;
  incrementSeconds: number;
  createdAt: number;
  status: GameInviteStatus;
}

interface ProfileNotification {
  id: string;
  type: NotificationType;
  actor: string;
  createdAt: number;
  read: boolean;
}

/** The three stances of "who may see me online", in the client's own order. */
export type PresenceVisibility = "everyone" | "friends" | "nobody";

const PRESENCE_VISIBILITIES: PresenceVisibility[] = [
  "everyone",
  "friends",
  "nobody",
];

/** The same three stances, applied to the games on the profile. */
export type GameHistoryVisibility = "everyone" | "friends" | "nobody";

const GAME_HISTORY_VISIBILITIES: GameHistoryVisibility[] = [
  "everyone",
  "friends",
  "nobody",
];

interface RegisteredUser {
  username: string;
  passwordHash: string;
  createdAt: number;
  lastActiveAt: number | null;
  /** Whom the online dot on this account's profile is allowed to shine for. */
  presenceVisibility: PresenceVisibility;
  /** Whom the games on this account's profile are allowed to be read by. */
  gameHistoryVisibility: GameHistoryVisibility;
  friends: string[];
  incomingRequests: string[];
  outgoingRequests: string[];
  incomingGameInvites: GameInvite[];
  notifications: ProfileNotification[];
}

interface NotificationView {
  id: string;
  type: NotificationType;
  actorUsername: string;
  message: string;
  createdAt: number;
  read: boolean;
}

interface FriendPresenceView {
  username: string;
  online: boolean;
}

interface GameInviteView {
  id: string;
  fromUsername: string;
  roomId: string;
  timeControlMinutes: number;
  incrementSeconds: number;
  createdAt: number;
}

const ONLINE_WINDOW_MS = 35_000;

export interface UserStoreSnapshot {
  users: Array<{ normalizedUsername: string; user: RegisteredUser }>;
}

class ProfileApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export class UserStore {
  private usersByName = new Map<string, RegisteredUser>();
  private profileIdToUsername: Map<string, string> | null = null;

  private cloneNotifications(
    notifications: ProfileNotification[],
  ): ProfileNotification[] {
    return notifications.map((notification) => ({
      id: notification.id,
      type: notification.type,
      actor: notification.actor,
      createdAt: notification.createdAt,
      read: notification.read,
    }));
  }

  private cloneRegisteredUser(user: RegisteredUser): RegisteredUser {
    return {
      username: user.username,
      passwordHash: user.passwordHash,
      createdAt: user.createdAt,
      lastActiveAt: user.lastActiveAt,
      presenceVisibility:
        PRESENCE_VISIBILITIES.indexOf(user.presenceVisibility) >= 0
          ? user.presenceVisibility
          : "everyone",
      gameHistoryVisibility:
        GAME_HISTORY_VISIBILITIES.indexOf(user.gameHistoryVisibility) >= 0
          ? user.gameHistoryVisibility
          : "everyone",
      friends: [...user.friends],
      incomingRequests: [...user.incomingRequests],
      outgoingRequests: [...user.outgoingRequests],
      incomingGameInvites: Array.isArray(user.incomingGameInvites)
        ? user.incomingGameInvites.map((invite) => ({
            id: invite.id,
            from: invite.from,
            roomId: invite.roomId,
            timeControlMinutes: invite.timeControlMinutes,
            incrementSeconds: invite.incrementSeconds,
            createdAt: invite.createdAt,
            status: invite.status,
          }))
        : [],
      notifications: this.cloneNotifications(user.notifications),
    };
  }

  exportSnapshot(): UserStoreSnapshot {
    const users: Array<{ normalizedUsername: string; user: RegisteredUser }> =
      [];
    this.usersByName.forEach((user, normalizedUsername) => {
      this.ensureSocialState(user);
      users.push({
        normalizedUsername,
        user: this.cloneRegisteredUser(user),
      });
    });
    return { users };
  }

  getUsernameByProfileId(profileId: string): string | undefined {
    if (!this.profileIdToUsername) {
      const index = new Map<string, string>();
      this.usersByName.forEach((user, normalizedUsername) => {
        index.set(stableProfileId(normalizedUsername), user.username);
      });
      this.profileIdToUsername = index;
    }
    return this.profileIdToUsername.get(profileId);
  }

  importSnapshot(snapshot: UserStoreSnapshot): void {
    this.usersByName.clear();
    this.profileIdToUsername = null;
    if (!snapshot || !Array.isArray(snapshot.users)) {
      return;
    }

    snapshot.users.forEach((record) => {
      if (
        !record ||
        typeof record.normalizedUsername !== "string" ||
        !record.user
      ) {
        return;
      }
      const normalized = normalizeUsername(record.normalizedUsername);
      if (!normalized) {
        return;
      }
      const cloned = this.cloneRegisteredUser(record.user);
      this.ensureSocialState(cloned);
      this.usersByName.set(normalized, cloned);
    });
  }

  /**
   * Merges a partial read into the live graph.
   *
   * A per-user read contains the target's social rows, but the profiles it joins
   * for display names carry no social rows of their own. Applying those empty
   * lists would erase friends and notifications for every related account, so the
   * caller names the fields this patch actually read in full.
   *
   * Presence is deliberately not replaced. Reads mark a user active in memory but
   * do not write `last_active_at`, so the durable timestamp is normally older than
   * the one the live process holds; taking the newer value keeps the online dot
   * (and the offline check before a game invite) truthful.
   */
  mergeSnapshot(
    snapshot: UserStoreSnapshot,
    options: {
      replaceSocialFor?: ReadonlySet<string>;
      replaceNotificationsFor?: ReadonlySet<string>;
    } = {},
  ): void {
    if (!snapshot || !Array.isArray(snapshot.users)) {
      return;
    }

    this.profileIdToUsername = null;

    snapshot.users.forEach((record) => {
      if (
        !record ||
        typeof record.normalizedUsername !== "string" ||
        !record.user
      ) {
        return;
      }
      const normalized = normalizeUsername(record.normalizedUsername);
      if (!normalized) {
        return;
      }

      const incoming = this.cloneRegisteredUser(record.user);
      this.ensureSocialState(incoming);
      const existing = this.usersByName.get(normalized);
      if (!existing) {
        // A profile that only joined the read for its display name must not be
        // inserted as a complete account: its social lists were not read, and a
        // later save would treat that emptiness as authoritative. Only the target
        // of an authoritative patch may be new.
        const authoritative =
          options.replaceSocialFor?.has(normalized) ||
          options.replaceNotificationsFor?.has(normalized);
        if (authoritative) {
          this.usersByName.set(normalized, incoming);
        }
        return;
      }

      existing.username = incoming.username;
      existing.passwordHash = incoming.passwordHash;
      existing.createdAt = incoming.createdAt;
      existing.presenceVisibility = incoming.presenceVisibility;
      existing.gameHistoryVisibility = incoming.gameHistoryVisibility;
      existing.lastActiveAt = this.newerLastActiveAt(
        existing.lastActiveAt,
        incoming.lastActiveAt,
      );

      if (options.replaceSocialFor?.has(normalized)) {
        existing.friends = [...incoming.friends];
        existing.incomingRequests = [...incoming.incomingRequests];
        existing.outgoingRequests = [...incoming.outgoingRequests];
        existing.incomingGameInvites = incoming.incomingGameInvites.map(
          (invite) => ({ ...invite }),
        );
      }
      if (options.replaceNotificationsFor?.has(normalized)) {
        existing.notifications = this.cloneNotifications(
          incoming.notifications,
        );
      }
      this.ensureSocialState(existing);
    });
  }

  private newerLastActiveAt(
    existing: number | null,
    incoming: number | null,
  ): number | null {
    if (existing === null) {
      return incoming;
    }
    if (incoming === null) {
      return existing;
    }
    return Math.max(existing, incoming);
  }

  private hashPassword(password: string): string {
    return createHash("sha256").update(password).digest("hex");
  }

  private generateNotificationId(): string {
    return `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  }

  private ensureSocialState(user: RegisteredUser): void {
    if (
      PRESENCE_VISIBILITIES.indexOf(
        user.presenceVisibility as PresenceVisibility,
      ) < 0
    ) {
      user.presenceVisibility = "everyone";
    }
    if (
      GAME_HISTORY_VISIBILITIES.indexOf(
        user.gameHistoryVisibility as GameHistoryVisibility,
      ) < 0
    ) {
      user.gameHistoryVisibility = "everyone";
    }
    if (!Array.isArray(user.friends)) {
      user.friends = [];
    }
    if (!Array.isArray(user.incomingRequests)) {
      user.incomingRequests = [];
    }
    if (!Array.isArray(user.outgoingRequests)) {
      user.outgoingRequests = [];
    }
    if (!Array.isArray(user.incomingGameInvites)) {
      user.incomingGameInvites = [];
    }
    if (!Array.isArray(user.notifications)) {
      user.notifications = [];
    }
    if (typeof user.lastActiveAt !== "number" && user.lastActiveAt !== null) {
      user.lastActiveAt = null;
    }
  }

  private markUserActive(user: RegisteredUser): void {
    user.lastActiveAt = Date.now();
  }

  private pushUnique(list: string[], value: string): void {
    if (!list.includes(value)) {
      list.push(value);
    }
  }

  private removeValue(list: string[], value: string): void {
    const index = list.indexOf(value);
    if (index >= 0) {
      list.splice(index, 1);
    }
  }

  private replaceValue(
    list: string[],
    oldValue: string,
    newValue: string,
  ): void {
    const index = list.indexOf(oldValue);
    if (index < 0) {
      return;
    }
    list[index] = newValue;
    this.removeDuplicates(list);
  }

  private removeDuplicates(list: string[]): void {
    const seen = new Set<string>();
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const value = list[index];
      if (seen.has(value)) {
        list.splice(index, 1);
      } else {
        seen.add(value);
      }
    }
  }

  private getUserByNormalizedUsername(
    normalized: string,
    errorMessage = "کاربر موردنظر پیدا نشد.",
  ): RegisteredUser {
    const user = this.usersByName.get(normalized);
    if (!user) {
      throw new ProfileApiError(404, "USER_NOT_FOUND", errorMessage);
    }
    this.ensureSocialState(user);
    return user;
  }

  private getDisplayUsername(normalized: string): string | null {
    const user = this.usersByName.get(normalized);
    if (!user) {
      return null;
    }
    this.ensureSocialState(user);
    return user.username;
  }

  private toDisplayUsernames(usernames: string[]): string[] {
    return usernames
      .map((normalized) => this.getDisplayUsername(normalized))
      .filter((username): username is string => Boolean(username))
      .sort((left, right) => left.localeCompare(right));
  }

  private toDisplayFriendPresence(usernames: string[]): FriendPresenceView[] {
    const now = Date.now();
    const friendPresence = usernames
      .map((normalized) => {
        const user = this.usersByName.get(normalized);
        if (!user) {
          return null;
        }
        this.ensureSocialState(user);
        // The friend decides who reads their presence. A friend of theirs is one
        // of their own accepted list — the viewer got here through the viewer's
        // own friend list, so the two names name each other — which means
        // 'friends' admits the viewer, 'nobody' admits no one, and there is no
        // case in a real friend list where the viewer fails the 'friends' test.
        const presenceAllowed =
          user.presenceVisibility === "everyone" ||
          user.presenceVisibility === "friends";
        return {
          username: user.username,
          online:
            presenceAllowed &&
            user.lastActiveAt !== null &&
            now - user.lastActiveAt <= ONLINE_WINDOW_MS,
        };
      })
      .filter((friend): friend is FriendPresenceView => Boolean(friend));
    friendPresence.sort((left, right) =>
      left.username.localeCompare(right.username),
    );
    return friendPresence;
  }

  /**
   * What one account may be told about another's presence, or null when the
   * account's stance does not admit this reader.
   *
   * Null is "not told", not "offline": a visitor the stance excludes must not see
   * a dot at all, because a gray dot is still a claim about the account. The
   * reader is always told about themselves — their being here is the proof.
   */
  private presenceFor(
    user: RegisteredUser,
    viewerNormalized: string | null,
  ): boolean | null {
    if (
      viewerNormalized !== null &&
      viewerNormalized === normalizeUsername(user.username)
    ) {
      return true;
    }
    if (user.presenceVisibility === "nobody") {
      return null;
    }
    if (
      user.presenceVisibility === "friends" &&
      (viewerNormalized === null || !user.friends.includes(viewerNormalized))
    ) {
      return null;
    }
    return (
      user.lastActiveAt !== null &&
      Date.now() - user.lastActiveAt <= ONLINE_WINDOW_MS
    );
  }

  /**
   * How many of these accounts are online, as this viewer may be told.
   *
   * An aggregate still claims presence, so each account's own stance decides
   * whether it is counted: `nobody` never counts for someone else, and
   * `friends` only when the viewer is on that account's friend list.
   */
  countOnlineMembers(usernames: string[], viewer: string | null): number {
    const viewerNormalized = viewer ? normalizeUsername(viewer) : null;
    let count = 0;
    for (const username of usernames) {
      const normalized = normalizeUsername(username);
      if (!normalized) {
        continue;
      }
      const user = this.usersByName.get(normalized);
      if (!user) {
        continue;
      }
      this.ensureSocialState(user);
      if (this.presenceFor(user, viewerNormalized) === true) {
        count += 1;
      }
    }
    return count;
  }

  private toDisplayGameInvites(invites: GameInvite[]): GameInviteView[] {
    return invites
      .filter((invite) => invite.status === "pending")
      .map((invite) => {
        const fromUsername = this.getDisplayUsername(invite.from);
        if (!fromUsername) {
          return null;
        }
        return {
          id: invite.id,
          fromUsername,
          roomId: invite.roomId,
          timeControlMinutes: invite.timeControlMinutes,
          incrementSeconds: invite.incrementSeconds,
          createdAt: invite.createdAt,
        };
      })
      .filter((invite): invite is GameInviteView => Boolean(invite))
      .sort((left, right) => right.createdAt - left.createdAt);
  }

  private addNotification(
    target: RegisteredUser,
    type: NotificationType,
    actor: string,
  ): void {
    this.ensureSocialState(target);
    target.notifications.unshift({
      id: this.generateNotificationId(),
      type,
      actor,
      createdAt: Date.now(),
      read: false,
    });
    // Keep the notifications bounded to prevent unbounded memory growth.
    if (target.notifications.length > 200) {
      target.notifications = target.notifications.slice(0, 200);
    }
  }

  private getNotificationMessage(
    type: NotificationType,
    actorUsername: string,
  ): string {
    if (type === "account_link_required") {
      return "حساب شما هنوز به Gmail یا شماره موبایل متصل نیست. با توجه به ارتقای سامانه ورود، لطفاً تا پایان مهلت اعلام‌شده از بخش «حساب کاربری»، Gmail یا شماره موبایل خود را به این حساب اضافه کنید؛ در غیر این صورت دسترسی شما به این اکانت محدود خواهد شد.";
    }
    if (type === "friend_request_received") {
      return `${actorUsername} برای شما درخواست دوستی فرستاد.`;
    }
    if (type === "friend_request_accepted") {
      return `${actorUsername} درخواست دوستی شما را تایید کرد.`;
    }
    if (type === "friend_request_rejected") {
      return `${actorUsername} درخواست دوستی شما را رد کرد.`;
    }
    if (type === "friend_request_canceled") {
      return `${actorUsername} درخواست دوستی ارسال‌شده را لغو کرد.`;
    }
    if (type === "game_invite_received") {
      return `${actorUsername} برای شما درخواست بازی فرستاد.`;
    }
    if (type === "game_invite_accepted") {
      return `${actorUsername} دعوت بازی شما را قبول کرد.`;
    }
    if (type === "game_invite_rejected") {
      return `${actorUsername} دعوت بازی شما را رد کرد.`;
    }
    return `${actorUsername} شما را از لیست دوستان حذف کرد.`;
  }

  private toNotificationView(
    notification: ProfileNotification,
  ): NotificationView {
    const actorUsername =
      this.getDisplayUsername(notification.actor) ?? "کاربر ناشناس";
    return {
      id: notification.id,
      type: notification.type,
      actorUsername,
      message: this.getNotificationMessage(notification.type, actorUsername),
      createdAt: notification.createdAt,
      read: notification.read,
    };
  }

  private isUsernameAvailable(username: string): boolean {
    const normalized = normalizeUsername(username);
    return (
      normalized.length >= USERNAME_MIN_LENGTH &&
      !this.usersByName.has(normalized)
    );
  }

  /**
   * Three concrete renames of the name the caller wanted, each of which would
   * actually go through `isUsernameAvailable` if submitted.
   *
   * A suffix list alone would stop working the day every suffix is taken, so the
   * candidates are buildings of two materials: readable endings someone else may
   * have already registered (`_pro`, `_chess`, a doubled name) and short random
   * digit tails, which are the way chess sites' own suggestions work and are so
   * unlikely to collide that a handful of attempts always lands three free ones.
   * Suggesting what the store has not seen keep the user in one stay on the form —
   * no round trip to learn their last idea was taken too.
   */
  suggestUsernames(username: string, count = 3): string[] {
    const base = username.trim();
    const suggestions: string[] = [];
    const withSuffix = (suffix: string) =>
      `${base.slice(0, USERNAME_MAX_LENGTH - suffix.length)}${suffix}`;
    const attempts = [
      withSuffix("_pro"),
      withSuffix("_chess"),
      ...Array.from(
        { length: count * 10 },
        () => withSuffix(String(Math.floor(Math.random() * 900) + 10)),
      ),
    ];
    for (const candidate of attempts) {
      if (suggestions.length >= count) {
        break;
      }
      if (
        usernameValidationMessage(candidate) !== null ||
        !this.isUsernameAvailable(candidate)
      ) {
        continue;
      }
      const duplicate = suggestions.some(
        (existing) =>
          normalizeUsername(existing) ===
          normalizeUsername(candidate),
      );
      if (duplicate) {
        continue;
      }
      suggestions.push(candidate);
    }
    return suggestions;
  }

  checkUsername(input: { username: string }): {
    available: boolean;
    suggestions: string[];
  } {
    const username = input.username.trim();
    const validationMessage = usernameValidationMessage(username);
    if (validationMessage) {
      throw new ProfileApiError(400, "INVALID_USERNAME", validationMessage);
    }
    const available = this.isUsernameAvailable(username);
    return {
      available,
      suggestions: available ? [] : this.suggestUsernames(username),
    };
  }

  register(input: {
    username: string;
    password: string;
    confirmPassword: string;
  }): { username: string } {
    const username = input.username.trim();
    const password = input.password;
    const confirmPassword = input.confirmPassword;

    const validationMessage = usernameValidationMessage(username);
    if (validationMessage) {
      throw new ProfileApiError(400, "INVALID_USERNAME", validationMessage);
    }
    if (password.length < 6) {
      throw new ProfileApiError(
        400,
        "INVALID_PASSWORD",
        "رمز عبور باید حداقل ۶ کاراکتر باشد.",
      );
    }
    if (password !== confirmPassword) {
      throw new ProfileApiError(
        400,
        "PASSWORD_MISMATCH",
        "تکرار رمز عبور با رمز عبور یکسان نیست.",
      );
    }

    const normalized = normalizeUsername(username);
    if (this.usersByName.has(normalized)) {
      throw new ProfileApiError(
        409,
        "USERNAME_TAKEN",
        "این نام کاربری قبلاً ثبت شده است.",
      );
    }

    const passwordHash = this.hashPassword(password);
    this.usersByName.set(normalized, {
      username,
      passwordHash,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
      presenceVisibility: "everyone",
      gameHistoryVisibility: "everyone",
      friends: [],
      incomingRequests: [],
      outgoingRequests: [],
      incomingGameInvites: [],
      notifications: [],
    });
    this.profileIdToUsername = null;

    return { username };
  }

  /**
   * Creates a profile for an OAuth-only account.
   *
   * The empty password hash is deliberate: `login` compares against it and can
   * never match, so a Google-created name cannot be claimed with a password.
   */
  createOAuthUser(input: { username: string }): { username: string } {
    return this.createPasswordlessUser(input.username)
  }

  /** A phone-verified account: same shape as OAuth, empty password hash. */
  createPhoneUser(input: { username: string }): { username: string } {
    return this.createPasswordlessUser(input.username)
  }

  private createPasswordlessUser(rawUsername: string): { username: string } {
    const username = rawUsername.trim()
    const validationMessage = usernameValidationMessage(username)
    if (validationMessage) {
      throw new ProfileApiError(400, "INVALID_USERNAME", validationMessage)
    }

    const normalized = normalizeUsername(username)
    if (this.usersByName.has(normalized)) {
      throw new ProfileApiError(
        409,
        "USERNAME_TAKEN",
        "این نام کاربری قبلاً ثبت شده است.",
      )
    }

    this.usersByName.set(normalized, {
      username,
      passwordHash: "",
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
      presenceVisibility: "everyone",
      gameHistoryVisibility: "everyone",
      friends: [],
      incomingRequests: [],
      outgoingRequests: [],
      incomingGameInvites: [],
      notifications: [],
    })
    this.profileIdToUsername = null

    return { username }
  }

  login(input: { username: string; password: string }): { username: string } {
    const username = input.username.trim();
    const password = input.password;

    if (!username) {
      throw new ProfileApiError(
        400,
        "INVALID_USERNAME",
        "نام کاربری الزامی است.",
      );
    }
    if (!password) {
      throw new ProfileApiError(
        400,
        "INVALID_PASSWORD",
        "رمز عبور الزامی است.",
      );
    }

    const normalized = normalizeUsername(username);
    const user = this.usersByName.get(normalized);
    if (!user) {
      throw new ProfileApiError(
        401,
        "INVALID_CREDENTIALS",
        "نام کاربری یا رمز عبور اشتباه است.",
      );
    }
    this.ensureSocialState(user);
    const passwordHash = this.hashPassword(password);
    if (user.passwordHash !== passwordHash) {
      throw new ProfileApiError(
        401,
        "INVALID_CREDENTIALS",
        "نام کاربری یا رمز عبور اشتباه است.",
      );
    }
    this.markUserActive(user);

    return { username: user.username };
  }

  updateUsername(input: { currentUsername: string; newUsername: string }): {
    username: string;
  } {
    const currentUsername = input.currentUsername.trim();
    const newUsername = input.newUsername.trim();

    if (!currentUsername) {
      throw new ProfileApiError(
        400,
        "INVALID_USERNAME",
        "نام کاربری فعلی الزامی است.",
      );
    }
    const normalizedCurrent = normalizeUsername(currentUsername);
    const normalizedNext = normalizeUsername(newUsername);

    if (normalizedCurrent !== normalizedNext) {
      const validationMessage = usernameValidationMessage(newUsername);
      if (validationMessage) {
        throw new ProfileApiError(400, "INVALID_USERNAME", validationMessage);
      }
    }

    const user = this.getUserByNormalizedUsername(normalizedCurrent);

    if (normalizedCurrent === normalizedNext) {
      user.username = newUsername;
      this.markUserActive(user);
      this.usersByName.set(normalizedCurrent, user);
      this.profileIdToUsername = null;
      return { username: user.username };
    }

    if (this.usersByName.has(normalizedNext)) {
      throw new ProfileApiError(
        409,
        "USERNAME_TAKEN",
        "این نام کاربری قبلاً ثبت شده است.",
      );
    }

    this.usersByName.delete(normalizedCurrent);
    user.username = newUsername;
    this.markUserActive(user);
    this.usersByName.set(normalizedNext, user);
    this.profileIdToUsername = null;

    this.usersByName.forEach((storedUser) => {
      this.ensureSocialState(storedUser);
      this.replaceValue(storedUser.friends, normalizedCurrent, normalizedNext);
      this.replaceValue(
        storedUser.incomingRequests,
        normalizedCurrent,
        normalizedNext,
      );
      this.replaceValue(
        storedUser.outgoingRequests,
        normalizedCurrent,
        normalizedNext,
      );
      storedUser.notifications.forEach((notification) => {
        if (notification.actor === normalizedCurrent) {
          notification.actor = normalizedNext;
        }
      });
    });

    return { username: newUsername };
  }

  changePassword(input: {
    username: string;
    currentPassword: string;
    nextPassword: string;
    confirmNextPassword: string;
  }): { username: string } {
    const username = input.username.trim();
    const currentPassword = input.currentPassword;
    const nextPassword = input.nextPassword;
    const confirmNextPassword = input.confirmNextPassword;

    if (!username) {
      throw new ProfileApiError(
        400,
        "INVALID_USERNAME",
        "نام کاربری الزامی است.",
      );
    }
    if (!currentPassword) {
      throw new ProfileApiError(
        400,
        "INVALID_PASSWORD",
        "رمز عبور فعلی الزامی است.",
      );
    }
    if (nextPassword.length < 6) {
      throw new ProfileApiError(
        400,
        "INVALID_PASSWORD",
        "رمز عبور جدید باید حداقل ۶ کاراکتر باشد.",
      );
    }
    if (nextPassword !== confirmNextPassword) {
      throw new ProfileApiError(
        400,
        "PASSWORD_MISMATCH",
        "تکرار رمز عبور جدید با رمز عبور جدید یکسان نیست.",
      );
    }

    const normalized = normalizeUsername(username);
    const user = this.getUserByNormalizedUsername(normalized);
    this.markUserActive(user);

    const currentPasswordHash = this.hashPassword(currentPassword);
    if (user.passwordHash !== currentPasswordHash) {
      throw new ProfileApiError(
        401,
        "INVALID_CREDENTIALS",
        "رمز عبور فعلی اشتباه است.",
      );
    }

    user.passwordHash = this.hashPassword(nextPassword);
    this.usersByName.set(normalized, user);

    return { username: user.username };
  }

  /**
   * Gives a password to an account that signed up through Google.
   *
   * The route that calls this proves the caller owns the account with the player
   * session cookie first. Without that proof this would be an account takeover:
   * an OAuth profile has no current password to compare, so the username alone
   * would be enough to claim it.
   */
  setPassword(input: {
    username: string;
    nextPassword: string;
    confirmNextPassword: string;
  }): { username: string } {
    const username = input.username.trim();
    const nextPassword = input.nextPassword;
    const confirmNextPassword = input.confirmNextPassword;

    if (!username) {
      throw new ProfileApiError(
        400,
        "INVALID_USERNAME",
        "نام کاربری الزامی است.",
      );
    }
    if (nextPassword.length < 6) {
      throw new ProfileApiError(
        400,
        "INVALID_PASSWORD",
        "رمز عبور باید حداقل ۶ کاراکتر باشد.",
      );
    }
    if (nextPassword !== confirmNextPassword) {
      throw new ProfileApiError(
        400,
        "PASSWORD_MISMATCH",
        "تکرار رمز عبور با رمز عبور یکسان نیست.",
      );
    }

    const normalized = normalizeUsername(username);
    const user = this.getUserByNormalizedUsername(normalized);
    if (user.passwordHash) {
      throw new ProfileApiError(
        409,
        "PASSWORD_ALREADY_SET",
        "این حساب از قبل رمز عبور دارد.",
      );
    }

    this.markUserActive(user);
    user.passwordHash = this.hashPassword(nextPassword);
    this.usersByName.set(normalized, user);

    return { username: user.username };
  }

  /**
   * Sets who may see the account show up as online, and echoes the stance back.
   *
   * The stance reads itself out through the friends overview the page already
   * asks for, so the reader's own panel and everybody else's presence view
   * agree on it from the next read on.
   */
  setPresenceVisibility(input: {
    username: string;
    visibility: string;
  }): { username: string; presenceVisibility: PresenceVisibility } {
    const username = input.username.trim();
    if (!username) {
      throw new ProfileApiError(
        400,
        "INVALID_USERNAME",
        "نام کاربری الزامی است.",
      );
    }
    if (
      PRESENCE_VISIBILITIES.indexOf(input.visibility as PresenceVisibility) < 0
    ) {
      throw new ProfileApiError(
        400,
        "INVALID_VISIBILITY",
        "مقدار وضعیت حضور نامعتبر است.",
      );
    }

    const normalized = normalizeUsername(username);
    const user = this.getUserByNormalizedUsername(normalized);
    this.markUserActive(user);
    user.presenceVisibility = input.visibility as PresenceVisibility;
    this.usersByName.set(normalized, user);

    return { username: user.username, presenceVisibility: user.presenceVisibility };
  }

  /**
   * Sets who may read the account's game history, and echoes the stance back.
   *
   * This is a separate switch from presence on purpose: a player can be happy to
   * be seen online and still want the games themselves private, and the two
   * settings are read by different surfaces.
   */
  setGameHistoryVisibility(input: {
    username: string;
    visibility: string;
  }): { username: string; gameHistoryVisibility: GameHistoryVisibility } {
    const username = input.username.trim();
    if (!username) {
      throw new ProfileApiError(
        400,
        "INVALID_USERNAME",
        "نام کاربری الزامی است.",
      );
    }
    if (
      GAME_HISTORY_VISIBILITIES.indexOf(
        input.visibility as GameHistoryVisibility,
      ) < 0
    ) {
      throw new ProfileApiError(
        400,
        "INVALID_VISIBILITY",
        "مقدار وضعیت تاریخچه بازی‌ها نامعتبر است.",
      );
    }

    const normalized = normalizeUsername(username);
    const user = this.getUserByNormalizedUsername(normalized);
    this.markUserActive(user);
    user.gameHistoryVisibility = input.visibility as GameHistoryVisibility;
    this.usersByName.set(normalized, user);

    return {
      username: user.username,
      gameHistoryVisibility: user.gameHistoryVisibility,
    };
  }

  /**
   * Whether this reader may see the account's games.
   *
   * `viewer` is undefined when the account is reading its own overview, and null
   * when the request has no signed-in identity. A guest has no account stance to
   * consult and keeps the old behaviour; for an account, the three values are
   * the whole rule.
   */
  canViewGameHistory(input: {
    username: string;
    viewer?: string | null;
  }): boolean {
    const normalized = normalizeUsername(input.username);
    if (!normalized) {
      return false;
    }
    const user = this.usersByName.get(normalized);
    if (!user) {
      // Nothing is stored for this name, so there is no private history to leak.
      return true;
    }
    this.ensureSocialState(user);

    if (input.viewer === undefined) {
      return true;
    }
    const viewer =
      input.viewer === null ? "" : normalizeUsername(input.viewer);
    if (viewer && viewer === normalized) {
      return true;
    }
    if (user.gameHistoryVisibility === "everyone") {
      return true;
    }
    if (user.gameHistoryVisibility === "friends") {
      return viewer !== "" && user.friends.includes(viewer);
    }
    return false;
  }

  getFriendsOverview(input: {
    username: string;
    /**
     * The reader, when the overview is being read on someone else's behalf. Its
     * presence is what the target's stance is measured against, and it is the
     * reader who is active — not the account being looked at.
     */
    viewer?: string;
    /** False when this is a look at another account, so the target stays idle. */
    touch?: boolean;
  }): {
    username: string;
    friends: string[];
    friendPresence: FriendPresenceView[];
    incomingRequests: string[];
    outgoingRequests: string[];
    incomingGameInvites: GameInviteView[];
    incomingCount: number;
    /** When the account was created, as epoch milliseconds. The profile header
     *  reads it as the joined date. */
    joinedAt: number;
    /** This account's own stance on who may see it online, so the settings
     *  panel shows what is stored rather than what it last wrote. */
    presenceVisibility: PresenceVisibility;
    /** This account's stance on who may read its game history. */
    gameHistoryVisibility: GameHistoryVisibility;
    /** Whether the reader of this overview may see the account's games. */
    canViewGames: boolean;
    /**
     * Whether this account has a password to change. A Google-created profile
     * carries an empty hash, so its row says "set a password" rather than
     * "change a password" and omits the current-password field.
     */
    hasPassword: boolean;
    /** Whether the reader may be told the target is online; null means not told. */
    presence: boolean | null;
  } {
    const normalized = normalizeUsername(input.username);
    if (!normalized) {
      throw new ProfileApiError(
        400,
        "INVALID_USERNAME",
        "نام کاربری الزامی است.",
      );
    }

    const user = this.getUserByNormalizedUsername(normalized);
    const viewerNormalized =
      input.viewer !== undefined ? normalizeUsername(input.viewer) : null;
    if (input.touch === false) {
      // A visit is activity for the visitor. Marking the account being read
      // would make opening a profile light its owner up as online.
      if (viewerNormalized) {
        const viewerUser = this.usersByName.get(viewerNormalized);
        if (viewerUser) {
          this.ensureSocialState(viewerUser);
          this.markUserActive(viewerUser);
        }
      }
    } else {
      this.markUserActive(user);
    }
    const friends = this.toDisplayUsernames(user.friends);
    const friendPresence = this.toDisplayFriendPresence(user.friends);
    const incomingRequests = this.toDisplayUsernames(user.incomingRequests);
    const outgoingRequests = this.toDisplayUsernames(user.outgoingRequests);
    const incomingGameInvites = this.toDisplayGameInvites(
      user.incomingGameInvites,
    );

    return {
      username: user.username,
      friends,
      friendPresence,
      incomingRequests,
      outgoingRequests,
      incomingGameInvites,
      incomingCount: incomingRequests.length,
      joinedAt: user.createdAt,
      presenceVisibility: user.presenceVisibility,
      gameHistoryVisibility: user.gameHistoryVisibility,
      canViewGames: this.canViewGameHistory({
        username: user.username,
        viewer: input.viewer,
      }),
      hasPassword: user.passwordHash.length > 0,
      presence: this.presenceFor(user, viewerNormalized),
    };
  }

  searchUsers(input: { username: string; query: string }): {
    users: Array<{ username: string; relation: FriendRelation }>;
  } {
    const normalized = normalizeUsername(input.username);
    const query = input.query.trim().toLowerCase();
    if (!normalized) {
      throw new ProfileApiError(
        400,
        "INVALID_USERNAME",
        "نام کاربری الزامی است.",
      );
    }
    if (query.length < 2) {
      return { users: [] };
    }

    const user = this.getUserByNormalizedUsername(normalized);
    this.markUserActive(user);
    const results: Array<{ username: string; relation: FriendRelation }> = [];

    this.usersByName.forEach((candidate, candidateNormalized) => {
      this.ensureSocialState(candidate);
      if (candidateNormalized === normalized) {
        return;
      }
      if (!candidate.username.toLowerCase().includes(query)) {
        return;
      }

      let relation: FriendRelation = "none";
      if (user.friends.includes(candidateNormalized)) {
        relation = "friend";
      } else if (user.incomingRequests.includes(candidateNormalized)) {
        relation = "incoming";
      } else if (user.outgoingRequests.includes(candidateNormalized)) {
        relation = "outgoing";
      }

      results.push({ username: candidate.username, relation });
    });

    results.sort((left, right) => left.username.localeCompare(right.username));
    return { users: results.slice(0, 20) };
  }

  sendFriendRequest(input: { fromUsername: string; toUsername: string }): {
    toUsername: string;
  } {
    const fromNormalized = normalizeUsername(input.fromUsername);
    const toNormalized = normalizeUsername(input.toUsername);

    if (!fromNormalized || !toNormalized) {
      throw new ProfileApiError(
        400,
        "INVALID_USERNAME",
        "نام کاربری فرستنده و گیرنده الزامی است.",
      );
    }
    if (fromNormalized === toNormalized) {
      throw new ProfileApiError(
        400,
        "INVALID_REQUEST",
        "نمی‌توانید برای خودتان درخواست دوستی ارسال کنید.",
      );
    }

    const fromUser = this.getUserByNormalizedUsername(fromNormalized);
    const toUser = this.getUserByNormalizedUsername(toNormalized);
    this.markUserActive(fromUser);

    if (fromUser.friends.includes(toNormalized)) {
      throw new ProfileApiError(
        409,
        "ALREADY_FRIENDS",
        "این کاربر از قبل در لیست دوستان شما است.",
      );
    }
    if (fromUser.outgoingRequests.includes(toNormalized)) {
      throw new ProfileApiError(
        409,
        "REQUEST_ALREADY_SENT",
        "درخواست دوستی قبلاً ارسال شده است.",
      );
    }

    // If target had already requested friendship, resolve instantly as accepted.
    if (fromUser.incomingRequests.includes(toNormalized)) {
      this.removeValue(fromUser.incomingRequests, toNormalized);
      this.removeValue(toUser.outgoingRequests, fromNormalized);
      this.pushUnique(fromUser.friends, toNormalized);
      this.pushUnique(toUser.friends, fromNormalized);
      this.addNotification(toUser, "friend_request_accepted", fromNormalized);
      return { toUsername: toUser.username };
    }

    this.pushUnique(fromUser.outgoingRequests, toNormalized);
    this.pushUnique(toUser.incomingRequests, fromNormalized);
    this.addNotification(toUser, "friend_request_received", fromNormalized);
    return { toUsername: toUser.username };
  }

  respondToFriendRequest(input: {
    username: string;
    fromUsername: string;
    action: "accept" | "reject";
  }): { fromUsername: string; action: "accept" | "reject" } {
    const usernameNormalized = normalizeUsername(input.username);
    const fromNormalized = normalizeUsername(input.fromUsername);
    const action = input.action;

    if (!usernameNormalized || !fromNormalized) {
      throw new ProfileApiError(
        400,
        "INVALID_USERNAME",
        "نام کاربری فرستنده و گیرنده الزامی است.",
      );
    }
    if (action !== "accept" && action !== "reject") {
      throw new ProfileApiError(
        400,
        "INVALID_ACTION",
        "عملیات درخواست دوستی نامعتبر است.",
      );
    }

    const user = this.getUserByNormalizedUsername(usernameNormalized);
    const sender = this.getUserByNormalizedUsername(fromNormalized);
    this.markUserActive(user);

    if (!user.incomingRequests.includes(fromNormalized)) {
      throw new ProfileApiError(
        404,
        "REQUEST_NOT_FOUND",
        "درخواست دوستی موردنظر پیدا نشد.",
      );
    }

    this.removeValue(user.incomingRequests, fromNormalized);
    this.removeValue(sender.outgoingRequests, usernameNormalized);

    if (action === "accept") {
      this.pushUnique(user.friends, fromNormalized);
      this.pushUnique(sender.friends, usernameNormalized);
      this.addNotification(
        sender,
        "friend_request_accepted",
        usernameNormalized,
      );
    } else {
      this.addNotification(
        sender,
        "friend_request_rejected",
        usernameNormalized,
      );
    }

    return { fromUsername: sender.username, action };
  }

  cancelOutgoingRequest(input: { username: string; toUsername: string }): {
    toUsername: string;
  } {
    const usernameNormalized = normalizeUsername(input.username);
    const targetNormalized = normalizeUsername(input.toUsername);

    if (!usernameNormalized || !targetNormalized) {
      throw new ProfileApiError(
        400,
        "INVALID_USERNAME",
        "نام کاربری فرستنده و گیرنده الزامی است.",
      );
    }

    const user = this.getUserByNormalizedUsername(usernameNormalized);
    const target = this.getUserByNormalizedUsername(targetNormalized);
    this.markUserActive(user);

    if (!user.outgoingRequests.includes(targetNormalized)) {
      throw new ProfileApiError(
        404,
        "REQUEST_NOT_FOUND",
        "درخواست دوستی ارسالی پیدا نشد.",
      );
    }

    this.removeValue(user.outgoingRequests, targetNormalized);
    this.removeValue(target.incomingRequests, usernameNormalized);
    target.notifications = target.notifications.filter(
      (notification) =>
        !(
          notification.type === "friend_request_received" &&
          notification.actor === usernameNormalized
        ),
    );
    this.addNotification(target, "friend_request_canceled", usernameNormalized);

    return { toUsername: target.username };
  }

  removeFriend(input: { username: string; friendUsername: string }): {
    friendUsername: string;
  } {
    const usernameNormalized = normalizeUsername(input.username);
    const friendNormalized = normalizeUsername(input.friendUsername);

    if (!usernameNormalized || !friendNormalized) {
      throw new ProfileApiError(
        400,
        "INVALID_USERNAME",
        "نام کاربری شما و دوستتان الزامی است.",
      );
    }
    if (usernameNormalized === friendNormalized) {
      throw new ProfileApiError(
        400,
        "INVALID_REQUEST",
        "این عملیات برای خود کاربر ممکن نیست.",
      );
    }

    const user = this.getUserByNormalizedUsername(usernameNormalized);
    const friend = this.getUserByNormalizedUsername(friendNormalized);
    this.markUserActive(user);

    if (!user.friends.includes(friendNormalized)) {
      throw new ProfileApiError(
        404,
        "FRIEND_NOT_FOUND",
        "این کاربر در لیست دوستان شما نیست.",
      );
    }

    this.removeValue(user.friends, friendNormalized);
    this.removeValue(friend.friends, usernameNormalized);
    this.addNotification(friend, "friend_removed", usernameNormalized);
    this.addNotification(user, "friend_removed", friendNormalized);

    return { friendUsername: friend.username };
  }

  getNotifications(input: { username: string }): {
    username: string;
    unreadCount: number;
    notifications: NotificationView[];
  } {
    const normalized = normalizeUsername(input.username);
    if (!normalized) {
      throw new ProfileApiError(
        400,
        "INVALID_USERNAME",
        "نام کاربری الزامی است.",
      );
    }

    const user = this.getUserByNormalizedUsername(normalized);
    this.markUserActive(user);
    const notifications = [...user.notifications]
      .sort((left, right) => right.createdAt - left.createdAt)
      .map((notification) => this.toNotificationView(notification));
    const unreadCount = notifications.filter(
      (notification) => !notification.read,
    ).length;

    return {
      username: user.username,
      unreadCount,
      notifications,
    };
  }

  markNotificationsRead(input: {
    username: string;
    notificationIds?: string[];
  }): { unreadCount: number } {
    const normalized = normalizeUsername(input.username);
    if (!normalized) {
      throw new ProfileApiError(
        400,
        "INVALID_USERNAME",
        "نام کاربری الزامی است.",
      );
    }

    const user = this.getUserByNormalizedUsername(normalized);
    this.markUserActive(user);
    const ids = input.notificationIds ?? [];
    const markAll = ids.length === 0;

    user.notifications.forEach((notification) => {
      if (markAll || ids.includes(notification.id)) {
        notification.read = true;
      }
    });

    const unreadCount = user.notifications.filter(
      (notification) => !notification.read,
    ).length;
    return { unreadCount };
  }

  sendGameInvite(input: {
    fromUsername: string;
    toUsername: string;
    roomId: string;
    timeControlMinutes: number;
    incrementSeconds: number;
  }): { toUsername: string; inviteId: string } {
    const fromNormalized = normalizeUsername(input.fromUsername);
    const toNormalized = normalizeUsername(input.toUsername);
    // Room ids are lowercase hex from randomUUID, so uppercasing here would store
    // an id that never resolves to a room when the invite is accepted.
    const roomId = input.roomId.trim().toLowerCase();
    const timeControlMinutes = Math.floor(input.timeControlMinutes);
    const incrementSeconds = Math.floor(input.incrementSeconds);

    if (!fromNormalized || !toNormalized) {
      throw new ProfileApiError(
        400,
        "INVALID_USERNAME",
        "نام کاربری فرستنده و گیرنده الزامی است.",
      );
    }
    if (fromNormalized === toNormalized) {
      throw new ProfileApiError(
        400,
        "INVALID_REQUEST",
        "ارسال درخواست بازی برای خودتان ممکن نیست.",
      );
    }
    if (roomId.length < 4) {
      throw new ProfileApiError(
        400,
        "INVALID_ROOM_ID",
        "کد اتاق بازی نامعتبر است.",
      );
    }
    if (
      !Number.isFinite(timeControlMinutes) ||
      timeControlMinutes < 1 ||
      timeControlMinutes > 60
    ) {
      throw new ProfileApiError(
        400,
        "INVALID_TIME_CONTROL",
        "زمان بازی باید بین ۱ تا ۶۰ دقیقه باشد.",
      );
    }
    if (
      !Number.isFinite(incrementSeconds) ||
      incrementSeconds < 0 ||
      incrementSeconds > 30
    ) {
      throw new ProfileApiError(
        400,
        "INVALID_INCREMENT",
        "اینکریمنت باید بین ۰ تا ۳۰ ثانیه باشد.",
      );
    }

    const fromUser = this.getUserByNormalizedUsername(fromNormalized);
    const toUser = this.getUserByNormalizedUsername(toNormalized);
    this.markUserActive(fromUser);

    if (!fromUser.friends.includes(toNormalized)) {
      throw new ProfileApiError(
        403,
        "FRIEND_REQUIRED",
        "فقط می‌توانید برای دوستانتان درخواست بازی بفرستید.",
      );
    }

    const now = Date.now();
    if (
      toUser.lastActiveAt === null ||
      now - toUser.lastActiveAt > ONLINE_WINDOW_MS
    ) {
      throw new ProfileApiError(
        409,
        "TARGET_OFFLINE",
        "این دوست در حال حاضر آنلاین نیست.",
      );
    }

    toUser.incomingGameInvites = toUser.incomingGameInvites.filter(
      (invite) =>
        !(invite.from === fromNormalized && invite.status === "pending"),
    );

    const invite: GameInvite = {
      id: this.generateNotificationId(),
      from: fromNormalized,
      roomId,
      timeControlMinutes,
      incrementSeconds,
      createdAt: Date.now(),
      status: "pending",
    };
    toUser.incomingGameInvites.unshift(invite);
    if (toUser.incomingGameInvites.length > 50) {
      toUser.incomingGameInvites = toUser.incomingGameInvites.slice(0, 50);
    }
    this.addNotification(toUser, "game_invite_received", fromNormalized);

    return { toUsername: toUser.username, inviteId: invite.id };
  }

  respondToGameInvite(input: {
    username: string;
    inviteId: string;
    action: "accept" | "reject";
  }): { inviteId: string; action: "accept" | "reject" } {
    const normalized = normalizeUsername(input.username);
    const inviteId = input.inviteId.trim();
    const action = input.action;

    if (!normalized || !inviteId) {
      throw new ProfileApiError(
        400,
        "INVALID_REQUEST",
        "اطلاعات پاسخ درخواست بازی ناقص است.",
      );
    }
    if (action !== "accept" && action !== "reject") {
      throw new ProfileApiError(
        400,
        "INVALID_ACTION",
        "عملیات درخواست بازی نامعتبر است.",
      );
    }

    const user = this.getUserByNormalizedUsername(normalized);
    this.markUserActive(user);
    const inviteIndex = user.incomingGameInvites.findIndex(
      (invite) => invite.id === inviteId && invite.status === "pending",
    );
    if (inviteIndex < 0) {
      throw new ProfileApiError(
        404,
        "GAME_INVITE_NOT_FOUND",
        "درخواست بازی پیدا نشد یا قبلا پاسخ داده شده است.",
      );
    }

    const invite = user.incomingGameInvites[inviteIndex];
    user.incomingGameInvites.splice(inviteIndex, 1);
    const inviter = this.getUserByNormalizedUsername(
      invite.from,
      "فرستنده درخواست بازی پیدا نشد.",
    );
    this.addNotification(
      inviter,
      action === "accept" ? "game_invite_accepted" : "game_invite_rejected",
      normalized,
    );

    return { inviteId, action };
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __profileUserStore: UserStore | undefined;
}

export function getUserStore(): UserStore {
  const existing = global.__profileUserStore;
  // The global survives a dev-server module reload, so an instance built by the
  // previous module instance keeps living while every newly imported class is
  // someone else's — new methods are missing from it and every new endpoint 500s
  // until a restart. Failing the instanceof check rebuilds the store, and the next
  // request's hydration puts the persisted graph back; nothing durable is lost.
  if (existing instanceof UserStore) {
    return existing;
  }
  global.__profileUserStore = new UserStore();
  return global.__profileUserStore;
}

export function asProfileApiError(error: unknown): ProfileApiError {
  if (error instanceof ProfileApiError) {
    return error;
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    "code" in error &&
    "message" in error &&
    typeof (error as { status: unknown }).status === "number" &&
    typeof (error as { code: unknown }).code === "string" &&
    typeof (error as { message: unknown }).message === "string"
  ) {
    const normalized = error as {
      status: number;
      code: string;
      message: string;
    };
    return new ProfileApiError(
      normalized.status,
      normalized.code,
      normalized.message,
    );
  }
  return new ProfileApiError(
    500,
    "INTERNAL_ERROR",
    "خطای غیرمنتظره سمت سرور رخ داد.",
  );
}
