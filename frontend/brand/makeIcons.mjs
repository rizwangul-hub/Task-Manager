// Makes every app icon in public/ from logo.png. The words under the mark are left out:
// nobody can read them at icon size, and phones print the app's name below the icon.
// Run from frontend/: node brand/makeIcons.mjs   (borrows sharp from backend/node_modules)
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const sharp = createRequire(new URL('../../backend/package.json', import.meta.url))('sharp');
const file = (path) => fileURLToPath(new URL(path, import.meta.url));
const MARK = { left: 215, top: 107, width: 904, height: 833 };
const SIZE = 1024;

// The mark is much brighter than the dark blue around it, so its blue channel tells the two apart
const { data, info } = await sharp(file('logo.png')).extract(MARK).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
for (let i = 0; i < data.length; i += 4) data[i + 3] = Math.max(0, Math.min(255, (data[i + 2] - 135) * 5));
const mark = await sharp(data, { raw: info }).png().toBuffer();
const back = (radius) => Buffer.from(`<svg width="${SIZE}" height="${SIZE}"><defs><linearGradient id="g" x1="1" y1="0" x2=".35" y2="1"><stop stop-color="#022473"/><stop offset=".55" stop-color="#011850"/><stop offset="1" stop-color="#011546"/></linearGradient></defs><rect width="${SIZE}" height="${SIZE}" rx="${radius}" fill="url(#g)"/></svg>`);

const icon = async (name, size, markWidth, radius) => {
  const art = await sharp(mark).resize(Math.round(SIZE * markWidth)).toBuffer({ resolveWithObject: true });
  const full = await sharp(back(radius)).composite([{
    input: art.data,
    left: Math.round((SIZE - art.info.width) / 2),
    top: Math.round((SIZE - art.info.height) / 2)
  }]).png().toBuffer();
  await sharp(full).resize(size).png({ compressionLevel: 9, palette: size > 64, quality: 95 }).toFile(file(`../public/${name}`));
};

await icon('app-icon-192.png', 192, 0.84, 225);
await icon('app-icon-512.png', 512, 0.84, 225);
// Android cuts these to its own shape, so the colour fills the square and the mark stays in the middle
await icon('app-icon-maskable-512.png', 512, 0.68, 0);
await icon('apple-touch-icon.png', 180, 0.8, 0);
await icon('favicon-32.png', 32, 0.98, 200);
await icon('favicon-48.png', 48, 0.96, 210);
