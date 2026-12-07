import { error } from '@sveltejs/kit';
import { ImmichError, isAssetId, keyOrStatus, thumbnail } from '#lib/server/immich.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import type { RequestHandler } from './$types';

/** Vorschaubild aus Immich durchreichen (?size=preview für die große Vorschau) */
export const GET: RequestHandler = async ({ locals, params, url }) => {
	const me = locals.user!;
	if (!isAssetId(params.id)) error(400, 'Ungültige Bild-ID.');
	const k = keyOrStatus(me.id);
	if ('status' in k) error(k.status, k.message);
	const rl = `immich-thumb:${me.id}`;
	if (tooManyAttempts(rl, 1200, 60_000)) error(429, 'Zu viele Anfragen – bitte kurz warten.');
	recordAttempt(rl);
	try {
		const { buf, type } = await thumbnail(k.key, params.id, url.searchParams.get('size') === 'preview' ? 'preview' : 'thumbnail');
		return new Response(new Uint8Array(buf), {
			headers: {
				'content-type': type,
				'cache-control': 'private, max-age=3600',
				'content-security-policy': "default-src 'none'; sandbox",
				vary: 'cookie'
			}
		});
	} catch (e) {
		if (e instanceof ImmichError) error(e.status, e.message);
		throw e;
	}
};
