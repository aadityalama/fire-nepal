/**
 * Local UI smoke: Signup AvatarUploadZone optimizes a large PNG and rejects bad types.
 * Requires `next start` (or dev) on PORT (default 3000).
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { writeFileSync, unlinkSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import sharp from "sharp";

const base = process.env.BASE_URL || "http://127.0.0.1:3000";
const dir = mkdtempSync(join(tmpdir(), "fn-avatar-"));
const largePng = join(dir, "large.png");
const badFile = join(dir, "bad.txt");

await sharp({
  create: {
    width: 1600,
    height: 1200,
    channels: 4,
    background: { r: 16, g: 185, b: 129, alpha: 0.4 },
  },
})
  .png()
  .toFile(largePng);
writeFileSync(badFile, "not an image");

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const errors = [];

try {
  await page.goto(`${base}/signup`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.waitForSelector('input[type="file"]', { timeout: 30_000 });

  // Invalid format
  await page.setInputFiles('input[type="file"]', badFile);
  await page.waitForTimeout(500);
  const badMsg = await page.locator("text=Use JPG, PNG, or WEBP").first().isVisible().catch(() => false);
  assert.equal(badMsg, true, "invalid format should show error");

  // Large transparent PNG → optimized preview
  await page.setInputFiles('input[type="file"]', largePng);
  await page.waitForSelector('img[alt="Profile photo preview"]', { timeout: 30_000 });
  const status = await page.locator("text=/Optimized/i").first().textContent({ timeout: 15_000 });
  assert.match(String(status), /Optimized/i);
  const src = await page.locator('img[alt="Profile photo preview"]').getAttribute("src");
  assert.ok(src?.startsWith("data:image/webp"), `expected webp data URL, got ${src?.slice(0, 40)}`);
  console.log("PASS signup avatar optimize:", status);
} catch (e) {
  errors.push(e);
} finally {
  await browser.close();
  try {
    unlinkSync(largePng);
    unlinkSync(badFile);
  } catch {
    /* */
  }
}

if (errors.length) {
  console.error(errors[0]);
  process.exit(1);
}
