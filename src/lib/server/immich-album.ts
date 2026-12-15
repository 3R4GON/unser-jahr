/**
 * Gemeinsames Immich-Album „Unsere gemeinsamen Jahre“ – eins pro Gruppe, über alle Jahre.
 *
 * - Wer es zuerst einschaltet, legt das Album in seinem Immich an (Besitzer).
 * - Jede Person, die mitmacht, fügt nur IHRE eigenen Bilder (Haupt + Extras) mit IHREM Schlüssel hinzu;
 *   der Besitzer-Schlüssel gibt das Album dafür einmal frei (Rolle „editor“).
 * - Welches Immich-Foto? Aus Immich übernommen → genau das; vom Handy hochgeladen → dasselbe Foto in Immich
 *   suchen (Aufnahmezeit/Dateiname/Größe); nicht gefunden oder nicht eindeutig → Original hochladen.
 * - Läuft im Hintergrund nach jedem Upload; landet ein Bild im Papierkorb, kommt es aus dem Album raus
 *   (das Foto selbst bleibt in Immich).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { db, schema } from './db';
import { config } from './config';
import { displayNames, groupMembers } from './access';
import {
	ALBUM_GONE,
	ImmichError,
	addToAlbum,
	albumUsers,
	createAlbum,
	findAsset,
	immichEnabled,
	immichUserId,
	keyOf,
	removeFromAlbum,
	shareAlbum,
	uploadAsset
} from './immich';

export const ALBUM_NAME = 'Unsere gemeinsamen Jahre';

const member = (groupId: string, userId: string) =>
	db
		.select()
		.from(schema.immichAlbumMembers)
		.where(and(eq(schema.immichAlbumMembers.groupId, groupId), eq(schema.immichAlbumMembers.userId, userId)))
		.get();
const albumOf = (groupId: string) => db.select().from(schema.immichAlbums).where(eq(schema.immichAlbums.groupId, groupId)).get();

/** Meine Fotos in der Gruppe (alle Jahre) mit Immich-Zuordnung */
function myPhotos(groupId: string, userId: string) {
	return db
		.select({
			id: schema.photos.id,
			originalPath: schema.photos.originalPath,
			name: schema.photos.originalName,
			takenAt: schema.photos.takenAt,
			createdAt: schema.photos.createdAt,
			width: schema.photos.width,
			height: schema.photos.height,
			assetId: schema.photoImmich.assetId,
			inAlbum: schema.photoImmich.inAlbum
		})
		.from(schema.photos)
		.innerJoin(schema.entries, eq(schema.entries.id, schema.photos.entryId))
		.leftJoin(schema.photoImmich, eq(schema.photoImmich.photoId, schema.photos.id))
		.where(and(eq(schema.entries.groupId, groupId), eq(schema.entries.userId, userId)))
		.all();
}

const running = new Map<string, Promise<void>>();
const again = new Set<string>();

/** Zustand für die Einstellungen */
export function albumStatus(groupId: string, userId: string) {
	const album = albumOf(groupId);
	const m = member(groupId, userId);
	const photos = m ? myPhotos(groupId, userId) : [];
	const members = groupMembers(groupId);
	const name = displayNames(album ? [album.ownerUserId] : [], members);
	return {
		album: album ? { owner: album.ownerUserId === userId ? 'dir' : name(album.ownerUserId), mine: album.ownerUserId === userId } : null,
		enabled: !!m,
		total: photos.length,
		inAlbum: album ? photos.filter((p) => p.inAlbum === album.albumId).length : 0,
		lastSyncAt: m?.lastSyncAt?.toISOString() ?? null,
		lastError: m?.lastError ?? null,
		running: running.has(`${groupId}:${userId}`)
	};
}

export function enableAlbum(groupId: string, userId: string) {
	db.insert(schema.immichAlbumMembers).values({ groupId, userId, enabledAt: new Date() }).onConflictDoNothing().run();
	return queueAlbumSync(groupId, userId);
}

export function disableAlbum(groupId: string, userId: string) {
	db.delete(schema.immichAlbumMembers)
		.where(and(eq(schema.immichAlbumMembers.groupId, groupId), eq(schema.immichAlbumMembers.userId, userId)))
		.run();
}

