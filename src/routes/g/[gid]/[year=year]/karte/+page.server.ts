import { fail } from '@sveltejs/kit';
import { and, eq, isNull } from 'drizzle-orm';
import { requireGroup } from '#lib/server/access.ts';
import { loadYearPlaces } from '#lib/server/year-map.ts';
import { tilesEnabled } from '#lib/server/tiles.ts';
import { config } from '#lib/server/config.ts';
import { db, schema } from '#lib/server/db/index.ts';
import { ImmichError, findLocation, hasKey, immichEnabled, keyOf } from '#lib/server/immich.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import type { Actions, PageServerLoad } from './$types';

/** Meine eigenen Fotos dieses Jahres ohne Ort */
const ownWithoutLocation = (groupId: string, year: number, userId: string) =>
	db
		.select({ id: schema.photos.id, takenAt: schema.photos.takenAt, name: schema.photos.originalName, width: schema.photos.width, height: schema.photos.height })
		.from(schema.photos)
		.innerJoin(schema.entries, eq(schema.entries.id, schema.photos.entryId))
		.where(and(eq(schema.entries.groupId, groupId), eq(schema.entries.year, year), eq(schema.entries.userId, userId), isNull(schema.photos.lat)))
		.all();

export const load: PageServerLoad = ({ params, locals }) => {
	const year = Number(params.year);
	const me = locals.user!;
	const { group } = requireGroup(params.gid, me);
	return {
		...loadYearPlaces(group, year, me),
		tiles: tilesEnabled(),
		attribution: config.map.attribution,
		maxZoom: config.map.maxZoom,
		// Nachtragen aus Immich anbieten: nur eigene Bilder, nur mit verbundenem Immich
		ownMissing: immichEnabled() && hasKey(me.id) ? ownWithoutLocation(group.id, year, me.id).length : 0
	};
};

export const actions: Actions = {
	immichGeo: async ({ params, locals }) => {
		const year = Number(params.year);
		const me = locals.user!;
		const { group } = requireGroup(params.gid, me);
		const key = immichEnabled() ? keyOf(me.id) : null;
		if (!key) return fail(400, { geoError: 'Bitte zuerst unter Konto → Immich verbinden.' });
		const rl = `immich-geo:${me.id}`;
		if (tooManyAttempts(rl, 10, 10 * 60_000)) return fail(429, { geoError: 'Bitte ein paar Minuten warten.' });
		recordAttempt(rl);

		const result = { filled: 0, none: 0, ambiguous: 0, nolocation: 0 };
		try {
			for (const p of ownWithoutLocation(group.id, year, me.id).slice(0, 100)) {
				const m = await findLocation(key, { takenAt: p.takenAt, name: p.name, width: p.width, height: p.height });
				if (typeof m === 'string') {
					result[m]++;
					continue;
				}
				db.update(schema.photos).set({ lat: m.lat, lng: m.lng, geoChecked: true }).where(eq(schema.photos.id, p.id)).run();
				result.filled++;
			}
		} catch (e) {
			if (e instanceof ImmichError) return fail(502, { geoError: e.message, geo: result });
			throw e;
		}
		return { geo: result };
	}
};
