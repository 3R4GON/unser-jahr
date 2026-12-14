import fs from 'node:fs';
import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import { absolutePath, derivedRel } from './photos';
import { monthName, possessive } from '#lib/months.ts';
import type { YearReview } from './review';
import type { YearPlaces } from './year-map';
import { drawPlacesLegend, drawPlacesMap } from './pdf-map';

const require = createRequire(import.meta.url);
const font = (pkg: string, file: string) => fs.readFileSync(require.resolve(`${pkg}/files/${file}`));
let fonts: Record<'sans' | 'sansBold' | 'hand' | 'handBold', Buffer> | null = null;

/** Neues PDF mit den App-Schriften; `done` liefert den Buffer nach `doc.end()`. */
export function createPdf(size: PDFKit.PDFDocumentOptions['size'], title: string, margin = 0) {
	fonts ??= {
		sans: font('@fontsource/dm-sans', 'dm-sans-latin-400-normal.woff'),
		sansBold: font('@fontsource/dm-sans', 'dm-sans-latin-700-normal.woff'),
		hand: font('@fontsource/caveat', 'caveat-latin-500-normal.woff'),
		handBold: font('@fontsource/caveat', 'caveat-latin-700-normal.woff')
	};
	const doc = new PDFDocument({ size, margin, autoFirstPage: false, info: { Title: title, Author: 'Unser Jahr', Creator: 'Unser Jahr' }, lang: 'de-DE' });
	for (const [name, data] of Object.entries(fonts)) doc.registerFont(name, data);
	const chunks: Buffer[] = [];
	doc.on('data', (c: Buffer) => chunks.push(c));
	const done = new Promise<Buffer>((res, rej) => {
		doc.on('end', () => res(Buffer.concat(chunks)));
		doc.on('error', rej);
	});
	return { doc, done };
}

const C = { bg: '#F3EEE5', paper: '#FFFDF9', ink: '#26221D', muted: '#5E554C', line: '#D6CEC0' };
const A4 = { w: 595.28, h: 841.89 };
const M = 48; // Rand

/** Die eingebetteten Schriften enthalten nur lateinische Zeichen – Emojis u. Ä. würden als Kästchen erscheinen. */
export const clean = (s: string) => s.replace(/[^\u0000-ɏ‐-‧‰-›€\n]/gu, '').replace(/[ \t]+/g, ' ').trim();

