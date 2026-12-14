import fs from 'node:fs/promises';
import sharp from 'sharp';
import { and, eq, inArray } from 'drizzle-orm';
import { db, schema } from './db';
import { displayNames, groupMembers, groupsOf } from './access';
import { absolutePath, derivedRel } from './photos';
import { config } from './config';
import { monthName } from '#lib/months.ts';
import type { CropRect } from '#lib/frames.ts';
import { captionSvg, type CaptionMode } from './caption';

/**
 * Bilder für Home Assistant (Kamera-Entitäten, z. B. auf Tessera-Panels).
 * Es gilt dieselbe Aufdecken-Regel wie in der App – aus Sicht der Person, der das Token gehört.
 */

export const SCOPES = ['year', 'month', 'year_ago', 'all'] as const;
export type Scope = (typeof SCOPES)[number];
const MAX_LIST = 1000;

const now = () => (config.reminders.testNow ? new Date(config.reminders.testNow) : new Date());

function pickGroup(userId: string, param: string | null) {
	const groups = groupsOf(userId);
	if (!param) return groups[0] ?? null;
	return groups.find((g) => g.id === param || g.name.toLowerCase() === param.toLowerCase()) ?? null;
}

export function listHaPhotos(user: { id: string }, groupParam: string | null, scope: Scope, extras: boolean) {
	const group = pickGroup(user.id, groupParam);
	if (!group) return null;
	const at = now();
	const y = at.getFullYear();
	const m = at.getMonth() + 1;

	const filter =
		scope === 'year'
			? and(eq(schema.entries.groupId, group.id), eq(schema.entries.year, y))
			: scope === 'month'
				? and(eq(schema.entries.groupId, group.id), eq(schema.entries.year, y), eq(schema.entries.month, m))
				: scope === 'year_ago'
					? and(eq(schema.entries.groupId, group.id), eq(schema.entries.year, y - 1), eq(schema.entries.month, m))
					: eq(schema.entries.groupId, group.id);
	const entries = db.select().from(schema.entries).where(filter).all();
	const unlocked = new Set(entries.filter((e) => e.userId === user.id).map((e) => `${e.year}-${e.month}`));
	const visible = entries.filter((e) => unlocked.has(`${e.year}-${e.month}`));
	const byId = new Map(visible.map((e) => [e.id, e]));
	const photos = visible.length
		? db
				.select({ id: schema.photos.id, entryId: schema.photos.entryId, kind: schema.photos.kind, position: schema.photos.position })
				.from(schema.photos)
				.where(inArray(schema.photos.entryId, [...byId.keys()]))
				.all()
				.filter((p) => extras || p.kind === 'main')
		: [];
	const name = displayNames(visible.map((e) => e.userId), groupMembers(group.id));
	// Stand der eigenen Ausschnitte je Bild – damit Kameras ihren Bild-Cache nach einer Änderung erneuern
	const cropAt = new Map<string, number>();
	if (photos.length)
		for (const c of db
			.select({ photoId: schema.photoCrops.photoId, at: schema.photoCrops.updatedAt })
			.from(schema.photoCrops)
			.where(and(eq(schema.photoCrops.userId, user.id), inArray(schema.photoCrops.photoId, photos.map((p) => p.id))))
			.all())
			cropAt.set(c.photoId, Math.max(cropAt.get(c.photoId) ?? 0, +c.at));
	const list = photos
		.map((p) => {
			const e = byId.get(p.entryId)!;
			return {
				id: p.id,
				year: e.year,
				month: e.month,
				month_name: monthName(e.month),
				person: name(e.userId),
				me: e.userId === user.id,
				title: e.title,
				main: p.kind === 'main',
				crop: cropAt.get(p.id) ?? null,
				_order: e.year * 10000 + e.month * 100 + (e.userId === user.id ? 0 : 10) + p.position
			};
		})
		.sort((a, b) => a._order - b._order)
		.slice(-MAX_LIST)
		.map(({ _order, ...p }) => p);
	return { group: group.name, group_id: group.id, scope, count: list.length, latest_id: list.at(-1)?.id ?? null, photos: list };
}

