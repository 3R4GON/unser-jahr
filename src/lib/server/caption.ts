/**
 * Beschriftung für Bilder auf HA-Displays: Titel (Handschrift) und optional „März 2026 · Sam“
 * am unteren Rand über einem dunklen Verlauf.
 *
 * Der Text wird mit fontkit in Vektorpfade umgewandelt und als SVG über das Bild gelegt –
 * dadurch braucht der Container keine Systemschriften, und Titel landen nie als Text im SVG
 * (keine SVG-/XML-Injection möglich).
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import * as fontkit from 'fontkit';

const require = createRequire(import.meta.url);
const fontFile = (pkg: string, file: string) => path.join(path.dirname(require.resolve(`${pkg}/package.json`)), 'files', file);

let fonts: { hand: fontkit.Font; sans: fontkit.Font } | null = null;
function load() {
	fonts ??= {
		hand: fontkit.create(fs.readFileSync(fontFile('@fontsource/caveat', 'caveat-latin-700-normal.woff'))),
		sans: fontkit.create(fs.readFileSync(fontFile('@fontsource/dm-sans', 'dm-sans-latin-400-normal.woff')))
	};
	return fonts;
}

/** Zeichen ohne Glyphe (Emoji, fremde Schriften) und Steuerzeichen entfernen, Leerraum glätten */
function printable(font: fontkit.Font, text: string) {
	return [...text.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, ' ')]
		.filter((ch) => ch === ' ' || font.glyphForCodePoint(ch.codePointAt(0)!).id !== 0)
		.join('')
		.replace(/\s+/g, ' ')
		.trim();
}

const widthOf = (font: fontkit.Font, text: string, size: number) =>
	(font.layout(text).positions.reduce((s, p) => s + p.xAdvance, 0) * size) / font.unitsPerEm;

/** Text so verkleinern (bis 65 %) und notfalls mit „…“ kürzen, dass er in maxWidth passt */
function fit(font: fontkit.Font, text: string, size: number, maxWidth: number) {
	let s = size;
	while (s > size * 0.65 && widthOf(font, text, s) > maxWidth) s -= 1;
	if (widthOf(font, text, s) <= maxWidth) return { text, size: s };
	let t = [...text];
	while (t.length > 1 && widthOf(font, t.join('').trimEnd() + '…', s) > maxWidth) t = t.slice(0, -1);
	return { text: t.join('').trimEnd() + '…', size: s };
}

/** SVG-Pfad (d) für eine Zeile ab x, Grundlinie y */
function pathFor(font: fontkit.Font, text: string, size: number, x: number, y: number) {
	const k = size / font.unitsPerEm;
	const run = font.layout(text);
	let pen = 0;
	let d = '';
	run.glyphs.forEach((g, i) => {
		const pos = run.positions[i];
		d += g.path.scale(k, -k).translate(x + (pen + pos.xOffset) * k, y - pos.yOffset * k).toSVG();
		pen += pos.xAdvance;
	});
	return d;
}

export type CaptionMode = 'title' | 'full';

/**
 * Overlay als SVG in Bildgröße – oder null, wenn nichts zu schreiben ist
 * (Modus „title“ ohne Titel).
 */
export function captionSvg(w: number, h: number, mode: CaptionMode, title: string | null, sub: string) {
	const { hand, sans } = load();
	const base = Math.min(w, h);
	const pad = Math.round(base * 0.05);
	const maxWidth = w - 2 * pad;
	const t = title ? printable(hand, title) : '';
	const s = mode === 'full' ? printable(sans, sub) : '';
	if (!t && !s) return null;

	const line2 = s ? fit(sans, s, Math.max(11, Math.round(base * 0.042)), maxWidth) : null;
	const line1 = t ? fit(hand, t, Math.max(16, Math.round(base * 0.09)), maxWidth) : null;
	const y2 = h - pad;
	const y1 = line2 ? y2 - Math.round(line2.size * 1.45) : y2;
	const top = (line1 ? y1 - line1.size : y2 - (line2?.size ?? 0)) - pad;
	const band = Math.max(0, h - top);

	const parts = [
		`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">`,
		`<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="0.45" stop-color="#000" stop-opacity="0.45"/><stop offset="1" stop-color="#000" stop-opacity="0.72"/></linearGradient></defs>`,
		`<rect x="0" y="${h - band}" width="${w}" height="${band}" fill="url(#g)"/>`
	];
	if (line1) parts.push(`<path d="${pathFor(hand, line1.text, line1.size, pad, y1)}" fill="#fff"/>`);
	if (line2) parts.push(`<path d="${pathFor(sans, line2.text, line2.size, pad, y2)}" fill="#fff" fill-opacity="0.88"/>`);
	parts.push('</svg>');
	return Buffer.from(parts.join(''));
}
