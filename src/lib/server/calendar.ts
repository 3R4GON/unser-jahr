import sharp from 'sharp';
import { displayNames, groupMembers } from './access';
import { MAX_PIXELS, absolutePath, derivedRel } from './photos';
import { clean, createPdf } from './pdf';
import { drawPlacesLegend, drawPlacesMap } from './pdf-map';
import { holidays, isoWeek } from '#lib/holidays.ts';
import { monthName, accentOf } from '#lib/months.ts';
import type { SessionUser } from './auth';
import type { YearPlaces } from './year-map';
import { photosOf, revealedYear } from './reveal';
import { cropForSize } from './crops';
import { aspectOf, type CropRect } from '#lib/frames.ts';

export const FORMATS = {
	'a4-hoch': { label: 'A4 hoch', w: 595.28, h: 841.89 },
	'a4-quer': { label: 'A4 quer', w: 841.89, h: 595.28 },
	'a3-hoch': { label: 'A3 hoch', w: 841.89, h: 1190.55 },
	'a3-quer': { label: 'A3 quer', w: 1190.55, h: 841.89 }
} as const;
export type CalendarFormat = keyof typeof FORMATS;
export const PICKS = { beide: 'Beide Bilder nebeneinander', meine: 'Nur meine Bilder', abwechselnd: 'Abwechselnd' } as const;
export type CalendarPick = keyof typeof PICKS;

export type CalendarOptions = {
	sourceYear: number;
	targetYear: number;
	format: CalendarFormat;
	pick: CalendarPick;
	state: string;
	bleed: boolean;
	title: string;
	special: { month: number; day: number; text: string }[];
};

type CalPhoto = { id: string; originalPath: string; mime: string; name: string; title: string; takenAt: Date | null };

const BLEED = 8.5; // 3 mm

/** Seitengröße und Skalierung – gemeinsam für Druck und Ausschnitt-Prüfung */
function geometry(format: CalendarFormat, bleed: boolean) {
	const fmt = FORMATS[format];
	const b = bleed ? BLEED : 0;
	const W = fmt.w + 2 * b;
	const H = fmt.h + 2 * b;
	return { fmt, b, W, H, landscape: fmt.w > fmt.h, k: Math.min(fmt.w, fmt.h) / 595.28 };
}
type Geo = ReturnType<typeof geometry>;

/** Bildfläche einer Monatsseite (bis in den Beschnitt) */
const monthArea = (g: Geo) => (g.landscape ? { w: g.W * 0.58, h: g.H } : { w: g.W, h: g.H * 0.56 });
/** Breite je Bild bei n Bildern nebeneinander */
const splitWidth = (w: number, n: number, k: number) => (w - (n > 1 ? 5 * k : 0) * (n - 1)) / n;

/** Deckblatt: Collage aus bis zu 6 Monatsbildern */
function coverGrid(g: Geo, count: number) {
	const area = { x: 0, y: 0, w: g.landscape ? g.W * 0.6 : g.W, h: g.landscape ? g.H : g.H * 0.62 };
	const cols = count > 4 ? 3 : count > 1 ? 2 : 1;
	const rows = Math.max(1, Math.ceil(count / cols));
	const gap = 5 * g.k;
	return { area, cols, gap, cw: (area.w - gap * (cols - 1)) / cols, ch: (area.h - gap * (rows - 1)) / rows };
}

/** Seitenverhältnis einer Bildfläche als Schlüssel (wie im Bilderrahmen, z. B. „2950:4715“) */
export const slotAspect = (w: number, h: number) => aspectOf(Math.round(w * 10), Math.round(h * 10));

export type CalendarSlot = { photoId: string; month: number; cover: boolean; name: string; title: string; w: number; h: number; aw: number; ah: number };

