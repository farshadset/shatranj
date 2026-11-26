/**
 * Recompute every account that asked for its imported games to count.
 *
 * The merge was display-only before this feature: the stored rating stayed at the
 * site-only number. Accounts that had already turned the toggle on therefore need one
 * pass after the migration and the code that can write the merge, or they keep the old
 * number until their next import.
 *
 * Safe to run more than once. `recomputeMergedRatings` restores the site-only base from
 * `player_rating_merge_adjustments` before applying the provider numbers, so a second run
 * writes the same rows instead of adding the contribution twice.
 *
 *   npx tsx scripts/recompute-merged-ratings.mts
 *   npx tsx scripts/recompute-merged-ratings.mts farshad_setayesh_shu
 */
import fs from 'node:fs'

// tsx does not read `.env.local` the way `next dev` does, and the persistence layer
// opens its client from those keys, so the file is loaded by hand first.
for (const line of fs.readFileSync('.env.local', 'utf8').split('\n')) {
  const match = line.match(/^(\w+)=(.*)$/)
  if (match && !process.env[match[1]]) {
    process.env[match[1]] = match[2].replace(/^"|"$/g, '')
  }
}

import { getSupabaseAdmin } from '../src/lib/profile/supabase-persistence'
import { recomputeMergedRatings } from '../src/lib/sync/rating-merge'

async function ownersToRecompute(): Promise<string[]> {
  const explicit = process.argv.slice(2).map((owner) => owner.trim().toLowerCase()).filter(Boolean)
  if (explicit.length > 0) return [...new Set(explicit)]

  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('No admin client; check .env.local')

  const { data, error } = await admin
    .from('account_links')
    .select('owner_username')
    .eq('merge_history', true)
  if (error) throw new Error(error.message)

  return [
    ...new Set(
      ((data ?? []) as Array<{ owner_username: string | null }>)
        .map((row) => (row.owner_username ?? '').trim().toLowerCase())
        .filter(Boolean)
    ),
  ]
}

async function main(): Promise<void> {
  const owners = await ownersToRecompute()
  if (owners.length === 0) {
    console.log('no merge-enabled accounts')
    return
  }

  let failed = 0
  for (const owner of owners) {
    const ok = await recomputeMergedRatings(owner)
    if (!ok) failed += 1
    console.log(ok ? 'recomputed' : 'skipped', owner)
  }

  console.log(`${owners.length - failed}/${owners.length} recomputed`)
  if (failed > 0) process.exitCode = 1
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
