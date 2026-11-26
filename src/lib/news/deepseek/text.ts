import type { ArticleBlock } from '@/lib/news/article-scraper'

/**
 * The small text transformations the rewrite needs on both sides of DeepSeek.
 *
 * The model is asked for clean Persian and usually gives it. These functions are the
 * parts that are not the model's job: turning the stored block list into a prompt, turning
 * the answer back into blocks, and removing the characters that make a Persian page look
 * like a machine translated it (Arabic yeh/kaf, decomposed alef, stray CJK from a mixed
 * source).
 */

/** A cheap Persian detector, the same test the feed uses for a translated headline. */
export function isPersianText(value: string): boolean {
  const text = value.trim()
  if (!text) return false
  const persian = (text.match(/[\u0600-\u06FF]/g) ?? []).length
  return persian / text.length >= 0.3
}

/**
 * Normalises Persian spelling without touching the meaning.
 *
 * Kept deliberately narrow: the model is better at choosing words than a regular
 * expression is, so this only fixes characters that are always wrong in Persian text.
 */
export function normalizePersianText(value: string): string {
  let text = String(value ?? '')
    .replace(/^```[a-zA-Z]*\s*/, '')
    .replace(/\s*```$/, '')
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef\u200b\ufeff\u061c]+/g, ' ')
    .replace(/\u0671\u0653/g, '\u0622')
    .replace(/\u0627\u0653/g, '\u0622')
    .replace(/\u064a/g, '\u06cc')
    .replace(/\u0643/g, '\u06a9')
    .replace(/[\u064c-\u0652]/g, (character) => (character === '\u0651' ? character : ''))
    .replace(/[\u0660-\u0669]/g, (digit) =>
      String.fromCharCode(0x06f0 + digit.charCodeAt(0) - 0x0660),
    )
    .replace(/\u0640/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    // The model has left these four in Persian output despite the prompt; keep the net narrow.
    .replace(/\balready\b/gi, 'پیش‌تر')
    .replace(/\bsecured\b/gi, 'به دست آورد')
    .replace(/\binferior\b/gi, 'ضعیف‌تر')
    .replace(/\bintact\b/gi, 'دست‌نخورده')
    .trim()

  // A model that starts every paragraph with a bullet has ignored the format rule; the
  // article renderer has no list block, so the bullet is removed rather than rendered as
  // a literal dash.
  text = text
    .split('\n')
    .map((line) => line.replace(/^\s*[-*•]\s+/, ''))
    .join('\n')

  return text
}

/** The text DeepSeek sees for an article body, with headings kept as `## `. */
export function blocksToText(blocks: ArticleBlock[]): string {
  return blocks
    .map((block) => {
      if (block.type === 'image') return ''
      if (block.type === 'heading') return `## ${block.text.trim()}`
      return block.text.trim()
    })
    .filter(Boolean)
    .join('\n\n')
}

/**
 * Turns the rewritten text back into the closed block set the article page renders.
 *
 * Images are not sent to the model, so they cannot come back in the text. They are put
 * back at approximately the place they held in the original body: the article keeps its
 * photographs, and the reader does not get a wall of text followed by a gallery. Exact
 * placement is impossible without asking the model to reproduce URLs it was never given,
 * and a proportional placement is the closest honest answer.
 */
export function textToBlocks(
  text: string,
  originalBlocks: ArticleBlock[] = [],
): ArticleBlock[] {
  const normalized = normalizePersianText(text)
  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)

  const blocks: ArticleBlock[] = []
  for (const paragraph of paragraphs) {
    const heading = /^#{1,3}\s+(.+)$/.exec(paragraph)
    if (heading) {
      blocks.push({ type: 'heading', text: heading[1].trim() })
      continue
    }
    const quote = /^>\s+(.+)$/.exec(paragraph)
    if (quote) {
      blocks.push({ type: 'quote', text: quote[1].trim() })
      continue
    }
    blocks.push({ type: 'paragraph', text: paragraph.replace(/\n+/g, ' ') })
  }

  const images = originalBlocks.filter(
    (block): block is Extract<ArticleBlock, { type: 'image' }> => block.type === 'image',
  )
  if (images.length === 0) return blocks
  if (blocks.length === 0) return images

  const textBlockCount = originalBlocks.filter((block) => block.type !== 'image').length
  const byPosition = new Map<number, typeof images>()
  let seenText = 0
  for (const block of originalBlocks) {
    if (block.type === 'image') {
      const ratio = textBlockCount > 0 ? seenText / textBlockCount : 1
      const target = Math.min(blocks.length, Math.round(ratio * blocks.length))
      const at = byPosition.get(target) ?? []
      at.push(block)
      byPosition.set(target, at)
    } else {
      seenText += 1
    }
  }

  const withImages: ArticleBlock[] = []
  for (let index = 0; index <= blocks.length; index += 1) {
    withImages.push(...(byPosition.get(index) ?? []))
    if (index < blocks.length) withImages.push(blocks[index])
  }
  return withImages
}

/**
 * Splits a body into chunks that fit comfortably in one DeepSeek message.
 *
 * The model starts dropping details and eventually refuses once a single message is very
 * large, so long articles are rewritten a few paragraphs at a time and joined back
 * together. The first chunk carries the title and summary; the rest are body-only.
 */
export function chunkBody(body: string, maxChars = 6000): string[] {
  const text = String(body ?? '').trim()
  if (!text) return []

  const paragraphs = text.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean)
  const pieces: string[] = []
  for (const paragraph of paragraphs) {
    if (paragraph.length <= maxChars) {
      pieces.push(paragraph)
      continue
    }
    const sentences = paragraph.split(/(?<=[.!?؟])\s+/)
    let current = ''
    for (const sentence of sentences) {
      if (sentence.length > maxChars) {
        if (current) {
          pieces.push(current)
          current = ''
        }
        for (const word of sentence.split(/\s+/)) {
          if ((current + ' ' + word).trim().length > maxChars) {
            if (current) pieces.push(current)
            current = word
          } else {
            current = current ? `${current} ${word}` : word
          }
        }
      } else if ((current + ' ' + sentence).trim().length > maxChars) {
        if (current) pieces.push(current)
        current = sentence
      } else {
        current = current ? `${current} ${sentence}` : sentence
      }
    }
    if (current) pieces.push(current)
  }

  const chunks: string[] = []
  let current = ''
  for (const piece of pieces) {
    if (current && current.length + piece.length + 2 > maxChars) {
      chunks.push(current)
      current = piece
    } else {
      current = current ? `${current}\n\n${piece}` : piece
    }
  }
  if (current) chunks.push(current)
  return chunks.length > 0 ? chunks : [text]
}

/**
 * A short card summary from the rewritten body, used only when the model omits one.
 *
 * Two sentences, cut at a word boundary, because a card that ends in half a word reads
 * worse than one that ends a little early.
 */
export function summaryFromBody(body: string, maxChars = 320): string {
  const text = normalizePersianText(body).replace(/\s+/g, ' ')
  if (!text) return ''
  const sentences = text.match(/[^.!?؟]+[.!?؟]+|[^.!?؟]+$/g) ?? [text]
  let summary = sentences.slice(0, 2).join(' ').trim()
  if (summary.length > maxChars) {
    summary = summary.slice(0, maxChars).replace(/\s+\S*$/, '')
  }
  return summary.trim()
}
