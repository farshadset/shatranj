#!/usr/bin/env node
/**
 * Collects the site's user-facing Persian messages into one catalog.
 *
 * The preview page under /admin/messages reads the JSON this writes, so the list
 * is the source's own words rather than a copy that drifts.
 *
 * Two passes, because a visitor meets the site's words in two shapes:
 *
 * - Literal messages (`message:`, `setError(`, `new Error(`, `showAppToast(`) are
 *   matched by regex in every .ts/.tsx file.
 * - Popups carry their words as JSX: text nodes, ternary branches and label maps
 *   read through constants (`OUTCOME_STYLES[outcome].title`). Every dialog or
 *   overlay subtree in a .tsx file is walked with the TypeScript parser and its
 *   visible text is resolved through the constants it reads from. This is what
 *   makes the win/loss cards, the quota dialog, the puzzle and classroom dialogs
 *   and the chess room's confirmations all land in one list.
 *
 * Labels, headings and prose outside popups stay in their components.
 *
 * Run it after changing messages:
 *   node scripts/extract-site-messages.mjs
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

const ROOT = process.cwd()
const SRC = join(ROOT, 'src')
const OUT = join(SRC, 'lib/admin/site-messages.json')

/** The preview of this catalog is not a site popup; walking it would list itself. */
const SKIP_FILES = new Set(['src/components/admin/messages-preview.tsx'])