/** Alle Bildflächen dieses Kalenders in Druckreihenfolge: Deckblatt, dann Januar bis Dezember */
export function calendarSlots(o: Pick<CalendarOptions, 'format' | 'bleed'>, months: CalPhoto[][]): CalendarSlot[] {
	const g = geometry(o.format, o.bleed);
	const slot = (p: CalPhoto, month: number, cover: boolean, w: number, h: number): CalendarSlot => {
		const [aw, ah] = slotAspect(w, h);
		return { photoId: p.id, month, cover, name: p.name, title: p.title, w, h, aw, ah };
	};
	const covers = coverPhotos(months);
	const cg = coverGrid(g, covers.length);
	const out = covers.map(({ p, month }) => slot(p, month, true, cg.cw, cg.ch));
	const area = monthArea(g);
	months.forEach((list, i) => list.forEach((p) => out.push(slot(p, i + 1, false, splitWidth(area.w, list.length, g.k), area.h))));
	return out;
}
const coverPhotos = (months: CalPhoto[][]) =>
	months
		.map((l, i) => ({ p: l[0], month: i + 1 }))
		.filter((x) => x.p)
		.slice(0, 6);

/** Alle Seitenverhältnisse, die im Kalender vorkommen können – nur diese nimmt das Speichern von Ausschnitten an */
export const CALENDAR_ASPECTS: ReadonlySet<string> = (() => {
	const keys = new Set<string>();
	for (const format of Object.keys(FORMATS) as CalendarFormat[])
		for (const bleed of [false, true]) {
			const g = geometry(format, bleed);
			const area = monthArea(g);
			for (const n of [1, 2]) keys.add(slotAspect(splitWidth(area.w, n, g.k), area.h).join(':'));
			for (let c = 1; c <= 6; c++) {
				const cg = coverGrid(g, c);
				keys.add(slotAspect(cg.cw, cg.ch).join(':'));
			}
		}
	return keys;
})();

/**
 * Bilder pro Monat des Quelljahres – nur aufgedeckte Monate (eigener Eintrag vorhanden).
 * Reihenfolge: eigenes Bild zuerst, dann die anderen in Beitrittsreihenfolge.
 */
export function loadCalendarPhotos(group: { id: string }, year: number, me: SessionUser, pick: CalendarPick) {
	const members = groupMembers(group.id);
	const { visible } = revealedYear(group.id, year, me.id);
	const mains = photosOf(visible, true);
	const name = displayNames(visible.map((e) => e.userId), members);
	const order = (uid: string) => (uid === me.id ? -1 : members.findIndex((m) => m.id === uid) + 1 || 999);

	const months: CalPhoto[][] = [];
	for (let m = 1; m <= 12; m++) {
		const list = visible
			.filter((e) => e.month === m)
			.sort((a, b) => order(a.userId) - order(b.userId))
			.map((e) => {
				const p = mains.find((x) => x.entryId === e.id);
				return p ? { id: p.id, originalPath: p.originalPath, mime: p.mime, name: name(e.userId), title: e.title, takenAt: p.takenAt, userId: e.userId } : null;
			})
			.filter((x) => x !== null);
		let chosen: typeof list;
		if (pick === 'meine') chosen = list.filter((p) => p.userId === me.id);
		else if (pick === 'abwechselnd') chosen = list.length ? [list[(m - 1) % list.length]] : [];
		else chosen = list.slice(0, 2);
		months.push(chosen.map(({ userId: _u, ...p }) => p));
	}
	return months;
}

/**
 * Bild für den Druck: Original (außer HEIC – dann die große Variante), ohne Metadaten.
 * Mit eigenem Ausschnitt genau dieser Bereich, sonst automatisch der „interessanteste“.
 */
async function printImage(p: CalPhoto, wPt: number, hPt: number, crop: CropRect | null) {
	const dpi = 200;
	const w = Math.min(3600, Math.round((wPt / 72) * dpi));
	const h = Math.min(3600, Math.round((hPt / 72) * dpi));
	const heic = p.mime === 'image/heic' || p.mime === 'image/heif';
	const sources = heic ? [derivedRel(p.id, 'large')] : [p.originalPath, derivedRel(p.id, 'large')];
	for (const src of sources) {
		try {
			const img = sharp(absolutePath(src), { limitInputPixels: MAX_PIXELS }).rotate();
			if (crop) {
				// Ausschnitt ist relativ zum aufgerichteten Bild; extract nach rotate arbeitet genau darauf
				const m = await sharp(absolutePath(src), { limitInputPixels: MAX_PIXELS }).metadata();
				const swap = (m.orientation ?? 1) >= 5;
				const iw = (swap ? m.height : m.width) ?? 0;
				const ih = (swap ? m.width : m.height) ?? 0;
				const left = Math.min(iw - 1, Math.max(0, Math.round(crop.x * iw)));
				const top = Math.min(ih - 1, Math.max(0, Math.round(crop.y * ih)));
				img.extract({ left, top, width: Math.max(1, Math.min(iw - left, Math.round(crop.w * iw))), height: Math.max(1, Math.min(ih - top, Math.round(crop.h * ih))) });
				img.resize(w, h, { fit: 'fill' });
			} else img.resize(w, h, { fit: 'cover', position: sharp.strategy.attention });
			return await img.jpeg({ quality: 88, chromaSubsampling: '4:4:4' }).toBuffer();
		} catch {
			/* nächste Quelle */
		}
	}
	return null;
}

