/**
 * Downloads the Maia model and the ONNX Runtime wasm binary.
 *
 * Both are third-party binaries and neither is in version control: the weights are
 * 45MB of GPL-3.0 weights from CSSLab/maia-chess, and committing them would put
 * their licence and their bulk into this repository permanently, since git keeps
 * every version of a file forever. They are fetched instead, and both paths are
 * declared immutable in next.config.js because they change only when the app does.
 *
 * Already-present files are left alone, so this is safe to re-run and cheap to
 * call before every build.
 */

import { mkdir, stat, writeFile, rename, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const here = dirname(fileURLToPath(import.meta.url))
const projectRoot = resolve(here, '..')
const require_ = createRequire(import.meta.url)

/**
 * Sources, with the ONNX model's expected signature recorded so a silent swap to
 * an incompatible file is visible.
 *
 * The model takes `tokens` [1,64,12] plus elo_self and elo_oppo, and returns
 * logits_move over 4352 move slots. Those are Maia-3's inputs: the many separately
 * trained per-Elo weight files published on HuggingFace take lc0's [batch,112,8,8]
 * plane encoding instead and cannot be used here without a rewrite.
 */
const ASSETS = [
  {
    dest: resolve(projectRoot, 'public/models/maia3.onnx'),
    label: 'Maia 3 ONNX weights',
    // Set MAIA_MODEL_URL to point at an internal mirror or a different build.
    url: process.env.MAIA_MODEL_URL ?? '',
    minBytes: 1_000_000,
  },
  {
    dest: resolve(projectRoot, 'public/ort/ort-wasm-simd-threaded.wasm'),
    label: 'onnxruntime wasm binary',
    // Copied out of node_modules, so the version always matches the runtime the
    // app bundles. A hand-pinned URL could drift from the installed runtime.
    fromNodeModule: 'onnxruntime-web/dist/ort-wasm-simd-threaded.wasm',
    minBytes: 1_000_000,
  },
  {
    dest: resolve(projectRoot, 'public/ort/ort-wasm-simd-threaded.mjs'),
    label: 'onnxruntime wasm loader',
    fromNodeModule: 'onnxruntime-web/dist/ort-wasm-simd-threaded.mjs',
    minBytes: 1_000,
  },
]

const exists = async (path) => {
  try {
    return (await stat(path)).size > 0
  } catch {
    return false
  }
}

const fetchTo = async (asset) => {
  await mkdir(dirname(asset.dest), { recursive: true })
  // Downloaded to a temporary name and renamed, so an interrupted fetch cannot
  // leave a truncated file at the real path where it would look present.
  const temp = `${asset.dest}.download`
  const response = await fetch(asset.url)
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText} for ${asset.url}`)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength < asset.minBytes) {
    throw new Error(
      `${asset.label} is ${bytes.byteLength} bytes, expected at least ${asset.minBytes}. ` +
        'The download is probably an error page.'
    )
  }
  await writeFile(temp, bytes)
  await rename(temp, asset.dest)
  return bytes.byteLength
}

const run = async () => {
  for (const asset of ASSETS) {
    if (await exists(asset.dest)) {
      console.log(`ok       ${asset.label} (already present)`)
      continue
    }
    if (asset.fromNodeModule) {
      const source = require_.resolve(asset.fromNodeModule)
      const bytes = await readFile(source)
      await mkdir(dirname(asset.dest), { recursive: true })
      await writeFile(asset.dest, bytes)
      console.log(`fetched  ${asset.label} <- ${asset.fromNodeModule} (${bytes.byteLength} bytes)`)
      continue
    }
    if (!asset.url) {
      console.error(
        `\nMISSING  ${asset.label}\n` +
          `         expected at ${asset.dest}\n` +
          '         This one is not on a public CDN, so it cannot be fetched blindly.\n' +
          '         Place the file there, or set MAIA_MODEL_URL to its location:\n' +
          '           MAIA_MODEL_URL=https://.../maia3.onnx node scripts/fetch-assets.mjs\n'
      )
      process.exitCode = 1
      continue
    }
    try {
      const size = await fetchTo(asset)
      console.log(`fetched  ${asset.label} (${size} bytes)`)
    } catch (error) {
      console.error(`failed   ${asset.label}: ${error.message}`)
      process.exitCode = 1
    }
  }

  if (process.exitCode) {
    console.error(
      '\nThe bot will not load without these. A game against Maia shows the board\n' +
        'but the bot never moves, which looks like a broken app rather than a\n' +
        'missing asset.'
    )
  }
}

run().catch((error) => {
  console.error(error)
  process.exit(1)
})