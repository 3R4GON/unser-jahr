import { error } from '@sveltejs/kit';
import { requireGroup } from '#lib/server/access.ts';
import { loadCalendarPhotos } from '#lib/server/calendar.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, locals }) => {
	const year = Number(params.year);
	if (year > 9998) error(404, 'Jahr ungültig.'); // Kalender ist fürs Folgejahr
	const me = locals.user!;
	const { group } = requireGroup(params.gid, me);
	const both = loadCalendarPhotos(group, year, me, 'beide');
	return {
		group: { id: group.id, name: group.name },
		year,
		// Monate mit mindestens einem Bild (für den Hinweis), getrennt nach „nur meine“
		withPhotos: both.filter((l) => l.length).length,
		withMine: loadCalendarPhotos(group, year, me, 'meine').filter((l) => l.length).length,
		preview: both.map((l, i) => ({ month: i + 1, photos: l.map((p) => ({ id: p.id, name: p.name })) }))
	};
};
