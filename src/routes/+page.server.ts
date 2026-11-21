import { redirect } from '@sveltejs/kit';
import { groupsOf } from '#lib/server/access.ts';
import { currentPeriod } from '#lib/server/time.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	const groups = groupsOf(locals.user!.id);
	if (groups.length === 0) redirect(303, '/groups');
	redirect(303, `/g/${groups[0].id}/${currentPeriod().year}`);
};
