import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp, { type Metadata } from 'sharp';
import exifr from 'exifr';
// @ts-expect-error – heic-convert hat keine Typen
import heicConvert from 'heic-convert';
import { config } from './config';

export const VARIANTS = {
	thumb: { width: 600, quality: 78 },
	large: { width: 2000, quality: 85 },
	blur: { width: 32, quality: 40 }
} as const;
export type Variant = keyof typeof VARIANTS;

const ALLOWED_EXT: Record<string, string> = {
	'image/jpeg': 'jpg',
	'image/png': 'png',
	'image/webp': 'webp',
	'image/heic': 'heic',
	'image/heif': 'heif'
};

export class PhotoError extends Error {}

/** Obergrenze gegen Dekompressionsbomben (100 Megapixel ≈ 3× iPhone-48-MP-Foto) */
const MAX_PIXELS = 100_000_000;

/** Liest die Bildgröße aus den 'ispe'-Boxen einer HEIF-Datei, ohne zu dekodieren. */
function heifPixels(buf: Buffer) {
	let max = 0;
	const tag = Buffer.from('ispe');
	for (let i = buf.indexOf(tag); i >= 0 && i + 16 <= buf.length; i = buf.indexOf(tag, i + 4)) {
		const w = buf.readUInt32BE(i + 8);
		const h = buf.readUInt32BE(i + 12);
		max = Math.max(max, w * h);
	}
	return max;
}

/** Erkennt das Format anhand der ersten Bytes, nicht anhand des (unzuverlässigen) MIME-Typs. */
function sniff(buf: Buffer): string | null {
	if (buf.length < 12) return null;
	if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
	if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
	if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
	if (buf.toString('ascii', 4, 8) === 'ftyp') {
		const brand = buf.toString('ascii', 8, 12);
		if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis'].includes(brand)) return 'image/heic';
		if (['mif1', 'msf1'].includes(brand)) return 'image/heif';
	}
	return null;
}

const abs = (rel: string) => path.join(config.photosDir, rel);
export const derivedRel = (photoId: string, v: Variant) => path.join('derived', `${photoId}_${v}.webp`);

export type ProcessedPhoto = {
	id: string;
	originalPath: string;
	originalName: string;
	mime: string;
	width: number;
	height: number;
	takenAt: Date | null;
	sha256: string;
};

/** Speichert das Original unverändert und erzeugt WebP-Varianten. */
export async function storePhoto(
	file: File,
	target: { groupId: string; year: number; month: number }
): Promise<ProcessedPhoto> {
	if (file.size > config.maxUploadMb * 1024 * 1024)
		throw new PhotoError(`„${file.name}“ ist größer als ${config.maxUploadMb} MB.`);
	const original = Buffer.from(await file.arrayBuffer());
	const mime = sniff(original);
	if (!mime) throw new PhotoError(`„${file.name}“ ist kein unterstütztes Bild (JPEG, PNG, WebP, HEIC).`);

	let decodable: Buffer = original;
	if (mime === 'image/heic' || mime === 'image/heif') {
		if (heifPixels(original) > MAX_PIXELS) throw new PhotoError(`„${file.name}“ hat eine zu hohe Auflösung.`);
		try {
			decodable = Buffer.from(await heicConvert({ buffer: original, format: 'JPEG', quality: 0.95 }));
		} catch {
			throw new PhotoError(`„${file.name}“ konnte nicht als HEIC gelesen werden.`);
		}
	}

	let meta: Metadata;
	try {
		meta = await sharp(decodable, { limitInputPixels: MAX_PIXELS }).metadata();
	} catch {
		throw new PhotoError(`„${file.name}“ konnte nicht gelesen werden.`);
	}
	if ((meta.width ?? 0) * (meta.height ?? 0) > MAX_PIXELS)
		throw new PhotoError(`„${file.name}“ hat eine zu hohe Auflösung.`);
	// EXIF-Ausrichtung 5–8 vertauscht Breite und Höhe
	const swap = (meta.orientation ?? 1) >= 5;
	const width = (swap ? meta.height : meta.width) ?? 0;
	const height = (swap ? meta.width : meta.height) ?? 0;

	const takenAt = await readTakenAt(original);

	const id = crypto.randomUUID();
	const mm = String(target.month).padStart(2, '0');
	const originalPath = path.join('originals', target.groupId, String(target.year), mm, `${id}.${ALLOWED_EXT[mime]}`);
	await fs.mkdir(path.dirname(abs(originalPath)), { recursive: true });
	await fs.mkdir(path.join(config.photosDir, 'derived'), { recursive: true });
	await fs.writeFile(abs(originalPath), original, { flag: 'wx' });

	try {
		for (const [v, opt] of Object.entries(VARIANTS) as [Variant, (typeof VARIANTS)[Variant]][]) {
			let img = sharp(decodable, { limitInputPixels: MAX_PIXELS }).rotate().resize({ width: opt.width, withoutEnlargement: true });
			if (v === 'blur') img = img.blur(4);
			await img.webp({ quality: opt.quality }).toFile(abs(derivedRel(id, v)));
		}
	} catch (e) {
		await removeFiles(id, originalPath);
		throw new PhotoError(`„${file.name}“ konnte nicht verarbeitet werden.`);
	}

	return {
		id,
		originalPath,
		originalName: file.name.slice(0, 200),
		mime,
		width,
		height,
		takenAt,
		sha256: crypto.createHash('sha256').update(original).digest('hex')
	};
}

