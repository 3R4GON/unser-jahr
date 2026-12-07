import { error, json } from '@sveltejs/kit';
import { ImmichError, isAssetId, keyOrStatus, searchAssets } from '#lib/server/immich.ts';
import { isValidPeriod } from '#lib/server/time.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import type { RequestHandler } from './$types';

/** Bilder aus der eigenen Immich-Bibliothek: ?scope=month&year=&month= (nach Aufnahmedatum) oder scope=all; &page=&fav=1&album= */
export const GET: RequestHandler = async ({ locals, url }) => {
	const me = locals.user!;
	const k = keyOrStatus(me.id);
	if ('status' in k) error(k.status, k.message);
	const rl = `immich-search:${me.id}`;
	if (tooManyAttempts(rl, 120, 60_000)) error(429, 'Zu viele Anfragen – bitte kurz warten.');
	recordAttempt(rl);

	const q = url.searchParams;
	const page = Number(q.get('page') ?? 1);
	if (!Number.isInteger(page) || page < 1 || page > 1000) error(400, 'Ungültige Seite.');
	const album = q.get('album') ?? '';
	if (album && !isAssetId(album)) error(400, 'Ungültiges Album.');
	let from: Date | undefined, to: Date | undefined;
	if ((q.get('scope') ?? 'month') === 'month') {
		const year = Number(q.get('year')), month = Number(q.get('month'));
		if (!isValidPeriod(year, month)) error(400, 'Monat ungültig.');
		from = new Date(year, month - 1, 1);
		to = new Date(year, month, 1);
	}
	try {
		const r = await searchAssets(k.key, { from, to, page, favorites: q.get('fav') === '1', albumId: album || undefined });
		return json(r, { headers: { 'cache-control': 'private, no-store' } });
	} catch (e) {
		if (e instanceof ImmichError) error(e.status, e.message);
		throw e;
	}
};
