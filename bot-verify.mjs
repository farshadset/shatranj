import { chromium } from 'playwright'
const b = await chromium.launch()
const p = await b.newPage({ viewport: { width: 1280, height: 900 } })
await p.goto('http://localhost:3001/bot', { waitUntil:'networkidle' })
await p.locator('[data-testid="bot-level-300"]').click()
await p.waitForURL(/\/online\?room=/,{timeout:60000})
await p.waitForSelector('[data-testid="chess-square-e2"]',{timeout:60000})
await p.waitForTimeout(2500)
console.log('  room:', new URL(p.url()).searchParams.get('room'), '| bot game (isBot expected)')

const piece = async s => await p.locator(`[data-testid="chess-square-${s}"] [data-piece]`).first().getAttribute('data-piece').catch(()=>null)
const all = []; for (const f of 'abcdefgh') for (let r=1;r<=8;r++) all.push(f+r)

for (let ply=0; ply<20; ply++) {
  let done=false
  for (const s of all) {
    const g = await piece(s); if (!g || g !== g.toUpperCase()) continue
    await p.locator(`[data-testid="chess-square-${s}"]`).click()
    const hints = await p.locator('[data-hint="true"]').evaluateAll(ns=>ns.map(n=>n.getAttribute('aria-label')))
    if (!hints.length) continue
    let t=null; for (const h of hints) { const hg=await piece(h); if (hg && hg===hg.toLowerCase()) { t=h; break } }
    t = t ?? hints[0]
    await p.locator(`[data-testid="chess-square-${t}"]`).click()
    await p.waitForTimeout(1500)
    done=true; break
  }
  if (!done) break
  if (await p.locator('[data-testid="own-captured"]').count()) break
}
await p.waitForTimeout(1500)
const r = await p.evaluate(() => {
  const q=id=>document.querySelector(`[data-testid="${id}"]`); const out={}
  for (const s of ['own','opponent']) { const c=q(`${s}-captured`); if(!c){out[s]='no captures';continue}
    const l=q(`${s}-captured-lead`)
    out[s]={ label:c.getAttribute('aria-label'), icons:c.querySelectorAll('img').length, number: l? l.textContent : '(none)' } }
  return out })
console.log('  ', JSON.stringify(r, null, 2).replace(/\n/g,'\n   '))
await p.screenshot({ path: '/tmp/bot-verified.png' })
await b.close()
