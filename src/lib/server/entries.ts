import fs from 'node:fs/promises';
import path from 'node:path';
import { and, eq, inArray, lt } from 'drizzle-orm';
import { db, schema } from './db';
import { config } from './config';
import { newId } from './auth';
import { VARIANTS, absolutePath, derivedRel, type Variant } from './photos';
import { queueAlbumRemoval, queueAlbumSync } from './immich-album';

type Entry = typeof schema.entries.$inferSelect;
type Photo = typeof schema.photos.$inferSelect;
type Reaction = typeof schema.reactions.$inferSelect;
type Comment = typeof schema.comments.$inferSelect;

/** JSON im Papierkorb: Datumswerte als Zahl, damit sie beim Wiederherstellen exakt zurückkommen */
type Snapshot = {
	entry: Omit<Entry, 'createdAt'> & { createdAt: number };
	photos: (Omit<Photo, 'createdAt' | 'takenAt'> & { createdAt: number; takenAt: number | null })[];
	reactions: (Omit<Reaction, 'createdAt'> & { createdAt: number })[];
	comments: (Omit<Comment, 'createdAt'> & { createdAt: number })[];
};

const variantFiles = (photoId: string) => Object.keys(VARIANTS).map((v) => derivedRel(photoId, v as Variant));
const exists = (p: string) => fs.access(p).then(() => true, () => false);

async function move(fromRel: string, toRel: string) {
	const from = absolutePath(fromRel);
	if (!(await exists(from))) return;
	const to = absolutePath(toRel);
	await fs.mkdir(path.dirname(to), { recursive: true });
	await fs.rename(from, to);
}

/** Löscht Originale und Varianten der Fotos endgültig. */
async function removePhotoFiles(photos: Pick<Photo, 'id' | 'originalPath'>[]) {
	await Promise.all(
		photos.flatMap((p) => [p.originalPath, ...variantFiles(p.id)]).map((rel) => fs.rm(absolutePath(rel), { force: true }))
	);
}

/**
 * Eintrag in den Papierkorb legen: Zeilen als Snapshot speichern, Dateien verschieben,
 * Eintrag löschen. Der Monat ist danach für die Person wieder offen.
 */
export async function trashEntry(entryId: string, opts: { removedBy: string | null; reason?: string }) {
	const entry = db.select().from(schema.entries).where(eq(schema.entries.id, entryId)).get();
	if (!entry) return null;
	const photos = db.select().from(schema.photos).where(eq(schema.photos.entryId, entryId)).all();
	const reactions = db.select().from(schema.reactions).where(eq(schema.reactions.entryId, entryId)).all();
	const comments = db.select().from(schema.comments).where(eq(schema.comments.entryId, entryId)).all();
	// aus dem gemeinsamen Immich-Album nehmen, solange die Zuordnung noch existiert
	queueAlbumRemoval(photos.map((p) => p.id));
	const id = newId();
	const folder = path.join('trash', id);

	for (const p of photos) {
		await move(p.originalPath, path.join(folder, 'originals', path.basename(p.originalPath)));
		for (const v of variantFiles(p.id)) await move(v, path.join(folder, 'derived', path.basename(v)));
	}

	const snapshot: Snapshot = {
		entry: { ...entry, createdAt: entry.createdAt.getTime() },
		photos: photos.map((p) => ({ ...p, createdAt: p.createdAt.getTime(), takenAt: p.takenAt?.getTime() ?? null })),
		reactions: reactions.map((r) => ({ ...r, createdAt: r.createdAt.getTime() })),
		comments: comments.map((c) => ({ ...c, createdAt: c.createdAt.getTime() }))
	};
	const now = new Date();
	db.transaction((tx) => {
		tx.delete(schema.entries).where(eq(schema.entries.id, entryId)).run();
		tx.insert(schema.trashEntries)
			.values({
				id,
				groupId: entry.groupId,
				userId: entry.userId,
				year: entry.year,
				month: entry.month,
				removedBy: opts.removedBy,
				reason: opts.reason ?? '',
				snapshot,
				folder,
				photoCount: photos.length,
				createdAt: now
			})
			.run();
		tx.insert(schema.adminLog)
			.values({
				id: newId(),
				adminId: opts.removedBy,
				action: 'remove_entry',
				groupId: entry.groupId,
				targetUserId: entry.userId,
				year: entry.year,
				month: entry.month,
				reason: opts.reason ?? '',
				trashPath: folder,
				createdAt: now
			})
			.run();
	});
	return id;
}

export type RestoreResult = { ok: true } | { ok: false; reason: string };