const PERSIAN = /[\u0600-\u06FF]/
const SHAPES = [
  /\bmessage:\s*(['"`])(.*?)\1/,
  /\bsetError\(\s*(['"`])(.*?)\1/,
  /\bnew\s+\w*Error\(\s*(['"`])(.*?)\1/,
  /\bshowAppToast\(\s*(['"`])(.*?)\1/,
]

/**
 * Where the visitor actually meets the message, so the admin preview can use the
 * same surface instead of one shape for everything:
 *
 * - `toast`  the site-wide cream toast pinned to the top (`showAppToast`), which
 *            is what most client code does with an API's `message:` field.
 * - `inline` a notice inside the page — the admin panels' rose text, the chess
 *            room's red banner, the analysis page's full-page panel.
 * - `dialog` a popup, either listed by the popup pass or named here for the
 *            popups whose text is assembled in plain .ts files.
 */
function surfaceOf(file, context) {
  if (context.includes('showAppToast(')) return 'toast'
  if (file === 'src/lib/plans/entitlements.ts') return 'dialog'
  if (file === 'src/lib/chess/game-result.ts') return 'dialog'
  if (file.startsWith('src/app/api/admin')) return 'inline'
  if (file.startsWith('src/app/api/')) return 'toast'
  // The rate limiter and the request guards throw API-shaped messages, which the
  // page that catches them reads out through the global toast.
  if (file.startsWith('src/lib/security/')) return 'toast'
  return 'inline'
}

const ERROR_TONE =
  /خطا|نامعتبر|ناموفق|نشد|نیست|نمی‌|دسترسی|مجاز|تمام شد|اشتباه|مسدود|ناهم‌خوان|ناقص|اجازه|پیدا نشد|در دسترس|شلوغ|ظرفیت|منقضی|لغو|مطابقت ندارد|بیشتر از|منع|قفل|خراب|قدیمی|تکراری|خارج/
const SUCCESS_TONE =
  /موفق|انجام شد|ثبت شد|به‌روزرسانی شد|کپی شد|اضافه شد|ساخته شد|ذخیره شد|حذف شد|تغییر کرد|برقرار شد|آماده|ارسال شد|فرستاده شد|پذیرفته شد/

function toneOf(context, text) {
  if (/showAppToast\([^)]*,\s*["']error["']/.test(context)) return 'error'
  if (/showAppToast\([^)]*,\s*["']success["']/.test(context)) return 'success'
  if (ERROR_TONE.test(text)) return 'error'
  if (SUCCESS_TONE.test(text)) return 'success'
  return 'info'
}

function* walk(dir) {
  for (const entry of readdirSync(dir).sort()) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) yield* walk(path)
    else if (/\.(ts|tsx)$/.test(entry)) yield path
  }
}

function groupOf(file) {
  const parts = file.split('/')
  const index = parts.indexOf('src')
  if (index < 0) return 'سایر'
  const scope = parts[index + 1]
  const area = parts[index + 2] ?? ''
  if (scope === 'app' && area === 'api') return `API · ${parts[index + 3] ?? 'عمومی'}`
  if (scope === 'components') return `کامپوننت‌ها · ${area}`
  if (scope === 'lib') return `کتابخانه · ${area}`
  if (scope === 'app') return 'صفحات'
  return 'سایر'
}

const seen = new Map()

function add(text, file, line, group, surface, context) {
  const cleaned = text.replace(/\s+/g, ' ').trim()
  if (!cleaned || !PERSIAN.test(cleaned)) return
  if (seen.has(cleaned)) return
  seen.set(cleaned, {
    id: `m${seen.size + 1}`,
    text: cleaned,
    file,
    line,
    group,
    surface,
    tone: toneOf(context ?? cleaned, cleaned),
  })
}

// ---------------------------------------------------------------------------
// Pass 1: literal messages, by regex.
// ---------------------------------------------------------------------------
for (const path of walk(SRC)) {
  const file = relative(ROOT, path)
  if (SKIP_FILES.has(file)) continue
  const lines = readFileSync(path, 'utf8').split('\n')
  lines.forEach((line, index) => {
    const trimmed = line.trim()
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return
    for (const shape of SHAPES) {
      const match = line.match(shape)
      if (!match) continue
      // A template's expressions become an ellipsis: the catalog shows the shape
      // of the sentence, and the live value is whatever the code put there.
      const text = match[2].trim().replace(/\$\{[^}]*\}/g, '…')
      if (!PERSIAN.test(text)) continue
      add(text, file, index + 1, groupOf(file), surfaceOf(file, line), line)
      break
    }
  })
}

// ---------------------------------------------------------------------------
// Pass 2: popups. A popup is a dialog/alertdialog, an element with aria-modal,
// or the dark full-screen overlay that the site's own confirmations use.
// ---------------------------------------------------------------------------

/** Attributes whose value is read by the visitor, not by the browser. */
const MESSAGE_ATTRIBUTES = new Set([
  'title',
  'message',
  'description',
  'body',
  'label',
  'placeholder',
  'aria-label',
  'aria-description',
])

function propertyName(name) {
  return name.getText().replace(/^['"]|['"]$/g, '')
}

function rawStrings(node) {
  const out = []
  const visit = (child) => {
    if (ts.isStringLiteral(child) || ts.isNoSubstitutionTemplateLiteral(child)) out.push(child.text)
    else if (ts.isTemplateExpression(child)) out.push(child.head.text)
    else ts.forEachChild(child, visit)
  }
  if (node) visit(node)
  return out
}

function collectConstants(sourceFile) {
  const consts = new Map()
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      consts.set(node.name.text, node.initializer)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return consts
}

/**
 * The values an expression can hold at runtime, following identifiers to their
 * initializers and indexing into object and array literals. `OUTCOME_STYLES` is
 * a map of four cards and `style` is whatever key was picked, so the answer is
 * every branch rather than none.
 */
function valueNodes(node, consts, depth = 0) {
  if (!node || depth > 12) return []
  if (ts.isParenthesizedExpression(node)) return valueNodes(node.expression, consts, depth + 1)
  if (ts.isConditionalExpression(node)) {
    return [
      ...valueNodes(node.whenTrue, consts, depth + 1),
      ...valueNodes(node.whenFalse, consts, depth + 1),
    ]
  }
  if (ts.isIdentifier(node)) {
    const init = consts.get(node.text)
    return init ? valueNodes(init, consts, depth + 1) : []
  }
  if (ts.isPropertyAccessExpression(node)) {
    const out = []
    for (const base of valueNodes(node.expression, consts, depth + 1)) {
      if (!ts.isObjectLiteralExpression(base)) continue
      const prop = base.properties.find(
        (entry) => ts.isPropertyAssignment(entry) && propertyName(entry.name) === node.name.text,
      )
      if (prop) out.push(...valueNodes(prop.initializer, consts, depth + 1))
    }
    return out
  }
  if (ts.isElementAccessExpression(node)) {
    const out = []
    for (const base of valueNodes(node.expression, consts, depth + 1)) {
      if (ts.isObjectLiteralExpression(base)) {
        for (const entry of base.properties) {
          if (ts.isPropertyAssignment(entry)) out.push(...valueNodes(entry.initializer, consts, depth + 1))
        }
      } else if (ts.isArrayLiteralExpression(base)) {
        for (const element of base.elements) out.push(...valueNodes(element, consts, depth + 1))
      }
    }
    return out
  }
  return [node]
}

/**
 * The Persian a JSX expression can put on screen. Template spans and parts of a
 * concatenation that only exist at runtime become an ellipsis, the same way the
 * regex pass treats `${...}`.
 */
function stringTextsOf(node, consts, depth = 0) {
  if (!node || depth > 12) return []
  if (ts.isParenthesizedExpression(node)) return stringTextsOf(node.expression, consts, depth + 1)
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text]
  if (ts.isTemplateExpression(node)) {
    let out = node.head.text
    for (const span of node.templateSpans) {
      const values = stringTextsOf(span.expression, consts, depth + 1)
      out += `${values.length === 1 ? values[0] : '…'}${span.literal.text}`
    }
    return [out]
  }
  if (ts.isConditionalExpression(node)) {
    return [
      ...new Set([
        ...stringTextsOf(node.whenTrue, consts, depth + 1),
        ...stringTextsOf(node.whenFalse, consts, depth + 1),
      ]),
    ]
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    // `cond && "text"` renders nothing or the text; as a line segment that is
    // both an empty string and the right side.
    return ['', ...stringTextsOf(node.right, consts, depth + 1)]
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const operands = []
    const flatten = (child) => {
      if (ts.isBinaryExpression(child) && child.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        flatten(child.left)
        flatten(child.right)
      } else {
        operands.push(child)
      }
    }
    flatten(node)
    let text = ''
    for (const operand of operands) {
      const values = stringTextsOf(operand, consts, depth + 1)
      text += values.length === 1 ? values[0] : '…'
    }
    return [text]
  }
  return valueNodes(node, consts, depth + 1).flatMap((value) =>
    value === node ? [] : stringTextsOf(value, consts, depth + 1),
  )
}

function attributesOf(opening) {
  const attrs = new Map()
  for (const prop of opening.attributes.properties) {
    if (!ts.isJsxAttribute(prop)) continue
    attrs.set(prop.name.getText(), prop)
  }
  return attrs
}

function isPopup(opening) {
  const attrs = attributesOf(opening)
  const role = rawStrings(attrs.get('role')?.initializer).join(' ')
  if (/dialog|alertdialog/.test(role)) return true
  if (attrs.has('aria-modal')) return true
  const classes = rawStrings(attrs.get('className')?.initializer).join(' ')
  if (!/\bfixed\b/.test(classes) || !/\binset-0\b/.test(classes)) return false
  if (/pointer-events-none/.test(classes)) return false
  // A full-page drawer is a page, not a popup; the popups centre a card.
  if (/overflow-y-auto/.test(classes) && !/max-w-/.test(classes)) return false
  return /bg-(black|slate|zinc|neutral|gray|white\/|\[#)/.test(classes)
}

function makePopupCollector(sourceFile, file, consts) {
  const lineOf = (node) =>
    sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
  const emit = (text, node) => add(text, file, lineOf(node), groupOf(file), 'dialog', text)

  const visitExpressionForJsx = (node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
      visitElement(node)
      return
    }
    ts.forEachChild(node, visitExpressionForJsx)
  }

  const visitAttributes = (opening) => {
    for (const prop of opening.attributes.properties) {
      if (!ts.isJsxAttribute(prop) || !MESSAGE_ATTRIBUTES.has(prop.name.getText())) continue
      const init = prop.initializer
      if (!init) continue
      const texts = ts.isStringLiteral(init)
        ? [init.text]
        : ts.isJsxExpression(init) && init.expression
          ? stringTextsOf(init.expression, consts)
          : []
      for (const text of texts) emit(text, prop)
    }
  }

  /**
   * The tags whose text is part of the sentence around them. A block child is
   * visited on its own instead: gluing a whole card into its parent's line
   * produced lines like "… … … برنده شدی! … بازی جدید", which are not a
   * sentence anybody reads.
   */
  const INLINE_TAGS = new Set([
    'span', 'strong', 'b', 'em', 'i', 'small', 'code', 'kbd', 'sup', 'sub',
    'u', 's', 'mark', 'abbr', 'time', 'br',
  ])

  /**
   * One alternative per sentence an element's direct children can put on one
   * line. A branch with several answers (`{locked ? "الف" : "ب"}`) expands into
   * one line per answer, and a value that only exists at runtime becomes an
   * ellipsis so the sentence around it survives.
   */
  const lineTextsOf = (element) => {
    let lines = ['']
    const append = (segments) => {
      const next = []
      for (const line of lines) for (const segment of segments) next.push(line + segment)
      lines = next.slice(0, 8)
    }
    const segmentsOf = (child) => {
      if (ts.isJsxText(child)) return [child.text]
      if (ts.isJsxExpression(child)) {
        if (!child.expression) return ['']
        const texts = stringTextsOf(child.expression, consts)
        return texts.length ? texts : ['…']
      }
      if (ts.isJsxElement(child)) {
        const tag = child.openingElement.tagName.getText()
        if (!INLINE_TAGS.has(tag)) return ['']
        let inner = ['']
        for (const grandchild of child.children) {
          const alternatives = segmentsOf(grandchild)
          const next = []
          for (const line of inner) for (const alternative of alternatives) next.push(line + alternative)
          inner = next.slice(0, 8)
        }
        return inner
      }
      if (ts.isJsxFragment(child)) {
        let inner = ['']
        for (const grandchild of child.children) {
          const alternatives = segmentsOf(grandchild)
          const next = []
          for (const line of inner) for (const alternative of alternatives) next.push(line + alternative)
          inner = next.slice(0, 8)
        }
        return inner
      }
      return ['']
    }
    for (const child of element.children) append(segmentsOf(child))
    return [...new Set(
      lines
        .map((line) => line.replace(/\s+/g, ' ').replace(/…(\s*…)+/g, '…').trim()),
    )].filter((line) => PERSIAN.test(line) && !/^…$/.test(line))
  }

  const visitElement = (element) => {
    if (ts.isJsxSelfClosingElement(element)) {
      visitAttributes(element)
      return
    }
    if (ts.isJsxFragment(element)) {
      for (const child of element.children) visitChild(child)
      return
    }
    visitAttributes(element.openingElement)
    for (const text of lineTextsOf(element)) emit(text, element)
    for (const child of element.children) visitChild(child)
  }

  const visitChild = (child) => {
    if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child) || ts.isJsxFragment(child)) {
      visitElement(child)
    } else if (ts.isJsxExpression(child) && child.expression) {
      visitExpressionForJsx(child.expression)
    }
  }

  return visitElement
}

for (const path of walk(SRC)) {
  if (!path.endsWith('.tsx')) continue
  const file = relative(ROOT, path)
  if (SKIP_FILES.has(file)) continue
  const content = readFileSync(path, 'utf8')
  if (
    !content.includes('role="dialog"') &&
    !content.includes('aria-modal') &&
    !content.includes('fixed inset-0')
  ) {
    continue
  }
  const sourceFile = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const consts = collectConstants(sourceFile)
  const visitPopup = makePopupCollector(sourceFile, file, consts)
  let hasPopup = false
  const visit = (node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node
      if (isPopup(opening)) {
        hasPopup = true
        visitPopup(node)
        return
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  if (!hasPopup) continue
}

// ---------------------------------------------------------------------------
// Messages the two passes cannot see: text returned from plain functions, and
// template pieces that only exist as sentences at runtime. Listed by hand with
// the file that shows them.
// ---------------------------------------------------------------------------
const MANUAL = [
  { text: 'سهمیه تحلیل امروز تمام شد.', file: 'src/lib/plans/entitlements.ts', group: 'سهمیه‌ها' },
  { text: 'سهمیه کلید امروز تمام شد.', file: 'src/lib/plans/entitlements.ts', group: 'سهمیه‌ها' },
  // The result card's reason line is a returned string from a plain module, so
  // none of it is a literal the parser can see in a popup.
  { text: 'تساوی توافقی', file: 'src/lib/chess/game-result.ts', group: 'نتیجهٔ بازی' },
  { text: 'تساوی — پات', file: 'src/lib/chess/game-result.ts', group: 'نتیجهٔ بازی' },
  { text: 'تساوی — مهره ناکافی', file: 'src/lib/chess/game-result.ts', group: 'نتیجهٔ بازی' },
  { text: 'تساوی — تکرار سه‌باره', file: 'src/lib/chess/game-result.ts', group: 'نتیجهٔ بازی' },
  { text: 'تساوی — قانون ۵۰ حرکت', file: 'src/lib/chess/game-result.ts', group: 'نتیجهٔ بازی' },
  { text: 'تساوی — سقف حرکات بازی', file: 'src/lib/chess/game-result.ts', group: 'نتیجهٔ بازی' },
  { text: 'تساوی', file: 'src/lib/chess/game-result.ts', group: 'نتیجهٔ بازی' },
  { text: 'بازی لغو شد — هیچ‌کس حرکت اول را انجام نداد. ریتینگ تغییری نکرد.', file: 'src/lib/chess/game-result.ts', group: 'نتیجهٔ بازی' },
  { text: 'بازی لغو شد — یکی از بازیکنان انصراف داد. ریتینگ تغییری نکرد.', file: 'src/lib/chess/game-result.ts', group: 'نتیجهٔ بازی' },
  { text: 'بازی لغو شد — بازی با ربات دیگری شروع شد.', file: 'src/lib/chess/game-result.ts', group: 'نتیجهٔ بازی' },
  { text: 'بازی لغو شد — بازی بدون نتیجه بسته شد.', file: 'src/lib/chess/game-result.ts', group: 'نتیجهٔ بازی' },
  { text: '… برنده شد (زمان … تمام شد)', file: 'src/lib/chess/game-result.ts', group: 'نتیجهٔ بازی' },
  { text: '… با مات برنده شد', file: 'src/lib/chess/game-result.ts', group: 'نتیجهٔ بازی' },
  { text: '… انصراف داد.', file: 'src/lib/chess/game-result.ts', group: 'نتیجهٔ بازی' },
  { text: 'تحلیل بازی در دسترس نیست.', file: 'src/components/analysis/game-analysis-view.tsx', group: 'تحلیل' },
  { text: 'این بازی هنوز شروع نشده است.', file: 'src/app/api/chess/rooms/[roomId]/analysis/route.ts', group: 'تحلیل' },
  { text: 'تحلیل بازی بعد از پایان بازی در دسترس است.', file: 'src/app/api/chess/rooms/[roomId]/analysis/route.ts', group: 'تحلیل' },
  { text: 'این بازی در شروع لغو شد و حرکتی برای تحلیل ندارد.', file: 'src/app/api/chess/rooms/[roomId]/analysis/route.ts', group: 'تحلیل' },
  { text: 'سرور در این لحظه شلوغ است؛ لطفاً چند لحظه بعد دوباره تلاش کنید. از صبر شما سپاسگزاریم.', file: 'src/app/api/chess/rooms/[roomId]/analysis/route.ts', group: 'تحلیل' },
  { text: 'موتور تحلیل در حال حاضر ظرفیت آزاد ندارد. کمی بعد دوباره تلاش کنید.', file: 'src/lib/chess/anti-cheat/engine-pool.ts', group: 'تحلیل' },
  { text: 'با خرید اشتراک لازم نیست منتظر بمانی', file: 'src/components/analysis/game-analysis-view.tsx', group: 'فروش' },
  { text: 'در این بازه هنوز چیزی ثبت نشده است.', file: 'src/components/admin/audience-chart.tsx', group: 'پنل مدیریت' },
  { text: 'داده‌ای برای این بازه خوانده نشد.', file: 'src/components/admin/audience-chart.tsx', group: 'پنل مدیریت' },
]
for (const entry of MANUAL) {
  add(
    entry.text,
    entry.file,
    0,
    entry.group,
    surfaceOf(entry.file, ''),
    entry.text,
  )
}

const messages = [...seen.values()].sort((a, b) => a.group.localeCompare(b.group, 'fa'))
writeFileSync(OUT, `${JSON.stringify(messages, null, 2)}\n`)
const counts = messages.reduce((acc, message) => {
  acc[message.surface] = (acc[message.surface] ?? 0) + 1
  return acc
}, {})
console.log(
  `${messages.length} messages written to ${relative(ROOT, OUT)} (${Object.entries(counts)
    .map(([surface, count]) => `${surface}: ${count}`)
    .join(', ')})`,
)
