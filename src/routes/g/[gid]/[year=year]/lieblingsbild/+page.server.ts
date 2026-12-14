import { fail } from '@sveltejs/kit';
import { displayNames, groupMembers, requireGroup } from '#lib/server/access.ts';
import { candidates, favoritesOf, pickFavorite } from '#lib/server/favorites.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import { str } from '#lib/server/forms.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, locals }) => {
	const year = Number(params.year);
	const me = locals.user!;
	const { group } = requireGroup(params.gid, me);
	const fav = favoritesOf(group.id, year, me.id);
	const members = groupMembers(group.id);
	const list = fav.open ? candidates(group.id, year, me.id) : [];
	const name = displayNames(list.map((c) => c.owner), members);
	return {
		year,
		group: { id: group.id, name: group.name },
		fav,
		photos: list.map((c) => ({ id: c.id, month: c.month, title: c.title, main: c.main, person: c.owner === me.id ? 'Du' : name(c.owner) }))
	};
};

export const actions: Actions = {
	pick: async ({ params, locals, request }) => {
		const year = Number(params.year);
		const me = locals.user!;
		const { group } = requireGroup(params.gid, me);
		const key = `favorite:${me.id}`;
		if (tooManyAttempts(key, 60, 60_000)) return fail(429, { error: 'Zu viele Änderungen – bitte kurz warten.' });
		recordAttempt(key);
		const err = pickFavorite(group.id, year, me.id, str(await request.formData(), 'photoId', 64));
		if (err) return fail(400, { error: err });
		return { picked: true };
	}
};
