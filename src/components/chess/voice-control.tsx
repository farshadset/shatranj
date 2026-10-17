"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import {
  parseVoiceCommand,
  voiceFailureMessage,
  type VoiceMoveIntent,
} from "@/lib/chess/voice-command";
import {
  getSpeechRecognition,
  type SpeechRecognitionLike,
} from "@/lib/chess/speech-recognition";
import { speechTag, type SpeechLanguage } from "@/lib/chess/speech-language";

/**
 * The microphone control.
 *
 * Reports what it heard to `onMove` and shows only what a player needs to know to
 * keep talking: that it is listening, the last phrase it understood, and whether the
 * move it asked for was one the rules allow. Everything else is silent, because a
 * listener that narrates every stray noise in the room is one a player turns off
 * inside a minute.
 */

export type VoiceStatus = "idle" | "starting" | "listening" | "error";

export function VoiceControl({
  onMove,
  language,
  className,
}: {
  onMove: (intent: VoiceMoveIntent) => void;
  language: SpeechLanguage;
  className?: string;
}) {
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [lastHeard, setLastHeard] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  // Kept in a ref so the recognition object never has to be rebuilt to reach the
  // current handler, which would stop and start the microphone on every render.
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;

  const stop = useCallback(() => {
    const recognition = recognitionRef.current;
    // Dropped before the microphone is told to stop, and `abort` rather than
    // `stop`: `onend` fires for a deliberate stop just as it does when the browser
    // ends a session on its own, and the handler below resumes whatever it finds in
    // this ref. Left in place, switching the microphone off started it again a
    // frame later — the button went back to idle and the microphone came straight
    // back on, which is the one thing this control has to be able to promise.
    recognitionRef.current = null;
    recognition?.abort();
    setStatus("idle");
  }, []);

  const start = useCallback(() => {
    setHint(null);
    const Recognition = getSpeechRecognition();
    if (!Recognition) {
      setStatus("error");
      return;
    }
    // A second press while the first is still warming up must not leave two
    // recognitions running against the same microphone, which the browser answers by
    // erroring and by leaving the indicator lit.
    //
    // The ref is emptied first, for the same reason `stop` empties it: aborting
    // fires `onend`, and that handler resumes whatever it finds here. A browser
    // fires it a frame later and the new recognition is in place by then, so this
    // costs nothing to be careful about and is the difference between one
    // microphone and two on a press made quickly.
    const previous = recognitionRef.current;
    recognitionRef.current = null;
    previous?.abort();

    const recognition = new Recognition();
    recognition.lang = speechTag(language, "input");
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => setStatus("listening");
    recognition.onresult = (event) => {
      // Only the newest phrase, and only a final one. An interim result is the
      // recogniser thinking out loud, and acting on it would move a piece twice.
      for (
        let index = event.resultIndex;
        index < event.results.length;
        index += 1
      ) {
        const heard = event.results[index];
        if (!heard.isFinal) continue;
        const phrase = heard[0]?.transcript?.trim() ?? "";
        if (!phrase) continue;
        setLastHeard(phrase);
        const result = parseVoiceCommand(phrase);
        if (result.ok) {
          // A move that worked clears the last complaint, so the sentence about not
          // being understood does not stay on screen over a board that has moved.
          setHint(null);
          onMoveRef.current(result.intent);
          return;
        }
        // Silent for the common case — somebody talking, a cough, a message to the
        // room. Loud only when a piece was heard and the square was not, because
        // that is the one where saying something changes what they do next.
        setHint(voiceFailureMessage(result.reason) || null);
      }
    };
    recognition.onerror = (event) => {
      // `no-speech` and `aborted` are what a browser says when a person simply stops
      // talking or presses stop, and neither is a failure worth showing anyone.
      if (event.error === "no-speech" || event.error === "aborted") return;
      setStatus("error");
    };
    recognition.onend = () => {
      // A session the player ended: nothing in the ref answers to this recognition,
      // so there is nothing to resume and the button stays where they put it.
      if (recognitionRef.current !== recognition) {
        setStatus("idle");
        return;
      }
      // The browser ends the session on its own after a pause. Listening again is
      // what the player asked for when they switched this on, so it is resumed
      // rather than treated as the end of anything.
      setStatus((current) => (current === "error" ? "error" : "starting"));
      try {
        recognition.start();
      } catch {
        setStatus("idle");
      }
    };

    recognitionRef.current = recognition;
    setStatus("starting");
    try {
      recognition.start();
    } catch {
      setStatus("error");
    }
  }, [language]);

  // The microphone must not outlive the page. A listener left running in a closed tab
  // is a microphone left on, which is the one thing this feature must never do.
  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
      recognitionRef.current = null;
    };
  }, []);

  const isActive = status === "listening" || status === "starting";

  const [notePosition, setNotePosition] = useState<{
    top: number;
    right: number;
  } | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const showsNote = isActive || Boolean(lastHeard);

  /* The note is a fixed layer on the page rather than a child of the row: the
     panel that holds the row clips anything that hangs below it, and the dialogs
     the room opens sit above this row's own stacking context, so a note anchored
     here is either cut off or painted over — and a line you cannot read is not a
     status. Measured from the button on every change that can move it. */
  useLayoutEffect(() => {
    if (!showsNote) {
      setNotePosition(null);
      return;
    }
    const place = () => {
      const box = buttonRef.current?.getBoundingClientRect();
      if (!box) return;
      setNotePosition({
        top: Math.round(box.bottom + 4),
        right: Math.round(window.innerWidth - box.right),
      });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [showsNote, status, hint, lastHeard]);

  const note =
    status === "starting"
      ? "در حال آماده‌سازی میکروفون..."
      : status === "error"
        ? "میکروفون در دسترس نیست. از تنظیمات خاموشش کنید."
        : (hint ?? lastHeard ?? "در حال شنیدن...");

  return (
    <div className={["relative", className].filter(Boolean).join(" ")}>
      <button
        ref={buttonRef}
        type="button"
        onClick={isActive ? stop : start}
        data-testid="voice-toggle-btn"
        aria-pressed={isActive}
        aria-label={isActive ? "توقف فرمان صوتی" : "شروع فرمان صوتی"}
        className={[
          "flex items-center gap-2 rounded-[4px] px-2 py-2 transition-colors",
          status === "error"
            ? "bg-rose-500/20 text-rose-200"
            : isActive
              ? "bg-rose-500/15 text-rose-200"
              : "text-[#b9b5ae] hover:bg-[#403d39] hover:text-[#f0f0f0]",
        ].join(" ")}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="h-5 w-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Z" />
          <path d="M19 11a7 7 0 0 1-14 0" />
          <path d="M12 18v3" />
        </svg>
        <span className="sr-only">
          {isActive ? "در حال شنیدن" : "فرمان صوتی خاموش"}
        </span>
      </button>

      {/* The button alone in the row: the note is drawn on the body, below, so this
          control stays exactly as wide as its icon no matter how long a line the
          microphone has to say. */}
      {/* Rendered on the body, above everything: `z-[1000]` clears the room's own
          `z-50` dialogs, and `pointer-events-none` keeps it from swallowing the
          click on the button underneath it. */}
      {showsNote && notePosition
        ? createPortal(
            <p
              className="pointer-events-none fixed z-[1000] w-max max-w-[190px] rounded-[4px] border border-[#3f3b38] bg-[#262421] px-2 py-1 text-[11px] leading-4 text-[#d9d4cd] shadow-[0_10px_30px_-8px_rgba(0,0,0,0.9)]"
              style={{ top: notePosition.top, right: notePosition.right }}
              data-testid="voice-status"
            >
              {note}
            </p>,
            document.body,
          )
        : null}
    </div>
  );
}
