import { error, fail, redirect } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '#lib/server/db/index.ts';
import { newId } from '#lib/server/auth.ts';
import { canSeeEntry, hasEntry, requireGroup } from '#lib/server/access.ts';
import { COMMENT_MAX, isReactionKey } from '#lib/months.ts';
import { loadMonth } from '#lib/server/month.ts';
import { isFuture, isValidPeriod } from '#lib/server/time.ts';
import { PhotoError, removeFiles, storePhoto, type ProcessedPhoto } from '#lib/server/photos.ts';
import { trashEntry } from '#lib/server/entries.ts';
import { str } from '#lib/server/forms.ts';
import { config } from '#lib/server/config.ts';
import { promptFor } from '#lib/server/prompts.ts';
import { queueUploadNotice } from '#lib/server/couple-notify.ts';
import { ImmichError, hasKey, immichEnabled, isAssetId, keyOf, original } from '#lib/server/immich.ts';
import { queueAlbumSync, rememberImmichAsset } from '#lib/server/immich-album.ts';
import type { Actions, PageServerLoad } from './$types';

const MAX_EXTRAS = 3;

function period(params: { year: string; month: string }) {
	const year = Number(params.year);
	const month = Number(params.month);
	if (!isValidPeriod(year, month)) error(404, 'Monat ungültig.');
	return { year, month };
}

/** Eintrag dieser Gruppe/dieses Monats laden, den ich sehen darf – sonst 404 */
function visibleEntry(entryId: string, groupId: string, year: number, month: number, meId: string) {
	const entry = db
		.select()
		.from(schema.entries)
		.where(and(eq(schema.entries.id, entryId), eq(schema.entries.groupId, groupId)))
		.get();
	if (!entry || entry.year !== year || entry.month !== month || !canSeeEntry(meId, entry)) return null;
	return entry;
}

export const load: PageServerLoad = ({ params, locals }) => {
	const me = locals.user!;
	const { year, month } = period(params);
	const { group, canModerate } = requireGroup(params.gid, me);
	if (isFuture(year, month)) redirect(303, `/g/${group.id}/${year}`);
	return {
		...loadMonth(group, year, month, me, canModerate),
		maxUploadMb: config.maxUploadMb,
		maxRequestMb: config.maxRequestMb,
		// 'off' = nicht eingerichtet, 'setup' = Admin hat Immich eingerichtet, ich aber noch keinen Schlüssel
		immich: !immichEnabled() ? 'off' : hasKey(me.id) ? 'on' : 'setup'
	};
};