/** Bei aus Immich übernommenen Bildern die Asset-ID merken – dann wird nichts gesucht oder doppelt hochgeladen */
export function rememberImmichAsset(photoId: string, userId: string, assetId: string) {
	db.insert(schema.photoImmich).values({ photoId, userId, assetId }).onConflictDoNothing().run();
}

/** Abgleich im Hintergrund anstoßen (nie mehrere gleichzeitig pro Person und Gruppe) */
export function queueAlbumSync(groupId: string, userId: string): Promise<void> {
	if (!immichEnabled() || !member(groupId, userId)) return Promise.resolve();
	const k = `${groupId}:${userId}`;
	const busy = running.get(k);
	if (busy) {
		again.add(k);
		return busy;
	}
	const job = (async () => {
		do {
			again.delete(k);
			await syncOnce(groupId, userId);
		} while (again.has(k));
	})().finally(() => running.delete(k));
	running.set(k, job);
	return job;
}

function setStatus(groupId: string, userId: string, error: string | null) {
	db.update(schema.immichAlbumMembers)
		.set({ lastSyncAt: new Date(), lastError: error })
		.where(and(eq(schema.immichAlbumMembers.groupId, groupId), eq(schema.immichAlbumMembers.userId, userId)))
		.run();
}

async function syncOnce(groupId: string, userId: string, retry = true): Promise<void> {
	try {
		await sync(groupId, userId);
		setStatus(groupId, userId, null);
	} catch (e) {
		if (e instanceof ImmichError && e.message === ALBUM_GONE && retry && (await albumReallyGone(groupId, userId))) {
			// Album wurde in Immich gelöscht → neu anlegen und alles erneut hinzufügen
			db.delete(schema.immichAlbums).where(eq(schema.immichAlbums.groupId, groupId)).run();
			db.update(schema.immichAlbumMembers).set({ sharedAt: null }).where(eq(schema.immichAlbumMembers.groupId, groupId)).run();
			return syncOnce(groupId, userId, false);
		}
		if (e instanceof ImmichError && e.message === ALBUM_GONE && retry) {
			// Album existiert, ich sehe es aber nicht (mehr) → Freigabe erneuern
			db.update(schema.immichAlbumMembers)
				.set({ sharedAt: null })
				.where(and(eq(schema.immichAlbumMembers.groupId, groupId), eq(schema.immichAlbumMembers.userId, userId)))
				.run();
			return syncOnce(groupId, userId, false);
		}
		const msg = e instanceof ImmichError ? e.message : 'Unerwarteter Fehler beim Abgleich.';
		if (!(e instanceof ImmichError)) console.error('Immich-Album:', e);
		setStatus(groupId, userId, msg);
	}
}

/**
 * Ist das Album wirklich weg – oder fehlt nur mir der Zugriff? Immich antwortet in beiden Fällen gleich.
 * Entscheidend ist die Sicht des Besitzers; ohne dessen Schlüssel wird nichts neu angelegt.
 */
async function albumReallyGone(groupId: string, userId: string) {
	const album = albumOf(groupId);
	if (!album) return false;
	const ownerKey = album.ownerUserId === userId ? keyOf(userId) : keyOf(album.ownerUserId);
	if (!ownerKey) return false;
	try {
		await albumUsers(ownerKey, album.albumId);
		return false;
	} catch (e) {
		return e instanceof ImmichError && e.message === ALBUM_GONE;
	}
}

