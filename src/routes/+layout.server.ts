import { groupsOf } from '#lib/server/access.ts';
import { currentPeriod } from '#lib/server/time.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => {
	const user = locals.user;
	return {
		user,
		groups: user ? groupsOf(user.id) : [],
		now: currentPeriod()
	};
};
