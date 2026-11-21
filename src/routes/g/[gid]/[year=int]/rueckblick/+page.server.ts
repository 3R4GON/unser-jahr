import { error } from '@sveltejs/kit';
import { requireGroup } from '#lib/server/access.ts';
import { loadYearReview } from '#lib/server/review.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, locals }) => {
	const year = Number(params.year);
	if (year < 1970 || year > 9999) error(404, 'Jahr ungültig.');
	const { group } = requireGroup(params.gid, locals.user!);
	return { review: loadYearReview(group, year, locals.user!) };
};
