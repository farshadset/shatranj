'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

type LayerBox = {
  id: string
  label: string
  left: number
  top: number
  width: number
  height: number
}

type LayerTransform = {
  tx: number
  ty: number
  sx: number
  sy: number
}

type DragState = {
  id: string
  mode: 'move' | 'resize'
  startX: number
  startY: number
  width: number
  height: number
  base: LayerTransform
}

const LAYER_LABELS: Record<string, string> = {
  banner: 'بنر گوشه',
  emblem: 'نشان باشگاه',
  title: 'نام باشگاه',
  tag: 'تگ باشگاه',
  'tag-ribbon': 'نوار زیر تگ',
  description: 'توضیحات',
  actions: 'دکمه‌های عضویت',
  stats: 'آمار باشگاه',
  'war-card': 'کارت جنگ',
  'members-heading': 'عنوان اعضا',
  'members-card': 'کارت اعضا',
  'management-card': 'کارت مدیریت',
}

const IDENTITY: LayerTransform = { tx: 0, ty: 0, sx: 1, sy: 1 }

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function readBoxes(): LayerBox[] {
  const root = document.querySelector<HTMLElement>('[data-club-layer-root]')
  if (!root) return []
  return Array.from(root.querySelectorAll<HTMLElement>('[data-club-layer]'))
    .filter((element) => element.getClientRects().length > 0)
    .map((element) => {
      const id = element.dataset.clubLayer ?? ''
      const rect = element.getBoundingClientRect()
      return {
        id,
        label: element.dataset.clubLayerLabel ?? LAYER_LABELS[id] ?? id,
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      }
    })
}

function sameBoxes(a: LayerBox[], b: LayerBox[]) {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) {
    const first = a[index]
    const second = b[index]
    if (
      first.id !== second.id ||
      Math.abs(first.left - second.left) > 0.25 ||
      Math.abs(first.top - second.top) > 0.25 ||
      Math.abs(first.width - second.width) > 0.25 ||
      Math.abs(first.height - second.height) > 0.25
    ) {
      return false
    }
  }
  return true
}

