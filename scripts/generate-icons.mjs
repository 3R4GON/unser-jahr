// Erzeugt die PWA-Icons in static/icons aus einem SVG-Motiv:  node scripts/generate-icons.mjs
import sharp from 'sharp';
// Polaroid-Motiv: zwei leicht gedrehte Polaroids auf warmem Grund
const art = (size, pad) => {
	const s = size, inner = s - 2 * pad, cx = s / 2;
	const pw = inner * 0.52, ph = pw * 1.2, img = pw * 0.84;
	const card = (dx, rot, color) => {
		const x = cx - pw / 2 + dx * inner, y = s / 2 - ph / 2 + inner * 0.02;
		const m = (pw - img) / 2;
		return `<g transform="rotate(${rot} ${x + pw / 2} ${y + ph / 2})">
			<rect x="${x + 3}" y="${y + 5}" width="${pw}" height="${ph}" fill="#000" opacity=".12" rx="${s * 0.01}"/>
			<rect x="${x}" y="${y}" width="${pw}" height="${ph}" fill="#FFFDF9" rx="${s * 0.01}"/>
			<rect x="${x + m}" y="${y + m}" width="${img}" height="${img}" fill="${color}"/>
			<circle cx="${x + m + img * 0.7}" cy="${y + m + img * 0.32}" r="${img * 0.14}" fill="#F3EEE5" opacity=".85"/>
		</g>`;
	};
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">
		<rect width="${s}" height="${s}" fill="#F3EEE5"/>
		${card(-0.17, -8, '#2F5D50')}
		${card(0.17, 7, '#B4532A')}
	</svg>`;
};
const out = 'static/icons';
await sharp(Buffer.from(art(512, 40))).png().toFile(`${out}/icon-512.png`);
await sharp(Buffer.from(art(512, 40))).resize(192).png().toFile(`${out}/icon-192.png`);
await sharp(Buffer.from(art(512, 110))).png().toFile(`${out}/maskable-512.png`); // Safe Zone: Motiv im inneren 80 %
await sharp(Buffer.from(art(512, 40))).resize(180).png().toFile(`${out}/apple-touch-icon.png`);
console.log('ok');
