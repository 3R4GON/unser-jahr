import { error, json } from '@sveltejs/kit';
import { ImmichError, keyOrStatus, listAlbums } from '#lib/server/immich.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	const me = locals.user!;
	const k = keyOrStatus(me.id);
	if ('status' in k) error(k.status, k.message);
	const rl = `immich-albums:${me.id}`;
	if (tooManyAttempts(rl, 30, 60_000)) error(429, 'Zu viele Anfragen – bitte kurz warten.');
	recordAttempt(rl);
	try {
		return json(await listAlbums(k.key), { headers: { 'cache-control': 'private, no-store' } });
	} catch (e) {
		if (e instanceof ImmichError) error(e.status, e.message);
		throw e;
	}
};
