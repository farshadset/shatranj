"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { PageRail } from "@/components/home/page-rail";
import { GameSettingsPanel } from "@/components/chess/game-settings-panel";
import { ProfileAvatar } from "@/components/profile/profile-avatar";
import { useBoardRotationPreference } from "@/lib/chess/board-rotation-preference";
import { usePremovePreference } from "@/lib/chess/premove-preference";
import { useVoicePreference } from "@/lib/chess/voice-preference";
import { useAnnouncePreference } from "@/lib/chess/announce-preference";
import { useSpeechLanguages } from "@/lib/chess/speech-language";
import { useBoardSkin } from "@/lib/chess/board-skin-preference";
import { usePieceSkin } from "@/lib/chess/piece-skin-preference";
import { useReviewDepth } from "@/hooks/use-review-depth";
import { isSpeechRecognitionSupported } from "@/lib/chess/speech-recognition";
import { isSpeechSynthesisSupported } from "@/lib/chess/speech-synthesis";
import { BOARD_SKINS, DEFAULT_BOARD_SKIN_ID } from "@/lib/chess/board-skins";
import {
  ALL_DIFFICULTIES_LABEL,
  PUZZLE_DIFFICULTIES,
  type PuzzleDifficultyId,
} from "@/lib/chess/puzzle-selection";
import { usePuzzleStartLevel } from "@/lib/chess/puzzle-level-preference";
import { clearAllStoredSessions } from "@/lib/chess/session-storage";
import { PROFILE_USERNAME_STORAGE_KEY } from "@/lib/profile/constants";
import { fetchRatingKey } from "@/lib/profile/rating-key";

const LEVEL_CHOICES: { id: PuzzleDifficultyId; label: string }[] = [
  { id: "all", label: ALL_DIFFICULTIES_LABEL },
  ...PUZZLE_DIFFICULTIES.map((difficulty) => ({
    id: difficulty.id,
    label: difficulty.label,
  })),
];

/**
 * Every preference in one place.
 *
 * The game panel is the room's own component, not a copy: a second set of controls
 * for the same localStorage keys is a second thing that can drift from what the board
 * actually reads. The puzzle level is the one preference that used to live only in the
 * puzzle tab's start question; its key and the identity it is written under moved to
 * `puzzle-level-preference.ts` so this page and that question cannot disagree.
 *
 * Profile settings are not reimplemented here. Renaming, the avatar and the password
 * are one form with one submit path in the profile view, and a second copy on this
 * page would be a second place a password is typed. The section opens that form.
 */
