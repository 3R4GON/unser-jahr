import { groupsOf } from '$lib/server/access';
import { currentPeriod } from '$lib/server/time';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => {
	const user = locals.user;
	return {
		user,
		groups: user ? groupsOf(user.id) : [],
		now: currentPeriod()
	};
};