/** Eintrag aus dem Papierkorb zurückholen – nur wenn die Person noch Mitglied ist und den Monat nicht neu befüllt hat. */
export async function restoreEntry(trashId: string, groupId: string, restoredBy: string): Promise<RestoreResult> {
	const t = db
		.select()
		.from(schema.trashEntries)
		.where(and(eq(schema.trashEntries.id, trashId), eq(schema.trashEntries.groupId, groupId)))
		.get();
	if (!t) return { ok: false, reason: 'Nicht mehr im Papierkorb.' };
	const s = t.snapshot as Snapshot;
	if (!t.userId) return { ok: false, reason: 'Der Account dieser Person existiert nicht mehr.' };
	const member = db
		.select()
		.from(schema.memberships)
		.where(and(eq(schema.memberships.groupId, groupId), eq(schema.memberships.userId, t.userId)))
		.get();
	if (!member) return { ok: false, reason: 'Die Person ist nicht mehr in der Gruppe.' };
	const taken = db
		.select({ id: schema.entries.id })
		.from(schema.entries)
		.where(
			and(eq(schema.entries.groupId, groupId), eq(schema.entries.userId, t.userId), eq(schema.entries.year, t.year), eq(schema.entries.month, t.month))
		)
		.get();
	if (taken) return { ok: false, reason: 'Für diesen Monat gibt es inzwischen einen neuen Eintrag.' };

	for (const p of s.photos) {
		await move(path.join(t.folder, 'originals', path.basename(p.originalPath)), p.originalPath);
		for (const v of variantFiles(p.id)) await move(path.join(t.folder, 'derived', path.basename(v)), v);
	}

	// Reaktionen/Kommentare nur von Personen, die es noch gibt
	const userIds = [...new Set([...s.reactions.map((r) => r.userId), ...s.comments.map((c) => c.userId)])];
	const alive = new Set(
		userIds.length ? db.select({ id: schema.users.id }).from(schema.users).where(inArray(schema.users.id, userIds)).all().map((u) => u.id) : []
	);
	db.transaction((tx) => {
		tx.insert(schema.entries).values({ ...s.entry, createdAt: new Date(s.entry.createdAt) }).run();
		for (const p of s.photos)
			tx.insert(schema.photos)
				.values({ ...p, createdAt: new Date(p.createdAt), takenAt: p.takenAt === null ? null : new Date(p.takenAt) })
				.run();
		for (const r of s.reactions.filter((r) => alive.has(r.userId)))
			tx.insert(schema.reactions).values({ ...r, createdAt: new Date(r.createdAt) }).run();
		for (const c of s.comments.filter((c) => alive.has(c.userId)))
			tx.insert(schema.comments).values({ ...c, createdAt: new Date(c.createdAt) }).run();
		tx.delete(schema.trashEntries).where(eq(schema.trashEntries.id, t.id)).run();
		tx.insert(schema.adminLog)
			.values({
				id: newId(),
				adminId: restoredBy,
				action: 'restore_entry',
				groupId,
				targetUserId: t.userId,
				year: t.year,
				month: t.month,
				createdAt: new Date()
			})
			.run();
	});
	await fs.rm(absolutePath(t.folder), { recursive: true, force: true });
	void queueAlbumSync(groupId, t.userId);
	return { ok: true };
}

/** Papierkorb-Eintrag sofort endgültig löschen (Zeile + Dateien). */
export async function purgeTrashEntry(trashId: string, groupId?: string) {
	const t = db.select().from(schema.trashEntries).where(eq(schema.trashEntries.id, trashId)).get();
	if (!t || (groupId && t.groupId !== groupId)) return false;
	db.delete(schema.trashEntries).where(eq(schema.trashEntries.id, t.id)).run();
	await fs.rm(absolutePath(t.folder), { recursive: true, force: true });
	return true;
}

/** Einträge endgültig löschen (z. B. auf eigenen Wunsch beim Verlassen oder Löschen des Accounts). */
export async function deleteEntriesPermanently(entryIds: string[]) {
	if (!entryIds.length) return;
	const photos = db.select().from(schema.photos).where(inArray(schema.photos.entryId, entryIds)).all();
	db.delete(schema.entries).where(inArray(schema.entries.id, entryIds)).run();
	await removePhotoFiles(photos);
}

/** Alle Dateien einer Gruppe endgültig löschen (Gruppe löschen). */
export async function deleteGroupFiles(groupId: string) {
	const trash = db.select().from(schema.trashEntries).where(eq(schema.trashEntries.groupId, groupId)).all();
	const entries = db.select({ id: schema.entries.id }).from(schema.entries).where(eq(schema.entries.groupId, groupId)).all();
	const photos = entries.length ? db.select().from(schema.photos).where(inArray(schema.photos.entryId, entries.map((e) => e.id))).all() : [];
	await removePhotoFiles(photos);
	for (const t of trash) await fs.rm(absolutePath(t.folder), { recursive: true, force: true });
	await fs.rm(absolutePath(path.join('originals', groupId)), { recursive: true, force: true });
}

/** Papierkorb-Inhalte einer Person endgültig löschen (Account löschen). */
export async function deleteUserTrash(userId: string) {
	const trash = db.select().from(schema.trashEntries).where(eq(schema.trashEntries.userId, userId)).all();
	for (const t of trash) await purgeTrashEntry(t.id);
}

/** Abgelaufene Papierkorb-Einträge und alte, nicht mehr referenzierte Ordner entfernen. */
export async function purgeExpiredTrash() {
	const cutoff = new Date(Date.now() - config.trashRetentionDays * 864e5);
	for (const t of db.select().from(schema.trashEntries).where(lt(schema.trashEntries.createdAt, cutoff)).all()) await purgeTrashEntry(t.id);
	// Ordner ohne Datenbankeintrag (z. B. aus älteren Versionen) nach Alter aufräumen
	const known = new Set(db.select({ f: schema.trashEntries.folder }).from(schema.trashEntries).all().map((r) => path.basename(r.f)));
	const dir = absolutePath('trash');
	let names: string[] = [];
	try {
		names = await fs.readdir(dir);
	} catch {
		return;
	}
	for (const name of names) {
		if (known.has(name)) continue;
		const st = await fs.stat(path.join(dir, name)).catch(() => null);
		if (st && st.mtimeMs < cutoff.getTime()) await fs.rm(path.join(dir, name), { recursive: true, force: true });
	}
}
