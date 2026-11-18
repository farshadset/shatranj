#!/usr/bin/env node
/**
 * Reads the lag policy back from the moves it acted on.
 *
 * `game_moves.lag_claim_ms` and `lag_refund_ms` are written by the move RPC;
 * this turns them into the two questions the policy was never able to answer:
 * what the browsers actually claimed, and what the bank actually paid. It also
 * replays each seat's bank from the recorded refunds, so a refund that drew
 * more than the bank held — the failure mode the bank exists to prevent —
 * shows up as a number instead of a suspicion.
 *
 * Reads only. Defaults to the local stack; `--production` reads the hosted
 * project from `.env.local.hosted`. That is the only reason to touch hosted
 * from here, and it must stay a read.
 *
 *   node scripts/lag-report.mjs --since=2026-11-01
 *   node scripts/lag-report.mjs --production --since=2026-11-01 --out=lag.html
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const args = process.argv.slice(2)
const production = args.includes('--production')
const sinceArg = args.find((a) => a.startsWith('--since='))
const outArg = args.find((a) => a.startsWith('--out='))
const since = sinceArg
  ? new Date(`${sinceArg.slice('--since='.length)}T00:00:00Z`)
  : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
const outFile = resolve(outArg ? outArg.slice('--out='.length) : 'lag-report.html')

if (Number.isNaN(since.getTime())) {
  console.error('--since must be YYYY-MM-DD')
  process.exit(2)
}

function readEnv(path) {
  const values = {}
  let text = ''
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return values
  }
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq < 0) continue
    values[trimmed.slice(0, eq)] = trimmed.slice(eq + 1).replace(/^["']|["']$/g, '')
  }
  return values
}

const env = production
  ? readEnv(resolve(process.cwd(), '.env.local.hosted'))
  : { ...readEnv(resolve(process.cwd(), '.env.local')), ...process.env }
const url = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL
const key = env.SUPABASE_SERVICE_ROLE_KEY

if (!url || !key) {
  console.error(
    production
      ? 'No SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env.local.hosted'
      : 'No SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env.local'
  )
  process.exit(2)
}

const headers = {
  apikey: key,
  Authorization: `Bearer ${key}`,
  Accept: 'application/json',
}

const PAGE = 1_000
const MAX_ROWS = 100_000

async function fetchMoves() {
  const rows = []
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
    const query = new URLSearchParams({
      select:
        'room_id,ply,created_at,lag_claim_ms,lag_refund_ms,white_time_ms,black_time_ms,games!inner(time_control_ms,increment_ms,opponent_is_bot,correspondence,status)',
      created_at: `gte.${since.toISOString()}`,
      order: 'created_at.asc',
      limit: String(PAGE),
      offset: String(offset),
    })
    const res = await fetch(`${url}/rest/v1/game_moves?${query}`, { headers })
    if (!res.ok) {
      throw new Error(`game_moves read failed: ${res.status} ${await res.text()}`)
    }
    const batch = await res.json()
    rows.push(...batch)
    if (batch.length < PAGE) break
  }
  return rows
}

function quantile(sorted, q) {
  if (sorted.length === 0) return null
  const at = (sorted.length - 1) * q
  const lo = Math.floor(at)
  const hi = Math.ceil(at)
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo))
}

const CLAIM_BUCKETS = [
  [0, 0],
  [1, 50],
  [51, 100],
  [101, 200],
  [201, 400],
  [401, 800],
  [801, 1_500],
  [1_501, Infinity],
]
const REFUND_BUCKETS = [
  [0, 0],
  [1, 100],
  [101, 250],
  [251, 500],
  [501, 750],
  [751, 1_000],
]

function bucketLabel([lo, hi]) {
  if (lo === 0 && hi === 0) return '0'
  if (hi === Infinity) return `${lo}+`
  if (lo === hi) return String(lo)
  return `${lo}–${hi}`
}

function histogram(values, buckets) {
  return buckets.map(([lo, hi]) => ({
    label: bucketLabel([lo, hi]),
    count: values.filter((v) => v >= lo && v <= hi).length,
  }))
}

function gainMs(timeControlMs, incrementMs) {
  const estimatedLengthSec =
    (Math.max(0, timeControlMs) + 40 * Math.max(0, incrementMs)) / 1000
  return Math.round(Math.min(1_000, Math.max(0, (0.4 * estimatedLengthSec + 15) * 10)))
}

/** Replays each seat's bank from the refunds the rows recorded. */
function checkBanks(rows) {
  const seats = new Map()
  for (const row of rows) {
    const game = row.games
    if (!game || game.opponent_is_bot) continue
    const seat = Number(row.ply) % 2 === 1 ? 'white' : 'black'
    const key = `${row.room_id}:${seat}`
    const list = seats.get(key) ?? { rows: [], game }
    list.rows.push(row)
    seats.set(key, list)
  }

  const result = {
    seats: 0,
    unrecorded: 0,
    partialHistory: 0,
    refundAboveClaim: 0,
    refundAboveBank: 0,
    maxOverspend: 0,
    examples: [],
  }

  for (const [key, seat] of seats) {
    seat.rows.sort((a, b) => Number(a.ply) - Number(b.ply))
    // Moves written before the columns were deployed read as zero. A seat whose
    // every row is zero has nothing to replay, and counting it as clean would
    // claim the bank held in a game nobody measured.
    if (
      seat.rows.every(
        (r) => Number(r.lag_claim_ms) === 0 && Number(r.lag_refund_ms) === 0
      )
    ) {
      result.unrecorded += 1
      continue
    }
    // A seat whose first recorded move is not ply 1 or 2 began before the
    // recording did; its opening bank is unknowable, so the replay would
    // invent a violation or hide one. Count it and leave it out.
    if (Number(seat.rows[0].ply) > 2) {
      result.partialHistory += 1
      continue
    }
    result.seats += 1
    const gain = gainMs(seat.game.time_control_ms, seat.game.increment_ms)
    const cap = 7 * gain
    let bank = 3 * gain
    for (const row of seat.rows) {
      const claim = Number(row.lag_claim_ms)
      const refund = Number(row.lag_refund_ms)
      if (refund > claim) result.refundAboveClaim += 1
      const overspend = refund - bank
      if (overspend > 1) {
        result.refundAboveBank += 1
        result.maxOverspend = Math.max(result.maxOverspend, overspend)
        if (result.examples.length < 5) {
          result.examples.push({
            room: row.room_id,
            ply: Number(row.ply),
            claim,
            refund,
            bank,
          })
        }
      }
      bank = Math.min(cap, Math.max(0, bank - refund + gain))
    }
  }
  return result
}