/** Darf die Person dieses Foto sehen? Liefert die Foto-ID oder null (unbekannt und verboten sehen gleich aus). */
export function visiblePhoto(userId: string, photoId: string) {
	if (!/^[A-Za-z0-9_-]{8,64}$/.test(photoId)) return null;
	const row = db
		.select({ id: schema.photos.id, groupId: schema.entries.groupId, owner: schema.entries.userId, year: schema.entries.year, month: schema.entries.month })
		.from(schema.photos)
		.innerJoin(schema.entries, eq(schema.entries.id, schema.photos.entryId))
		.where(eq(schema.photos.id, photoId))
		.get();
	if (!row) return null;
	const member = db
		.select({ u: schema.memberships.userId })
		.from(schema.memberships)
		.where(and(eq(schema.memberships.groupId, row.groupId), eq(schema.memberships.userId, userId)))
		.get();
	if (!member) return null;
	if (row.owner === userId) return row.id;
	const mine = db
		.select({ id: schema.entries.id })
		.from(schema.entries)
		.where(and(eq(schema.entries.groupId, row.groupId), eq(schema.entries.userId, userId), eq(schema.entries.year, row.year), eq(schema.entries.month, row.month)))
		.get();
	return mine ? row.id : null;
}

/** Text für die Beschriftung: Titel und „März 2026 · Sam“ (nur für sichtbare Bilder aufrufen) */
export function captionInfo(photoId: string) {
	const row = db
		.select({ title: schema.entries.title, owner: schema.entries.userId, year: schema.entries.year, month: schema.entries.month, groupId: schema.entries.groupId })
		.from(schema.photos)
		.innerJoin(schema.entries, eq(schema.entries.id, schema.photos.entryId))
		.where(eq(schema.photos.id, photoId))
		.get();
	if (!row) return null;
	// echter Name auch beim eigenen Bild – das Display hängt für alle sichtbar an der Wand
	const person = displayNames([row.owner], groupMembers(row.groupId))(row.owner);
	return { title: row.title?.trim() || null, sub: `${monthName(row.month)} ${row.year} · ${person}` };
}

let active = 0;
const waiting: (() => void)[] = [];

/**
 * Verkleinertes Baseline-JPEG (kein Progressive – das können ESP32-Panels nicht dekodieren), ohne Metadaten.
 * fit = cover schneidet zu, contain lässt Ränder in der Hintergrundfarbe.
 */
export async function renderHaPhoto(
	photoId: string,
	w: number,
	h: number,
	fit: 'cover' | 'contain',
	background: string,
	crop?: CropRect | null,
	caption?: { mode: CaptionMode; title: string | null; sub: string } | null
) {
	if (active >= 3) await new Promise<void>((r) => waiting.push(r));
	active++;
	try {
		for (const v of ['large', 'thumb'] as const) {
			const file = absolutePath(derivedRel(photoId, v));
			try {
				await fs.access(file);
			} catch {
				continue;
			}
			let img = sharp(file);
			if (crop && fit === 'cover') {
				// eigener Ausschnitt: aus der Variante herausschneiden, dann exakt auf die Zielgröße
				const meta = await sharp(file).metadata();
				const iw = meta.width ?? 0;
				const ih = meta.height ?? 0;
				const left = Math.min(iw - 1, Math.max(0, Math.round(crop.x * iw)));
				const top = Math.min(ih - 1, Math.max(0, Math.round(crop.y * ih)));
				const width = Math.max(1, Math.min(iw - left, Math.round(crop.w * iw)));
				const height = Math.max(1, Math.min(ih - top, Math.round(crop.h * ih)));
				img = sharp(await img.extract({ left, top, width, height }).toBuffer());
			}
			const overlay = caption ? captionSvg(w, h, caption.mode, caption.title, caption.sub) : null;
			if (overlay) img = sharp(await img.resize(w, h, { fit, position: sharp.strategy.attention, background }).flatten({ background }).toBuffer()).composite([{ input: overlay }]);
			else img = img.resize(w, h, { fit, position: sharp.strategy.attention, background }).flatten({ background });
			return await img
				.jpeg({ quality: 82, progressive: false, mozjpeg: false, chromaSubsampling: '4:2:0' })
				.toBuffer();
		}
		return null;
	} finally {
		active--;
		waiting.shift()?.();
	}
}
