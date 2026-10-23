import { chromium } from "playwright";

const BASE = "http://localhost:3001";
const USER = `tost${Math.floor(Math.random() * 9000) + 1000}`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

await page.locator("[data-testid='sidebar-signup-btn']").first().click();
await page.waitForTimeout(500);
const nameBox = page.locator("[data-testid='profile-name-input']").first();
await nameBox.fill(USER);
await page.locator("[data-testid='profile-password-input']").first().fill("parol12345");
await page.locator("[data-testid='profile-confirm-password-input']").first().fill("parol12345");
await page.locator("[data-testid='profile-register-btn']").first().click();
await page.waitForSelector("[data-testid='profile-username-value']", { timeout: 12000 });
await page.waitForTimeout(2500);

const strapText = await page
  .locator("[data-testid='profile-joined-banner']")
  .first()
  .innerText();
console.log("strap:", JSON.stringify(strapText));

const friendsTile = await page
  .locator("[data-testid='profile-friends-count-banner']")
  .first()
  .innerText();
console.log("friendsTile:", JSON.stringify(friendsTile));

// reload → joinedAt comes from the friends overview fetch
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(2000);
await page.locator("[data-testid='sidebar-item-profile']").first().click();
await page.waitForTimeout(1500);
console.log("after reload isAuth visible:", await page.locator("[data-testid='profile-username-value']").count());
console.log("after reload strap:", JSON.stringify(await page.locator("[data-testid='profile-joined-banner']").first().innerText().catch(() => "MISSING")));

await browser.close();
console.log("ACCOUNT:", USER);
