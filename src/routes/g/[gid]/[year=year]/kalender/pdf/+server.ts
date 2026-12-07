import { error } from '@sveltejs/kit';
import { requireGroup } from '#lib/server/access.ts';
import { FORMATS, PICKS, calendarFilename, loadCalendarPhotos, renderCalendar, type CalendarFormat, type CalendarPick } from '#lib/server/calendar.ts';
import { loadYearPlaces } from '#lib/server/year-map.ts';
import { STATES, parseSpecialDays } from '#lib/holidays.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import type { RequestHandler } from './$types';

let running = 0;
const MAX_RUNNING = 2;

/** Wandkalender als PDF. POST aus dem Formular auf /kalender (CSRF-Schutz von SvelteKit greift). */
export const POST: RequestHandler = async ({ params, locals, request }) => {
	const me = locals.user;
	if (!me) error(401, 'Bitte anmelden.');
	const year = Number(params.year);
	if (year > 9998) error(404, 'Jahr ungültig.'); // Kalender ist fürs Folgejahr
	const { group } = requireGroup(params.gid, me);

	let fd: FormData;
	try {
		fd = await request.formData();
	} catch {
		error(400, 'Ungültige Anfrage.');
	}
	const get = (k: string) => {
		const v = fd.get(k);
		return typeof v === 'string' ? v : '';
	};
	const targetYear = Number(get('fuer') || year + 1);
	if (targetYear !== year && targetYear !== year + 1) error(400, 'Kalenderjahr ungültig.');
	const format = get('format') || 'a4-hoch';
	if (!Object.hasOwn(FORMATS, format)) error(400, 'Format ungültig.');
	const pick = get('bilder') || 'beide';
	if (!Object.hasOwn(PICKS, pick)) error(400, 'Bildauswahl ungültig.');
	const state = get('land') || 'DE';
	if (state !== 'none' && !Object.hasOwn(STATES, state)) error(400, 'Bundesland ungültig.');
	const title = get('titel').trim();
	if (title.length > 60) error(400, 'Titel zu lang (max. 60 Zeichen).');
	const specialRaw = get('besondere');
	if (specialRaw.length > 3000) error(400, 'Zu viele besondere Tage.');
	const special = parseSpecialDays(specialRaw);
	if (special.errors.length) error(400, `Besondere Tage nicht lesbar: ${special.errors.slice(0, 3).join('; ')}`);

	const key = `calendar:${me.id}`;
	if (tooManyAttempts(key, 3, 60_000)) error(429, 'Bitte einen Moment warten, bevor du den Kalender erneut erzeugst.');
	if (running >= MAX_RUNNING) error(429, 'Gerade werden schon Kalender erzeugt. Bitte gleich nochmal versuchen.');
	recordAttempt(key);

	running++;
	try {
		const months = loadCalendarPhotos(group, year, me, pick as CalendarPick);
		const pdf = await renderCalendar(
			{ sourceYear: year, targetYear, format: format as CalendarFormat, pick: pick as CalendarPick, state: state === 'none' ? '' : state, bleed: get('beschnitt') === 'on', title, special: special.days },
			months,
			{ groupName: group.name, accent: me.accent, userId: me.id, places: get('karte') === 'on' ? loadYearPlaces(group, year, me) : undefined }
		);
		const name = calendarFilename(group.name, targetYear);
		return new Response(new Uint8Array(pdf), {
			headers: {
				'Content-Type': 'application/pdf',
				'Content-Length': String(pdf.length),
				'Content-Disposition': `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`,
				'Cache-Control': 'private, no-store'
			}
		});
	} finally {
		running--;
	}
};
