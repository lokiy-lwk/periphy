// Renders build/icon.svg to build/icon.png (512x512) and build/icon.ico
// (16, 24, 32, 48, 64, 128 and 256 px, PNG-compressed entries).
//
// Needs the `sharp` devDependency. The ICO container is written here, so no
// other packages are required. Usage: node build/make-icons.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let sharp;
try {
  sharp = (await import('sharp')).default;
} catch {
  console.error('make-icons: the "sharp" package is missing. Run: npm install --save-dev sharp');
  process.exit(1);
}

const dir = dirname(fileURLToPath(import.meta.url));
const svg = readFileSync(join(dir, 'icon.svg'));
const render = (size) => sharp(svg, { density: Math.max(72, Math.ceil((72 * size) / 512) * 2) })
  .resize(size, size)
  .png({ compressionLevel: 9 })
  .toBuffer();

writeFileSync(join(dir, 'icon.png'), await render(512));

const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = await Promise.all(sizes.map(render));

// ICONDIR (6 bytes) + ICONDIRENTRY (16 bytes each) + PNG payloads.
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(0, 0);            // reserved
header.writeUInt16LE(1, 2);            // type: icon
header.writeUInt16LE(sizes.length, 4); // image count
let offset = header.length;
sizes.forEach((size, i) => {
  const e = 6 + 16 * i;
  header.writeUInt8(size >= 256 ? 0 : size, e);     // width (0 means 256)
  header.writeUInt8(size >= 256 ? 0 : size, e + 1); // height
  header.writeUInt8(0, e + 2);                      // palette size
  header.writeUInt8(0, e + 3);                      // reserved
  header.writeUInt16LE(1, e + 4);                   // colour planes
  header.writeUInt16LE(32, e + 6);                  // bits per pixel
  header.writeUInt32LE(images[i].length, e + 8);    // payload size
  header.writeUInt32LE(offset, e + 12);             // payload offset
  offset += images[i].length;
});
writeFileSync(join(dir, 'icon.ico'), Buffer.concat([header, ...images]));

console.log(`make-icons: wrote icon.png (512) and icon.ico (${sizes.join(', ')}) in ${dir}`);
