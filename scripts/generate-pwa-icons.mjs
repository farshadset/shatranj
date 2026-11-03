import sharp from "sharp";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const logo = path.join(root, "public", "icons", "logo", "logo.webp");
const outDir = path.join(root, "public", "icons", "pwa");

// Android maskable icons crop to an inner circle of about 80% of the canvas,
// so the knight must stay well inside that safe zone or the launcher crops it.
// The regular icons keep a little breathing room for the round-mask shape.
const THEME_BG = { r: 2, g: 6, b: 23, alpha: 1 };

async function loadLogoForeground(trims) {
  // The.webp the knight is on carries a plain white background while the site's
  // surfaces are dark with dark slate and light blue strokes; a white square
  // would glare out of any launcher. Making that background transparent means
  // the same source art works everywhere below. Its white is much brighter than
  // anything the knight itself carries, so 210 separates them cleanly.
  const { data, info } = await sharp(logo)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  for (let i = 0; i < data.length; i += 4) {
    if (Math.min(data[i], data[i + 1], data[i + 2]) > 210) {
      data[i + 3] = 0;
    }
  }

  const flattened = await sharp(data, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer();

  return sharp(flattened)
    .resize(trims, trims, { fit: "inside" })
    .png()
    .toBuffer();
}

async function renderSquare(foreground, size, inner) {
  const scaled = await sharp(foreground)
    .resize(Math.round(size * inner), Math.round(size * inner), { fit: "inside" })
    .png()
    .toBuffer();

  await sharp({
    create: { width: size, height: size, channels: 4, background: THEME_BG },
  })
    .composite([{ input: scaled, blend: "over" }])
    .png()
    .toFile(path.join(outDir, `icon-${size}.png`));
}

async function renderApple(foreground, size) {
  const scaled = await sharp(foreground)
    .resize(Math.round(size * 0.82), Math.round(size * 0.82), { fit: "inside" })
    .png()
    .toBuffer();

  const canvas = sharp({
    create: { width: size, height: size, channels: 4, background: THEME_BG },
  });

  await canvas
    .composite([{ input: scaled, blend: "over" }])
    .png()
    .toFile(path.join(root, "public", "apple-icon.png"));
}

fs.mkdirSync(outDir, { recursive: true });

const foreground = await loadLogoForeground(512);

// 0.7 leaves enough of the canvas clear that maskable cropping (the inner 80%)
// never touches the knight; the plain icons sit at 0.8, still clear of the
// round launcher mask which touches roughly the last 8% per side.
await renderSquare(foreground, 512, 0.7);
await renderSquare(foreground, 192, 0.8);

// These two back the <meta>/<link> entries in the root layout. icon.png is the
// 256 favicon the manifest previously pointed at and never had; apple-icon is
// the home-screen tile iOS wants.
await renderSquare(foreground, 256, 0.8);
await renderApple(foreground, 180);

console.log("PWA icons written to", outDir);
