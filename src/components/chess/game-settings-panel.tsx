'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { BoardSkinPicker } from '@/components/chess/board-skin-picker'
import { PieceSkinPicker } from '@/components/chess/piece-skin-picker'
import { SoundToggle } from '@/components/sound/sound-toggle'
import {
  VOICE_COMMAND_EXAMPLES,
  VOICE_COMMAND_EXAMPLES_EN,
} from '@/lib/chess/voice-command'
import type { SpeechLanguage } from '@/lib/chess/speech-language'
import { isSpeechSynthesisSupported } from '@/lib/chess/speech-synthesis'
import {
  clampReviewDepth,
  REVIEW_DEPTHS,
  type ReviewDepth,
} from '@/lib/chess/review-depth'

/** The name of the plan that first unlocks each depth step. */
const DEPTH_PLAN_LABELS: Record<ReviewDepth, string> = {
  8: 'رایگان',
  12: 'برنزی',
  16: 'نقره‌ای',
  19: 'طلایی',
}

/**
 * What the cog icon opens.
 *
 * How the game plays, then how the board looks. The skin picker used to be the whole
 * contents of this popover, so it is embedded rather than moved — it is the same
 * panel, the same position and the same outside-click dismissal, with a heading and a
 * divider above it now.
 *
 * Laid out as plain checkboxes rather than switches. A switch is a pill that
 * animates, and these are settings that only take effect on the next move — an
 * animated control implies something is happening now, which is not what a preference
 * does. The voice one additionally has something to say about the machine it runs on,
 * so its note changes rather than sitting there being true or false forever.
 */
