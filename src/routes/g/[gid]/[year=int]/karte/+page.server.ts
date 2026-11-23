import { error } from '@sveltejs/kit';
import { requireGroup } from '#lib/server/access.ts';
import { loadYearPlaces } from '#lib/server/year-map.ts';
import { tilesEnabled } from '#lib/server/tiles.ts';
import { config } from '#lib/server/config.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, locals }) => {
	const year = Number(params.year);
	if (year < 1970 || year > 9999) error(404, 'Jahr ungültig.');
	const { group } = requireGroup(params.gid, locals.user!);
	return {
		...loadYearPlaces(group, year, locals.user!),
		tiles: tilesEnabled(),
		attribution: config.map.attribution,
		maxZoom: config.map.maxZoom
	};
};
