import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface, type Interface as ReadlineInterface } from 'node:readline'

/**
 * A native Stockfish process, spoken to over UCI.
 *
 * The WASM engine is the default because it is the same build the browser runs and
 * it needs no per-architecture binary. Native is the faster option when a binary
 * for the server's architecture is supplied: one child process per pool slot, the
 * same UCI commands the worker protocol sends, and the same result shape, so the
 * pool and everything above it do not know which engine answered.
 *
 * Rollback is configuration, not code: `ENGINE_NATIVE` unset returns the process
 * to the WASM worker pool. Answers are cached under a variant name that includes
 * the native engine's own name, so native and WASM answers never mix.
 *
 * The binary is started with inherited environment and no shell. It is a trusted
 * executable path from configuration, never user input.
 */

export interface NativeRankedMove {
  uci: string
  cp: number
  depth: number
}

export interface NativeSearchResult {
  best: NativeRankedMove | null
  top: NativeRankedMove[]
}

export interface NativeMoveResult {
  uci: string | null
}

const MATE_CP = 10_000
const MATE_PLY_SPAN = 999

function signedCp(cp: number): number {
  return Math.max(-MATE_CP, Math.min(MATE_CP, cp))
}

/** A mate distance as a centipawn value the review already understands. */
function mateCp(plies: number): number {
  const distance = Math.min(Math.abs(Math.round(plies)), MATE_PLY_SPAN)
  const magnitude = MATE_CP - distance
  return plies >= 0 ? magnitude : -magnitude
}

interface ParsedInfo {
  depth: number
  multipv: number
  uci: string
  cp: number
}

/** One `info` line, or null when it carries no usable score and line. */
function parseInfo(line: string): ParsedInfo | null {
  if (!line.startsWith('info ')) return null
  const tokens = line.trim().split(/\s+/)
  const depthIndex = tokens.indexOf('depth')
  const pvIndex = tokens.indexOf('pv')
  if (depthIndex < 0 || pvIndex < 0) return null
  const uci = tokens[pvIndex + 1]
  if (!uci) return null

  const scoreIndex = tokens.indexOf('score')
  let cp: number | null = null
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
  const multipv = multipvIndex >= 0 ? Number(tokens[multipvIndex + 1]) || 1 : 1
  return { depth, multipv, uci, cp: signedCp(cp) }
}

export class NativeEngine {
  private readonly child: ChildProcessWithoutNullStreams
  private readonly reader: ReadlineInterface
  private listener: ((line: string) => void) | null = null
  private failure: Error | null = null
  private killed = false

