'use strict'

/*
 * One Stockfish instance inside a worker thread.
 *
 * This file is copied to `engine/engine-worker.cjs` by scripts/copy-engine.mjs. It is
 * deliberately plain CommonJS: the production image runs the Next standalone server,
 * not a TypeScript toolchain, and the worker has to load the Emscripten glue by absolute
 * path. The search protocol below mirrors src/lib/chess/anti-cheat/engine-protocol.ts;
 * keep the two in step when a search option changes.
 */

const { parentPort, workerData } = require('node:worker_threads')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')

const variant = workerData?.variant === 'single' ? 'single' : 'lite-single'
const engineDir = workerData?.engineDir || __dirname
const defaultSearchTimeoutMs = Number(workerData?.searchTimeoutMs) || 30_000

const MATE_CP = 10_000
const MATE_PLY_SPAN = 999
const MATE_CP_FLOOR = MATE_CP - MATE_PLY_SPAN

let activeListener = null
let ccall = null
let busy = false

function signedCp(cp) {
  return Math.max(-MATE_CP, Math.min(MATE_CP, cp))
}

function mateCp(plies) {
  const distance = Math.min(Math.abs(Math.round(plies)), MATE_PLY_SPAN)
  const magnitude = MATE_CP - distance
  return plies >= 0 ? magnitude : -magnitude
}

function parseInfo(line) {
  if (!line.startsWith('info ')) return null
  const tokens = line.trim().split(/\s+/)
  const depthIndex = tokens.indexOf('depth')
  const pvIndex = tokens.indexOf('pv')
  if (depthIndex < 0 || pvIndex < 0) return null
  const uci = tokens[pvIndex + 1]
  if (!uci) return null

  const scoreIndex = tokens.indexOf('score')
  let cp = null
  if (scoreIndex >= 0) {
    const unit = tokens[scoreIndex + 1]
    const value = Number(tokens[scoreIndex + 2])
    if (Number.isFinite(value)) {
      if (unit === 'mate') cp = mateCp(value)
      else if (unit === 'cp') cp = value
    }
  }
  const depth = Number(tokens[depthIndex + 1])
  if (!Number.isFinite(depth) || cp === null) return null

  const multipvIndex = tokens.indexOf('multipv')
  const multipv = multipvIndex >= 0 ? Number(tokens[multipvIndex + 1]) : 1
  return { depth, cp, multipv: Number.isFinite(multipv) ? multipv : 1, uci }
}

function sendCommand(command) {
  setImmediate(() => {
    try {
      ccall('command', null, ['string'], [command], { async: /^go\b/.test(command) })
    } catch {
      // The timeout in the search below turns a dead engine into a rejected task.
    }
  })
}

