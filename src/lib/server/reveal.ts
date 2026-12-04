import { and, asc, eq, inArray } from 'drizzle-orm';
import { db, schema } from './db';

/**
 * Die Aufdecken-Regel an einer Stelle: Einträge anderer eines Monats sind nur sichtbar,
 * wenn `userId` selbst für diesen Monat in der Gruppe hochgeladen hat.
 * Sortiert nach Monat, dann Upload-Zeitpunkt.
 */
export function revealedYear(groupId: string, year: number, userId: string) {
	const entries = db
		.select()
		.from(schema.entries)
		.where(and(eq(schema.entries.groupId, groupId), eq(schema.entries.year, year)))
		.orderBy(asc(schema.entries.month), asc(schema.entries.createdAt))
		.all();
	const unlocked = new Set(entries.filter((e) => e.userId === userId).map((e) => e.month));
	const visible = entries.filter((e) => unlocked.has(e.month));
	const hiddenMonths = new Set(entries.filter((e) => !unlocked.has(e.month)).map((e) => e.month)).size;
	return { entries, visible, hiddenMonths };
}

/** Fotos der gegebenen Einträge (nach Position), optional nur Hauptbilder */
export function photosOf(entries: { id: string }[], onlyMain = false) {
	if (!entries.length) return [];
	const ids = inArray(
		schema.photos.entryId,
		entries.map((e) => e.id)
	);
	return db
		.select()
		.from(schema.photos)
		.where(onlyMain ? and(ids, eq(schema.photos.kind, 'main')) : ids)
		.orderBy(asc(schema.photos.position))
		.all();
}