  constructor(
    binaryPath: string,
    private readonly onExit: (error: Error) => void,
  ) {
    this.child = spawn(binaryPath, [], { stdio: ['pipe', 'pipe', 'pipe'] })
    this.reader = createInterface({ input: this.child.stdout })
    this.reader.on('line', (line) => {
      this.listener?.(line)
    })
    // The engine's own diagnostics are not the site's; keep them out of stdout.
    this.child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString().trim()
      if (text) console.warn('[engine:native]', text)
    })
    this.child.on('error', (error) => this.fail(error))
    // A broken pipe on stdin is emitted here, and an unhandled 'error' event
    // on a stream would take the whole process down.
    this.child.stdin.on('error', (error) => this.fail(error))
    this.child.on('exit', (code, signal) => {
      if (this.killed) return
      this.fail(new Error(`native engine exited (code ${code ?? 'null'}, signal ${signal ?? 'none'})`))
    })
  }

  private fail(error: Error): void {
    if (this.failure) return
    this.failure = error
    this.onExit(error)
  }

  private write(command: string): void {
    if (this.failure) throw this.failure
    this.child.stdin.write(`${command}\n`)
  }

  /**
   * Waits for a line, running `onLine` for every line seen first.
   *
   * One listener is enough because the pool gives a slot one task at a time; a
   * second concurrent search on one process would interleave its output.
   */
  private waitFor(
    predicate: (line: string) => boolean,
    timeoutMs: number,
    onLine?: (line: string) => void,
  ): Promise<void> {
    return new Promise((resolvePromise, rejectPromise) => {
      if (this.failure) {
        rejectPromise(this.failure)
        return
      }
      let settled = false
      const cleanup = () => {
        clearTimeout(timer)
        if (this.listener === listener) this.listener = null
      }
      const listener = (line: string) => {
        if (settled) return
        onLine?.(line)
        if (!predicate(line)) return
        settled = true
        cleanup()
        resolvePromise()
      }
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        cleanup()
        rejectPromise(new Error(`native engine did not answer within ${timeoutMs}ms`))
      }, timeoutMs)
      this.listener = listener
    })
  }

  /**
   * Waits for a line while sending the commands that should produce it.
   *
   * The wait is set up first so a fast engine cannot answer before anybody is
   * listening, and a write that fails is reported after the wait is settled -
   * otherwise its rejected promise would be left unhandled.
   */
  private async run(
    predicate: (line: string) => boolean,
    commands: string[],
    timeoutMs: number,
    onLine?: (line: string) => void,
  ): Promise<void> {
    const done = this.waitFor(predicate, timeoutMs, onLine)
    try {
      for (const command of commands) this.write(command)
    } catch (error) {
      await done.catch(() => undefined)
      throw error
    }
    await done
  }

  /** The UCI handshake. Resolves once the engine has said it is ready. */
  async start(timeoutMs = 15_000): Promise<void> {
    await this.run((line) => line.trim() === 'uciok', ['uci'], timeoutMs)
    await this.run((line) => line.trim() === 'readyok', ['isready'], timeoutMs)
  }

  /**
   * A fixed-depth search with MultiPV, shaped like the worker's answer.
   *
   * The deepest completed depth is the one reported, exactly as the worker does:
   * a shallower line is not an answer to the depth that was asked for.
   */
  async search(fen: string, depth: number, width: number, timeoutMs: number): Promise<NativeSearchResult> {
    const perDepth = new Map<number, Array<NativeRankedMove | undefined>>()
    let bestDepth = -1
    const requestedDepth = Math.max(1, Math.trunc(depth))
    const multiPv = Math.max(1, Math.trunc(width))
    await this.run(
      (line) => line.startsWith('bestmove'),
      [
        'ucinewgame',
        `setoption name MultiPV value ${multiPv}`,
        `position fen ${fen}`,
        `go depth ${requestedDepth}`,
      ],
      timeoutMs,
      (line) => {
        const parsed = parseInfo(line)
        if (!parsed || parsed.depth < bestDepth) return
        bestDepth = parsed.depth
        const list = perDepth.get(parsed.depth) ?? []
        list[parsed.multipv - 1] = { uci: parsed.uci, cp: parsed.cp, depth: parsed.depth }
        perDepth.set(parsed.depth, list)
      },
    )

    const ranked = (perDepth.get(bestDepth) ?? []).filter(
      (entry): entry is NativeRankedMove => Boolean(entry),
    )
    return { best: ranked[0] ?? null, top: ranked.slice(0, multiPv) }
  }

  /** The engine's move for a position, with optional strength limiting. */
  async move(
    fen: string,
    options: { elo?: number | null; movetimeMs?: number; depth?: number },
    timeoutMs: number,
  ): Promise<NativeMoveResult> {
    let uci: string | null = null
    const movetime = Math.max(1, Math.trunc(options.movetimeMs ?? 1000))
    const depth = Math.max(1, Math.trunc(options.depth ?? 12))
    const strength =
      options.elo === null || options.elo === undefined
        ? ['setoption name UCI_LimitStrength value false']
        : [
            'setoption name UCI_LimitStrength value true',
            `setoption name UCI_Elo value ${Math.trunc(options.elo)}`,
          ]
    await this.run(
      (line) => line.startsWith('bestmove'),
      [
        'ucinewgame',
        'setoption name MultiPV value 1',
        ...strength,
        `position fen ${fen}`,
        `go movetime ${movetime} depth ${depth}`,
      ],
      timeoutMs,
      (line) => {
        if (!line.startsWith('bestmove')) return
        uci = line.trim().split(/\s+/)[1] ?? null
      },
    )
    return { uci: uci && uci !== '(0000)' ? uci : null }
  }

  /** Stops the process for good. The pool calls this when a slot is dropped. */
  kill(): void {
    if (this.killed) return
    this.killed = true
    this.listener = null
    try {
      this.child.kill('SIGKILL')
    } catch {
      // Already gone.
    }
  }
}
