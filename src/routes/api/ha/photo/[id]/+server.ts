import { captionInfo, renderHaPhoto, visiblePhoto } from '#lib/server/ha-photos.ts';
import { cropForSize } from '#lib/server/crops.ts';
import { haUser, noStore } from '#lib/server/ha-auth.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import type { RequestHandler } from './$types';

const int = (v: string | null, def: number) => {
	if (v === null || v === '') return def;
	return /^\d{1,4}$/.test(v) ? Number(v) : NaN;
};

/** Ein Bild als Baseline-JPEG: ?w=480&h=480&fit=cover|contain&bg=000000&crop=auto (eigenen Ausschnitt ignorieren)
 *  &caption=title|full blendet Titel (und „März 2026 · Sam“) unten ein */
export const GET: RequestHandler = async ({ request, url, params, getClientAddress }) => {
	const auth = haUser(request, getClientAddress());
	if ('response' in auth) return auth.response;
	const w = int(url.searchParams.get('w'), 480);
	const h = int(url.searchParams.get('h'), w);
	if (!(w >= 32 && w <= 1280 && h >= 32 && h <= 1280)) return Response.json({ error: 'w/h: 32–1280.' }, { status: 400, headers: noStore });
	const fit = url.searchParams.get('fit') ?? 'cover';
	if (fit !== 'cover' && fit !== 'contain') return Response.json({ error: 'fit: cover oder contain.' }, { status: 400, headers: noStore });
	const bg = url.searchParams.get('bg') ?? '000000';
	if (!/^[0-9a-fA-F]{6}$/.test(bg)) return Response.json({ error: 'bg: Hex-Farbe ohne #.' }, { status: 400, headers: noStore });

	const captionMode = url.searchParams.get('caption') ?? 'none';
	if (captionMode !== 'none' && captionMode !== 'title' && captionMode !== 'full')
		return Response.json({ error: 'caption: none, title oder full.' }, { status: 400, headers: noStore });

	const key = `haphoto:${auth.user.id}`;
	if (tooManyAttempts(key, 1200, 10 * 60_000)) return Response.json({ error: 'Zu viele Bilder.' }, { status: 429, headers: noStore });
	recordAttempt(key);

	const id = visiblePhoto(auth.user.id, params.id);
	if (!id) return Response.json({ error: 'Bild nicht gefunden.' }, { status: 404, headers: noStore });
	// eigener Ausschnitt des Token-Besitzers für dieses Seitenverhältnis (nur beim Zuschneiden)
	const crop = fit === 'cover' && url.searchParams.get('crop') !== 'auto' ? cropForSize(auth.user.id, id, w, h) : null;
	const info = captionMode === 'none' ? null : captionInfo(id);
	const jpg = await renderHaPhoto(id, w, h, fit, `#${bg}`, crop, info && { mode: captionMode as 'title' | 'full', ...info });
	if (!jpg) return Response.json({ error: 'Bild nicht verfügbar.' }, { status: 404, headers: noStore });
	return new Response(new Uint8Array(jpg), { headers: { ...noStore, 'Content-Type': 'image/jpeg', 'Content-Length': String(jpg.length), 'X-Content-Type-Options': 'nosniff' } });
};