export const actions: Actions = {
	upload: async ({ params, locals, request }) => {
		const me = locals.user!;
		const { year, month } = period(params);
		const { group } = requireGroup(params.gid, me);
		if (isFuture(year, month)) return fail(400, { error: 'Für zukünftige Monate kann noch nichts hochgeladen werden.' });
		if (hasEntry(group.id, me.id, year, month))
			return fail(409, { error: 'Für diesen Monat hast du bereits hochgeladen.' });

		const fd = await request.formData();
		let main = fd.get('main');
		const extras = fd.getAll('extras').filter((f): f is File => f instanceof File && f.size > 0);
		const title = str(fd, 'title', 80);
		const note = str(fd, 'note', 500);
		// Bilder aus Immich: nur IDs kommen vom Browser, die Originale holt der Server selbst
		const immichMain = str(fd, 'immichMain', 64);
		const immichExtras = fd.getAll('immichExtras').map((x) => (typeof x === 'string' ? x : ''));
		// Ort/Datum aus Immich als Ersatz, falls sie nicht in der Datei stehen
		const immichMeta = new Map<File, { lat: number | null; lng: number | null; takenAt: Date | null; assetId: string }>();
		const hasMain = main instanceof File && main.size > 0;
		if ((immichMain && (hasMain || !isAssetId(immichMain))) || !immichExtras.every(isAssetId) || immichExtras.length > MAX_EXTRAS)
			return fail(400, { error: 'Ungültige Auswahl aus Immich.', title, note });
		if (!hasMain && !immichMain) return fail(400, { error: 'Bitte ein Hauptbild auswählen.', title, note });
		if (extras.length + immichExtras.length > MAX_EXTRAS) return fail(400, { error: `Höchstens ${MAX_EXTRAS} Extras pro Monat.`, title, note });
		if (immichMain || immichExtras.length) {
			const key = immichEnabled() ? keyOf(me.id) : null;
			if (!key) return fail(400, { error: 'Bitte zuerst in den Einstellungen mit Immich verbinden.', title, note });
			try {
				if (immichMain) {
					const o = await original(key, immichMain);
					main = o.file;
					immichMeta.set(o.file, { ...o.meta, assetId: o.assetId });
				}
				for (const id of immichExtras) {
					const o = await original(key, id);
					extras.push(o.file);
					immichMeta.set(o.file, { ...o.meta, assetId: o.assetId });
				}
			} catch (e) {
				if (e instanceof ImmichError) return fail(e.status === 404 ? 400 : 502, { error: e.message, title, note });
				throw e;
			}
		}
		if (!(main instanceof File)) return fail(400, { error: 'Bitte ein Hauptbild auswählen.', title, note });

		const stored: ProcessedPhoto[] = [];
		try {
			for (const f of [main, ...extras]) stored.push(await storePhoto(f, { groupId: group.id, year, month }, immichMeta.get(f)));
		} catch (e) {
			await Promise.all(stored.map((p) => removeFiles(p.id, p.originalPath)));
			if (e instanceof PhotoError) return fail(400, { error: e.message, title, note });
			console.error('Upload fehlgeschlagen', e);
			return fail(500, { error: 'Beim Speichern ist etwas schiefgelaufen.', title, note });
		}

		const entryId = newId();
		const now = new Date();
		const prompt = group.prompts ? promptFor(group.id, year, month) : '';
		try {
			db.transaction((tx) => {
				tx.insert(schema.entries).values({ id: entryId, groupId: group.id, userId: me.id, year, month, title, note, prompt, createdAt: now }).run();
				stored.forEach((p, i) =>
					tx
						.insert(schema.photos)
						.values({
							id: p.id,
							entryId,
							kind: i === 0 ? 'main' : 'extra',
							position: i,
							originalPath: p.originalPath,
							originalName: p.originalName,
							mime: p.mime,
							width: p.width,
							height: p.height,
							takenAt: p.takenAt,
							lat: p.lat,
							lng: p.lng,
							geoChecked: p.geoChecked,
							sha256: p.sha256,
							createdAt: now
						})
						.run()
				);
			});
		} catch (e) {
			await Promise.all(stored.map((p) => removeFiles(p.id, p.originalPath)));
			if (String(e).includes('UNIQUE')) return fail(409, { error: 'Für diesen Monat hast du bereits hochgeladen.' });
			throw e;
		}
		queueUploadNotice(group.id, me.id, year, month);
		// Immich: übernommene Fotos merken, gemeinsames Album im Hintergrund ergänzen
		[main, ...extras].forEach((f, i) => {
			const assetId = immichMeta.get(f)?.assetId;
			if (assetId) rememberImmichAsset(stored[i].id, me.id, assetId);
		});
		void queueAlbumSync(group.id, me.id);
		return { uploaded: true };
	},

	react: async ({ params, locals, request }) => {
		const me = locals.user!;
		const { year, month } = period(params);
		const { group } = requireGroup(params.gid, me);
		const fd = await request.formData();
		const type = str(fd, 'type', 20);
		const entry = visibleEntry(str(fd, 'entryId', 64), group.id, year, month, me.id);
		if (!entry) return fail(404, { error: 'Eintrag nicht gefunden.' });
		if (entry.userId === me.id) return fail(400, { error: 'Auf das eigene Bild kann man nicht reagieren.' });
		if (!isReactionKey(type)) return fail(400, { error: 'Unbekannte Reaktion.' });
		const where = and(eq(schema.reactions.entryId, entry.id), eq(schema.reactions.userId, me.id));
		const existing = db.select().from(schema.reactions).where(where).get();
		if (existing?.type === type) db.delete(schema.reactions).where(where).run();
		else
			db.insert(schema.reactions)
				.values({ entryId: entry.id, userId: me.id, type, createdAt: new Date() })
				.onConflictDoUpdate({ target: [schema.reactions.entryId, schema.reactions.userId], set: { type, createdAt: new Date() } })
				.run();
		return { reacted: true };
	},

	comment: async ({ params, locals, request }) => {
		const me = locals.user!;
		const { year, month } = period(params);
		const { group } = requireGroup(params.gid, me);
		const fd = await request.formData();
		const raw = fd.get('text');
		const text = typeof raw === 'string' ? raw.trim() : '';
		const entry = visibleEntry(str(fd, 'entryId', 64), group.id, year, month, me.id);
		if (!entry) return fail(404, { error: 'Eintrag nicht gefunden.' });
		if (!text) return fail(400, { commentError: 'Der Kommentar ist leer.', entryId: entry.id });
		if (text.length > COMMENT_MAX)
			return fail(400, { commentError: `Höchstens ${COMMENT_MAX} Zeichen.`, entryId: entry.id });
		db.insert(schema.comments)
			.values({ id: newId(), entryId: entry.id, userId: me.id, text, createdAt: new Date() })
			.onConflictDoUpdate({ target: [schema.comments.entryId, schema.comments.userId], set: { text, createdAt: new Date() } })
			.run();
		return { commented: entry.id };
	},

	uncomment: async ({ params, locals, request }) => {
		const me = locals.user!;
		const { year, month } = period(params);
		const { group, canModerate } = requireGroup(params.gid, me);
		const fd = await request.formData();
		const commentId = str(fd, 'commentId', 64);
		const row = db
			.select({ c: schema.comments, e: schema.entries })
			.from(schema.comments)
			.innerJoin(schema.entries, eq(schema.entries.id, schema.comments.entryId))
			.where(eq(schema.comments.id, commentId))
			.get();
		if (!row || row.e.groupId !== group.id || row.e.year !== year || row.e.month !== month)
			return fail(404, { error: 'Kommentar nicht gefunden.' });
		// eigene Kommentare darf man löschen, Admins zusätzlich alle in ihrer Gruppe
		if (row.c.userId !== me.id && !canModerate) error(403, 'Nur eigene Kommentare können gelöscht werden.');
		db.delete(schema.comments).where(eq(schema.comments.id, commentId)).run();
		if (row.c.userId !== me.id)
			db.insert(schema.adminLog)
				.values({
					id: newId(),
					adminId: me.id,
					action: 'remove_comment',
					groupId: group.id,
					targetUserId: row.c.userId,
					year,
					month,
					reason: row.c.text.slice(0, 300),
					createdAt: new Date()
				})
				.run();
		return { uncommented: true };
	},

	remove: async ({ params, locals, request }) => {
		const me = locals.user!;
		const { year, month } = period(params);
		const { group, canModerate } = requireGroup(params.gid, me);
		if (!canModerate) error(403, 'Nur Admins dürfen Bilder entfernen.');
		const fd = await request.formData();
		const entryId = str(fd, 'entryId', 64);
		const reason = str(fd, 'reason', 300);
		const entry = db
			.select()
			.from(schema.entries)
			.where(and(eq(schema.entries.id, entryId), eq(schema.entries.groupId, group.id)))
			.get();
		if (!entry || entry.year !== year || entry.month !== month) return fail(404, { error: 'Eintrag nicht gefunden.' });

		await trashEntry(entry.id, { removedBy: me.id, reason });
		return { removed: true };
	}
};
