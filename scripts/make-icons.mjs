// Erzeugt die PWA-Icons aus einem SVG. Aufruf: npm run icons
import sharp from 'sharp';

const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#15120f"/>
  <rect x="96" y="120" width="320" height="272" rx="22" fill="none" stroke="#e8a24a" stroke-width="26"/>
  <circle cx="196" cy="208" r="30" fill="#e8a24a"/>
  <path d="M122 366 L218 270 L278 330 L320 288 L392 366 Z" fill="#e8a24a"/>
</svg>`;

for (const size of [192, 512]) {
  await sharp(Buffer.from(svg)).resize(size, size).png().toFile(`public/icon-${size}.png`);
}
console.log('Icons erstellt');