const rows = await fetchMoves()
const human = rows.filter((r) => r.games && !r.games.opponent_is_bot)
const humanClock = human.filter(
  (r) => Number(r.games.time_control_ms) > 0 && !r.games.correspondence
)
const claims = human.map((r) => Number(r.lag_claim_ms))
const claimsPresent = claims.filter((v) => v > 0).sort((a, b) => a - b)
const refunds = humanClock.map((r) => Number(r.lag_refund_ms))
const refundsPresent = refunds.filter((v) => v > 0).sort((a, b) => a - b)

const summary = {
  window: { since: since.toISOString() },
  moves: rows.length,
  humanMoves: human.length,
  humanClockedMoves: humanClock.length,
  claims: {
    reported: claimsPresent.length,
    p50: quantile(claimsPresent, 0.5),
    p90: quantile(claimsPresent, 0.9),
    max: claimsPresent.at(-1) ?? null,
    histogram: histogram(claims, CLAIM_BUCKETS),
  },
  refunds: {
    paid: refundsPresent.length,
    p50: quantile(refundsPresent, 0.5),
    p90: quantile(refundsPresent, 0.9),
    max: refundsPresent.at(-1) ?? null,
    histogram: histogram(refunds, REFUND_BUCKETS),
  },
  bank: checkBanks(rows),
}

function bars(hist, color) {
  const width = 520
  const height = 200
  const pad = 28
  const max = Math.max(1, ...hist.map((b) => b.count))
  const slot = (width - pad * 2) / hist.length
  const rects = hist
    .map((bucket, i) => {
      const h = Math.round(((height - pad * 2) * bucket.count) / max)
      const x = pad + i * slot + slot * 0.15
      const y = height - pad - h
      return `<g>
        <rect x="${x.toFixed(1)}" y="${y}" width="${(slot * 0.7).toFixed(1)}" height="${h}" fill="${color}" rx="2"/>
        <text x="${(x + slot * 0.35).toFixed(1)}" y="${height - pad + 14}" font-size="10" text-anchor="middle" fill="#9ca3af">${bucket.label}</text>
        <text x="${(x + slot * 0.35).toFixed(1)}" y="${y - 4}" font-size="10" text-anchor="middle" fill="#e5e7eb">${bucket.count || ''}</text>
      </g>`
    })
    .join('')
  return `<svg viewBox="0 0 ${width} ${height}" role="img">
    <line x1="${pad}" y1="${height - pad}" x2="${width - pad}" y2="${height - pad}" stroke="#374151"/>
    ${rects}
  </svg>`
}

