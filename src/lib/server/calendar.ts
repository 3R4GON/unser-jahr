import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { db, schema } from './db';
import { displayNames, groupMembers } from './access';
import { MAX_PIXELS, absolutePath, derivedRel } from './photos';
import { clean, loadFonts } from './pdf';
import { drawPlacesLegend, drawPlacesMap } from './pdf-map';
import { holidays, isoWeek } from '#lib/holidays.ts';
import { monthName } from '#lib/months.ts';
import type { SessionUser } from './auth';
import type { YearPlaces } from './year-map';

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

/**
 * Bilder pro Monat des Quelljahres – nur aufgedeckte Monate (eigener Eintrag vorhanden).
 * Reihenfolge: eigenes Bild zuerst, dann die anderen in Beitrittsreihenfolge.
 */
export function loadCalendarPhotos(group: { id: string }, year: number, me: SessionUser, pick: CalendarPick) {
	const members = groupMembers(group.id);
	const entries = db
		.select()
		.from(schema.entries)
		.where(and(eq(schema.entries.groupId, group.id), eq(schema.entries.year, year)))
		.orderBy(asc(schema.entries.createdAt))
		.all();
	const unlocked = new Set(entries.filter((e) => e.userId === me.id).map((e) => e.month));
	const visible = entries.filter((e) => unlocked.has(e.month));
	const mains = visible.length
		? db
				.select()
				.from(schema.photos)
				.where(and(inArray(schema.photos.entryId, visible.map((e) => e.id)), eq(schema.photos.kind, 'main')))
				.all()
		: [];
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

/** Bild für den Druck: Original (außer HEIC – dann die große Variante), passend zugeschnitten, ohne Metadaten. */
async function printImage(p: CalPhoto, wPt: number, hPt: number) {
	const dpi = 200;
	const w = Math.min(3600, Math.round((wPt / 72) * dpi));
	const h = Math.min(3600, Math.round((hPt / 72) * dpi));
	const heic = p.mime === 'image/heic' || p.mime === 'image/heif';
	const sources = heic ? [derivedRel(p.id, 'large')] : [p.originalPath, derivedRel(p.id, 'large')];
	for (const src of sources) {
		try {
			return await sharp(absolutePath(src), { limitInputPixels: MAX_PIXELS })
				.rotate()
				.resize(w, h, { fit: 'cover', position: sharp.strategy.attention })
				.jpeg({ quality: 88, chromaSubsampling: '4:4:4' })
				.toBuffer();
		} catch {
			/* nächste Quelle */
		}
	}
	return null;
}

const C = { paper: '#FFFDF9', ink: '#26221D', muted: '#5E554C', line: '#D6CEC0', weekend: '#F3EEE5', empty: '#E8E2D6' };
const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const BLEED = 8.5; // 3 mm

export async function renderCalendar(
	o: CalendarOptions,
	months: CalPhoto[][],
	ctx: { groupName: string; accent: string; places?: YearPlaces }
): Promise<Buffer> {
	const f = loadFonts();
	const fmt = FORMATS[o.format];
	const b = o.bleed ? BLEED : 0;
	const W = fmt.w + 2 * b;
	const H = fmt.h + 2 * b;
	const landscape = fmt.w > fmt.h;
	const k = Math.min(fmt.w, fmt.h) / 595.28; // Skalierung A4 → A3
	const accent = /^#[0-9A-Fa-f]{6}$/.test(ctx.accent) ? ctx.accent : '#B4532A';
	const title = clean(o.title) || `${clean(ctx.groupName)} ${o.targetYear}`;

	const doc = new PDFDocument({
		size: [W, H],
		margin: 0,
		autoFirstPage: false,
		info: { Title: title, Author: 'Unser Jahr', Creator: 'Unser Jahr' },
		lang: 'de-DE'
	});
	doc.registerFont('sans', f.sans);
	doc.registerFont('sansBold', f.sansBold);
	doc.registerFont('hand', f.hand);
	doc.registerFont('handBold', f.handBold);
	const chunks: Buffer[] = [];
	doc.on('data', (c: Buffer) => chunks.push(c));
	const done = new Promise<Buffer>((res, rej) => {
		doc.on('end', () => res(Buffer.concat(chunks)));
		doc.on('error', rej);
	});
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
		const each = (w - gap * (list.length - 1)) / list.length;
		for (let i = 0; i < list.length; i++) {
			const px = x + i * (each + gap);
			const img = await printImage(list[i], each, h);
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
		const covers = months.flatMap((l) => l.slice(0, 1)).slice(0, 6);
		const area = { x: 0, y: 0, w: W, h: landscape ? H : H * 0.62 };
		if (landscape) area.w = W * 0.6;
		const cols = covers.length > 4 ? 3 : covers.length > 1 ? 2 : 1;
		const rows = Math.max(1, Math.ceil(covers.length / cols));
		const gap = 5 * k;
		const cw = (area.w - gap * (cols - 1)) / cols;
		const ch = (area.h - gap * (rows - 1)) / rows;
		if (!covers.length) doc.rect(area.x, area.y, area.w, area.h).fill(C.empty);
		for (let i = 0; i < covers.length; i++) {
			const img = await printImage(covers[i], cw, ch);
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
		if (landscape) {
			const pw = W * 0.58;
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
			const ph = H * 0.56;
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
