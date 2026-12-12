import {
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  USERNAME_SHAPE,
} from "./constants";
import { getProfanityReason, isProfaneUsername } from "./username-filter";
import { filterChatText, NAME_BLOCKED_MESSAGE } from "@/lib/moderation/chat-filter";

/**
 * One account-name policy for registration, renaming, Google sign-in and the
 * history/sync routes that take a name from a URL.
 *
 * Names are display strings, not identifiers: the normalized form is what the
 * store and the database index on. Keeping both here means a name accepted by
 * one entry point cannot be rejected by another, which is how a real profile
 * with dots in its name ended up with an "invalid username" history panel.
 */

/** A generated guest key is not an account and cannot be claimed by one. */
const RESERVED_GUEST_PREFIX = /^guest-/i;

/**
 * The reason a name cannot be used for registration or a rename, or null when
 * it can. The normalized form is not returned because callers already need the
 * display spelling they were given.
 */
export function usernameValidationMessage(value: string): string | null {
  const username = value.trim();
  if (username.length < USERNAME_MIN_LENGTH) {
    return `نام کاربری باید حداقل ${USERNAME_MIN_LENGTH.toLocaleString('fa-IR')} کاراکتر باشد.`;
  }
  if (username.length > USERNAME_MAX_LENGTH) {
    return `نام کاربری حداکثر ${USERNAME_MAX_LENGTH.toLocaleString('fa-IR')} کاراکتر باشد.`;
  }
  if (!USERNAME_SHAPE.test(username)) {
    return "نام کاربری فقط می‌تواند شامل حروف، اعداد، نقطه، خط تیره و زیرخط باشد و باید با حرف یا عدد شروع و تمام شود.";
  }
  if (RESERVED_GUEST_PREFIX.test(username)) {
    return "این پیشوند برای مهمان‌ها رزرو شده است.";
  }
  if (isProfaneUsername(username)) {
    return getProfanityReason();
  }
  // The shared moderation list as well as the username-specific one: a name is
  // shown to every player and on every game, so it is held to the same rule as
  // chat. Kept after the shape checks so a malformed name is reported as such.
  if (!filterChatText(username).allowed) {
    return NAME_BLOCKED_MESSAGE;
  }
  return null;
}
