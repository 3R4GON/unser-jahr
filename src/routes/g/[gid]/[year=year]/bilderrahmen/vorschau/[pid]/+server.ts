import { error } from '@sveltejs/kit';
import { requireGroup } from '#lib/server/access.ts';
import { renderHaPhoto, visiblePhoto } from '#lib/server/ha-photos.ts';
import { cropForSize } from '#lib/server/crops.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import { FRAMES } from '#lib/frames.ts';
import { db, schema } from '#lib/server/db/index.ts';
import { eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';

/** Vorschau genau so, wie der Bilderrahmen das Bild bekommt (eigener Ausschnitt oder automatisch) */
export const GET: RequestHandler = async ({ params, locals, url }) => {
	const me = locals.user;
	if (!me) error(401);
	requireGroup(params.gid, me);
	const frame = FRAMES.find((f) => f.key === url.searchParams.get('format'));
	if (!frame) error(400, 'Format ungültig.');
	const id = visiblePhoto(me.id, params.pid);
	if (!id) error(404);
	const row = db
		.select({ groupId: schema.entries.groupId })
		.from(schema.photos)
		.innerJoin(schema.entries, eq(schema.entries.id, schema.photos.entryId))
		.where(eq(schema.photos.id, id))
		.get();
	if (!row || row.groupId !== params.gid) error(404);
	const key = `preview:${me.id}`;
	if (tooManyAttempts(key, 600, 60_000)) error(429);
	recordAttempt(key);
	// Vorschau in halber Displaygröße (max. 400 px Breite)
	const scale = Math.min(1, 400 / frame.px[0]);
	const w = Math.round(frame.px[0] * scale);
	const h = Math.round(frame.px[1] * scale);
	const jpg = await renderHaPhoto(id, w, h, 'cover', '#000000', cropForSize(me.id, id, w, h));
	if (!jpg) error(404);
	return new Response(new Uint8Array(jpg), {
		headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' }
	});
};