export function ClubLayersEditor() {
  const [mounted, setMounted] = useState(false)
  const [active, setActive] = useState(false)
  const [boxes, setBoxes] = useState<LayerBox[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [output, setOutput] = useState<string | null>(null)
  const transforms = useRef(new Map<string, LayerTransform>())
  const bakedTransforms = useRef(new Map<string, string>())
  const drag = useRef<DragState | null>(null)
  const outputRef = useRef<HTMLTextAreaElement | null>(null)

  const getLayerElement = useCallback(
    (id: string) =>
      document.querySelector<HTMLElement>(`[data-club-layer="${id}"]`),
    [],
  )

  const applyTransform = useCallback(
    (id: string) => {
      const element = getLayerElement(id)
      if (!element) return
      const transform = transforms.current.get(id)
      if (!transform) {
        element.style.transform = ''
        element.style.transformOrigin = ''
        element.style.transition = ''
        return
      }
      let baked = bakedTransforms.current.get(id)
      if (baked === undefined) {
        const computed = window.getComputedStyle(element).transform
        baked = computed === 'none' ? '' : computed
        bakedTransforms.current.set(id, baked)
      }
      element.style.transformOrigin = 'top left'
      element.style.transition = 'none'
      element.style.transform = [
        baked,
        `translate(${transform.tx}px, ${transform.ty}px)`,
        `scale(${transform.sx}, ${transform.sy})`,
      ]
        .filter(Boolean)
        .join(' ')
    },
    [getLayerElement],
  )

  const resetLayer = useCallback(
    (id: string) => {
      const element = getLayerElement(id)
      transforms.current.delete(id)
      bakedTransforms.current.delete(id)
      if (!element) return
      element.style.transform = ''
      element.style.transformOrigin = ''
      element.style.transition = ''
    },
    [getLayerElement],
  )

  const resetAll = useCallback(() => {
    const ids = Array.from(transforms.current.keys())
    for (const id of ids) resetLayer(id)
    setCopied(false)
    setOutput(null)
  }, [resetLayer])

  const exitEditor = useCallback(() => {
    resetAll()
    setActive(false)
    setSelected(null)
    const url = new URL(window.location.href)
    url.searchParams.delete('layers')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  }, [resetAll])

  useEffect(() => {
    setMounted(true)
    if (process.env.NODE_ENV === 'production') return
    if (new URLSearchParams(window.location.search).get('layers') === '1') {
      setActive(true)
    }
  }, [])

  useEffect(() => {
    if (process.env.NODE_ENV === 'production') return
    const onShortcut = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === 'l'
      ) {
        event.preventDefault()
        setActive((value) => !value)
      }
    }
    window.addEventListener('keydown', onShortcut)
    return () => window.removeEventListener('keydown', onShortcut)
  }, [])

  useEffect(() => {
    if (!active) return
    let frame = 0
    const tick = () => {
      const next = readBoxes()
      setBoxes((previous) => (sameBoxes(previous, next) ? previous : next))
      frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(frame)
  }, [active])

  useEffect(() => {
    if (!active) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelected(null)
        return
      }
      if (!selected) return
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return
      const step = event.shiftKey ? 10 : 1
      let dx = 0
      let dy = 0
      if (event.key === 'ArrowLeft') dx = -step
      else if (event.key === 'ArrowRight') dx = step
      else if (event.key === 'ArrowUp') dy = -step
      else if (event.key === 'ArrowDown') dy = step
      else return
      event.preventDefault()
      const base = transforms.current.get(selected) ?? IDENTITY
      transforms.current.set(selected, {
        ...base,
        tx: base.tx + dx,
        ty: base.ty + dy,
      })
      applyTransform(selected)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active, selected, applyTransform])

  useEffect(() => {
    if (!active) return
    const onMove = (event: PointerEvent) => {
      const state = drag.current
      if (!state) return
      const element = getLayerElement(state.id)
      if (!element) return
      const dx = event.clientX - state.startX
      const dy = event.clientY - state.startY
      const next = { ...state.base }
      if (state.mode === 'move') {
        next.tx = state.base.tx + dx
        next.ty = state.base.ty + dy
      } else {
        const factorX = clamp(
          (state.width + dx) / Math.max(1, state.width),
          0.05,
          20,
        )
        const factorY = clamp(
          (state.height + dy) / Math.max(1, state.height),
          0.05,
          20,
        )
        const keepRatio = event.shiftKey || element.tagName === 'IMG'
        next.sx = clamp(state.base.sx * factorX, 0.05, 20)
        next.sy = clamp(
          state.base.sy * (keepRatio ? factorX : factorY),
          0.05,
          20,
        )
      }
      transforms.current.set(state.id, next)
      applyTransform(state.id)
    }
    const onUp = () => {
      drag.current = null
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [active, applyTransform, getLayerElement])

  const startDrag = (
    event: React.PointerEvent,
    id: string,
    mode: 'move' | 'resize',
  ) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    setSelected(id)
    const element = getLayerElement(id)
    if (!element) return
    const rect = element.getBoundingClientRect()
    const base = transforms.current.get(id) ?? IDENTITY
    transforms.current.set(id, base)
    drag.current = {
      id,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      width: Math.max(1, rect.width),
      height: Math.max(1, rect.height),
      base,
    }
  }

  const copySettings = async () => {
    const root = document.querySelector<HTMLElement>('[data-club-layer-root]')
    if (!root) return
    const base = root.getBoundingClientRect()
    const current = readBoxes()
    const data = {
      page: window.location.pathname,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      panel: { width: Math.round(base.width), height: Math.round(base.height) },
      layers: current.map((box) => {
        const transform = transforms.current.get(box.id)
        return {
          id: box.id,
          label: box.label,
          x: Math.round(box.left - base.left),
          y: Math.round(box.top - base.top),
          width: Math.round(box.width),
          height: Math.round(box.height),
          transform: transform
            ? {
                x: Math.round(transform.tx),
                y: Math.round(transform.ty),
                sx: Number(transform.sx.toFixed(3)),
                sy: Number(transform.sy.toFixed(3)),
              }
            : null,
        }
      }),
    }
    const text = JSON.stringify(data, null, 2)
    console.info('[club-layers]', data)
    setOutput(text)
    const write = navigator.clipboard?.writeText(text).catch(() => undefined)
    await Promise.race([
      write ?? Promise.resolve(),
      new Promise((resolve) => window.setTimeout(resolve, 600)),
    ])
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2500)
  }

  useEffect(() => {
    if (!output || !outputRef.current) return
    outputRef.current.focus()
    outputRef.current.select()
  }, [output])

  if (!mounted || !active) return null

  const selectedBox = boxes.find((box) => box.id === selected) ?? null

  return createPortal(
    <div dir="rtl" data-club-layers-ui>
      {boxes.map((box) => {
        const isSelected = selected === box.id
        const isHovered = hovered === box.id
        return (
          <div
            key={box.id}
            data-layer-id={box.id}
            className="fixed z-[2147482000] touch-none select-none"
            style={{
              left: box.left,
              top: box.top,
              width: box.width,
              height: box.height,
              cursor: 'move',
            }}
            onPointerDown={(event) => startDrag(event, box.id, 'move')}
            onPointerEnter={() => setHovered(box.id)}
            onPointerLeave={() => setHovered((value) => (value === box.id ? null : value))}
          >
            <div
              className={[
                'pointer-events-none absolute inset-0 rounded-[4px] border',
                isSelected
                  ? 'border-2 border-emerald-400'
                  : 'border border-dashed border-amber-300/60',
              ].join(' ')}
            />
            {isSelected || isHovered ? (
              <span className="pointer-events-none absolute -top-6 left-0 whitespace-nowrap rounded bg-zinc-950/90 px-1.5 py-0.5 text-[10px] font-bold text-amber-100">
                {box.label}
              </span>
            ) : null}
            {isSelected ? (
              <span
                data-layer-handle={box.id}
                className="absolute -bottom-2 -right-2 h-4 w-4 rounded-sm border-2 border-zinc-950 bg-emerald-400"
                style={{ cursor: 'nwse-resize' }}
                onPointerDown={(event) => startDrag(event, box.id, 'resize')}
              />
            ) : null}
          </div>
        )
      })}

      <div className="fixed bottom-4 left-1/2 z-[2147483000] w-[min(94vw,760px)] -translate-x-1/2 rounded-2xl border border-amber-300/40 bg-zinc-950/95 p-3 text-amber-50 shadow-2xl backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-emerald-400/20 px-2 py-0.5 text-[10px] font-black text-emerald-300">
              حالت چیدمان
            </span>
            <span className="text-[10px] text-zinc-400">
              کلیک: انتخاب · درگ: جابه‌جایی · گوشهٔ سبز: اندازه · Shift: حفظ نسبت · جهت‌ها: جابه‌جایی دقیق
            </span>
          </div>
          <button
            type="button"
            onClick={exitEditor}
            className="rounded-lg border border-red-400/40 px-2.5 py-1 text-[11px] font-bold text-red-200 transition hover:bg-red-400/10"
          >
            بستن و پاک کردن
          </button>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <select
            value={selected ?? ''}
            onChange={(event) => setSelected(event.target.value || null)}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-[11px] font-bold text-amber-50 outline-none"
          >
            <option value="">انتخاب لایه…</option>
            {boxes.map((box) => (
              <option key={box.id} value={box.id}>
                {box.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => (selected ? resetLayer(selected) : undefined)}
            disabled={!selected}
            className="rounded-lg border border-zinc-700 px-2.5 py-1.5 text-[11px] font-bold text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-40"
          >
            بازنشانی انتخاب
          </button>
          <button
            type="button"
            onClick={resetAll}
            className="rounded-lg border border-zinc-700 px-2.5 py-1.5 text-[11px] font-bold text-zinc-200 transition hover:bg-zinc-800"
          >
            بازنشانی همه
          </button>
          <button
            type="button"
            onClick={() => void copySettings()}
            className="rounded-lg bg-emerald-400 px-3 py-1.5 text-[11px] font-black text-emerald-950 transition hover:bg-emerald-300"
          >
            کپی تنظیمات
          </button>
          {copied ? (
            <span className="text-[11px] font-bold text-emerald-300">
              تنظیمات آماده شد؛ همان متن را برایم بفرست.
            </span>
          ) : null}
        </div>

        {selectedBox ? (
          <div className="mt-2 flex flex-wrap gap-3 font-mono text-[10px] text-zinc-400" dir="ltr">
            <span>X: {Math.round(selectedBox.left)}</span>
            <span>Y: {Math.round(selectedBox.top)}</span>
            <span>W: {Math.round(selectedBox.width)}</span>
            <span>H: {Math.round(selectedBox.height)}</span>
          </div>
        ) : null}

        {output ? (
          <div className="mt-2">
            <textarea
              ref={outputRef}
              readOnly
              value={output}
              dir="ltr"
              className="h-24 w-full resize-none rounded-lg border border-zinc-700 bg-zinc-900 p-2 font-mono text-[10px] leading-4 text-zinc-200 outline-none"
            />
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className="text-[10px] text-zinc-400">
                اگر خودکار کپی نشد، متن بالا را انتخاب و کپی کن.
              </span>
              <button
                type="button"
                onClick={() => setOutput(null)}
                className="rounded-md border border-zinc-700 px-2 py-1 text-[10px] font-bold text-zinc-300 transition hover:bg-zinc-800"
              >
                بستن متن
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  )
}
