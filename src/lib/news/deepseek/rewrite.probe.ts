import type { ArticleBlock } from '@/lib/news/article-scraper'
import {
  clampSummary,
  clampTitle,
  parseBodyResponse,
  parseNewsResponse,
} from './parse'
import { buildBodyChunkPrompt, buildNewsPrompt } from './prompt'
import {
  blocksToText,
  chunkBody,
  isPersianText,
  normalizePersianText,
  textToBlocks,
} from './text'

/**
 * The rewrite's deterministic half: prompts in, text out, and the model's answer parsed.
 *
 * The browser and the model are not testable here; what is testable is everything that
 * turns their output into something the article page can render, and the failure modes
 * that have a right answer (a body array, a fenced object, a raw newline in a JSON
 * string, a heading that must survive, an image that must not be lost).
 */

let failures = 0
function check(name: string, condition: boolean, detail = '') {
  if (!condition) failures += 1
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`)
}

const input = {
  title: 'عنوان قدیمی خبر',
  titleOriginal: 'The old headline',
  summary: 'خلاصهٔ قدیمی خبر.',
  body: 'متن قدیمی خبر.',
}

const originalBlocks: ArticleBlock[] = [
  { type: 'paragraph', text: 'پاراگراف اول خبر.' },
  { type: 'image', src: 'https://example.com/photo.jpg', alt: 'عکس خبر' },
  { type: 'paragraph', text: 'پاراگراف دوم خبر.' },
  { type: 'heading', text: 'بخش دوم' },
  { type: 'quote', text: 'نقل قول کوتاه.' },
]

const newsPrompt = buildNewsPrompt({ ...input, body: 'متن ورودی خبر.' })
check(
  'buildNewsPrompt removes boilerplate',
  ['پیوندها', 'مسابقه برای جایگاه', 'آخرین ویدئوی یوتیوب', 'Master Class', 'جدول‌ها'].every(
    (entry) => newsPrompt.includes(entry),
  ),
)
check(
  'buildNewsPrompt does not demand 80% length',
  !newsPrompt.includes('کوتاه‌تر از ۸۰٪'),
)
check(
  'buildNewsPrompt explains why shorter output is allowed',
  newsPrompt.includes('کوتاه‌تر شدن') && newsPrompt.includes('مجوز حذف'),
)
check(
  'buildNewsPrompt uses chess-player terminology',
  ['واگذاری بازی', 'استاد بزرگ', 'ست اول'].every((entry) => newsPrompt.includes(entry)),
)

const bodyPrompt = buildBodyChunkPrompt('متن بخش دوم.', 1, 3)
check(
  'buildBodyChunkPrompt removes boilerplate',
  ['پیوندها', 'مسابقه برای جایگاه', 'آخرین ویدئوی یوتیوب', 'Master Class', 'جدول‌ها'].every(
    (entry) => bodyPrompt.includes(entry),
  ),
)
check(
  'buildBodyChunkPrompt allows junk removal',
  !bodyPrompt.includes('چیزی اضافه یا حذف نکن') && bodyPrompt.includes('حذف کن'),
)
check(
  'buildBodyChunkPrompt explains why shorter output is allowed',
  bodyPrompt.includes('کوتاه‌تر شدن') && bodyPrompt.includes('هیچ بخش خبری'),
)
check(
  'buildBodyChunkPrompt uses chess-player terminology',
  ['واگذاری بازی', 'استاد بزرگ', 'ست اول'].every((entry) => bodyPrompt.includes(entry)),
)

const bodyText = blocksToText(originalBlocks)
check('blocksToText keeps text', bodyText.includes('پاراگراف اول خبر.'))
check('blocksToText keeps headings', bodyText.includes('## بخش دوم'))
check('blocksToText skips images', !bodyText.includes('example.com'))

const rebuilt = textToBlocks(
  'پاراگراف تازهٔ اول.\n\n## بخش تازه\n\nپاراگراف تازهٔ دوم.\n\n> نقل قول تازه.',
  originalBlocks,
)
check('textToBlocks keeps headings', rebuilt.some((block) => block.type === 'heading'))
check('textToBlocks keeps quotes', rebuilt.some((block) => block.type === 'quote'))
check('textToBlocks keeps images', rebuilt.some((block) => block.type === 'image'))
check(
  'textToBlocks does not turn the image into a paragraph',
  rebuilt.filter((block) => block.type === 'paragraph').length === 2,
)

const longBody = Array.from(
  { length: 20 },
  (_, index) => `پاراگراف ${index}. ` + 'این یک جملهٔ خبری است. '.repeat(40),
).join('\n\n')
const chunks = chunkBody(longBody, 2000)
check('chunkBody splits a long body', chunks.length > 1, `${chunks.length} chunks`)
check(
  'chunkBody respects the limit',
  chunks.every((chunk) => chunk.length <= 2000),
)
const expectedBody = longBody
  .split('\n\n')
  .map((paragraph) => paragraph.trim())
  .join('\n\n')
check('chunkBody loses no paragraph', chunks.join('\n\n') === expectedBody)

const normalized = normalizePersianText('كتاب علي\u200b 中文')
check('normalizePersianText uses Persian kaf', normalized.includes('کتاب'))
check('normalizePersianText uses Persian yeh', normalized.includes('علی'))
check('normalizePersianText removes CJK', !normalized.includes('中文'))
const strayEnglish = normalizePersianText('already secured an inferior but intact position.')
check(
  'normalizePersianText translates stray English',
  !/already|secured|inferior|intact/.test(strayEnglish),
)
check('isPersianText accepts Persian', isPersianText('این یک خبر فارسی است.'))
check('isPersianText rejects English', !isPersianText('This is an English sentence.'))

const valid = parseNewsResponse(
  JSON.stringify({
    title: 'عنوان تازهٔ خبر',
    summary: 'خلاصهٔ تازهٔ خبر.',
    body: 'پاراگراف اول.\n\nپاراگراف دوم.',
  }),
  input,
)
check('parseNewsResponse reads valid JSON', valid.title === 'عنوان تازهٔ خبر')
check('parseNewsResponse keeps paragraphs', valid.body.includes('\n\n'))

const fenced = parseNewsResponse(
  '```json\n{"title":"عنوان فنس","summary":"خلاصه.","body":"متن فنس."}\n```',
  input,
)
check('parseNewsResponse reads a fenced object', fenced.title === 'عنوان فنس')

const rawNewline = parseNewsResponse(
  '{"title":"عنوان خطی","summary":"خلاصه.","body":"خط اول\nخط دوم"}',
  input,
)
check('parseNewsResponse survives a raw newline', rawNewline.body.includes('\n'))

const arrayBody = parseNewsResponse(
  '{"title":"عنوان آرایه","summary":"خلاصه.","body":["پاراگراف یک","پاراگراف دو"]}',
  input,
)
check(
  'parseNewsResponse joins a body array',
  arrayBody.body === 'پاراگراف یک\n\nپاراگراف دو',
)

const noSummary = parseNewsResponse(
  '{"title":"عنوان بی‌خلاصه","body":"جملهٔ اول. جملهٔ دوم."}',
  input,
)
check('parseNewsResponse derives a missing summary', noSummary.summary.length > 0)

let missingBodyThrew = false
try {
  parseNewsResponse('{"title":"فقط عنوان"}', input)
} catch {
  missingBodyThrew = true
}
check('parseNewsResponse refuses a missing body', missingBodyThrew)

check(
  'parseBodyResponse reads plain text',
  parseBodyResponse('متن: پاراگراف تازه.') === 'پاراگراف تازه.',
)
check(
  'parseBodyResponse reads a JSON body',
  parseBodyResponse('{"body":"متن JSON."}') === 'متن JSON.',
)

let emptyJsonBodyThrew = false
try {
  parseBodyResponse('{"title":"فقط عنوان"}')
} catch {
  emptyJsonBodyThrew = true
}
check('parseBodyResponse refuses JSON without a body', emptyJsonBodyThrew)

const longTitle = clampTitle('ع'.repeat(120), input.title)
check('clampTitle caps the title', longTitle.length <= 90, `${longTitle.length}`)
const longSummary = clampSummary('س'.repeat(400), 'متن.')
check(
  'clampSummary caps the summary',
  longSummary.length <= 321,
  `${longSummary.length}`,
)

if (failures > 0) {
  console.error(`\n${failures} rewrite check(s) failed`)
  process.exit(1)
}
console.log('\nall rewrite parser checks passed')
