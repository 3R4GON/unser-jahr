import type PDFDocument from 'pdfkit';
import { renderStaticMap } from './tiles';
import { config } from './config';
import { monthName } from '#lib/months.ts';
import type { Place } from './year-map';

type Doc = InstanceType<typeof PDFDocument>;

/** Die eingebetteten Schriften enthalten nur lateinische Zeichen */
const clean = (s: string) => s.replace(/[^\u0000-ɏ‐-‧‰-›€\n]/gu, '').replace(/[ \t]+/g, ' ').trim();

/**
 * Zeichnet die Karte des Jahres (Kacheln + nummerierte Punkte je Monat) in das Rechteck.
 * Gibt false zurück, wenn keine Kacheln verfügbar sind – dann wird nichts gezeichnet.
 */
export async function drawPlacesMap(doc: Doc, places: Place[], x: number, y: number, w: number, h: number, ink = '#26221D') {
	if (!places.length) return false;
	const scale = 2; // doppelte Auflösung fürs Drucken
	const { image, project } = await renderStaticMap(places, Math.round(w * scale), Math.round(h * scale));
	if (!image) return false;

	doc.save();
	doc.rect(x, y, w, h).clip();
	doc.image(image, x, y, { width: w, height: h });
	// Extras als kleine Punkte, Hauptbilder als Kreise mit Monatszahl darüber
	for (const p of [...places].sort((a, b) => Number(a.main) - Number(b.main))) {
		const pt = project(p);
		const px = x + pt.x / scale;
		const py = y + pt.y / scale;
		if (!p.main) {
			doc.circle(px, py, 3.2).lineWidth(1).fillAndStroke(p.accent, '#FFFDF9');
			continue;
		}
		doc.circle(px, py, 8).lineWidth(1.5).fillAndStroke(p.accent, '#FFFDF9');
		doc.font('sansBold').fontSize(7.5).fillColor('#FFFFFF');
		doc.text(String(p.month), px - 8, py - 3.6, { width: 16, align: 'center', lineBreak: false });
	}
	doc.restore();
	doc.rect(x, y, w, h).lineWidth(0.5).stroke('#D6CEC0');

	// Quellenangabe der Kacheln
	const bottom = doc.page.margins.bottom;
	doc.page.margins.bottom = 0;
	doc.font('sans').fontSize(6.5).fillColor('#5E554C');
	doc.text(clean(config.map.attribution), x, y + h + 3, { width: w, align: 'right', lineBreak: false });
	doc.page.margins.bottom = bottom;
	doc.fillColor(ink);
	return true;
}

/** Legende: ein Eintrag pro Hauptbild, zweispaltig */
export function drawPlacesLegend(doc: Doc, places: Place[], x: number, y: number, w: number, maxY: number) {
	const mains = places.filter((p) => p.main);
	const colW = (w - 16) / 2;
	const perCol = Math.ceil(mains.length / 2);
	const bottom = doc.page.margins.bottom;
	doc.page.margins.bottom = 0;
	mains.forEach((p, i) => {
		const col = i < perCol ? 0 : 1;
		const row = col ? i - perCol : i;
		const ly = y + row * 15;
		if (ly > maxY) return;
		const lx = x + col * (colW + 16);
		doc.circle(lx + 5, ly + 5, 5).fill(p.accent);
		doc.font('sansBold').fontSize(6).fillColor('#FFFFFF').text(String(p.month), lx, ly + 2.6, { width: 10, align: 'center', lineBreak: false });
		doc.font('sans').fontSize(8.5).fillColor('#26221D');
		doc.text(clean(`${monthName(p.month)} · ${p.name}${p.title ? ` – ${p.title}` : ''}`), lx + 14, ly + 0.5, { width: colW - 14, lineBreak: false, ellipsis: true });
	});
	doc.page.margins.bottom = bottom;
}
