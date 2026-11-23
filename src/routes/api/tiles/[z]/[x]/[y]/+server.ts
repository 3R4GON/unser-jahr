import { error } from '@sveltejs/kit';
import { cachedTile, getTile, isFresh, parseTile, tileMime, tilesEnabled } from '#lib/server/tiles.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import type { RequestHandler } from './$types';

/** Kartenkacheln über den eigenen Server – nur für angemeldete Personen. */
export const GET: RequestHandler = async ({ params, locals }) => {
	const me = locals.user;
	if (!me) error(401, 'Bitte anmelden.');
	if (!tilesEnabled()) error(404, 'Keine Karte eingerichtet.');
	const t = parseTile(params.z, params.x, params.y.replace(/\.png$/, ''));
	if (!t) error(404, 'Kachel ungültig.');
	const key = `tiles:${me.id}`;
	if (tooManyAttempts(key, 1200, 60_000)) error(429, 'Zu viele Kacheln.');
	recordAttempt(key);
	// Neue Kacheln vom Kachel-Server: pro Person begrenzt (schont den Server und den Cache-Speicher,
	// OpenStreetMap verbietet Massen-Downloads). Kacheln aus dem Cache sind davon nicht betroffen.
	let buf = await cachedTile(t);
	if (!buf || !(await isFresh(t))) {
		const missKey = `tilemiss:${me.id}`;
		if (tooManyAttempts(missKey, 400, 10 * 60_000)) {
			if (!buf) error(429, 'Zu viele neue Kacheln – bitte kurz warten.');
		} else {
			recordAttempt(missKey);
			buf = await getTile(t);
		}
	}
	if (!buf) error(502, 'Kachel nicht verfügbar.');
	return new Response(new Uint8Array(buf), {
		headers: {
			'Content-Type': tileMime(buf)!,
			'Cache-Control': 'private, max-age=86400',
			'X-Content-Type-Options': 'nosniff'
		}
	});
};
