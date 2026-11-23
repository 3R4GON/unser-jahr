import { and, eq, inArray } from 'drizzle-orm';
import { db, schema } from './db';
import { displayNames, groupMembers } from './access';
import type { SessionUser } from './auth';

export type Place = {
	photoId: string;
	lat: number;
	lng: number;
	month: number;
	userId: string;
	name: string;
	accent: string;
	title: string;
	main: boolean;
};

const round = (v: number) => Math.round(v * 1e5) / 1e5;

/** Entfernung in km (Haversine) */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
	const r = Math.PI / 180;
	const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
	return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * Orte eines Jahres für die Karte. Gleiche Regel wie überall: Fotos anderer nur aus Monaten,
 * für die ich selbst hochgeladen habe. Verdeckte Monate werden nur gezählt.
 */
export function loadYearPlaces(group: { id: string; name: string }, year: number, me: SessionUser) {
	const entries = db
		.select({ id: schema.entries.id, userId: schema.entries.userId, month: schema.entries.month, title: schema.entries.title })
		.from(schema.entries)
		.where(and(eq(schema.entries.groupId, group.id), eq(schema.entries.year, year)))
		.all();
	const unlocked = new Set(entries.filter((e) => e.userId === me.id).map((e) => e.month));
	const visible = entries.filter((e) => unlocked.has(e.month));
	const hiddenMonths = new Set(entries.filter((e) => !unlocked.has(e.month)).map((e) => e.month)).size;
	const byId = new Map(visible.map((e) => [e.id, e]));

	const photos = visible.length
		? db
				.select({ id: schema.photos.id, entryId: schema.photos.entryId, lat: schema.photos.lat, lng: schema.photos.lng, kind: schema.photos.kind, position: schema.photos.position })
				.from(schema.photos)
				.where(inArray(schema.photos.entryId, [...byId.keys()]))
				.all()
		: [];

	const userIds = [...new Set(visible.map((e) => e.userId))];
	const name = displayNames(userIds, groupMembers(group.id));
	const accents = new Map(
		userIds.length
			? db.select({ id: schema.users.id, accent: schema.users.accent }).from(schema.users).where(inArray(schema.users.id, userIds)).all().map((u) => [u.id, u.accent])
			: []
	);

	const places: Place[] = [];
	let withoutLocation = 0;
	for (const p of photos) {
		const e = byId.get(p.entryId)!;
		if (p.lat === null || p.lng === null) {
			withoutLocation++;
			continue;
		}
		places.push({
			photoId: p.id,
			lat: round(p.lat),
			lng: round(p.lng),
			month: e.month,
			userId: e.userId,
			name: name(e.userId),
			accent: /^#[0-9A-Fa-f]{6}$/.test(accents.get(e.userId) ?? '') ? accents.get(e.userId)! : '#5E554C',
			title: e.title,
			main: p.kind === 'main'
		});
	}
	places.sort((a, b) => a.month - b.month || Number(b.userId === me.id) - Number(a.userId === me.id) || Number(b.main) - Number(a.main));

	// Kennzahlen: Orte ≈ 1 km genau zusammengefasst, größte Entfernung zwischen zwei Orten
	const distinct = new Set(places.map((p) => `${p.lat.toFixed(2)},${p.lng.toFixed(2)}`)).size;
	let farthest = 0;
	for (let i = 0; i < places.length; i++) for (let j = i + 1; j < places.length; j++) farthest = Math.max(farthest, distanceKm(places[i], places[j]));

	return {
		year,
		group: { id: group.id, name: group.name },
		places,
		people: userIds.map((id) => ({ id, name: name(id), accent: places.find((p) => p.userId === id)?.accent ?? '#5E554C' })),
		stats: { places: distinct, months: new Set(places.map((p) => p.month)).size, farthestKm: Math.round(farthest), withoutLocation, hiddenMonths }
	};
}

export type YearPlaces = ReturnType<typeof loadYearPlaces>;