const EXIF_FIELDS = ['DateTimeOriginal', 'CreateDate'];
const asDate = (exif: Record<string, unknown> | undefined) => {
	const d = exif?.DateTimeOriginal ?? exif?.CreateDate;
	return d instanceof Date && !isNaN(d.getTime()) ? d : null;
};

/** Aufnahmedatum aus EXIF. Für HEIC-Varianten, die exifr nicht direkt liest, wird der TIFF-Block gesucht. */
async function readTakenAt(buf: Buffer): Promise<Date | null> {
	try {
		const d = asDate(await exifr.parse(buf, EXIF_FIELDS));
		if (d) return d;
	} catch {
		/* weiter mit Fallback */
	}
	for (const magic of [Buffer.from([0x4d, 0x4d, 0x00, 0x2a]), Buffer.from([0x49, 0x49, 0x2a, 0x00])]) {
		let i = buf.indexOf(magic);
		for (let tries = 0; i >= 0 && tries < 5; tries++, i = buf.indexOf(magic, i + 1)) {
			try {
				const d = asDate(await exifr.parse(buf.subarray(i), EXIF_FIELDS));
				if (d) return d;
			} catch {
				/* nächster Treffer */
			}
		}
	}
	return null;
}

export async function removeFiles(photoId: string, originalPath: string) {
	const files = [originalPath, ...Object.keys(VARIANTS).map((v) => derivedRel(photoId, v as Variant))];
	await Promise.all(files.map((f) => fs.rm(abs(f), { force: true })));
}

/** Verschiebt Original in den Papierkorb und löscht die (regenerierbaren) Varianten. */
export async function trashPhoto(photoId: string, originalPath: string, trashFolder: string) {
	const dest = path.join('trash', trashFolder, path.basename(originalPath));
	await fs.mkdir(path.dirname(abs(dest)), { recursive: true });
	try {
		await fs.rename(abs(originalPath), abs(dest));
	} catch {
		/* Original fehlt bereits */
	}
	await Promise.all(
		Object.keys(VARIANTS).map((v) => fs.rm(abs(derivedRel(photoId, v as Variant)), { force: true }))
	);
	return path.join('trash', trashFolder);
}

export async function purgeTrash() {
	const dir = path.join(config.photosDir, 'trash');
	const cutoff = Date.now() - config.trashRetentionDays * 864e5;
	let items: string[] = [];
	try {
		items = await fs.readdir(dir);
	} catch {
		return;
	}
	for (const name of items) {
		const p = path.join(dir, name);
		const st = await fs.stat(p);
		if (st.mtimeMs < cutoff) await fs.rm(p, { recursive: true, force: true });
	}
}

export function absolutePath(rel: string) {
	const p = path.resolve(config.photosDir, rel);
	if (!p.startsWith(path.resolve(config.photosDir) + path.sep)) throw new Error('Ungültiger Pfad');
	return p;
}
