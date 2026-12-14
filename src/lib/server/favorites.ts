/**
 * Lieblingsbild des Jahres.
 *
 * - Wählbar ab dem 30. Dezember des Jahres (Ortszeit des Servers), danach jederzeit.
 * - Jede Person wählt ein Bild aus allem, was sie in dem Jahr sehen darf (eigene Bilder und aufgedeckte
 *   Monate der anderen, Haupt- und Extrabilder). Die Wahl lässt sich ändern.
 * - Die Wahl der anderen sieht man erst, wenn man selbst gewählt hat. Und auch dann nur das Bild,
 *   wenn dessen Monat für einen aufgedeckt ist – sonst nur den Monat (Aufdecken-Regel gilt weiter).
 */
import { and, eq } from 'drizzle-orm';
import { db, schema } from './db';
import { displayNames, groupMembers } from './access';
import { config } from './config';
import { photosOf, revealedYear } from './reveal';

const now = () => (config.reminders.testNow ? new Date(config.reminders.testNow) : new Date());

/** Ab wann für dieses Jahr gewählt werden kann: 30.12., 00:00 Uhr Ortszeit */
export const favoritesOpenAt = (year: number) => new Date(year, 11, 30);
export const favoritesOpen = (year: number) => now() >= favoritesOpenAt(year);

/** Alle Fotos des Jahres, die ich sehen darf – Kandidaten fürs Lieblingsbild */
export function candidates(groupId: string, year: number, userId: string) {
	const { visible } = revealedYear(groupId, year, userId);
	const byEntry = new Map(visible.map((e) => [e.id, e]));
	return photosOf(visible).map((p) => {
		const e = byEntry.get(p.entryId)!;
		return { id: p.id, month: e.month, owner: e.userId, title: e.title, main: p.kind === 'main', width: p.width, height: p.height };
	});
}

export type FavoritePick = {
	name: string;
	isMe: boolean;
	month: number;
	/** null = Monat für mich noch verdeckt */
	photo: { id: string; owner: string; title: string } | null;
	ownerName: string | null;
};

export function favoritesOf(groupId: string, year: number, userId: string) {
	const open = favoritesOpen(year);
	const members = groupMembers(groupId);
	const rows = db
		.select({ userId: schema.favorites.userId, photoId: schema.favorites.photoId, month: schema.entries.month, owner: schema.entries.userId, title: schema.entries.title })
		.from(schema.favorites)
		.innerJoin(schema.photos, eq(schema.photos.id, schema.favorites.photoId))
		.innerJoin(schema.entries, eq(schema.entries.id, schema.photos.entryId))
		.where(and(eq(schema.favorites.groupId, groupId), eq(schema.favorites.year, year)))
		.all()
		.filter((r) => members.some((m) => m.id === r.userId));
	const mine = rows.find((r) => r.userId === userId) ?? null;
	const name = displayNames([...members.map((m) => m.id), ...rows.map((r) => r.owner)], members);
	const visibleIds = mine ? new Set(candidates(groupId, year, userId).map((c) => c.id)) : new Set<string>();

	// ohne eigene Wahl: nur, wer schon gewählt hat – nicht was
	const picks: FavoritePick[] = mine
		? members
				.map((m) => rows.find((r) => r.userId === m.id))
				.filter((r): r is (typeof rows)[number] => !!r)
				.sort((a, b) => (a.userId === userId ? -1 : b.userId === userId ? 1 : 0))
				.map((r) => ({
					name: r.userId === userId ? 'Du' : name(r.userId),
					isMe: r.userId === userId,
					month: r.month,
					photo: visibleIds.has(r.photoId) ? { id: r.photoId, owner: r.owner, title: r.title } : null,
					ownerName: visibleIds.has(r.photoId) ? (r.owner === userId ? 'dir' : name(r.owner)) : null
				}))
		: [];
	return {
		open,
		openAt: favoritesOpenAt(year).toISOString(),
		minePhotoId: mine?.photoId ?? null,
		picks,
		chosen: members.filter((m) => rows.some((r) => r.userId === m.id)).map((m) => (m.id === userId ? 'Du' : name(m.id))),
		waitingFor: members.filter((m) => !rows.some((r) => r.userId === m.id) && m.id !== userId).map((m) => name(m.id))
	};
}

export type Favorites = ReturnType<typeof favoritesOf>;

/** Wahl speichern; gibt eine Fehlermeldung zurück oder null */
export function pickFavorite(groupId: string, year: number, userId: string, photoId: string): string | null {
	if (!favoritesOpen(year)) return `Das Lieblingsbild kannst du ab dem 30. Dezember ${year} wählen.`;
	if (!candidates(groupId, year, userId).some((c) => c.id === photoId)) return 'Dieses Bild kannst du nicht wählen.';
	db.insert(schema.favorites)
		.values({ groupId, userId, year, photoId, updatedAt: new Date() })
		.onConflictDoUpdate({ target: [schema.favorites.groupId, schema.favorites.userId, schema.favorites.year], set: { photoId, updatedAt: new Date() } })
		.run();
	return null;
}
