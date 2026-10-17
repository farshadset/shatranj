import { chromium } from 'playwright';
const b = await chromium.launch();
const p = await b.newPage({ viewport:{width:390,height:844} });
const errs=[]; p.on('pageerror',e=>errs.push(e.message));
await p.goto('http://localhost:3001/?tab=home',{waitUntil:'networkidle'});
await p.waitForTimeout(1200);
const st = () => p.evaluate(()=>({
  footer: document.querySelector('[data-testid^="footer-tab-"][aria-current]')?.dataset.testid?.replace('footer-tab-','') ?? null,
  sidebar: document.querySelector('[data-testid^="sidebar-item-"][aria-current]')?.dataset.testid?.replace('sidebar-item-','') ?? null,
  heads: [...document.querySelectorAll('h1,h2')].map(e=>e.textContent.trim()).slice(0,2),
}));
for (const t of ['profile','puzzle','home','puzzle','profile','home']) {
  await p.click(`[data-testid="footer-tab-${t}"]`);
  await p.waitForTimeout(1200);
  const s = await st();
  console.log(`click ${t.padEnd(8)} ${p.url().replace('http://localhost:3001','').padEnd(16)} footer=${String(s.footer).padEnd(8)} sidebar=${String(s.sidebar).padEnd(9)} ${JSON.stringify(s.heads)}`);
}
console.log('errors:', errs.length?errs:'none');
await b.close();