const C = { paper: '#FFFDF9', ink: '#26221D', muted: '#5E554C', line: '#D6CEC0', weekend: '#F3EEE5', empty: '#E8E2D6' };
const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

export async function renderCalendar(
	o: CalendarOptions,
	months: CalPhoto[][],
	ctx: { groupName: string; accent: string; places?: YearPlaces; userId: string }
): Promise<Buffer> {
	const g = geometry(o.format, o.bleed);
	const { b, W, H, landscape, k } = g; // k: Skalierung A4 → A3
	/** eigener Ausschnitt der Person, die den Kalender erstellt, passend zum Seitenverhältnis dieser Fläche */
	const crop = (p: CalPhoto, w: number, h: number) => cropForSize(ctx.userId, p.id, ...slotAspect(w, h));
	// helle Akzente (Rosa) für Schrift abdunkeln, sonst sind Sonntage/Feiertage im Druck schlecht lesbar
	const accent = /^#[0-9A-Fa-f]{6}$/.test(ctx.accent) ? (accentOf(ctx.accent).value === ctx.accent ? (accentOf(ctx.accent).text ?? ctx.accent) : ctx.accent) : '#B4532A';
	const title = clean(o.title) || `${clean(ctx.groupName)} ${o.targetYear}`;

	const { doc, done } = createPdf([W, H], title);
	const page = () => {
		doc.addPage({ size: [W, H], margin: 0 });
		doc.rect(0, 0, W, H).fill(C.paper);
		if (o.bleed) {
			// Schnittmarken außerhalb des Endformats
			doc.save().lineWidth(0.3).strokeColor('#000');
			for (const [x, y] of [[b, b], [W - b, b], [b, H - b], [W - b, H - b]]) {
				doc.moveTo(x, y < H / 2 ? 0 : H).lineTo(x, y < H / 2 ? b * 0.6 : H - b * 0.6).stroke();
				doc.moveTo(x < W / 2 ? 0 : W, y).lineTo(x < W / 2 ? b * 0.6 : W - b * 0.6, y).stroke();
			}
			doc.restore();
		}
	};
	const text = (s: string, x: number, y: number, opts: PDFKit.Mixins.TextOptions = {}) => doc.text(s, x, y, { lineBreak: false, ...opts });

	/** Bildfläche (bis in den Beschnitt), 1–2 Bilder nebeneinander, Platzhalter falls leer */
	async function photoArea(list: CalPhoto[], x: number, y: number, w: number, h: number, month: number) {
		if (!list.length) {
			doc.rect(x, y, w, h).fill(C.empty);
			doc.font('handBold').fontSize(64 * k).fillColor(C.muted);
			text(monthName(month), x, y + h / 2 - 40 * k, { width: w, align: 'center' });
			doc.font('sans').fontSize(10 * k);
			text(`Kein Bild aus ${monthName(month)} ${o.sourceYear}`, x, y + h / 2 + 34 * k, { width: w, align: 'center' });
			return;
		}
		const gap = list.length > 1 ? 5 * k : 0;
		const each = splitWidth(w, list.length, k);
		for (let i = 0; i < list.length; i++) {
			const px = x + i * (each + gap);
			const img = await printImage(list[i], each, h, crop(list[i], each, h));
			if (img) doc.image(img, px, y, { width: each, height: h });
			else doc.rect(px, y, each, h).fill(C.empty);
		}
	}

	/** Bildunterschriften unter bzw. neben dem Bild */
	function captions(list: CalPhoto[], x: number, y: number, w: number, month: number) {
		if (!list.length) return;
		const each = w / list.length;
		list.forEach((p, i) => {
			const date = p.takenAt ? p.takenAt.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' }) : `${monthName(month)} ${o.sourceYear}`;
			doc.font('hand').fontSize(15 * k).fillColor(C.ink);
			text(clean(p.title) || clean(p.name), x + i * each, y, { width: each - 8, ellipsis: true, align: list.length > 1 && i === 1 ? 'right' : 'left' });
			doc.font('sans').fontSize(7 * k).fillColor(C.muted);
			text(clean([p.name, date].filter(Boolean).join(' · ')), x + i * each, y + 18 * k, {
				width: each - 8,
				ellipsis: true,
				align: list.length > 1 && i === 1 ? 'right' : 'left'
			});
		});
	}

	/** Monatsraster mit KW, Wochenenden, Feiertagen und besonderen Tagen */
	function grid(month: number, x: number, y: number, w: number, h: number, hol: Map<string, string>) {
		const first = new Date(Date.UTC(o.targetYear, month - 1, 1));
		const days = new Date(Date.UTC(o.targetYear, month, 0)).getUTCDate();
		const offset = (first.getUTCDay() + 6) % 7; // Montag = 0
		const rows = Math.ceil((offset + days) / 7);
		const kwW = 22 * k;
		const colW = (w - kwW) / 7;
		const headH = 16 * k;
		const rowH = (h - headH) / rows;
		doc.font('sansBold').fontSize(8 * k).fillColor(C.muted);
		text('KW', x, y + 3 * k, { width: kwW, align: 'left' });
		WEEKDAYS.forEach((d, i) => {
			doc.fillColor(i === 6 ? accent : C.muted);
			text(d, x + kwW + i * colW + 4 * k, y + 3 * k, { width: colW - 8 * k });
		});
		for (let r = 0; r < rows; r++) {
			const ry = y + headH + r * rowH;
			doc.moveTo(x, ry).lineTo(x + w, ry).lineWidth(0.5).stroke(C.line);
			const mondayIdx = r * 7 - offset + 1;
			const kwDay = new Date(Date.UTC(o.targetYear, month - 1, Math.max(1, Math.min(days, mondayIdx + 3))));
			doc.font('sans').fontSize(7 * k).fillColor(C.muted);
			text(String(isoWeek(kwDay)), x, ry + 5 * k, { width: kwW });
			for (let c = 0; c < 7; c++) {
				const day = r * 7 + c - offset + 1;
				if (day < 1 || day > days) continue;
				const cx = x + kwW + c * colW;
				const hk = `${month}-${day}`;
				const holiday = hol.get(hk);
				const special = o.special.filter((s) => s.month === month && s.day === day).map((s) => s.text);
				if (c >= 5) doc.rect(cx + 1, ry + 1, colW - 2, rowH - 2).fill(C.weekend);
				doc.font('sansBold').fontSize(12 * k).fillColor(c === 6 || holiday ? accent : C.ink);
				text(String(day), cx + 4 * k, ry + 4 * k, { width: colW - 8 * k });
				const notes = [holiday, ...special].filter(Boolean) as string[];
				if (notes.length) {
					doc.font('sans').fontSize(6 * k);
					let ny = ry + 20 * k;
					for (const n of notes.slice(0, Math.max(1, Math.floor((rowH - 22 * k) / (8 * k))))) {
						doc.fillColor(n === holiday ? accent : C.ink);
						text(clean(n), cx + 4 * k, ny, { width: colW - 7 * k, ellipsis: true });
						ny += 8 * k;
					}
				}
			}
		}
		doc.moveTo(x, y + h).lineTo(x + w, y + h).lineWidth(0.5).stroke(C.line);
	}

	const hol = o.state ? holidays(o.targetYear, o.state) : new Map<string, string>();
	const M = 30 * k + b; // Innenrand

	// ---------- Deckblatt ----------
	page();
	{
		const covers = coverPhotos(months).map((c) => c.p);
		const { area, cols, gap, cw, ch } = coverGrid(g, covers.length);
		if (!covers.length) doc.rect(area.x, area.y, area.w, area.h).fill(C.empty);
		for (let i = 0; i < covers.length; i++) {
			const img = await printImage(covers[i], cw, ch, crop(covers[i], cw, ch));
			const cx = area.x + (i % cols) * (cw + gap);
			const cy = area.y + Math.floor(i / cols) * (ch + gap);
			if (img) doc.image(img, cx, cy, { width: cw, height: ch });
			else doc.rect(cx, cy, cw, ch).fill(C.empty);
		}
		const tx = landscape ? area.w + M : M;
		const tw = landscape ? W - area.w - 2 * M : W - 2 * M;
		const ty = landscape ? H * 0.3 : area.h + 40 * k;
		doc.font('sansBold').fontSize(96 * k).fillColor(C.ink);
		text(String(o.targetYear), tx, ty, { width: tw, align: landscape ? 'left' : 'center', characterSpacing: -3 * k });
		doc.font('handBold').fontSize(34 * k).fillColor(accent);
		text(title.replace(new RegExp(`\\s*${o.targetYear}$`), ''), tx, ty + 110 * k, { width: tw, align: landscape ? 'left' : 'center', ellipsis: true });
		doc.font('sans').fontSize(10 * k).fillColor(C.muted);
		text(`Mit Bildern aus ${o.sourceYear}`, tx, ty + 156 * k, { width: tw, align: landscape ? 'left' : 'center' });
	}

	// ---------- Monatsseiten ----------
	for (let m = 1; m <= 12; m++) {
		page();
		const list = months[m - 1];
		const area = monthArea(g);
		if (landscape) {
			const pw = area.w;
			await photoArea(list, 0, 0, pw, H, m);
			const rx = pw + 26 * k;
			const rw = W - pw - 26 * k - M;
			doc.font('handBold').fontSize(56 * k).fillColor(C.ink);
			text(monthName(m), rx, M - 6 * k, { width: rw });
			doc.font('sansBold').fontSize(14 * k).fillColor(accent);
			text(String(o.targetYear), rx, M + 58 * k, { width: rw });
			const gy = M + 90 * k;
			const capH = list.length ? 44 * k : 0;
			grid(m, rx, gy, rw, H - gy - M - capH, hol);
			captions(list, rx, H - M - 30 * k, rw, m);
		} else {
			const ph = area.h;
			await photoArea(list, 0, 0, W, ph, m);
			captions(list, M, ph + 8 * k, W - 2 * M, m);
			const ty = ph + (list.length ? 44 : 14) * k;
			doc.font('handBold').fontSize(46 * k).fillColor(C.ink);
			text(monthName(m), M, ty, { width: W - 2 * M });
			const mw = doc.widthOfString(monthName(m));
			doc.font('sansBold').fontSize(14 * k).fillColor(accent);
			text(String(o.targetYear), M + mw + 10 * k, ty + 24 * k);
			const gy = ty + 58 * k;
			grid(m, M, gy, W - 2 * M, H - gy - M, hol);
		}
	}

	// ---------- Rückseite: Karte ----------
	const places = ctx.places?.places ?? [];
	if (places.length) {
		page();
		doc.font('handBold').fontSize(44 * k).fillColor(C.ink);
		text(`Unsere Orte ${o.sourceYear}`, M, M - 6 * k, { width: W - 2 * M });
		const mapY = M + 60 * k;
		const legendRows = Math.ceil(places.filter((p) => p.main).length / 2);
		const mapH = H - mapY - M - Math.min(legendRows, 8) * 15 - 30;
		const ok = await drawPlacesMap(doc, places, M, mapY, W - 2 * M, mapH, C.ink);
		if (ok) drawPlacesLegend(doc, places, M, mapY + mapH + 18, W - 2 * M, H - M);
		else {
			doc.font('sans').fontSize(10 * k).fillColor(C.muted);
			text('Die Karte konnte nicht geladen werden (Kachel-Server nicht erreichbar).', M, mapY, { width: W - 2 * M });
			drawPlacesLegend(doc, places, M, mapY + 30, W - 2 * M, H - M);
		}
	}

	doc.end();
	return done;
}

export function calendarFilename(groupName: string, year: number) {
	const base = `Wandkalender-${year}-${groupName}`
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/ß/g, 'ss')
		.replace(/[^A-Za-z0-9_-]+/g, '-')
		.replace(/-+/g, '-')
		.replace(/^-|-$/g, '');
	return `${base || 'Wandkalender'}.pdf`;
}
