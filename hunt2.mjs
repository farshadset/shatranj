import { chromium } from 'playwright'
const b = await chromium.launch()
const p = await b.newPage({ viewport: { width: 1280, height: 900 } })
await p.goto('http://localhost:3001/bot', { waitUntil:'networkidle' })
await p.locator('[data-testid="bot-level-300"]').click()
await p.waitForURL(/\/online\?room=/,{timeout:60000})
await p.waitForSelector('[data-testid="chess-square-e2"]',{timeout:60000})
await p.waitForTimeout(2500)

const piece = async s => await p.locator(`[data-testid="chess-square-${s}"] [data-piece]`).first().getAttribute('data-piece').catch(()=>null)
console.log('  e2=%j e7=%j', await piece('e2'), await piece('e7'))

const FILES='abcdefgh'
const all = []; for (const f of FILES) for (let r=1;r<=8;r++) all.push(f+r)

for (let ply=0; ply<14; ply++) {
  if (await p.locator('[data-testid="own-captured"]').count()) break
  let done=false
  for (const s of all) {
    const g = await piece(s); if (!g || g !== g.toUpperCase()) continue
    await p.locator(`[data-testid="chess-square-${s}"]`).click()
    const hints = await p.locator('[data-hint="true"]').evaluateAll(ns=>ns.map(n=>n.getAttribute('aria-label')))
    if (!hints.length) continue
    let target = null
    for (const h of hints) { const hg = await piece(h); if (hg && hg === hg.toLowerCase()) { target = h; break } }
    target = target ?? hints[0]
    await p.locator(`[data-testid="chess-square-${target}"]`).click()
    console.log(`  ply ${ply}: ${g} ${s}-${target}${await piece(target)?'':''}`)
    done = true; break
  }
  if (!done) break
  await p.waitForTimeout(1700)
}
await p.waitForTimeout(2000)
const r = await p.evaluate(() => {
  const q=id=>document.querySelector(`[data-testid="${id}"]`); const out={}
  for (const s of ['own','opponent']) { const c=q(`${s}-captured`); if(!c){out[s]=null;continue}
    const n=q(`${s}-name`).getBoundingClientRect(), cr=c.getBoundingClientRect(), st=q(`player-strip-${s}`).getBoundingClientRect()
    out[s]={label:c.getAttribute('aria-label'), belowName:cr.top>=n.bottom-1, insideStrip:cr.bottom<=st.bottom+1} }
  return out })
console.log('  ', JSON.stringify(r))
await p.screenshot({ path: '/tmp/bot-capture.png' })
await b.close()
