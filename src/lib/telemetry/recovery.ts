import { reportClientEvent } from './client'

/**
 * A problem the page repaired without asking the player to do anything.
 *
 * The repair is intentionally quiet, but it is still evidence of a broken room or
 * seat. Reporting it through the same feed as errors is what lets the admin panel
 * show how often a browser had to clean up after the server or its own storage.
 */
export type AutoRecoveryProblem =
  | 'own-lobby-seat-missing'
  | 'stale-seat-token'
  | 'lost-seat'
  | 'stale-waiting-search'
  | 'page-reload'

const PROBLEM_MESSAGES: Record<AutoRecoveryProblem, string> = {
  'own-lobby-seat-missing': 'بازی لابی بدون نشست ذخیره‌شده بازیابی شد.',
  'stale-seat-token': 'نشست نامعتبر قدیمی از مرورگر پاک شد.',
  'lost-seat': 'نشست بازی از دست رفت و خودکار بازیابی شد.',
  'stale-waiting-search': 'جست‌وجوی منقضی‌شده با جست‌وجوی تازه جایگزین شد.',
  'page-reload': 'صفحه برای ترمیم وضعیت اتاق به‌صورت خودکار تازه شد.',
}

export function reportAutoRecovery(
  problem: AutoRecoveryProblem,
  input: { roomId?: string; detail?: Record<string, unknown> } = {},
): void {
  reportClientEvent({
    kind: 'frustration',
    name: 'auto-recovery',
    message: PROBLEM_MESSAGES[problem],
    roomId: input.roomId,
    detail: { ...input.detail, problem },
  })
}
