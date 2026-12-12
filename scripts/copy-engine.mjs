/**
 * Copies the chess engine out of node_modules and into the repository.
 *
 * The engine is required through a path inside node_modules, and the deployment platform
 * does not follow the package's symlinks when tracing which files a serverless function
 * needs. The result is that the engine is simply absent from production while the game
 * itself works perfectly, and the only evidence is an analysis queue filling with module
 * resolution failures. Nothing in the error mentions packaging, so this makes the files
 * real ones instead.
 *
 * Run before the build. Cheap: a handful of megabytes, and it makes the deployment
 * self-contained rather than dependent on how a tracer resolves links.
 */
import { chmod, cp, mkdir, rm, stat } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const projectRoot = resolve(here, '..')
const source = resolve(projectRoot, 'node_modules', 'stockfish')
const destination = resolve(projectRoot, 'engine')

// Only what is actually loaded. The wrapper resolves a variant name to a file, and this
// application asks for one build — `lite-single` by default, or `single` when
// STOCKFISH_VARIANT=single — so the other two builds come to roughly three hundred
// megabytes that would be traced, uploaded and stored for nothing. The two files below
// are the whole engine as used, and which two they are follows the engine's own choice
// so that the copy and the loader cannot disagree about it.
const needed = ['index.js']

// Copied individually rather than as a directory, so a new variant cannot quietly add
// itself to the deployment by being present in node_modules.
//
// `package.json` is deliberately not copied. The wrapper reads it to turn a variant name
// into a filename, but file tracing does not carry a `package.json` that nothing imports,
// so a copied one would arrive half-used and still fail. The caller names the file
// directly instead and never asks.
const variant = process.env.STOCKFISH_VARIANT === 'single' ? 'single' : 'lite-single'
const binFiles = [`stockfish-19-${variant}.js`, `stockfish-19-${variant}.wasm`]

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function main() {
  if (!(await exists(source))) {
    console.error(
      `[engine] node_modules/stockfish is missing. Run npm install before building.`
    )
    process.exit(1)
  }

  await rm(destination, { recursive: true, force: true })
  await mkdir(destination, { recursive: true })

  for (const entry of needed) {
    const from = resolve(source, entry)
    if (!(await exists(from))) continue
    await cp(from, resolve(destination, entry), {
      recursive: true,
      // Links are dereferenced, which is the whole point: what lands in the repository is
      // the file itself, so the traced output contains no link to follow.
      dereference: true
    })
  }

  // An optional native engine for the server, given as a path to an
  // architecture-specific binary (it is not in the repository). It rides in
  // engine/native/ so the standalone trace that already includes engine/** ships
  // it, and so a deploy without one stays exactly as it is. ENGINE_NATIVE is the
  // runtime switch; unsetting it is the rollback to the WASM pool.
  // `engine-native/stockfish` is the default drop point so a build with no
  // extra flags picks up a binary the deployer left there; the env var wins.
  const nativeSource =
    process.env.STOCKFISH_NATIVE_BINARY?.trim() ||
    resolve(projectRoot, 'engine-native', 'stockfish')
  if (await exists(nativeSource)) {
    const nativeDestination = resolve(destination, 'native')
    await mkdir(nativeDestination, { recursive: true })
    const nativeTarget = resolve(nativeDestination, 'stockfish')
    await cp(nativeSource, nativeTarget)
    await chmod(nativeTarget, 0o755)
    console.info(`[engine] native binary copied from ${nativeSource}`)
  }

  const binDestination = resolve(destination, 'bin')
  await mkdir(binDestination, { recursive: true })
  for (const file of binFiles) {
    const from = resolve(source, 'bin', file)
    if (!(await exists(from))) {
      console.error(`[engine] expected ${file} is missing from node_modules/stockfish/bin`)
      process.exit(1)
    }
    await cp(from, resolve(binDestination, file), { dereference: true })
  }

  // The server's worker-thread entry point. It is plain CommonJS because the
  // production image runs the Next standalone server, where no TypeScript loader
  // exists; the worker loads the two files above by absolute path.
  const workerSource = resolve(projectRoot, 'scripts', 'engine-worker.cjs')
  if (!(await exists(workerSource))) {
    console.error('[engine] scripts/engine-worker.cjs is missing')
    process.exit(1)
  }
  await cp(workerSource, resolve(destination, 'engine-worker.cjs'), { dereference: true })

  // The same build is served to the browser, which runs it in a Web Worker for the
  // analysis board, the live review and above-bot tiers' moves. `public/engine/` is
  // what that worker loads, so it has to exist before the first request reaches it
  // rather than after the next build has been run by hand. It always ships the
  // lite-single build regardless of the server's variant: a phone pays for a download
  // on every visit, and the server's `single` choice is about cold starts, not about
  // what a worker on the device should carry.
  const browserFiles = ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm']
  const publicDestination = resolve(projectRoot, 'public', 'engine')
  await mkdir(publicDestination, { recursive: true })
  for (const file of browserFiles) {
    await cp(resolve(source, 'bin', file), resolve(publicDestination, file), { dereference: true })
  }

  console.log('[engine] copied the engine into engine/ and public/engine/')
}

main().catch((error) => {
  console.error('[engine] copy failed:', error)
  process.exit(1)
})
