import { error, fail } from '@sveltejs/kit';
import { and, eq, inArray } from 'drizzle-orm';
import { db, schema } from '#lib/server/db/index.ts';
import { displayNames, groupMembers, requireGroup } from '#lib/server/access.ts';
import { cropsFor, deleteCrop, setCrop, validCrop } from '#lib/server/crops.ts';
import { visiblePhoto } from '#lib/server/ha-photos.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import { FRAMES } from '#lib/frames.ts';
import { str } from '#lib/server/forms.ts';
import type { Actions, PageServerLoad } from './$types';

const frameOf = (key: string | null) => FRAMES.find((f) => f.key === key) ?? null;

export const load: PageServerLoad = ({ params, locals, url }) => {
	const year = Number(params.year);
	if (year < 1970 || year > 9999) error(404, 'Jahr ungültig.');
	const me = locals.user!;
	const { group } = requireGroup(params.gid, me);
	const frame = frameOf(url.searchParams.get('format')) ?? FRAMES[0];

	// aufgedeckte Bilder des Jahres (gleiche Regel wie überall)
	const entries = db
		.select()
		.from(schema.entries)
		.where(and(eq(schema.entries.groupId, group.id), eq(schema.entries.year, year)))
		.all();
	const unlocked = new Set(entries.filter((e) => e.userId === me.id).map((e) => e.month));
	const visible = entries.filter((e) => unlocked.has(e.month));
	const byId = new Map(visible.map((e) => [e.id, e]));
	const photos = visible.length
		? db
				.select({ id: schema.photos.id, entryId: schema.photos.entryId, kind: schema.photos.kind, position: schema.photos.position, width: schema.photos.width, height: schema.photos.height })
				.from(schema.photos)
				.where(inArray(schema.photos.entryId, [...byId.keys()]))
				.all()
		: [];
	const name = displayNames(visible.map((e) => e.userId), groupMembers(group.id));
	const crops = cropsFor(
		me.id,
		photos.map((p) => p.id),
		frame.w,
		frame.h
	);
	const cropRows = photos.length
		? db
				.select({ photoId: schema.photoCrops.photoId, updatedAt: schema.photoCrops.updatedAt })
				.from(schema.photoCrops)
				.where(and(eq(schema.photoCrops.userId, me.id), inArray(schema.photoCrops.photoId, photos.map((p) => p.id))))
				.all()
		: [];
	const version = new Map(cropRows.map((r) => [r.photoId, r.updatedAt.getTime()]));

	const items = photos
		.map((p) => {
			const e = byId.get(p.entryId)!;
			return {
				id: p.id,
				month: e.month,
				person: name(e.userId),
				mine: e.userId === me.id,
				title: e.title,
				main: p.kind === 'main',
				width: p.width,
				height: p.height,
				crop: crops.get(p.id) ?? null,
				v: version.get(p.id) ?? 0,
				_o: e.month * 100 + (e.userId === me.id ? 0 : 10) + p.position
			};
		})
		.sort((a, b) => a._o - b._o)
		.map(({ _o, ...p }) => p);

	return {
		group: { id: group.id, name: group.name },
		year,
		frame: { key: frame.key, w: frame.w, h: frame.h, label: frame.label },
		frames: FRAMES.map((f) => ({ key: f.key, label: f.label })),
		items,
		hidden: new Set(entries.filter((e) => !unlocked.has(e.month)).map((e) => e.month)).size
	};
};

async function target(params: { gid: string }, locals: App.Locals, fd: FormData) {
	const me = locals.user!;
	requireGroup(params.gid, me);
	const frame = frameOf(str(fd, 'format', 10));
	if (!frame) return { error: 'Format ungültig.' } as const;
	const photoId = visiblePhoto(me.id, str(fd, 'photoId', 64));
	if (!photoId) return { error: 'Bild nicht gefunden.' } as const;
	// Bild muss zu dieser Gruppe gehören
	const row = db
		.select({ groupId: schema.entries.groupId, width: schema.photos.width, height: schema.photos.height })
		.from(schema.photos)
		.innerJoin(schema.entries, eq(schema.entries.id, schema.photos.entryId))
		.where(eq(schema.photos.id, photoId))
		.get();
	if (!row || row.groupId !== params.gid) return { error: 'Bild nicht gefunden.' } as const;
	return { me, frame, photoId, row } as const;
}

export const actions: Actions = {
	save: async ({ params, locals, request }) => {
		const key = `crop:${locals.user!.id}`;
		if (tooManyAttempts(key, 120, 60_000)) return fail(429, { error: 'Zu viele Änderungen – bitte kurz warten.' });
		recordAttempt(key);
		const fd = await request.formData();
		const t = await target(params, locals, fd);
		if ('error' in t) return fail(t.error === 'Format ungültig.' ? 400 : 404, { error: t.error });
		const num = (k: string) => {
			const v = str(fd, k, 32);
			return /^-?\d+(\.\d+)?(e-?\d+)?$/i.test(v) ? Number(v) : NaN;
		};
		const rect = { x: num('x'), y: num('y'), w: num('w'), h: num('h') };
		if (!validCrop(rect, t.row.width, t.row.height, t.frame.w, t.frame.h)) return fail(400, { error: 'Ausschnitt ungültig.' });
		setCrop(t.me.id, t.photoId, t.frame.w, t.frame.h, rect);
		return { saved: t.photoId };
	},
	reset: async ({ params, locals, request }) => {
		const fd = await request.formData();
		const t = await target(params, locals, fd);
		if ('error' in t) return fail(t.error === 'Format ungültig.' ? 400 : 404, { error: t.error });
		deleteCrop(t.me.id, t.photoId, t.frame.w, t.frame.h);
		return { reset: t.photoId };
	}
};
