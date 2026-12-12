"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ChangeEvent,
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import {
  BEAT_MS,
  BEATS_PER_BAR,
  PPQ,
  RHYTHM_NOTES,
  noteName,
  playNotes,
  previewNote,
  setSampleSource,
  stopRhythm,
  type PianoRollNote,
} from "@/lib/sound/start-rhythm";
import { parseMidi } from "@/lib/sound/midi-import";

const ROW_HEIGHT = 22;
const TICK_WIDTH = 18;
const KEYBOARD_WIDTH = 60;
const RULER_HEIGHT = 26;
const BLACK_KEY_CLASSES = new Set([1, 3, 6, 8, 10]);
const DEFAULT_NOTES_LABEL = "گالوپ پیش‌فرض";
const DEFAULT_SOURCE_LABEL = "move-close.mp3";

/** The standard 88-key piano: A0 to C8. Every row is always available. */
const LOW_MIDI = 21;
const HIGH_MIDI = 108;
const ROWS = Array.from(
  { length: HIGH_MIDI - LOW_MIDI + 1 },
  (_, index) => HIGH_MIDI - index,
);

const isBlackKey = (midi: number) => BLACK_KEY_CLASSES.has(midi % 12);

function noteStyle(velocity: number, active: boolean): CSSProperties {
  const lightness = 42 + velocity * 26;
  return {
    background: `linear-gradient(180deg, hsl(92 44% ${lightness + 12}%) 0%, hsl(92 44% ${lightness}%) 46%, hsl(92 44% ${lightness - 10}%) 100%)`,
    borderColor: `hsl(92 46% ${lightness - 24}%)`,
    boxShadow: active
      ? `0 0 12px hsl(92 70% 62% / 0.95), inset 0 1px 0 hsl(92 50% ${lightness + 22}%)`
      : `inset 0 1px 0 hsl(92 50% ${lightness + 18}%)`,
    filter: active ? "brightness(1.25)" : undefined,
  };
}

function ToolButton({
  active,
  label,
  onClick,
  children,
}: {
  active?: boolean;
  label: string;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={`flex h-6 w-6 items-center justify-center rounded-[3px] border transition ${
        active
          ? "border-[#8a8a8a] bg-[#5a5a5a] text-[#f0f0f0] shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]"
          : "border-transparent text-[#b9b9b9] hover:border-[#666] hover:bg-[#4a4a4a] hover:text-white"
      }`}
    >
      {children}
    </button>
  );
}

function PencilIcon() {
  return (
    <svg viewBox="0 0 12 12" className="h-3 w-3" fill="currentColor">
      <path d="M1 11l1-3 6-6 2 2-6 6-3 1zM9 1l2 2 1-1-2-2-1 1z" />
    </svg>
  );
}

function BrushIcon() {
  return (
    <svg viewBox="0 0 12 12" className="h-3 w-3" fill="currentColor">
      <path d="M7 1l4 2-3 5-2-1 1-6zM5 7c1 0 2 1 2 2s-1 2-3 2H1c1-1 1-2 1-3s1-1 3-1z" />
    </svg>
  );
}

function EraserIcon() {
  return (
    <svg viewBox="0 0 12 12" className="h-3 w-3" fill="currentColor">
      <path d="M2 8l5-6 3 3-5 5H3L2 8zM7 11h4v1H7z" />
    </svg>
  );
}

function MuteIcon() {
  return (
    <svg viewBox="0 0 12 12" className="h-3 w-3" fill="currentColor">
      <path d="M1 4h2l3-2.5v9L3 8H1V4z" />
      <path d="M8 4l3 4M11 4L8 8" stroke="currentColor" strokeWidth="1.1" fill="none" />
    </svg>
  );
}

function SelectIcon() {
  return (
    <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeDasharray="2 1.6">
      <rect x="1.5" y="1.5" width="9" height="9" strokeWidth="1" />
    </svg>
  );
}

function ZoomIcon() {
  return (
    <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor">
      <circle cx="5" cy="5" r="3.4" strokeWidth="1.1" />
      <path d="M7.6 7.6L11 11" strokeWidth="1.4" />
    </svg>
  );
}

