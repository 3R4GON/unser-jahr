import { and, eq, inArray } from 'drizzle-orm';
import { db, schema } from './db';
import { aspectOf, type CropRect } from '#lib/frames.ts';

const EPS = 1e-4;

/**
 * Prüft einen Ausschnitt: innerhalb des Bildes, mindestens 64 px Kantenlänge
 * und passend zum Seitenverhältnis (±2 %, wegen Rundung im Browser).
 */
export function validCrop(r: CropRect, photoW: number, photoH: number, aw: number, ah: number) {
	const nums = [r.x, r.y, r.w, r.h];
	if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) return false;
	if (r.x < -EPS || r.y < -EPS || r.w <= 0 || r.h <= 0) return false;
	if (r.x + r.w > 1 + EPS || r.y + r.h > 1 + EPS) return false;
	if (r.w * photoW < 64 || r.h * photoH < 64) return false;
	const ratio = (r.w * photoW) / (r.h * photoH);
	return Math.abs(ratio / (aw / ah) - 1) <= 0.02;
}

const clamp = (r: CropRect): CropRect => {
	const x = Math.max(0, r.x);
	const y = Math.max(0, r.y);
	return { x, y, w: Math.min(r.w, 1 - x), h: Math.min(r.h, 1 - y) };
};

export function setCrop(userId: string, photoId: string, aw: number, ah: number, r: CropRect) {
	const [a, b] = aspectOf(aw, ah);
	const c = clamp(r);
	db.insert(schema.photoCrops)
		.values({ userId, photoId, aspectW: a, aspectH: b, ...c, updatedAt: new Date() })
		.onConflictDoUpdate({
			target: [schema.photoCrops.userId, schema.photoCrops.photoId, schema.photoCrops.aspectW, schema.photoCrops.aspectH],
			set: { ...c, updatedAt: new Date() }
		})
		.run();
}

export function deleteCrop(userId: string, photoId: string, aw: number, ah: number) {
	const [a, b] = aspectOf(aw, ah);
	db.delete(schema.photoCrops)
		.where(
			and(
				eq(schema.photoCrops.userId, userId),
				eq(schema.photoCrops.photoId, photoId),
				eq(schema.photoCrops.aspectW, a),
				eq(schema.photoCrops.aspectH, b)
			)
		)
		.run();
}

/** Eigene Ausschnitte für mehrere Fotos in einem Format */
/** Eigene Ausschnitte für ein Format, mit Änderungszeitpunkt (ms) */
export function cropsFor(userId: string, photoIds: string[], aw: number, ah: number) {
	if (!photoIds.length) return new Map<string, { rect: CropRect; at: number }>();
	const [a, b] = aspectOf(aw, ah);
	const rows = db
		.select()
		.from(schema.photoCrops)
		.where(
			and(
				eq(schema.photoCrops.userId, userId),
				inArray(schema.photoCrops.photoId, photoIds),
				eq(schema.photoCrops.aspectW, a),
				eq(schema.photoCrops.aspectH, b)
			)
		)
		.all();
	return new Map(rows.map((r) => [r.photoId, { rect: { x: r.x, y: r.y, w: r.w, h: r.h }, at: r.updatedAt.getTime() }]));
}

/** Passender Ausschnitt für eine Ausgabegröße (Seitenverhältnis ±1,5 %) */
export function cropForSize(userId: string, photoId: string, w: number, h: number): CropRect | null {
	const rows = db
		.select()
		.from(schema.photoCrops)
		.where(and(eq(schema.photoCrops.userId, userId), eq(schema.photoCrops.photoId, photoId)))
		.all();
	const want = w / h;
	const hit = rows
		.map((r) => ({ r, diff: Math.abs(r.aspectW / r.aspectH / want - 1) }))
		.filter((x) => x.diff <= 0.015)
		.sort((a, b) => a.diff - b.diff)[0];
	return hit ? { x: hit.r.x, y: hit.r.y, w: hit.r.w, h: hit.r.h } : null;
}
