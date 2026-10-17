import { createDiskNewsStore } from './src/lib/news/disk-store.ts'
import { scrapeArticle } from './src/lib/news/article-scraper.ts'
import { isAllowedImageUrl } from './src/lib/news/image-allowlist.ts'

const store = createDiskNewsStore()
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let totalClaimed = 0
let totalFilled = 0
const failed: string[] = []
for (let round = 1; round <= 20; round += 1) {
  const claimed = await store.claimImageChecks(4, new Date().toISOString())
  if (claimed.length === 0) break
  totalClaimed += claimed.length
  const found: Array<{ key: string; imageUrl: string }> = []
  for (const entry of claimed) {
    try {
      const scraped = await scrapeArticle(entry.link, entry.sourceId)
      if (scraped.heroImage && isAllowedImageUrl(scraped.heroImage)) {
        found.push({ key: entry.key, imageUrl: scraped.heroImage })
      } else {
        failed.push(`${entry.sourceId} (no usable picture)`)
      }
    } catch (error) {
      failed.push(`${entry.sourceId} (${(error as Error).message.slice(0, 40)})`)
    }
    await sleep(1500)
  }
  totalFilled += await store.fillMissingImages(found)
  console.log(`round ${round}: claimed ${claimed.length}, filled so far ${totalFilled}`)
}
console.log(`done: claimed ${totalClaimed}, filled ${totalFilled}`)
console.log('looked at but gave nothing:', failed.length)
for (const note of failed.slice(0, 8)) console.log('  -', note)