function runSearch(fen, depth, width = 10, timeoutMs = defaultSearchTimeoutMs) {
  return new Promise((resolvePromise, reject) => {
    const startedAt = Date.now()
    const perDepth = new Map()
    let bestDepth = -1
    let settled = false
    let linesSeen = 0

    const settle = (error) => {
      if (settled) return
      settled = true
      activeListener = null
      if (error) {
        try {
          sendCommand('stop')
        } catch {
          // Already gone.
        }
        reject(error)
        return
      }
      const ranked = (perDepth.get(bestDepth) || []).filter(Boolean)
      resolvePromise({ best: ranked[0] || null, top: ranked.slice(0, width) })
    }

    const timer = setTimeout(() => {
      settle(
        new Error(
          `Stockfish search timed out after ${Date.now() - startedAt}ms ` +
            `for depth ${depth} after ${linesSeen} lines of output ` +
            `(best depth reached: ${bestDepth}).`,
        ),
      )
    }, timeoutMs)

    const settleAndClear = (error) => {
      clearTimeout(timer)
      settle(error)
    }

    const record = (line) => {
      linesSeen += 1
      const parsed = parseInfo(line.trim())
      if (!parsed || parsed.depth < bestDepth) return
      bestDepth = parsed.depth
      const list = perDepth.get(parsed.depth) || []
      list[parsed.multipv - 1] = {
        uci: parsed.uci,
        cp: signedCp(parsed.cp),
        depth: parsed.depth,
      }
      perDepth.set(parsed.depth, list)
    }

    activeListener = (line) => {
      if (line.startsWith('bestmove')) {
        settleAndClear()
        return
      }
      record(line)
    }

    try {
      sendCommand('ucinewgame')
      sendCommand(`setoption name MultiPV value ${Math.max(1, Math.trunc(width))}`)
      sendCommand(`position fen ${fen}`)
      sendCommand(`go depth ${Math.max(1, Math.trunc(depth))}`)
    } catch (error) {
      settleAndClear(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

function runMoveSearch(fen, options, timeoutMs) {
  return new Promise((resolvePromise, reject) => {
    let settled = false
    let uci = null

    const settle = (error) => {
      if (settled) return
      settled = true
      activeListener = null
      if (error) {
        try {
          sendCommand('stop')
        } catch {
          // Already gone.
        }
        reject(error)
        return
      }
      resolvePromise(uci && uci !== '(0000)' ? uci : null)
    }

    const timer = setTimeout(() => {
      settle(new Error(`Stockfish did not answer within ${timeoutMs}ms.`))
    }, timeoutMs)

    const settleAndClear = (error) => {
      clearTimeout(timer)
      settle(error)
    }

    activeListener = (line) => {
      if (!line.startsWith('bestmove')) return
      uci = line.trim().split(/\s+/)[1] || null
      settleAndClear()
    }

    try {
      sendCommand('ucinewgame')
      sendCommand('setoption name MultiPV value 1')
      if (options.elo === null) {
        sendCommand('setoption name UCI_LimitStrength value false')
      } else {
        sendCommand('setoption name UCI_LimitStrength value true')
        sendCommand(`setoption name UCI_Elo value ${Math.trunc(options.elo)}`)
      }
      sendCommand(`position fen ${fen}`)
      sendCommand(
        `go movetime ${Math.max(1, Math.trunc(options.movetimeMs))} ` +
          `depth ${Math.max(1, Math.trunc(options.depth))}`,
      )
    } catch (error) {
      settleAndClear(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

async function loadEngine() {
  const gluePath = resolve(engineDir, `bin/stockfish-19-${variant}.js`)
  const wasmPath = resolve(engineDir, `bin/stockfish-19-${variant}.wasm`)
  const wasmBinary = readFileSync(wasmPath)

  delete require.cache[gluePath]
  // The glue is written for the main thread and for browsers. In a worker it sees
  // `worker_threads.isMainThread === false` and skips its whole factory, so `require`
  // returns an empty object and every search dies on "loadModule is not a function".
  // The flag is writable; claim the main-thread branch just long enough to load it.
  const workerThreads = require('node:worker_threads')
  const wasMainThread = workerThreads.isMainThread
  let loadModule
  try {
    workerThreads.isMainThread = true
    loadModule = require(gluePath)
  } finally {
    workerThreads.isMainThread = wasMainThread
  }
  if (typeof loadModule !== 'function') {
    throw new Error('the engine glue did not export its factory')
  }
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input) => {
    const url =
      typeof input === 'string' ? input : String(input && input.url ? input.url : '')
    if (url.endsWith('.wasm') || url.includes(`stockfish-19-${variant}`)) {
      return new Response(wasmBinary, {
        headers: { 'content-type': 'application/wasm' },
      })
    }
    if (typeof originalFetch === 'function') return originalFetch(input)
    throw new Error(`unexpected fetch during engine load: ${url}`)
  }

  try {
    const locateFile = (path) => (path.endsWith('.wasm') ? wasmPath : gluePath)
    const stageOne = await loadModule({ wasmBinary, locateFile })
    const instance = await stageOne({
      wasmBinary,
      locateFile,
      listener: (line) => {
        if (activeListener) activeListener(line)
      },
    })
    if (typeof instance.ccall !== 'function') {
      throw new Error('the engine loaded but exposes no call interface')
    }
    ccall = instance.ccall
  } finally {
    globalThis.fetch = originalFetch
  }
}

if (!parentPort) {
  throw new Error('engine-worker.cjs must be started as a worker thread')
}

parentPort.on('message', async (message) => {
  if (!message || typeof message !== 'object') return
  if (message.type === 'shutdown') {
    process.exit(0)
    return
  }
  if (message.type !== 'task') return
  if (busy) {
    parentPort.postMessage({
      type: 'result',
      id: message.id,
      ok: false,
      error: 'engine worker is already searching',
    })
    return
  }

  busy = true
  try {
    let result
    if (message.kind === 'search') {
      result = await runSearch(
        String(message.fen || ''),
        Number(message.depth) || 8,
        Number(message.width) || 10,
        Number(message.timeoutMs) || defaultSearchTimeoutMs,
      )
    } else if (message.kind === 'move') {
      result = {
        uci: await runMoveSearch(
          String(message.fen || ''),
          message.options || {},
          Number(message.timeoutMs) || defaultSearchTimeoutMs,
        ),
      }
    } else {
      throw new Error(`unknown engine task: ${String(message.kind)}`)
    }
    parentPort.postMessage({ type: 'result', id: message.id, ok: true, result })
  } catch (error) {
    parentPort.postMessage({
      type: 'result',
      id: message.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    })
  } finally {
    busy = false
  }
})

loadEngine()
  .then(() => parentPort.postMessage({ type: 'ready' }))
  .catch((error) => {
    parentPort.postMessage({
      type: 'fatal',
      error: error instanceof Error ? error.message : String(error),
    })
    setTimeout(() => process.exit(1), 0)
  })
