import { and, asc, eq } from 'drizzle-orm';
import { db, schema } from '#lib/server/db/index.ts';
import { groupMembers, requireGroup } from '#lib/server/access.ts';
import { yearAgo } from '#lib/server/month.ts';
import { currentPeriod, isFuture } from '#lib/server/time.ts';
import { favoritesOf } from '#lib/server/favorites.ts';
import type { PageServerLoad } from './$types';

export type Tile = {
	month: number;
	state: 'future' | 'complete' | 'mine' | 'waiting' | 'empty';
	/** Bilder, die gezeigt werden dürfen (thumb) bzw. verschwommene Platzhalter (blur) */
	images: { photoId: string; variant: 'thumb' | 'blur' }[];
	uploaded: number;
};

export const load: PageServerLoad = ({ params, locals }) => {
	const year = Number(params.year);
	const me = locals.user!;
	const { group } = requireGroup(params.gid, me);
	const members = groupMembers(group.id);

	const rows = db
		.select({
			entryId: schema.entries.id,
			userId: schema.entries.userId,
			month: schema.entries.month,
			photoId: schema.photos.id
		})
		.from(schema.entries)
		.innerJoin(schema.photos, and(eq(schema.photos.entryId, schema.entries.id), eq(schema.photos.position, 0)))
		.where(and(eq(schema.entries.groupId, group.id), eq(schema.entries.year, year)))
		.orderBy(asc(schema.entries.createdAt))
		.all();

	const tiles: Tile[] = [];
	for (let month = 1; month <= 12; month++) {
		const inMonth = rows.filter((r) => r.month === month);
		const mine = inMonth.find((r) => r.userId === me.id);
		const others = inMonth.filter((r) => r.userId !== me.id);
		let state: Tile['state'];
		if (isFuture(year, month)) state = 'future';
		else if (mine && members.every((mem) => inMonth.some((r) => r.userId === mem.id))) state = 'complete';
		else if (mine) state = 'mine';
		else if (others.length > 0) state = 'waiting';
		else state = 'empty';

		const images: Tile['images'] = mine
			? [mine, ...others].slice(0, 4).map((r) => ({ photoId: r.photoId, variant: 'thumb' as const }))
			: others.slice(0, 4).map((r) => ({ photoId: r.photoId, variant: 'blur' as const }));
		tiles.push({ month, state, images, uploaded: inMonth.filter((r) => members.some((mem) => mem.id === r.userId)).length });
	}

	const now = currentPeriod();
	const open = now.year === year ? tiles.find((t) => t.month === now.month) : undefined;
	const backlog = tiles.filter((t) => t.state === 'empty' || t.state === 'waiting').length;

	const ago = now.year === year ? yearAgo(group.id, year, now.month, me.id) : null;
	// Lieblingsbild: Karte erst ab dem 30.12. des Jahres
	const fav = favoritesOf(group.id, year, me.id);
	const favorites = fav.open
		? { mine: !!fav.minePhotoId, chosen: fav.chosen, waitingFor: fav.waitingFor, photos: fav.picks.flatMap((p) => (p.photo ? [p.photo.id] : [])) }
		: null;
	return { year, group, members, tiles, current: open, backlog, yearAgo: ago, favorites };
};