export function GameSettingsPanel({
  boardRotationEnabled,
  onBoardRotationChange,
  premoveEnabled,
  onPremoveChange,
  voiceEnabled,
  onVoiceChange,
  voiceSupported,
  voiceLanguage,
  onVoiceLanguageChange,
  announceEnabled,
  onAnnounceChange,
  announceSupported,
  announceLanguage,
  onAnnounceLanguageChange,
  selectedSkinId,
  onSelectSkin,
  selectedPieceSkinId,
  onSelectPieceSkin,
  boardLight,
  boardDark,
  reviewDepth,
  onReviewDepthChange,
  maxReviewDepth = 19,
  puzzleLevelSlot,
}: {
  /** Whether the board turns to face whoever has the move. Wired by the personal
   *  room only, so the row is drawn only where the switch actually turns something. */
  boardRotationEnabled?: boolean
  onBoardRotationChange?: (enabled: boolean) => void
  premoveEnabled: boolean
  onPremoveChange: (enabled: boolean) => void
  voiceEnabled: boolean
  onVoiceChange: (enabled: boolean) => void
  /** False on a browser with no speech recognition, so the note can say so. */
  voiceSupported: boolean
  voiceLanguage: SpeechLanguage
  onVoiceLanguageChange: (language: SpeechLanguage) => void
  announceLanguage: SpeechLanguage
  onAnnounceLanguageChange: (language: SpeechLanguage) => void
  announceEnabled: boolean
  onAnnounceChange: (enabled: boolean) => void
  /** False on a browser with no speech synthesis. */
  announceSupported: boolean
  selectedSkinId: string
  onSelectSkin: (skinId: string) => void
  selectedPieceSkinId: string
  onSelectPieceSkin: (skinId: string) => void
  /** The board's two square colours, so the piece previews show the real pairing. */
  boardLight: string
  boardDark: string
  /** How deep the review of a finished game searches, as this browser asked last. */
  reviewDepth: ReviewDepth
  onReviewDepthChange: (depth: ReviewDepth) => void
  /** The deepest step this reader's plan allows. Other steps are not offered. */
  maxReviewDepth?: ReviewDepth
  /** The settings page's puzzle level row, drawn under the review depth. The room
   *  leaves it out: a puzzle preference is not part of the board's panel. */
  puzzleLevelSlot?: ReactNode
}) {
  // One section at a time: opening another folds the previous one shut, so the panel
  // never grows past the height of the section the reader is actually looking at.
  const [openSection, setOpenSection] = useState<'board' | 'piece' | null>(null)
  const [lockedDepth, setLockedDepth] = useState<ReviewDepth | null>(null)
  const toggleSection = (section: 'board' | 'piece') =>
    setOpenSection((current) => (current === section ? null : section))
  const effectiveDepth = clampReviewDepth(reviewDepth, maxReviewDepth)
  const lockedNotice =
    lockedDepth === null
      ? null
      : REVIEW_DEPTHS.find(
          (step) => step.depth === lockedDepth && step.depth > maxReviewDepth,
        ) ?? null
  return (
    <div
      className="max-h-[70vh] overflow-y-auto p-3"
      data-testid="game-settings-panel"
    >
      <p className="text-base font-semibold text-[#ffffff]">تنظیمات بازی</p>

      <SoundToggle />

      {onBoardRotationChange ? (
        <label
          className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-[4px] p-1.5 transition hover:bg-[#403d39]"
          data-testid="board-rotation-toggle-label"
        >
          <input
            type="checkbox"
            checked={boardRotationEnabled ?? true}
            onChange={(event) => onBoardRotationChange(event.target.checked)}
            data-testid="board-rotation-checkbox"
            className="mt-0.5 h-[18px] w-[18px] shrink-0 accent-[#81b64c]"
          />
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-[#ffffff]">چرخیدن صفحه</span>
            <span className="mt-0.5 block text-xs leading-5 text-[#ffffff]">
              بعد از هر حرکت صفحه شطرنج می‌چرخد.
            </span>
          </span>
        </label>
      ) : null}

      <label
        className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-[4px] p-1.5 transition hover:bg-[#403d39]"
        data-testid="premove-toggle-label"
      >
        <input
          type="checkbox"
          checked={premoveEnabled}
          onChange={(event) => onPremoveChange(event.target.checked)}
          data-testid="premove-checkbox"
          className="mt-0.5 h-[18px] w-[18px] shrink-0 accent-[#81b64c]"
        />
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-[#ffffff]">پری‌موو</span>
          <span className="mt-0.5 block text-xs leading-5 text-[#ffffff]">
            در نوبت حریف روی صفحه کلیک کنید تا حرکت‌تان خودکار اجرا شود. تا ۵ حرکت می‌توانید در صف بچینید.
          </span>
        </span>
      </label>

      <div className="mt-1 flex items-start gap-2.5 rounded-[4px] p-1.5">
        <input
          type="checkbox"
          checked={voiceEnabled}
          disabled={!voiceSupported}
          onChange={(event) => onVoiceChange(event.target.checked)}
          data-testid="voice-checkbox"
          className="mt-0.5 h-[18px] w-[18px] shrink-0 accent-[#81b64c] disabled:cursor-not-allowed disabled:opacity-40"
        />
        <span className="min-w-0">
          <span
            className={[
              'block text-sm font-semibold',
              voiceSupported ? 'text-[#ffffff]' : 'text-[#ffffff]/55',
            ].join(' ')}
            data-testid="voice-toggle-label"
          >
            فرمان صوتی
          </span>
          <span
            className="mt-0.5 block text-xs leading-5 text-[#ffffff]"
            data-testid="voice-toggle-note"
          >
            {voiceSupported
              ? `با گفتن حرکت، مهره را جابه‌جا کنید. مثل «${
                  voiceLanguage === 'en' ? VOICE_COMMAND_EXAMPLES_EN[0] : VOICE_COMMAND_EXAMPLES[0]
                }».`
              : 'مرورگر شما فرمان صوتی را پشتیبانی نمی‌کند.'}
          </span>
        </span>
      </div>

      {/* Only worth offering once voice is on. A language for a microphone that is not
          listening is a question about a feature nobody is using, and it sits between
          the thing that switches it on and the thing that closes the panel. */}
      {voiceEnabled && voiceSupported ? (
        <label
          className="mt-1 flex cursor-pointer items-start gap-2.5 rounded-[4px] p-1.5 transition hover:bg-[#403d39]"
          data-testid="voice-language-label"
        >
          <input
            type="checkbox"
            checked={voiceLanguage === 'en'}
            onChange={(event) =>
              onVoiceLanguageChange(event.target.checked ? 'en' : 'fa')
            }
            data-testid="voice-language-checkbox"
            className="mt-0.5 h-[18px] w-[18px] shrink-0 accent-[#81b64c]"
          />
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-[#ffffff]">
              دستورها را به انگلیسی بگویید، مثل «pawn to e4».
            </span>
          </span>
        </label>
      ) : null}

      {/*
        Reading the opponent's moves is offered whether or not voice control is on,
        because it needs no microphone at all — it is the browser speaking, not
        listening. Somebody who is driving cannot talk to the board and can still
        hear it, and putting this behind the microphone would have locked the one
        setting that helps the most people behind the one that helps the fewest.
      */}
      <label
        className={[
          'flex items-start gap-2.5 rounded-[4px] p-1.5 transition',
          announceSupported ? 'cursor-pointer hover:bg-[#403d39]' : '',
        ].join(' ')}
        data-testid="announce-toggle-label"
      >
        <input
          type="checkbox"
          checked={announceEnabled}
          disabled={!announceSupported}
          onChange={(event) => onAnnounceChange(event.target.checked)}
          data-testid="announce-checkbox"
          className="mt-0.5 h-[18px] w-[18px] shrink-0 accent-[#81b64c] disabled:cursor-not-allowed disabled:opacity-40"
        />
        <span className="min-w-0">
          <span
            className={[
              'block text-sm font-semibold',
              announceSupported ? 'text-[#ffffff]' : 'text-[#ffffff]/55',
            ].join(' ')}
          >
            خواندن حرکات حریف
          </span>
          <span className="mt-0.5 block text-xs leading-5 text-[#ffffff]">
            {announceSupported
              ? 'هر حرکتی که حریف انجام می دهد بلند خوانده می‌شود.'
              : 'مرورگر شما نمی‌تواند صدا تولید کند.'}
          </span>
        </span>
      </label>

      {/* The language the moves are read in, offered only once reading them is on,
          for the same reason the microphone's is: choosing how to speak for a feature
          that is not speaking is a question nobody is asking. */}
      {announceEnabled && announceSupported ? (
        <label
          className="flex cursor-pointer items-start gap-2.5 rounded-[4px] p-1.5 transition hover:bg-[#403d39]"
          data-testid="announce-language-label"
        >
          <input
            type="checkbox"
            checked={announceLanguage === 'en'}
            onChange={(event) =>
              onAnnounceLanguageChange(event.target.checked ? 'en' : 'fa')
            }
            data-testid="announce-language-checkbox"
            className="mt-0.5 h-[18px] w-[18px] shrink-0 accent-[#81b64c]"
          />
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-[#ffffff]">
              حرکات به انگلیسی خوانده می‌شوند.
            </span>
          </span>
        </label>
      ) : null}

      <hr className="my-3 border-[#3f3b38]" />

      {/* The review's own depth, in the four steps the engine's cost actually moves in.
          A free number field would invite a depth whose cost nobody can predict, and a
          review that outlives the function serving it only answers with an error, so
          the steps are the whole surface. Flat like the puzzle level row, because the
          settings page shows the two side by side and a folded row would be the one
          preference there that hides while its neighbours show. The choice is stored
          by the reader's browser and read again by the analysis page, wherever it is
          opened from. */}
      <div className="rounded-[4px] p-1.5" data-testid="review-depth-group">
        <span className="block p-1.5 text-sm font-semibold text-[#ffffff]">
          دقت تحلیل بازی
        </span>
        <div
          className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-4"
          role="radiogroup"
          aria-label="دقت تحلیل بازی"
        >
          {REVIEW_DEPTHS.map((step) => {
            const locked = step.depth > maxReviewDepth
            const selected = !locked && effectiveDepth === step.depth
            return (
              <label
                key={step.depth}
                aria-disabled={locked}
                className={[
                  'block rounded-[4px] px-1 py-1.5 text-center transition-colors',
                  locked
                    ? 'cursor-not-allowed bg-[#35322f] text-[#8d8880]'
                    : selected
                      ? 'cursor-pointer bg-[#57544f] text-[#f0f0f0]'
                      : 'cursor-pointer bg-[#403d39] text-[#b9b5ae] hover:bg-[#4a4744] hover:text-[#f0f0f0]',
                ].join(' ')}
              >
                <input
                  type="radio"
                  name="review-depth"
                  value={step.depth}
                  checked={selected}
                  onChange={() => {
                    if (locked) {
                      setLockedDepth(step.depth)
                      return
                    }
                    setLockedDepth(null)
                    onReviewDepthChange(step.depth)
                  }}
                  data-testid={`review-depth-${step.depth}`}
                  className="sr-only"
                />
                <span className="block text-xs font-semibold">{step.label}</span>
                <span className="block text-[10px] leading-4 opacity-70">
                  عمق {step.depth}
                  {locked ? ' · ویژه' : ''}
                </span>
              </label>
            )
          })}
        </div>
        {lockedNotice ? (
          <p
            role="status"
            data-testid="review-depth-locked-notice"
            className="mt-2 rounded-[4px] border border-[#5c4a26] bg-[#3a3122] px-2.5 py-2 text-xs leading-5 text-[#e8c98a]"
          >
            دقت «{lockedNotice.label}» (عمق {lockedNotice.depth}) با اشتراک{' '}
            {DEPTH_PLAN_LABELS[lockedNotice.depth]} فعال می‌شود. برای ارتقا به{' '}
            <Link href="/pricing" className="font-semibold underline hover:text-[#ffd98a]">
              صفحهٔ قیمت‌ها
            </Link>{' '}
            برو.
          </p>
        ) : null}
      </div>

      {puzzleLevelSlot}

      <hr className="my-3 border-[#3f3b38]" />

      <BoardSkinPicker
        selectedSkinId={selectedSkinId}
        onSelect={onSelectSkin}
        open={openSection === 'board'}
        onToggle={() => toggleSection('board')}
      />

      {/* Under the board colours and not beside them: the two are one decision about how
          the board looks, and the second one only means something once the first is
          chosen, since the previews are drawn on the board's own squares. */}
      <PieceSkinPicker
        selectedSkinId={selectedPieceSkinId}
        onSelect={onSelectPieceSkin}
        light={boardLight}
        dark={boardDark}
        open={openSection === 'piece'}
        onToggle={() => toggleSection('piece')}
      />
    </div>
  )
}