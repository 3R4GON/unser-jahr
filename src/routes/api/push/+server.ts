import { error } from '@sveltejs/kit';
import { and, eq, sql } from 'drizzle-orm';
import { db, schema } from '#lib/server/db/index.ts';
import { newId } from '#lib/server/auth.ts';
import { MAX_CHANNELS, parsePushSubscription } from '#lib/server/notify.ts';
import type { RequestHandler } from './$types';

function guard(request: Request, url: URL) {
	// JSON-Requests sind nicht vom Form-CSRF-Schutz abgedeckt → Origin selbst prüfen
	if (request.headers.get('origin') !== url.origin) error(403, 'Cross-site request');
	if (!request.headers.get('content-type')?.startsWith('application/json')) error(415, 'JSON erwartet');
}

const byEndpoint = (userId: string, endpoint: string) =>
	and(
		eq(schema.notificationChannels.userId, userId),
		eq(schema.notificationChannels.type, 'webpush'),
		sql`json_extract(${schema.notificationChannels.config}, '$.endpoint') = ${endpoint}`
	);

/** Push-Abo dieses Geräts speichern */
export const POST: RequestHandler = async ({ request, url, locals }) => {
	if (!locals.user) error(401);
	guard(request, url);
	const sub = parsePushSubscription(await request.json().catch(() => null));
	if (!sub) error(400, 'Ungültiges Push-Abo');
	const existing = db.select().from(schema.notificationChannels).where(byEndpoint(locals.user.id, sub.endpoint)).get();
	if (existing) {
		db.update(schema.notificationChannels).set({ config: sub, enabled: true }).where(eq(schema.notificationChannels.id, existing.id)).run();
		return Response.json({ ok: true, id: existing.id });
	}
	const count = db.select().from(schema.notificationChannels).where(eq(schema.notificationChannels.userId, locals.user.id)).all().length;
	if (count >= MAX_CHANNELS) error(400, `Höchstens ${MAX_CHANNELS} Kanäle.`);
	const id = newId();
	db.insert(schema.notificationChannels)
		.values({ id, userId: locals.user.id, type: 'webpush', config: sub, enabled: true, createdAt: new Date() })
		.run();
	return Response.json({ ok: true, id });
};

/** Push-Abo dieses Geräts entfernen */
export const DELETE: RequestHandler = async ({ request, url, locals }) => {
	if (!locals.user) error(401);
	guard(request, url);
	const body = (await request.json().catch(() => null)) as { endpoint?: unknown } | null;
	if (typeof body?.endpoint !== 'string') error(400);
	db.delete(schema.notificationChannels).where(byEndpoint(locals.user.id, body.endpoint)).run();
	return Response.json({ ok: true });
};