export function SettingsView() {
  const router = useRouter();

  const { enabled: boardRotationEnabled, setEnabled: setBoardRotationEnabled } =
    useBoardRotationPreference();
  const { enabled: premoveEnabled, setEnabled: setPremoveEnabled } =
    usePremovePreference();
  const { enabled: voiceEnabled, setEnabled: setVoiceEnabled } =
    useVoicePreference();
  const { enabled: announceEnabled, setEnabled: setAnnounceEnabled } =
    useAnnouncePreference();
  const {
    input: voiceLanguage,
    setInput: setVoiceLanguage,
    output: announceLanguage,
    setOutput: setAnnounceLanguage,
  } = useSpeechLanguages();
  const { skinId: boardSkinId, setSkinId: setBoardSkinId } = useBoardSkin();
  const { skinId: pieceSkinId, setSkinId: setPieceSkinId } = usePieceSkin();
  const { depth: reviewDepth, setDepth: setReviewDepth } = useReviewDepth();
  const voiceSupported = useMemo(() => isSpeechRecognitionSupported(), []);
  const announceSupported = useMemo(() => isSpeechSynthesisSupported(), []);
  const activeBoardSkin =
    BOARD_SKINS.find((skin) => skin.id === boardSkinId) ??
    BOARD_SKINS.find((skin) => skin.id === DEFAULT_BOARD_SKIN_ID) ??
    BOARD_SKINS[0]!;

  const [username, setUsername] = useState<string | null>(null);
  const [ratingKey, setRatingKey] = useState<string | null>(null);
  const [identityLoaded, setIdentityLoaded] = useState(false);
  const [ratingKeyLoaded, setRatingKeyLoaded] = useState(false);
  const { level, hasChosen, setLevel } = usePuzzleStartLevel(ratingKey);

  useEffect(() => {
    const stored =
      localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY)?.trim() ?? "";
    setUsername(stored || null);
    setIdentityLoaded(true);
    if (!stored) {
      setRatingKeyLoaded(true);
      return;
    }
    let cancelled = false;
    void fetchRatingKey(stored).then((key) => {
      if (cancelled) return;
      setRatingKey(key);
      setRatingKeyLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const puzzleLevelReady = identityLoaded && ratingKeyLoaded;

  const signOut = () => {
    localStorage.removeItem(PROFILE_USERNAME_STORAGE_KEY);
    clearAllStoredSessions();
    void fetch("/api/auth/session", { method: "DELETE" }).catch(() => {});
    router.push("/");
  };

  return (
    <main
      className="flex min-h-screen flex-col bg-[#161616] text-[#f0f0f0] lg:flex-row"
      data-testid="settings-page"
    >
      <PageRail activeDestinationId="settings" />

      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <header className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-100">تنظیمات</h1>
            <p className="mt-1 text-xs text-slate-400">
              بازی، پازل و حساب کاربری — هر تغییر همان‌جا ذخیره می‌شود.
            </p>
          </div>
          <Link
            href="/"
            data-testid="settings-back-btn"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300"
          >
            بازگشت
          </Link>
        </header>

        <section
          className="mt-6 overflow-hidden rounded-2xl border border-[#3A3A3A] bg-[#1B1B1B]"
          data-testid="settings-game-section"
        >
          <GameSettingsPanel
            boardRotationEnabled={boardRotationEnabled}
            onBoardRotationChange={setBoardRotationEnabled}
            premoveEnabled={premoveEnabled}
            onPremoveChange={setPremoveEnabled}
            voiceEnabled={voiceEnabled}
            onVoiceChange={setVoiceEnabled}
            voiceSupported={voiceSupported}
            voiceLanguage={voiceLanguage}
            onVoiceLanguageChange={setVoiceLanguage}
            announceLanguage={announceLanguage}
            onAnnounceLanguageChange={setAnnounceLanguage}
            announceEnabled={announceEnabled}
            onAnnounceChange={setAnnounceEnabled}
            announceSupported={announceSupported}
            selectedSkinId={boardSkinId}
            onSelectSkin={setBoardSkinId}
            selectedPieceSkinId={pieceSkinId}
            onSelectPieceSkin={setPieceSkinId}
            boardLight={activeBoardSkin.light}
            boardDark={activeBoardSkin.dark}
            reviewDepth={reviewDepth}
            onReviewDepthChange={setReviewDepth}
          />
        </section>

        <section
          className="mt-4 rounded-2xl border border-[#3A3A3A] bg-[#1B1B1B] p-4"
          data-testid="settings-puzzle-section"
        >
          <h2 className="text-base font-semibold text-white">تنظیمات پازل</h2>
          <p className="mt-1 text-xs leading-5 text-slate-400">
            سطحی که پازل بعدی از آن شروع می‌شود.
          </p>
          {puzzleLevelReady ? (
            <>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {LEVEL_CHOICES.map((choice) => {
                  const selected = level === choice.id;
                  return (
                    <button
                      key={choice.id}
                      type="button"
                      onClick={() => setLevel(choice.id)}
                      aria-pressed={selected}
                      data-testid={`settings-puzzle-level-${choice.id}`}
                      className={[
                        "rounded-xl border px-3 py-2 text-sm font-semibold transition",
                        selected
                          ? "border-cyan-300/50 bg-cyan-300/15 text-cyan-100"
                          : "border-[#3A3A3A] bg-[#232323] text-slate-300 hover:border-slate-500 hover:text-slate-100",
                      ].join(" ")}
                    >
                      {choice.label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-3 text-xs text-slate-500">
                {hasChosen
                  ? "این انتخاب در مراجعهٔ بعدی به تب پازل اعمال می‌شود."
                  : "هنوز سطحی انتخاب نکرده‌اید؛ پازل از سطح پیشنهادی خودش شروع می‌کند."}
              </p>
            </>
          ) : (
            <p
              className="mt-3 text-xs text-slate-500"
              data-testid="settings-puzzle-loading"
            >
              در حال خواندن سطح ذخیره‌شده…
            </p>
          )}
        </section>

        <section
          className="mt-4 rounded-2xl border border-[#3A3A3A] bg-[#1B1B1B] p-4"
          data-testid="settings-profile-section"
        >
          <h2 className="text-base font-semibold text-white">تنظیمات پروفایل</h2>
          {username ? (
            <>
              <div className="mt-3 flex items-center gap-3">
                <ProfileAvatar name={username} size={56} />
                <div className="min-w-0">
                  <p
                    className="truncate text-sm font-bold text-slate-100"
                    data-testid="settings-username"
                  >
                    {username}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-slate-400">
                    نام کاربری، تصویر پروفایل، رمز عبور و وضعیت آنلاین در پنل
                    مدیریت حساب تغییر می‌کنند.
                  </p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link
                  href="/?tab=profile&panel=account"
                  data-testid="settings-manage-account"
                  className="rounded-full bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300"
                >
                  مدیریت حساب
                </Link>
                <Link
                  href="/?tab=profile"
                  data-testid="settings-profile-link"
                  className="rounded-full border border-slate-600 px-4 py-2 text-xs font-bold text-slate-200 transition hover:border-slate-400 hover:text-white"
                >
                  دیدن پروفایل
                </Link>
                <button
                  type="button"
                  onClick={signOut}
                  data-testid="settings-logout-btn"
                  className="rounded-full border border-[#8f3b3b] px-4 py-2 text-xs font-bold text-[#e8b4b4] transition hover:bg-[#8f3b3b]/20"
                >
                  خروج از حساب
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="mt-3 text-sm text-slate-300">
                هنوز وارد حساب کاربری نشده‌اید. تنظیمات بازی و پازل در همین مرورگر
                ذخیره می‌شوند؛ برای ذخیرهٔ پیشرفت و امتیاز وارد شوید.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link
                  href="/?tab=profile&auth=login"
                  data-testid="settings-login-btn"
                  className="rounded-full bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300"
                >
                  ورود
                </Link>
                <Link
                  href="/?tab=profile&auth=register"
                  data-testid="settings-register-btn"
                  className="rounded-full border border-slate-600 px-4 py-2 text-xs font-bold text-slate-200 transition hover:border-slate-400 hover:text-white"
                >
                  ثبت‌نام
                </Link>
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