async function jpeg(photoId: string, width: number) {
	const file = absolutePath(derivedRel(photoId, width > 700 ? 'large' : 'thumb'));
	try {
		return await sharp(file).resize({ width: Math.round(width * 2), withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
	} catch {
		return null; // Variante fehlt → Platzhalter
	}
}

const REACTION_WORDS: Record<string, string> = { '❤️': 'Herz', '🥹': 'gerührt', '😂': 'Lachen', '😮': 'Staunen', '👍': 'Daumen hoch' };

/** Erzeugt das Jahres-PDF und liefert es als Buffer. */
export async function renderYearPdf(r: YearReview, places?: YearPlaces): Promise<Buffer> {
	const { doc, done } = createPdf('A4', `Unser Jahr ${r.year} – ${r.group.name}`, M);

	let pageNo = 0;
	// Jede Seite – auch die, die pdfkit beim Textumbruch selbst anlegt – bekommt Hintergrund und Fußzeile
	doc.on('pageAdded', () => {
		pageNo++;
		const { x, y } = doc;
		doc.save();
		doc.rect(0, 0, A4.w, A4.h).fill(C.bg);
		doc.restore();
		// Fußzeile liegt im unteren Rand – dort würde pdfkit sonst automatisch eine neue Seite beginnen
		const bottom = doc.page.margins.bottom;
		doc.page.margins.bottom = 0;
		doc.font('sans').fontSize(8).fillColor(C.muted);
		doc.text(`Unser Jahr ${r.year} · ${clean(r.group.name)} · ${pageNo}`, M, A4.h - 30, { width: A4.w - 2 * M, align: 'center', lineBreak: false });
		doc.page.margins.bottom = bottom;
		doc.fillColor(C.ink);
		doc.x = x;
		doc.y = y;
	});
	const newPage = () => doc.addPage();

	/** Polaroid mit Bild (zugeschnitten), Bildunterschrift; gibt die Gesamthöhe zurück. */
	async function polaroid(x: number, y: number, w: number, imgH: number, photoId: string | undefined, caption: string, sub: string) {
		const pad = Math.max(6, w * 0.035);
		const capH = 34;
		const h = pad + imgH + capH + 6;
		doc.save();
		doc.rect(x + 1.5, y + 2.5, w, h).fillOpacity(0.12).fill('#000');
		doc.restore();
		doc.rect(x, y, w, h).fill(C.paper);
		const buf = photoId ? await jpeg(photoId, w) : null;
		doc.save();
		doc.rect(x + pad, y + pad, w - 2 * pad, imgH).clip();
		if (buf) doc.image(buf, x + pad, y + pad, { cover: [w - 2 * pad, imgH], align: 'center', valign: 'center' });
		else doc.rect(x + pad, y + pad, w - 2 * pad, imgH).fill('#8E9DAE');
		doc.restore();
		doc.fillColor(C.ink).font('hand').fontSize(Math.min(20, w / 11));
		doc.text(clean(caption) || ' ', x + pad, y + pad + imgH + 5, { width: w - 2 * pad, height: 20, ellipsis: true, lineBreak: false });
		doc.font('sans').fontSize(7.5).fillColor(C.muted);
		doc.text(clean(sub), x + pad, y + pad + imgH + 24, { width: w - 2 * pad, lineBreak: false, ellipsis: true });
		doc.fillColor(C.ink);
		return h;
	}

	// ---------- Deckblatt ----------
	newPage();
	doc.font('hand').fontSize(40).fillColor(C.muted).text('Unser Jahr', M, 120, { width: A4.w - 2 * M, align: 'center' });
	doc.font('sansBold').fontSize(110).fillColor(C.ink).text(String(r.year), M, 160, { width: A4.w - 2 * M, align: 'center', characterSpacing: -4 });
	doc.font('hand').fontSize(30).text(clean(r.group.name), M, 300, { width: A4.w - 2 * M, align: 'center' });
	doc.font('sans').fontSize(11).fillColor(C.muted).text(clean(r.members.map((m) => m.name).join(' · ')), M, 345, { width: A4.w - 2 * M, align: 'center' });
	const statLine = r.months.length
		? `${r.stats.months} ${r.stats.months === 1 ? 'Monat' : 'Monate'} · ${r.stats.photos} ${r.stats.photos === 1 ? 'Bild' : 'Bilder'} · ${r.stats.complete} vollständig`
		: 'Noch keine aufgedeckten Monate';
	doc.text(statLine, M, 362, { width: A4.w - 2 * M, align: 'center' });
	// Collage aus bis zu sechs Hauptbildern
	const covers = r.months.flatMap((m) => m.people.filter((p) => p.main).slice(0, 1).map((p) => ({ id: p.main!.id, label: monthName(m.month) }))).slice(0, 6);
	const cw = 140;
	const cols = Math.min(3, covers.length);
	const startX = (A4.w - (cols * cw + (cols - 1) * 22)) / 2;
	for (let i = 0; i < covers.length; i++) {
		const col = i % 3;
		const row = Math.floor(i / 3);
		const x = startX + col * (cw + 22);
		const y = (covers.length > 3 ? 400 : 430) + row * 192;
		doc.save();
		doc.rotate([-3, 2, -1.5, 2.5, -2, 1.5][i], { origin: [x + cw / 2, y + 90] });
		await polaroid(x, y, cw, 140, covers[i].id, covers[i].label, '');
		doc.restore();
	}
	if (r.hiddenMonths) {
		doc.page.margins.bottom = 0; // Text liegt im unteren Rand – keine automatische neue Seite
		doc.font('sans').fontSize(9).fillColor(C.muted);
		doc.text(
			`${r.hiddenMonths} ${r.hiddenMonths === 1 ? 'Monat ist' : 'Monate sind'} nicht enthalten, weil dein eigenes Bild dafür noch fehlt.`,
			M,
			A4.h - 52,
			{ width: A4.w - 2 * M, align: 'center', lineBreak: false }
		);
		doc.page.margins.bottom = M;
	}

	// ---------- Lieblingsbilder ----------
	if (r.favorites.length) {
		newPage();
		doc.font('hand').fontSize(34).fillColor(C.ink).text(r.favorites.length === 1 ? 'Mein Lieblingsbild' : 'Unsere Lieblingsbilder', M, 70, { width: A4.w - 2 * M, align: 'center' });
		const n = Math.min(r.favorites.length, 4);
		const fw = n === 1 ? 320 : 230;
		const fcols = Math.min(2, n);
		const fx = (A4.w - (fcols * fw + (fcols - 1) * 30)) / 2;
		for (let i = 0; i < n; i++) {
			const f = r.favorites[i];
			const x = fx + (i % fcols) * (fw + 30);
			const y = 140 + Math.floor(i / fcols) * (fw + 70);
			doc.save();
			doc.rotate([-2, 1.5, 1, -1.5][i], { origin: [x + fw / 2, y + fw / 2] });
			const who = f.isMe ? 'Meine Wahl' : `${possessive(f.name)} Wahl`;
			await polaroid(x, y, fw, fw - 20, f.photoId, who, `${monthName(f.month)}${f.title ? ` · ${f.title}` : ''}`);
			doc.restore();
		}
	}

	// ---------- Karte des Jahres ----------
	if (places?.places.length) {
		newPage();
		const mapY = M + 60;
		const mapH = 470;
		const ok = await drawPlacesMap(doc, places.places, M, mapY, A4.w - 2 * M, mapH);
		if (ok) {
			doc.font('handBold').fontSize(44).fillColor(C.ink).text('Unsere Orte', M, M - 10, { lineBreak: false });
			const st = places.stats;
			doc.font('sans').fontSize(10).fillColor(C.muted);
			doc.text(
				[`${st.places} ${st.places === 1 ? 'Ort' : 'Orte'}`, `${st.months} ${st.months === 1 ? 'Monat' : 'Monate'}`, st.farthestKm ? `${st.farthestKm.toLocaleString('de-DE')} km weitester Abstand` : '']
					.filter(Boolean)
					.join(' · '),
				M,
				M + 40,
				{ width: A4.w - 2 * M, lineBreak: false }
			);
			drawPlacesLegend(doc, places.places, M, mapY + mapH + 22, A4.w - 2 * M, A4.h - 60);
		} else {
			// keine Kacheln erreichbar → Seite wieder leer lassen ist unschön; stattdessen Hinweis
			doc.font('handBold').fontSize(44).fillColor(C.ink).text('Unsere Orte', M, M - 10, { lineBreak: false });
			doc.font('sans').fontSize(10).fillColor(C.muted).text('Die Karte konnte nicht geladen werden (Kachel-Server nicht erreichbar).', M, M + 40, { width: A4.w - 2 * M });
			drawPlacesLegend(doc, places.places, M, M + 80, A4.w - 2 * M, A4.h - 60);
		}
	}

	// ---------- Monatsseiten ----------
	for (const m of r.months) {
		newPage();
		doc.font('handBold').fontSize(50).fillColor(C.ink).text(monthName(m.month), M, M - 10, { lineBreak: false });
		const titleW = doc.widthOfString(monthName(m.month));
		doc.font('sans').fontSize(14).fillColor(C.muted).text(String(r.year), M + titleW + 12, M + 26, { lineBreak: false });

		const people = m.people;
		const n = people.length;
		const contentW = A4.w - 2 * M;
		const gap = 18;
		const perRow = n === 1 ? 1 : 2;
		const w = n === 1 ? 330 : (contentW - gap) / 2 - 6;
		const imgH = n === 1 ? 330 * 1.25 : n === 2 ? w * 1.4 : w * 0.85;
		let y = 120;
		let rowH = 0;
		for (let i = 0; i < n; i++) {
			const p = people[i];
			const col = i % perRow;
			if (col === 0 && i > 0) {
				y += rowH + gap;
				rowH = 0;
			}
			const x = n === 1 ? (A4.w - w) / 2 : M + col * (w + gap + 12);
			const date = p.main?.takenAt ? new Date(p.main.takenAt).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' }) : '';
			const sub = [p.name, date, p.extras.length ? `+${p.extras.length} Extra${p.extras.length > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
			doc.save();
			doc.rotate(col === 0 ? -1 : 1, { origin: [x + w / 2, y + imgH / 2] });
			const h = await polaroid(x, y, w, imgH, p.main?.id, p.title || p.name, sub);
			doc.restore();
			rowH = Math.max(rowH, h);
		}
		y += rowH + 22;

		// Texte: Notizen, Extras, Reaktionen, Kommentare – pdfkit bricht bei Bedarf selbst auf eine neue Seite um
		doc.x = M;
		doc.y = y;
		for (const p of people) {
			const parts: string[] = [];
			if (p.reactions.length) parts.push(p.reactions.map((x) => `${REACTION_WORDS[x.emoji] ?? 'Reaktion'} von ${x.name}`).join(', '));
			const hasText = p.note || p.extras.length || parts.length || p.comments.length;
			if (!hasText) continue;
			if (doc.y > A4.h - 140) {
							newPage();
				doc.x = M;
				doc.y = M;
			}
			doc.font('sansBold').fontSize(10).fillColor(C.ink).text(clean(p.name), M, doc.y);
			if (p.note) doc.font('hand').fontSize(17).fillColor(C.ink).text(`„${clean(p.note)}“`, { width: contentW });
			if (p.extras.length) {
				const ty = doc.y + 4;
				for (let k = 0; k < p.extras.length; k++) {
					const buf = await jpeg(p.extras[k].id, 120);
					const ex = M + k * 72;
					doc.save();
					doc.rect(ex, ty, 64, 64).clip();
					if (buf) doc.image(buf, ex, ty, { cover: [64, 64], align: 'center', valign: 'center' });
					doc.restore();
				}
				doc.x = M;
				doc.y = ty + 70;
			}
			doc.font('sans').fontSize(9).fillColor(C.muted);
			if (parts.length) doc.text(clean(parts.join(' · ')), { width: contentW });
			for (const c of p.comments) doc.text(clean(`${c.name}: ${c.text}`), { width: contentW });
			doc.moveDown(0.8);
		}
		if (m.missing.length) {
			doc.font('sans').fontSize(9).fillColor(C.muted).text(clean(`Ohne Bild: ${m.missing.join(', ')}`), M, doc.y, { width: contentW });
		}
		}

	doc.end();
	return done;
}

export function pdfFilename(r: YearReview) {
	const base = `Unser-Jahr-${r.year}-${r.group.name}`
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/ß/g, 'ss')
		.replace(/[^A-Za-z0-9_-]+/g, '-')
		.replace(/-+/g, '-')
		.replace(/^-|-$/g, '');
	return `${base || 'Unser-Jahr'}.pdf`;
}

