import { error, json } from '@sveltejs/kit';
import { inArray } from 'drizzle-orm';
import { requireGroup } from '#lib/server/access.ts';
import { FORMATS, PICKS, calendarSlots, loadCalendarPhotos, type CalendarFormat, type CalendarPick } from '#lib/server/calendar.ts';
import { cropForSize } from '#lib/server/crops.ts';
import { db, schema } from '#lib/server/db/index.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import type { RequestHandler } from './$types';

/**
 * Alle Bildflächen des Kalenders für die gewählten Einstellungen – für die Prüfung der Ausschnitte
 * vor dem Druck. Gleiche Bilder und gleiche Seitenverhältnisse wie im PDF (gemeinsame Geometrie).
 */
export const GET: RequestHandler = ({ params, locals, url }) => {
	const me = locals.user;
	if (!me) error(401, 'Bitte anmelden.');
	const year = Number(params.year);
	if (year > 9998) error(404, 'Jahr ungültig.');
	const { group } = requireGroup(params.gid, me);
	const format = url.searchParams.get('format') ?? 'a4-hoch';
	if (!Object.hasOwn(FORMATS, format)) error(400, 'Format ungültig.');
	const pick = url.searchParams.get('bilder') ?? 'beide';
	if (!Object.hasOwn(PICKS, pick)) error(400, 'Bildauswahl ungültig.');
	const key = `calendar-slots:${me.id}`;
	if (tooManyAttempts(key, 60, 60_000)) error(429, 'Bitte kurz warten.');
	recordAttempt(key);

	const months = loadCalendarPhotos(group, year, me, pick as CalendarPick);
	const slots = calendarSlots({ format: format as CalendarFormat, bleed: url.searchParams.get('beschnitt') === 'on' }, months);
	const ids = [...new Set(slots.map((s) => s.photoId))];
	const size = new Map(
		(ids.length ? db.select({ id: schema.photos.id, width: schema.photos.width, height: schema.photos.height }).from(schema.photos).where(inArray(schema.photos.id, ids)).all() : []).map(
			(p) => [p.id, p]
		)
	);
	return json(
		slots.map((s) => ({
			id: s.photoId,
			month: s.month,
			cover: s.cover,
			name: s.name,
			aw: s.aw,
			ah: s.ah,
			width: size.get(s.photoId)?.width ?? 1,
			height: size.get(s.photoId)?.height ?? 1,
			crop: cropForSize(me.id, s.photoId, s.aw, s.ah)
		})),
		{ headers: { 'Cache-Control': 'private, no-store' } }
	);
};
