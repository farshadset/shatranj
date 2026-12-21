import * as tf from '@tensorflow/tfjs'
import * as nsfwjs from 'nsfwjs'
import sharp from 'sharp'
import type { OutputInfo } from 'sharp'
import type { NSFWJS } from 'nsfwjs'

/**
 * Server-side avatar moderation.
 *
 * Runs locally on the upload path, before the bytes reach storage: NSFWJS is
 * already a dependency and its five classes cover the content this app has to
 * refuse in a profile picture. Nothing leaves the server, and a refused image
 * is never written anywhere.
 *
 * The model is a filter, not a guarantee. It is deliberately not trusted on the
 * client: the client can be bypassed by posting to the route directly, so the
 * decision is made here from the same bytes that would have been stored.
 */

/** A single explicit class at this confidence is enough to refuse the upload. */
const EXPLICIT_CLASS_LIMIT = 0.5
/** The two explicit classes are often split; their sum catches the rest. */
const EXPLICIT_COMBINED_LIMIT = 0.6
/**
 * "Sexy" also covers swimwear and shirtless photos, so it is held to a higher
 * bar than pornography: only an almost-certain classification is refused.
 */
const SEXY_LIMIT = 0.85

export type AvatarModerationResult =
  | { allowed: true }
  | { allowed: false; reason: 'explicit'; scores: Record<string, number> }
  | { allowed: false; reason: 'unreadable' }

let modelPromise: Promise<NSFWJS> | null = null

function loadModel(): Promise<NSFWJS> {
  // The midsized model is the accuracy/speed trade the library recommends for
  // uploads: one extra second while warming, then the same inference time.
  //
  // Runs on TensorFlow.js's pure-JavaScript CPU backend rather than the native
  // `tfjs-node` binding. The binding ships for linux x86_64 only and needs AVX, which
  // made the app impossible to build on an ARM machine and impossible to run under
  // Rosetta, for a job that classifies one 256px image per avatar upload. The CPU
  // backend gives the same scores and costs about a second more on that one image.
  modelPromise ??= tf
    .setBackend('cpu')
    .then(() => tf.ready())
    .then(() => nsfwjs.load('MobileNetV2Mid'))
    .catch((error: unknown) => {
      // A failed first load must not pin the route to failure forever.
      modelPromise = null
      throw error
    })
  return modelPromise
}

function scoreOf(
  predictions: Array<{ className: string; probability: number }>,
  className: string,
): number {
  return predictions.find((prediction) => prediction.className === className)
    ?.probability ?? 0
}

export async function moderateAvatarImage(
  bytes: Uint8Array,
): Promise<AvatarModerationResult> {
  // The pixels come from the same upload the route already accepted by file
  // signature. Sharp decodes WebP as well, which tfjs-node alone does not.
  let pixels: { data: Buffer; info: OutputInfo }
  try {
    pixels = await sharp(bytes, { limitInputPixels: 16_000_000 })
      .rotate()
      .flatten({ background: '#ffffff' })
      .removeAlpha()
      // Normalise grayscale and CMYK sources to the three channels the model
      // expects; `removeAlpha` alone leaves those still short of it.
      .toColourspace('srgb')
      .resize(256, 256, { fit: 'inside', withoutEnlargement: true })
      .raw()
      .toBuffer({ resolveWithObject: true })
  } catch {
    return { allowed: false, reason: 'unreadable' }
  }

  const model = await loadModel()
  const tensor = tf.tensor3d(
    new Uint8Array(pixels.data),
    [pixels.info.height, pixels.info.width, pixels.info.channels],
    'int32',
  )

  let predictions: Array<{ className: string; probability: number }>
  try {
    predictions = await model.classify(tensor)
  } finally {
    tensor.dispose()
  }

  const porn = scoreOf(predictions, 'Porn')
  const hentai = scoreOf(predictions, 'Hentai')
  const sexy = scoreOf(predictions, 'Sexy')

  if (
    porn >= EXPLICIT_CLASS_LIMIT ||
    hentai >= EXPLICIT_CLASS_LIMIT ||
    porn + hentai >= EXPLICIT_COMBINED_LIMIT ||
    sexy >= SEXY_LIMIT
  ) {
    return { allowed: false, reason: 'explicit', scores: { porn, hentai, sexy } }
  }

  return { allowed: true }
}