async function sync(groupId: string, userId: string) {
	const key = keyOf(userId);
	if (!key) throw new ImmichError('Bitte unter Konto → Immich neu verbinden.');
	const group = db.select().from(schema.groups).where(eq(schema.groups.id, groupId)).get();
	if (!group) return;

	// 1. Album anlegen (erste Person) bzw. für mich freigeben
	let album = albumOf(groupId);
	if (!album) {
		const albumId = await createAlbum(key, ALBUM_NAME, `Alle Monatsbilder aus „${group.name}“ – gepflegt von Unser Jahr.`);
		db.insert(schema.immichAlbums).values({ groupId, albumId, ownerUserId: userId, createdAt: new Date() }).onConflictDoNothing().run();
		album = albumOf(groupId)!;
	}
	if (album.ownerUserId === userId) await albumUsers(key, album.albumId); // gibt es das Album noch?
	if (album.ownerUserId !== userId && !member(groupId, userId)?.sharedAt) {
		const me = await myImmichId(userId, key);
		const ownerKey = keyOf(album.ownerUserId);
		if (!ownerKey) throw new ImmichError('Wer das Album angelegt hat, ist nicht mehr mit Immich verbunden – Freigabe nicht möglich.');
		const users = await albumUsers(ownerKey, album.albumId);
		if (!users.has(me)) await shareAlbum(ownerKey, album.albumId, me);
		db.update(schema.immichAlbumMembers)
			.set({ sharedAt: new Date() })
			.where(and(eq(schema.immichAlbumMembers.groupId, groupId), eq(schema.immichAlbumMembers.userId, userId)))
			.run();
	}

	// 2. Meine Bilder zuordnen (übernommen / gefunden / hochgeladen) und hinzufügen
	const todo = myPhotos(groupId, userId).filter((p) => p.inAlbum !== album!.albumId);
	const batch: { photoId: string; assetId: string }[] = [];
	const flush = async () => {
		if (!batch.length) return;
		const ok = await addToAlbum(key, album!.albumId, batch.map((b) => b.assetId));
		for (const b of batch)
			if (ok.has(b.assetId)) db.update(schema.photoImmich).set({ inAlbum: album!.albumId }).where(eq(schema.photoImmich.photoId, b.photoId)).run();
		batch.length = 0;
	};
	for (const p of todo) {
		let assetId = p.assetId;
		if (!assetId) {
			const found = await findAsset(key, { takenAt: p.takenAt, name: p.name, width: p.width, height: p.height });
			if (typeof found === 'object') assetId = found.id;
			else {
				const abs = path.join(config.photosDir, p.originalPath);
				const data = await fs.readFile(abs);
				assetId = await uploadAsset(key, {
					data,
					name: p.name || `unser-jahr${path.extname(p.originalPath) || '.jpg'}`,
					takenAt: p.takenAt ?? p.createdAt,
					deviceAssetId: `unser-jahr-${p.id}`
				});
			}
			db.insert(schema.photoImmich)
				.values({ photoId: p.id, userId, assetId })
				.onConflictDoUpdate({ target: schema.photoImmich.photoId, set: { assetId } })
				.run();
		}
		batch.push({ photoId: p.id, assetId });
		if (batch.length >= 50) await flush();
	}
	await flush();
}

async function myImmichId(userId: string, key: string) {
	const row = db.select({ id: schema.immichKeys.immichUserId }).from(schema.immichKeys).where(eq(schema.immichKeys.userId, userId)).get();
	if (row?.id) return row.id;
	const id = await immichUserId(key);
	db.update(schema.immichKeys).set({ immichUserId: id }).where(eq(schema.immichKeys.userId, userId)).run();
	return id;
}

/**
 * Bilder kommen in den Papierkorb → aus dem Album nehmen (mit dem Schlüssel der Person, die sie hinzugefügt hat).
 * Vor dem Löschen der Fotozeilen aufrufen; läuft im Hintergrund.
 */
export function queueAlbumRemoval(photoIds: string[]) {
	if (!immichEnabled() || !photoIds.length) return;
	const rows = db.select().from(schema.photoImmich).where(inArray(schema.photoImmich.photoId, photoIds)).all().filter((r) => r.inAlbum);
	const byUserAlbum = new Map<string, { userId: string; albumId: string; ids: string[] }>();
	for (const r of rows) {
		const k = `${r.userId}:${r.inAlbum}`;
		if (!byUserAlbum.has(k)) byUserAlbum.set(k, { userId: r.userId, albumId: r.inAlbum!, ids: [] });
		byUserAlbum.get(k)!.ids.push(r.assetId);
	}
	for (const { userId, albumId, ids } of byUserAlbum.values()) {
		const key = keyOf(userId);
		if (key) removeFromAlbum(key, albumId, ids).catch((e) => console.error('Immich-Album: Entfernen fehlgeschlagen –', e instanceof Error ? e.message : e));
	}
}

/** Für Tests/Herunterfahren: auf alle laufenden Abgleiche warten */
export const albumSyncsIdle = () => Promise.all([...running.values()]);
