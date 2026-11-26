import type { NewsPromptInput } from './prompt'
import { normalizePersianText, summaryFromBody } from './text'

/**
 * Reading DeepSeek's answer.
 *
 * The model is asked for JSON and usually complies, but "usually" is not a parser. It
 * sometimes wraps the object in a sentence or a code fence, and it sometimes emits a raw
 * newline inside a JSON string, which is invalid JSON but perfectly readable to a person.
 * The first case is handled by slicing from the first `{` to the last `}`; the second by
 * the field scanner, which runs only when `JSON.parse` refuses the object. A model that
 * returns a body as an array of paragraphs is also accepted.
 */

export interface RewriteInput extends NewsPromptInput {}

export interface RewriteResult {
  title: string
  summary: string
  body: string
  chunks: number
}

function toStringValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    return value
      .map((entry) => (typeof entry === 'string' ? entry : ''))
      .filter(Boolean)
      .join('\n\n')
  }
  return ''
}

/** Reads a quoted JSON string without requiring the surrounding JSON to be valid. */
export function extractStringField(text: string, key: string): string | null {
  const keyIndex = text.indexOf(`"${key}"`)
  if (keyIndex < 0) return null
  let index = text.indexOf(':', keyIndex + key.length + 2)
  if (index < 0) return null
  index += 1
  while (index < text.length && /\s/.test(text[index])) index += 1
  if (text[index] === '[') return null
  if (text[index] !== '"') return null
  index += 1

  let value = ''
  let escaped = false
  while (index < text.length) {
    const character = text[index]
    if (escaped) {
      value +=
        character === 'n'
          ? '\n'
          : character === 't'
            ? '\t'
            : character === 'r'
              ? ''
              : character
      escaped = false
      index += 1
      continue
    }
    if (character === '\\') {
      escaped = true
      index += 1
      continue
    }
    if (character === '"') break
    value += character
    index += 1
  }
  return value
}

export function extractStringArrayField(
  text: string,
  key: string,
): string[] | null {
  const keyIndex = text.indexOf(`"${key}"`)
  if (keyIndex < 0) return null
  let index = text.indexOf(':', keyIndex + key.length + 2)
  if (index < 0) return null
  index += 1
  while (index < text.length && /\s/.test(text[index])) index += 1
  if (text[index] !== '[') return null
  index += 1

  const values: string[] = []
  while (index < text.length) {
    while (index < text.length && /[\s,]/.test(text[index])) index += 1
    if (text[index] === ']') break
    if (text[index] !== '"') return null
    index += 1
    let value = ''
    let escaped = false
    while (index < text.length) {
      const character = text[index]
      if (escaped) {
        value +=
          character === 'n' ? '\n' : character === 't' ? '\t' : character
        escaped = false
        index += 1
        continue
      }
      if (character === '\\') {
        escaped = true
        index += 1
        continue
      }
      if (character === '"') {
        index += 1
        break
      }
      value += character
      index += 1
    }
    values.push(value)
  }
  return values.length > 0 ? values : null
}

export function parseJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = text
    .replace(/^```[a-zA-Z]*\s*/, '')
    .replace(/\s*```$/, '')
    .trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  const candidate = cleaned.slice(start, end + 1)
  try {
    const parsed = JSON.parse(candidate)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // fall through to the field scanner
  }
  return null
}

export function parseNewsResponse(text: string, input: RewriteInput): RewriteResult {
  const parsed = parseJsonObject(text)
  const title = parsed
    ? toStringValue(parsed.title)
    : (extractStringField(text, 'title') ?? '')
  const summary = parsed
    ? toStringValue(parsed.summary)
    : (extractStringField(text, 'summary') ?? '')
  const body = parsed
    ? toStringValue(parsed.body) ||
      (extractStringArrayField(text, 'body') ?? []).join('\n\n')
    : ((extractStringArrayField(text, 'body') ?? []).join('\n\n') ||
      (extractStringField(text, 'body') ?? ''))

  if (!body.trim()) {
    throw new Error('DeepSeek returned no body text')
  }
  return {
    title: title || input.title,
    summary: summary || summaryFromBody(body),
    body,
    chunks: 1,
  }
}

export function parseBodyResponse(text: string): string {
  const parsed = parseJsonObject(text)
  if (parsed) {
    const body = toStringValue(parsed.body)
    if (body.trim()) return body
    throw new Error('DeepSeek returned JSON without a body')
  }
  return text
    .replace(/^```[a-zA-Z]*\s*/, '')
    .replace(/\s*```$/, '')
    .replace(/^(?:متن|خروجی|پاسخ)\s*:\s*/i, '')
    .trim()
}

export function clampSummary(summary: string, body: string): string {
  const value = normalizePersianText(summary || summaryFromBody(body))
  if (value.length <= 320) return value
  return `${value.slice(0, 320).replace(/\s+\S*$/, '')}…`
}

export function clampTitle(title: string, fallback: string): string {
  const value = normalizePersianText(title || fallback)
  if (value.length <= 90) return value
  return value.slice(0, 90).replace(/\s+\S*$/, '')
}