function PlayGlyph({ playing }: { playing: boolean }) {
  return playing ? (
    <svg viewBox="0 0 12 12" className="h-3 w-3" fill="currentColor">
      <rect x="2" y="2" width="8" height="8" />
    </svg>
  ) : (
    <svg viewBox="0 0 12 12" className="h-3 w-3" fill="currentColor">
      <path d="M2.5 1.5L10.5 6l-8 4.5v-9z" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor">
      <rect x="3.5" y="3.5" width="7" height="7" rx="1" strokeWidth="1.1" />
      <path d="M8.5 3V2a1 1 0 0 0-1-1H2a1 1 0 0 0-1 1v5.5a1 1 0 0 0 1 1h1" strokeWidth="1.1" />
    </svg>
  );
}

function NoteBlock({
  note,
  active,
  top,
  erasing,
  onPreview,
  onPointerDown,
  onContextMenu,
}: {
  note: PianoRollNote;
  active: boolean;
  top: number;
  erasing: boolean;
  onPreview: (note: PianoRollNote) => void;
  onPointerDown: (note: PianoRollNote, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onContextMenu: (note: PianoRollNote, event: ReactMouseEvent<HTMLButtonElement>) => void;
}) {
  const width = Math.max(6, note.length * TICK_WIDTH - 2);
  const style: CSSProperties = {
    left: note.tick * TICK_WIDTH + 1,
    top: top + 1.5,
    width,
    height: ROW_HEIGHT - 3,
    ...noteStyle(note.velocity, active),
  };
  return (
    <button
      type="button"
      data-note="true"
      data-note-id={note.id}
      data-testid={`roll-note-${note.id}`}
      onClick={() => onPreview(note)}
      onPointerDown={(event) => onPointerDown(note, event)}
      onContextMenu={(event) => onContextMenu(note, event)}
      title={`${noteName(note.midi)} · ${Math.round(note.velocity * 127)}`}
      style={style}
      className={`absolute z-[5] touch-none rounded-[3px] border text-left text-[9px] font-bold leading-[18px] text-[#22320e] transition-[filter] hover:brightness-110 ${
        erasing ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"
      }`}
    >
      {width >= 44 ? <span className="ps-1.5">{noteName(note.midi)}</span> : null}
    </button>
  );
}

export default function StartRhythmTestPage() {
  const [notes, setNotes] = useState<PianoRollNote[]>(RHYTHM_NOTES);
  const [beatMs, setBeatMs] = useState(BEAT_MS);
  const [notesLabel, setNotesLabel] = useState(DEFAULT_NOTES_LABEL);
  const [sourceLabel, setSourceLabel] = useState(DEFAULT_SOURCE_LABEL);
  const [message, setMessage] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [tool, setTool] = useState<"draw" | "erase">("draw");
  const [copied, setCopied] = useState(false);

  const startedAt = useRef(0);
  const rollRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const midiInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const sampleUrl = useRef<string | null>(null);
  const nextId = useRef(0);
  const gridDown = useRef<{
    id: string;
    startTick: number;
    startX: number;
    startY: number;
    midi: number;
    length: number;
    moved: boolean;
  } | null>(null);
  const dragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origTick: number;
    origMidi: number;
    moved: boolean;
  } | null>(null);
  const suppressClick = useRef(false);
  const erasing = useRef(false);

  const barTicks = PPQ * BEATS_PER_BAR;
  const totalTicks = useMemo(() => {
    const end = notes.reduce((max, note) => Math.max(max, note.tick + note.length), 0);
    return Math.max(barTicks, Math.ceil(end / barTicks) * barTicks);
  }, [notes, barTicks]);

  const rows = ROWS;
  const usedMidis = useMemo(() => new Set(notes.map((note) => note.midi)), [notes]);

  const gridWidth = totalTicks * TICK_WIDTH;
  const gridHeight = rows.length * ROW_HEIGHT;
  const totalMs = (totalTicks / PPQ) * beatMs;
  const bpm = Math.round(60000 / beatMs);

  const stop = useCallback(() => {
    stopRhythm();
    setPlaying(false);
    setElapsed(0);
  }, []);

  const handlePlay = useCallback(() => {
    if (playing) {
      stop();
      return;
    }
    playNotes(notes, beatMs);
    startedAt.current = performance.now();
    setElapsed(0);
    setPlaying(true);
  }, [playing, notes, beatMs, stop]);

  const copiedTimer = useRef(0);

  /** The roll as plain JSON, so an agent can check the exact output. */
  const handleCopy = useCallback(async () => {
    const payload = {
      bpm: Math.round(60000 / beatMs),
      beatMs,
      ppq: PPQ,
      beatsPerBar: BEATS_PER_BAR,
      source: sourceLabel,
      notes: notes.map((note) => ({
        id: note.id,
        note: noteName(note.midi),
        midi: note.midi,
        tick: Math.round(note.tick * 1000) / 1000,
        length: Math.round(note.length * 1000) / 1000,
        velocity: note.velocity,
        startMs: Math.round((note.tick / PPQ) * beatMs),
      })),
    };
    const text = JSON.stringify(payload, null, 2);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setCopied(true);
    window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1600);
  }, [notes, beatMs, sourceLabel]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.repeat) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      handlePlay();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handlePlay]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const step = () => {
      const now = performance.now() - startedAt.current;
      if (now >= totalMs) {
        setElapsed(totalMs);
        setPlaying(false);
        stopRhythm();
        return;
      }
      setElapsed(now);
      const x = (now / totalMs) * gridWidth;
      const scroller = rollRef.current;
      if (scroller) {
        const left = scroller.scrollLeft;
        if (x > left + scroller.clientWidth - 80) {
          scroller.scrollLeft = x - 80;
        } else if (x < left) {
          scroller.scrollLeft = Math.max(0, x - 80);
        }
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing, totalMs, gridWidth]);

  useEffect(
    () => () => {
      stopRhythm();
      window.clearTimeout(copiedTimer.current);
      if (sampleUrl.current) URL.revokeObjectURL(sampleUrl.current);
    },
    [],
  );

  // The whole keyboard is always on the roll, so the first view is placed
  // where the notes are instead of at the top (C8).
  const centerOnNotes = useCallback((list: PianoRollNote[]) => {
    requestAnimationFrame(() => {
      const el = rollRef.current;
      if (!el || list.length === 0) return;
      const midis = list.map((note) => note.midi);
      const center = (Math.min(...midis) + Math.max(...midis)) / 2;
      el.scrollTop = Math.max(
        0,
        (HIGH_MIDI - center) * ROW_HEIGHT - el.clientHeight / 2,
      );
    });
  }, []);

  useEffect(() => {
    centerOnNotes(RHYTHM_NOTES);
    // Only the first view is placed; later edits must not move the roll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleMidiFile = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      const parsed = parseMidi(new Uint8Array(await file.arrayBuffer()));
      if (!parsed) {
        setMessage("این فایل MIDI خوانده نشد.");
        return;
      }
      stop();
      setNotes(parsed.notes);
      setBeatMs(60000 / parsed.bpm);
      setNotesLabel(file.name);
      setMessage(null);
      centerOnNotes(parsed.notes);
    },
    [stop, centerOnNotes],
  );

  const handleAudioFile = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    stop();
    if (sampleUrl.current) URL.revokeObjectURL(sampleUrl.current);
    const url = URL.createObjectURL(file);
    sampleUrl.current = url;
    setSampleSource(url);
    setSourceLabel(file.name);
  }, [stop]);

  const handleReset = useCallback(() => {
    stop();
    setNotes(RHYTHM_NOTES);
    setBeatMs(BEAT_MS);
    setNotesLabel(DEFAULT_NOTES_LABEL);
    setSampleSource(null);
    setSourceLabel(DEFAULT_SOURCE_LABEL);
    if (sampleUrl.current) {
      URL.revokeObjectURL(sampleUrl.current);
      sampleUrl.current = null;
    }
    setMessage(null);
    centerOnNotes(RHYTHM_NOTES);
  }, [stop, centerOnNotes]);

  const handleNoteClick = useCallback((note: PianoRollNote) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    previewNote(note);
  }, []);

  const handleNotePointerDown = useCallback(
    (note: PianoRollNote, event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      if (tool === "erase") {
        // Erasing sweeps: the press deletes this note and holding the button
        // while moving keeps deleting whatever is under the cursor.
        erasing.current = true;
        setNotes((list) => list.filter((item) => item.id !== note.id));
        return;
      }
      suppressClick.current = false;
      dragRef.current = {
        id: note.id,
        startX: event.clientX,
        startY: event.clientY,
        origTick: note.tick,
        origMidi: note.midi,
        moved: false,
      };
    },
    [tool],
  );

  const handleNoteContextMenu = useCallback(
    (note: PianoRollNote, event: ReactMouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      setNotes((list) => list.filter((item) => item.id !== note.id));
    },
    [],
  );

  // Pressing the grid draws a note right away; dragging to the right makes it
  // longer and dragging vertically moves it, the way the pencil tool behaves.
  // The erase tool draws nothing: it only starts a delete sweep.
  const handleGridPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      if ((event.target as HTMLElement).closest("[data-note]")) return;
      if (tool === "erase") {
        erasing.current = true;
        return;
      }
      const rect = gridRef.current?.getBoundingClientRect();
      if (!rect) return;
      const tick = Math.max(0, Math.floor((event.clientX - rect.left) / TICK_WIDTH));
      const midi = HIGH_MIDI - Math.floor((event.clientY - rect.top) / ROW_HEIGHT);
      if (midi < LOW_MIDI || midi > HIGH_MIDI) return;
      const note: PianoRollNote = {
        id: `edit-${nextId.current++}`,
        midi,
        tick,
        length: 1,
        velocity: 0.8,
      };
      setNotes((list) => [...list, note]);
      gridDown.current = {
        id: note.id,
        startTick: tick,
        startX: event.clientX,
        startY: event.clientY,
        midi,
        length: 1,
        moved: false,
      };
    },
    [tool],
  );

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      if (erasing.current) {
        const under = document
          .elementFromPoint(event.clientX, event.clientY)
          ?.closest<HTMLElement>("[data-note-id]");
        const id = under?.dataset.noteId;
        if (id) {
          setNotes((list) => list.filter((item) => item.id !== id));
        }
        return;
      }

      const draw = gridDown.current;
      if (draw) {
        const dx = event.clientX - draw.startX;
        if (!draw.moved && Math.abs(dx) > 4) draw.moved = true;
        const rect = gridRef.current?.getBoundingClientRect();
        if (!rect) return;
        const endTick = Math.max(
          draw.startTick + 1,
          Math.floor((event.clientX - rect.left) / TICK_WIDTH) + 1,
        );
        const midi = Math.min(
          HIGH_MIDI,
          Math.max(LOW_MIDI, HIGH_MIDI - Math.floor((event.clientY - rect.top) / ROW_HEIGHT)),
        );
        draw.length = endTick - draw.startTick;
        draw.midi = midi;
        setNotes((list) =>
          list.map((item) =>
            item.id === draw.id
              ? { ...item, tick: draw.startTick, length: draw.length, midi }
              : item,
          ),
        );
        return;
      }

      const drag = dragRef.current;
      if (!drag) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) > 4) drag.moved = true;
      if (!drag.moved) return;
      const tickDelta = Math.round(dx / TICK_WIDTH);
      const rowDelta = Math.round(dy / ROW_HEIGHT);
      const tick = Math.max(0, drag.origTick + tickDelta);
      const midi = Math.min(HIGH_MIDI, Math.max(LOW_MIDI, drag.origMidi - rowDelta));
      setNotes((list) =>
        list.map((item) => (item.id === drag.id ? { ...item, tick, midi } : item)),
      );
    };
    const onUp = () => {
      erasing.current = false;
      const draw = gridDown.current;
      if (draw) {
        gridDown.current = null;
        // A plain click keeps the one-tick note; a drag has already sized it.
        // The note is heard once, when it is finished, not on every move.
        const note = { id: draw.id, midi: draw.midi, tick: draw.startTick, length: draw.length, velocity: 0.8 };
        setNotes((list) =>
          list.map((item) => (item.id === draw.id ? { ...item, ...note } : item)),
        );
        previewNote(note);
        return;
      }
      const drag = dragRef.current;
      if (!drag) return;
      suppressClick.current = drag.moved;
      dragRef.current = null;
    };
    // A gesture the browser took over (a scroll, a cancelled touch) is not a
    // note the player drew, so the draft goes away.
    const onCancel = () => {
      erasing.current = false;
      const draw = gridDown.current;
      if (draw) {
        gridDown.current = null;
        setNotes((list) => list.filter((item) => item.id !== draw.id));
      }
      dragRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, []);

  const rowBackgrounds = useMemo(
    () =>
      rows.map((midi) => (
        <div
          key={midi}
          className={`absolute inset-x-0 border-b ${
            isBlackKey(midi)
              ? "border-[#101315] bg-[#171a1d]"
              : "border-[#141719] bg-[#1e2226]"
          }`}
          style={{ top: (HIGH_MIDI - midi) * ROW_HEIGHT, height: ROW_HEIGHT }}
        />
      )),
    [rows],
  );

  const lineStep = totalTicks > 320 ? PPQ : 1;

  const gridLines = useMemo(
    () =>
      Array.from({ length: Math.floor(totalTicks / lineStep) + 1 }, (_, index) => {
        const tick = index * lineStep;
        const isBar = tick % barTicks === 0;
        const isBeat = tick % PPQ === 0;
        return (
          <div
            key={tick}
            className="absolute inset-y-0 w-px"
            style={{
              left: tick * TICK_WIDTH,
              background: isBar ? "#4b5258" : isBeat ? "#333a40" : "#23272b",
            }}
          />
        );
      }),
    [totalTicks, lineStep, barTicks],
  );

  const ruler = useMemo(
    () =>
      Array.from({ length: Math.floor(totalTicks / PPQ) + 1 }, (_, index) => {
        const tick = index * PPQ;
        const isBar = tick % barTicks === 0;
        return (
          <div
            key={tick}
            className="absolute bottom-0 w-px"
            style={{
              left: tick * TICK_WIDTH,
              height: isBar ? "100%" : "7px",
              background: isBar ? "#6b7480" : "#4a5158",
            }}
          >
            {isBar ? (
              <span className="absolute left-1.5 top-1 text-[10px] font-semibold text-[#aeb6bf]">
                {tick / barTicks + 1}
              </span>
            ) : null}
          </div>
        );
      }),
    [totalTicks, barTicks],
  );

  const keyboard = useMemo(
    () =>
      rows.map((midi) => {
        const black = isBlackKey(midi);
        const used = usedMidis.has(midi);
        const label = used || midi % 12 === 0 ? noteName(midi) : null;
        return (
          <div
            key={midi}
            className="relative border-b border-black/60"
            style={{ height: ROW_HEIGHT }}
          >
            {black ? (
              <div className="relative h-full w-[62%] border-r border-black bg-gradient-to-b from-[#2e2e2e] to-[#141414] shadow-[inset_0_-2px_0_rgba(255,255,255,0.06)]">
                {label ? (
                  <span
                    className={`absolute inset-y-0 left-1 flex items-center text-[8px] ${
                      used ? "text-[#9ec4e8]" : "text-[#777]"
                    }`}
                  >
                    {label}
                  </span>
                ) : null}
              </div>
            ) : (
              <div className="flex h-full w-full items-center bg-gradient-to-b from-[#f4f4f4] to-[#cfcfcf] shadow-[inset_0_-1px_0_#9a9a9a]">
                {label ? (
                  <span
                    className={`ps-1 text-[8px] font-medium ${
                      used ? "text-[#3f6a92]" : "text-[#8a8a8a]"
                    }`}
                  >
                    {label}
                  </span>
                ) : null}
              </div>
            )}
            {used ? <span className="absolute inset-y-0 right-0 w-[3px] bg-[#749bbf]" /> : null}
          </div>
        );
      }),
    [rows, usedMidis],
  );

  const playheadX = (elapsed / totalMs) * gridWidth;
  const boxClass =
    "flex items-center gap-1 rounded-[3px] border border-[#1d1d1d] bg-[#232323] px-2 py-0.5 text-[10px] text-[#bdbdbd]";
  const fileButtonClass =
    "rounded-[3px] border border-[#1d1d1d] bg-[#2d2d2d] px-2 py-0.5 text-[10px] text-[#d0d0d0] transition hover:bg-[#3d3d3d] hover:text-white";

  return (
    <div
      dir="ltr"
      className="flex h-screen flex-col bg-[#1b1b1b] font-sans text-[#d6d6d6] selection:bg-[#749bbf]/40"
    >
      <div className="flex items-center gap-4 border-b border-black bg-[#262626] px-3 py-[3px] text-[10px] uppercase tracking-wider text-[#9a9a9a]">
        <span className="font-semibold text-[#c9c9c9]">ChilliChess</span>
        {["File", "Edit", "Pattern", "Tools", "View", "Options", "Help"].map((item) => (
          <span key={item} className="cursor-default hover:text-white">
            {item}
          </span>
        ))}
        <span dir="rtl" className="ms-auto normal-case tracking-normal text-[#8f8f8f]">
          پیانو رول · تست ریتم شروع
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-black bg-[#333] px-2 py-1.5">
        <span className="flex items-center gap-1.5 rounded-[3px] border border-[#1d1d1d] bg-[#232323] px-2 py-0.5 text-[10px] text-[#cfcfcf] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#7ec850] shadow-[0_0_4px_#7ec850]" />
          Pattern 1
          <span className="text-[8px] text-[#888]">▼</span>
        </span>

        <div className="flex items-center gap-0.5 rounded-[3px] border border-[#1d1d1d] bg-[#2a2a2a] p-0.5">
          <ToolButton active={tool === "draw"} label="Draw" onClick={() => setTool("draw")}>
            <PencilIcon />
          </ToolButton>
          <ToolButton label="Paint">
            <BrushIcon />
          </ToolButton>
          <ToolButton active={tool === "erase"} label="Erase" onClick={() => setTool("erase")}>
            <EraserIcon />
          </ToolButton>
          <ToolButton label="Mute">
            <MuteIcon />
          </ToolButton>
          <ToolButton label="Select">
            <SelectIcon />
          </ToolButton>
          <ToolButton label="Zoom">
            <ZoomIcon />
          </ToolButton>
        </div>

        <span className={boxClass}>
          Snap <span className="text-[#e8e8e8]">1/16</span>
        </span>

        <span className={boxClass}>
          <span className="text-[#e8e8e8]">{bpm}</span>
          BPM
        </span>

        <span className={boxClass}>
          <span className="text-[#e8e8e8]">{Math.ceil(totalTicks / barTicks)}</span>
          bars · 4/4
        </span>

        <input
          ref={midiInputRef}
          type="file"
          accept=".mid,.midi"
          className="hidden"
          onChange={handleMidiFile}
        />
        <input
          ref={audioInputRef}
          type="file"
          accept="audio/*"
          className="hidden"
          onChange={handleAudioFile}
        />
        <button type="button" className={fileButtonClass} onClick={() => midiInputRef.current?.click()}>
          نت (MIDI)
        </button>
        <button type="button" className={fileButtonClass} onClick={() => audioInputRef.current?.click()}>
          صدا
        </button>
        <button type="button" className={fileButtonClass} onClick={handleReset}>
          پیش‌فرض
        </button>

        <button
          type="button"
          onClick={handlePlay}
          data-testid="roll-play"
          aria-label={playing ? "Stop" : "Play"}
          className={`flex h-6 w-8 items-center justify-center rounded-[3px] border text-white transition ${
            playing
              ? "border-[#4a7c2e] bg-[#4a7c2e]"
              : "border-[#2c5e14] bg-[#3f7a1e] hover:bg-[#4a8c24]"
          }`}
        >
          <PlayGlyph playing={playing} />
        </button>

        <button
          type="button"
          onClick={() => void handleCopy()}
          data-testid="roll-copy"
          aria-label="Copy notes as JSON"
          title="کپی نت‌ها به صورت JSON"
          className={`flex h-6 items-center gap-1 rounded-[3px] border px-2 text-[10px] transition ${
            copied
              ? "border-[#4a7c2e] bg-[#4a7c2e] text-white"
              : "border-[#1d1d1d] bg-[#2d2d2d] text-[#d0d0d0] hover:bg-[#3d3d3d] hover:text-white"
          }`}
        >
          <CopyIcon />
          {copied ? "کپی شد" : "کپی"}
        </button>

        <span dir="rtl" className="text-[11px] text-[#9a9a9a]">
          Space: پخش/توقف · کلیک/درگ روی گرید: نت کوتاه/بلند · درگ روی نت: جابجایی · راست‌کلیک: حذف
        </span>
      </div>

      {message ? (
        <div className="border-b border-[#5a2b2b] bg-[#3a1f1f] px-3 py-1 text-[11px] text-[#e8b4b4]" dir="rtl">
          {message}
        </div>
      ) : null}

      <div ref={rollRef} className="flex min-h-0 flex-1 overflow-auto">
        <div className="flex" style={{ width: KEYBOARD_WIDTH + gridWidth }}>
          <div
            className="sticky left-0 z-30 shrink-0 border-r border-black bg-[#2b2b2b]"
            style={{ width: KEYBOARD_WIDTH }}
          >
            <div
              className="sticky top-0 border-b border-black bg-[#262626]"
              style={{ height: RULER_HEIGHT }}
            />
            {keyboard}
          </div>

          <div dir="ltr" className="relative" style={{ width: gridWidth }}>
            <div
              className="sticky top-0 z-20 border-b border-black bg-[#262626]"
              style={{ height: RULER_HEIGHT }}
            >
              {ruler}
            </div>

            <div
              ref={gridRef}
              className="relative cursor-crosshair select-none"
              style={{ height: gridHeight }}
              onPointerDown={handleGridPointerDown}
            >
              {rowBackgrounds}
              {gridLines}
              {notes.map((note) => {
                const noteStart = (note.tick / PPQ) * beatMs;
                const active =
                  playing &&
                  elapsed >= noteStart &&
                  elapsed < noteStart + (note.length / PPQ) * beatMs;
                return (
                  <NoteBlock
                    key={note.id}
                    note={note}
                    active={active}
                    top={(HIGH_MIDI - note.midi) * ROW_HEIGHT}
                    onPreview={handleNoteClick}
                    onPointerDown={handleNotePointerDown}
                    erasing={tool === "erase"}
                    onContextMenu={handleNoteContextMenu}
                  />
                );
              })}
            </div>

            <div
              className="pointer-events-none absolute inset-y-0 z-10"
              style={{ left: playheadX }}
              data-testid="roll-playhead"
            >
              <div className="h-full w-px bg-white/90 shadow-[0_0_8px_rgba(255,255,255,0.75)]" />
              <div className="absolute -left-[4px] top-0 h-0 w-0 border-x-[4.5px] border-t-[7px] border-x-transparent border-t-white" />
            </div>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-4 border-t border-black bg-[#333] px-3 py-1 text-[10px] text-[#9a9a9a]">
        <span>
          Grid <span className="text-[#d8d8d8]">1/16</span>
        </span>
        <span className="mx-auto" dir="rtl">
          {playing ? "در حال پخش…" : "Space یا دکمهٔ سبز: پخش · آپلود نت MIDI یا نمونهٔ صدا"}
        </span>
        <span dir="ltr">
          <span className="text-[#d8d8d8]">{notes.length}</span> notes ·{" "}
          <span className="text-[#d8d8d8]">{notesLabel}</span> ·{" "}
          <span className="text-[#d8d8d8]">{sourceLabel}</span>
        </span>
      </div>
    </div>
  );
}
