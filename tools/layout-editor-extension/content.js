;(() => {
  if (window.__layoutEditorLoaded) return
  window.__layoutEditorLoaded = true

  const STORAGE_PREFIX = 'layoutEditor:v1:'
  const ENABLED_KEY = 'layoutEditor:enabled'
  const storageKey = () => `${STORAGE_PREFIX}${location.origin}${location.pathname}`
  const MIN_SCALE = 0.05
  const MAX_SCALE = 20

  const store =
    typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local
      ? {
          get: (key) => new Promise((resolve) => chrome.storage.local.get(key, resolve)),
          set: (obj) => new Promise((resolve) => chrome.storage.local.set(obj, resolve)),
          remove: (keys) =>
            new Promise((resolve) => chrome.storage.local.remove(keys, resolve)),
        }
      : {
          get: async (key) => ({ [key]: JSON.parse(localStorage.getItem(key) ?? 'null') }),
          set: async (obj) => {
            for (const [key, value] of Object.entries(obj)) {
              localStorage.setItem(key, JSON.stringify(value))
            }
          },
          remove: async (keys) => {
            for (const key of [].concat(keys)) localStorage.removeItem(key)
          },
        }

  let active = false
  let enabled = true
  let selected = null
  let hovered = null
  let drag = null
  let frame = 0
  const transforms = new Map()
  const baked = new Map()

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

  const host = document.createElement('div')
  host.setAttribute('data-layout-editor-ui', '')
  host.style.cssText =
    'position:fixed;inset:0;z-index:2147483000;pointer-events:none;'
  document.documentElement.appendChild(host)
  const shadow = host.attachShadow({ mode: 'open' })
  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      .box { position: fixed; pointer-events: none; box-sizing: border-box; display: none; }
      #hoverBox { border: 1px dashed rgba(252, 211, 77, 0.7); }
      #selBox { border: 2px solid #34d399; }
      #label { position: fixed; pointer-events: none; display: none; direction: rtl;
        background: rgba(9, 9, 11, 0.92); color: #fef3c7; font: 700 10px/1.6 system-ui, sans-serif;
        padding: 1px 6px; border-radius: 4px; white-space: nowrap; }
      #handle { position: fixed; width: 14px; height: 14px; background: #34d399;
        border: 2px solid #09090b; border-radius: 3px; cursor: nwse-resize;
        pointer-events: auto; display: none; }
      #bar { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%);
        width: min(94vw, 760px); box-sizing: border-box; display: none; pointer-events: auto;
        direction: rtl; text-align: right; background: rgba(9, 9, 11, 0.96);
        border: 1px solid rgba(252, 211, 77, 0.4); border-radius: 16px; padding: 12px;
        color: #fef3c7; font: 12px/1.7 system-ui, sans-serif;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.5); }
      #bar .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      #bar .row + .row { margin-top: 8px; }
      #bar .badge { background: rgba(52, 211, 153, 0.2); color: #6ee7b7;
        border-radius: 999px; padding: 1px 8px; font-weight: 900; font-size: 10px; }
      #bar .hint { color: #a1a1aa; font-size: 10px; }
      #bar button { border: 1px solid #3f3f46; background: transparent; color: #e4e4e7;
        border-radius: 8px; padding: 4px 10px; font: 700 11px system-ui, sans-serif;
        cursor: pointer; transition: background 0.15s; }
      #bar button:hover { background: #27272a; }
      #bar button:disabled { opacity: 0.4; cursor: default; }
      #bar button.primary { background: #34d399; border-color: #34d399;
        color: #052e1c; font-weight: 900; }
      #bar button.primary:hover { background: #6ee7b7; }
      #bar button.danger { border-color: rgba(248, 113, 113, 0.5); color: #fecaca; }
      #bar .sel { font-family: ui-monospace, monospace; font-size: 10px; color: #d4d4d8;
        direction: ltr; max-width: 100%; overflow: hidden; text-overflow: ellipsis;
        white-space: nowrap; }
      #bar textarea { width: 100%; box-sizing: border-box; height: 88px; margin-top: 8px;
        resize: none; background: #18181b; color: #e4e4e7; border: 1px solid #3f3f46;
        border-radius: 8px; padding: 6px; font: 10px/1.5 ui-monospace, monospace;
        direction: ltr; }
    </style>
    <div id="hoverBox" class="box"></div>
    <div id="selBox" class="box"></div>
    <span id="label"></span>
    <div id="handle"></div>
    <div id="bar">
      <div class="row">
        <span class="badge">حالت چیدمان</span>
        <span class="hint">درگ: جابه‌جایی · گوشهٔ سبز: اندازه · Shift: حفظ نسبت · جهت‌ها: جابه‌جایی دقیق · Esc: لغو انتخاب</span>
        <span style="flex:1"></span>
        <button type="button" class="danger" data-act="close">بستن</button>
      </div>
      <div class="row">
        <span class="sel" data-role="sel">لایه‌ای انتخاب نشده</span>
      </div>
      <div class="row">
        <button type="button" data-act="reset-one" disabled>بازنشانی انتخاب</button>
        <button type="button" data-act="reset-all">بازنشانی صفحه</button>
        <button type="button" class="primary" data-act="copy">کپی تنظیمات</button>
        <span class="hint" data-role="copied"></span>
      </div>
      <textarea data-role="output" hidden readonly></textarea>
    </div>
  `
  const hoverBox = shadow.getElementById('hoverBox')
  const selBox = shadow.getElementById('selBox')
  const label = shadow.getElementById('label')
  const handle = shadow.getElementById('handle')
  const bar = shadow.getElementById('bar')
  const selText = bar.querySelector('[data-role="sel"]')
  const copiedText = bar.querySelector('[data-role="copied"]')
  const outputArea = bar.querySelector('[data-role="output"]')
  const resetOneButton = bar.querySelector('[data-act="reset-one"]')

  function selectorFor(element) {
    if (!element || element.nodeType !== 1) return null
    if (element === document.documentElement) return 'html'
    const parts = []
    let node = element
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      let part = node.tagName.toLowerCase()
      const parent = node.parentElement
      if (parent) {
        const sameTag = [...parent.children].filter(
          (child) => child.tagName === node.tagName,
        )
        if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(node) + 1})`
      }
      parts.unshift(part)
      if (node === document.body) break
      node = parent
    }
    return parts.join(' > ')
  }

  function elementFor(selector) {
    try {
      return document.querySelector(selector)
    } catch {
      return null
    }
  }

  function identity() {
    return { tx: 0, ty: 0, sx: 1, sy: 1 }
  }

  function applyTransform(element, selector) {
    const transform = transforms.get(selector)
    if (!transform) {
      element.style.transform = baked.get(selector) ?? ''
      return
    }
    let base = baked.get(selector)
    if (base === undefined) {
      const computed = getComputedStyle(element).transform
      base = computed === 'none' ? '' : computed
      baked.set(selector, base)
    }
    element.style.transformOrigin = 'top left'
    element.style.transition = 'none'
    element.style.transform = [
      base,
      `translate(${transform.tx}px, ${transform.ty}px)`,
      `scale(${transform.sx}, ${transform.sy})`,
    ]
      .filter(Boolean)
      .join(' ')
  }

  function persist() {
    const data = {}
    for (const [selector, transform] of transforms) data[selector] = transform
    return store.set({ [storageKey()]: data })
  }

  async function restoreSaved() {
    const saved = (await store.get(storageKey()))[storageKey()]
    if (!saved) return
    for (const [selector, transform] of Object.entries(saved)) {
      const element = elementFor(selector)
      if (!element) continue
      transforms.set(selector, transform)
      applyTransform(element, selector)
    }
  }

  function resetElement(element, selector) {
    transforms.delete(selector)
    baked.delete(selector)
    if (element) {
      element.style.transform = ''
      element.style.transformOrigin = ''
      element.style.transition = ''
    }
  }

  function undoAll() {
    for (const [selector] of [...transforms]) {
      resetElement(elementFor(selector), selector)
    }
  }

  function isOwnUi(target) {
    return target === host || (target && host.contains(target))
  }

  function pickable(event) {
    const target = event.composedPath()[0]
    if (!(target instanceof Element)) return null
    if (isOwnUi(target)) return null
    if (target === document.documentElement || target === document.body) return null
    return target
  }

  function placeBox(box, element) {
    if (!element || !element.isConnected) {
      box.style.display = 'none'
      return
    }
    const rect = element.getBoundingClientRect()
    box.style.display = 'block'
    box.style.left = `${rect.left}px`
    box.style.top = `${rect.top}px`
    box.style.width = `${rect.width}px`
    box.style.height = `${rect.height}px`
  }

  function render() {
    if (!active) return
    placeBox(hoverBox, hovered !== selected ? hovered : null)
    placeBox(selBox, selected)
    if (selected) {
      const rect = selected.getBoundingClientRect()
      handle.style.display = 'block'
      handle.style.left = `${rect.right - 7}px`
      handle.style.top = `${rect.bottom - 7}px`
      label.style.display = 'block'
      label.textContent = selectorFor(selected)
      label.style.left = `${rect.left}px`
      label.style.top = `${rect.top - 18}px`
    } else {
      handle.style.display = 'none'
      label.style.display = 'none'
    }
    frame = requestAnimationFrame(render)
  }

  function select(element) {
    selected = element
    const selector = selectorFor(element)
    selText.textContent = selector ?? 'لایه‌ای انتخاب نشده'
    resetOneButton.disabled = !element
  }

  function deselect() {
    selected = null
    selText.textContent = 'لایه‌ای انتخاب نشده'
    resetOneButton.disabled = true
  }

  function beginDrag(mode, event) {
    const element = mode === 'resize' ? selected : hovered ?? selected
    if (!element) return
    select(element)
    const selector = selectorFor(element)
    const rect = element.getBoundingClientRect()
    const base = transforms.get(selector) ?? identity()
    transforms.set(selector, base)
    drag = {
      element,
      selector,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      width: Math.max(1, rect.width),
      height: Math.max(1, rect.height),
      base,
    }
    event.preventDefault()
    event.stopPropagation()
  }

  function setActive(next) {
    active = next
    bar.style.display = active ? 'block' : 'none'
    if (!active) {
      deselect()
      hovered = null
      drag = null
      cancelAnimationFrame(frame)
    } else {
      frame = requestAnimationFrame(render)
    }
  }

  const onKeyDown = (event) => {
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'l') {
      event.preventDefault()
      event.stopPropagation()
      if (!enabled) return
      setActive(!active)
      return
    }
    if (!active) return
    if (event.key === 'Escape') {
      deselect()
      return
    }
    if (!selected) return
    const tag = event.target && event.target.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
    const step = event.shiftKey ? 10 : 1
    let dx = 0
    let dy = 0
    if (event.key === 'ArrowLeft') dx = -step
    else if (event.key === 'ArrowRight') dx = step
    else if (event.key === 'ArrowUp') dy = -step
    else if (event.key === 'ArrowDown') dy = step
    else return
    event.preventDefault()
    const selector = selectorFor(selected)
    const base = transforms.get(selector) ?? identity()
    transforms.set(selector, { ...base, tx: base.tx + dx, ty: base.ty + dy })
    applyTransform(selected, selector)
    void persist()
  }

  const onPointerDown = (event) => {
    if (!active || event.button !== 0) return
    if (isOwnUi(event.composedPath()[0])) return
    const element = pickable(event)
    if (!element) return
    hovered = element
    beginDrag('move', event)
  }

  const onPointerMove = (event) => {
    if (!active) return
    if (drag) {
      event.preventDefault()
      const dx = event.clientX - drag.startX
      const dy = event.clientY - drag.startY
      const next = { ...drag.base }
      if (drag.mode === 'move') {
        next.tx = drag.base.tx + dx
        next.ty = drag.base.ty + dy
      } else {
        const factorX = clamp((drag.width + dx) / drag.width, MIN_SCALE, MAX_SCALE)
        const factorY = clamp((drag.height + dy) / drag.height, MIN_SCALE, MAX_SCALE)
        const keepRatio = event.shiftKey || drag.element.tagName === 'IMG'
        next.sx = clamp(drag.base.sx * factorX, MIN_SCALE, MAX_SCALE)
        next.sy = clamp(drag.base.sy * (keepRatio ? factorX : factorY), MIN_SCALE, MAX_SCALE)
      }
      transforms.set(drag.selector, next)
      applyTransform(drag.element, drag.selector)
      return
    }
    hovered = pickable(event)
  }

  const onPointerUp = () => {
    if (!drag) return
    drag = null
    void persist()
  }

  const stopPageClick = (event) => {
    if (!active) return
    if (isOwnUi(event.composedPath()[0])) return
    event.preventDefault()
    event.stopPropagation()
  }

  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('pointermove', onPointerMove, true)
  window.addEventListener('pointerup', onPointerUp, true)
  window.addEventListener('pointercancel', onPointerUp, true)
  window.addEventListener('click', stopPageClick, true)

  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !selected) return
    beginDrag('resize', event)
  })

  bar.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-act]')
    if (!button) return
    const action = button.dataset.act
    if (action === 'close') {
      setActive(false)
    } else if (action === 'reset-one' && selected) {
      resetElement(selected, selectorFor(selected))
      void persist()
    } else if (action === 'reset-all') {
      undoAll()
      void persist()
    } else if (action === 'copy') {
      const data = {
        page: `${location.origin}${location.pathname}`,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        layers: [...transforms].map(([selector, transform]) => ({
          selector,
          x: Math.round(transform.tx),
          y: Math.round(transform.ty),
          sx: Number(transform.sx.toFixed(3)),
          sy: Number(transform.sy.toFixed(3)),
        })),
      }
      const text = JSON.stringify(data, null, 2)
      outputArea.hidden = false
      outputArea.value = text
      outputArea.focus()
      outputArea.select()
      const write = navigator.clipboard && navigator.clipboard.writeText
        ? navigator.clipboard.writeText(text).catch(() => undefined)
        : Promise.resolve()
      void write.then(() => {
        copiedText.textContent = 'کپی شد'
        setTimeout(() => {
          copiedText.textContent = ''
        }, 2000)
      })
    }
  })

  function syncEnabled(next) {
    if (next === enabled) return
    enabled = next
    if (enabled) {
      void restoreSaved()
    } else {
      setActive(false)
      undoAll()
    }
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[ENABLED_KEY]) return
      syncEnabled(changes[ENABLED_KEY].newValue !== false)
    })
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!message || message.type !== 'layoutEditor:reset') return
      undoAll()
      setActive(false)
      void store.remove(storageKey()).then(() => sendResponse({ ok: true }))
      return true
    })
  }

  void (async () => {
    const savedEnabled = (await store.get(ENABLED_KEY))[ENABLED_KEY]
    enabled = savedEnabled !== false
    if (enabled) await restoreSaved()
  })()
})()
