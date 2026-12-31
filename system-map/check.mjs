// Plays every story, wish and box at phone sizes. Usage: node check.mjs [folder for pictures]
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
const { chromium } = createRequire(new URL('../../plantjammer-open/package.json', import.meta.url))('playwright')
const page_ = new URL('dist/system-map.html', import.meta.url).href, shots = process.argv[2]
const browser = await chromium.launch(), bad = []
for (const [w, h] of [[390, 664], [375, 600], [430, 800], [1280, 800]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 })
  page.on('pageerror', (e) => bad.push(`${w}: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && bad.push(`${w}: ${m.text()}`))
  page.on('request', (r) => /^https?:/.test(r.url()) && bad.push(`${w}: outside request ${r.url()}`))
  await page.goto(page_)
  await page.evaluate(() => document.fonts.ready)
  const shot = (n) => shots && page.screenshot({ path: `${shots}/${w}-${n}.png` })
  const fits = async (where) => {
    const r = await page.evaluate(() => { const p = document.querySelector('#panel'); return [p.scrollHeight - p.clientHeight, document.documentElement.scrollWidth - innerWidth] })
    if (r[0] > 1 || r[1] > 0) bad.push(`${w}x${h} ${where}: panel too tall by ${r[0]}, page too wide by ${r[1]}`)
  }
  await fits('home'); await shot('home')
  for (const kind of ['story', 'wish']) {
    if (kind === 'wish') { await page.click('[data-do=wishes]'); await fits('wishes'); await shot('wishes') }
    const n = await page.locator(`[data-${kind}]`).count()
    for (let i = 0; i < n; i++) {
      await page.click(`[data-${kind}="${i}"]`)
      for (let s = 0; ; s++) {
        await page.waitForFunction(() => document.querySelector('.node.on'), null, { timeout: 4000 })
        await fits(`${kind} ${i} step ${s}`)
        if (w === 390) await shot(`${kind}${i}-${s}`)
        if (!(await page.locator('[data-do=next]').count())) break
        await page.click('[data-do=next]')
      }
      await page.click('button.x')
    }
    if (kind === 'wish') await page.click('button.x')
  }
  for (const g of await page.locator('.node').all()) {
    const k = await g.getAttribute('data-k')
    await g.click(); await fits(`box ${k}`)
    if (w === 390 || k === 'todos') await shot(`box-${k}`)
  }
  await page.close()
}
await browser.close()
console.log(bad.length ? bad.join('\n') : 'all stories, wishes and boxes fit and play')
process.exit(bad.length ? 1 : 0)