const noData = (id, text) =>
  `<p id="${id}" class="muted">${text}</p>`

const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>chillichess lag report</title>
<style>
  body { font: 14px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; background:#0b0f14; color:#e5e7eb; margin:32px; }
  h1 { font-size: 18px; font-weight: 600; }
  h2 { font-size: 14px; font-weight: 600; margin-top: 32px; color:#93c5fd; }
  .muted { color:#9ca3af; }
  .grid { display:flex; gap:48px; flex-wrap:wrap; }
  table { border-collapse: collapse; margin-top:8px; }
  td, th { padding:4px 12px 4px 0; text-align:left; }
  th { color:#9ca3af; font-weight:500; }
  .bad { color:#f87171; }
  .ok { color:#34d399; }
</style>
<h1>Lag report</h1>
<p class="muted">Since ${summary.window.since} · ${summary.moves} move rows · ${summary.humanMoves} human · ${summary.humanClockedMoves} human with a clock</p>

<div class="grid">
  <section>
    <h2>What browsers claimed (x-chess-lag)</h2>
    ${claimsPresent.length ? bars(summary.claims.histogram, '#60a5fa') : noData('claims-empty', 'No claimed round trips recorded yet.')}
    <table>
      <tr><th>reported</th><td>${summary.claims.reported}</td></tr>
      <tr><th>p50 / p90 / max</th><td>${summary.claims.p50 ?? '–'} / ${summary.claims.p90 ?? '–'} / ${summary.claims.max ?? '–'} ms</td></tr>
    </table>
  </section>
  <section>
    <h2>What the bank paid (p_lag_refund_ms)</h2>
    ${refundsPresent.length ? bars(summary.refunds.histogram, '#34d399') : noData('refunds-empty', 'No refunded moves recorded yet.')}
    <table>
      <tr><th>paid</th><td>${summary.refunds.paid}</td></tr>
      <tr><th>p50 / p90 / max</th><td>${summary.refunds.p50 ?? '–'} / ${summary.refunds.p90 ?? '–'} / ${summary.refunds.max ?? '–'} ms</td></tr>
    </table>
  </section>
</div>

<h2>Bank replay</h2>
<table>
  <tr><th>seats replayed</th><td>${summary.bank.seats}</td></tr>
  <tr><th>skipped (no lag recorded)</th><td>${summary.bank.unrecorded}</td></tr>
  <tr><th>skipped (game began before recording)</th><td>${summary.bank.partialHistory}</td></tr>
  <tr><th>refund &gt; claim</th><td class="${summary.bank.refundAboveClaim ? 'bad' : 'ok'}">${summary.bank.refundAboveClaim}</td></tr>
  <tr><th>refund &gt; bank</th><td class="${summary.bank.refundAboveBank ? 'bad' : 'ok'}">${summary.bank.refundAboveBank}</td></tr>
  <tr><th>largest overspend</th><td>${summary.bank.maxOverspend} ms</td></tr>
</table>
${summary.bank.examples.length
  ? `<pre>${summary.bank.examples.map((e) => `${e.room} ply ${e.ply}: claim ${e.claim}, refund ${e.refund}, bank ${e.bank}`).join('\n')}</pre>`
  : '<p class="muted">No seat drew more than its bank held.</p>'}
</html>`

writeFileSync(outFile, html)
console.log(JSON.stringify({
  window: summary.window,
  moves: summary.moves,
  humanMoves: summary.humanMoves,
  humanClockedMoves: summary.humanClockedMoves,
  claims: { reported: summary.claims.reported, p50: summary.claims.p50, p90: summary.claims.p90 },
  refunds: { paid: summary.refunds.paid, p50: summary.refunds.p50, p90: summary.refunds.p90 },
  bank: {
    seats: summary.bank.seats,
    unrecorded: summary.bank.unrecorded,
    partialHistory: summary.bank.partialHistory,
    refundAboveClaim: summary.bank.refundAboveClaim,
    refundAboveBank: summary.bank.refundAboveBank,
  },
}, null, 2))
console.log(`\nwrote ${outFile}`)
