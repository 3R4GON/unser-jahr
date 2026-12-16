import { redirect } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { purgeExpiredSessions, readSession, userCount } from '#lib/server/auth.ts';
import { purgeExpiredResets } from '#lib/server/password-reset.ts';
import { purgeExpiredTrash } from '#lib/server/entries.ts';
import { backfillGeo } from '#lib/server/geo-backfill.ts';
import { purgeTileCache } from '#lib/server/tiles.ts';
import { startReminderScheduler } from '#lib/server/reminders.ts';

// /api/ha/ prüft selbst per Bearer-Token
const PUBLIC = ['/login', '/setup', '/invite/', '/auth/', '/api/health', '/api/ha/', '/passwort/'];

if (!building) {
	const housekeeping = () => {
		try {
			purgeExpiredSessions();
			purgeExpiredResets();
		} catch (e) {
			console.error('Session-Aufräumen fehlgeschlagen', e);
		}
		purgeExpiredTrash().catch((e) => console.error('Papierkorb-Aufräumen fehlgeschlagen', e));
		purgeTileCache().catch((e) => console.error('Kachel-Cache aufräumen fehlgeschlagen', e));
	};
	housekeeping();
	backfillGeo().catch((e) => console.error('Aufnahmeorte nachtragen fehlgeschlagen', e));
	setInterval(housekeeping, 6 * 60 * 60 * 1000).unref();
	startReminderScheduler();
}

export const handle: Handle = async ({ event, resolve }) => {
	// Zusätzliche Absicherung zu GHSA-pfhg-q3qv-9q6r (Open Redirect bei use:enhance auf Pfaden mit "//",
	// in SvelteKit 3 behoben): solche Pfade gar nicht erst routen
	if (event.url.pathname.startsWith('//') || event.url.pathname.includes('\\')) {
		return new Response('Not found', { status: 404 });
	}
	// Kaputte Prozent-Kodierung (z. B. %ED%A0%80) – SvelteKit kann den Pfad nicht routen und antwortet sonst mit 500
	try {
		decodeURI(event.url.pathname);
	} catch {
		return new Response('Ungültige Adresse', { status: 400, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
	}
	const secure = event.url.protocol === 'https:';
	event.locals.user = readSession(event.cookies, secure);

	const p = event.url.pathname;
	const isPublic = PUBLIC.some((x) => p === x || p.startsWith(x));

	if (p !== '/setup' && !p.startsWith('/api/health') && !p.startsWith('/auth/') && userCount() === 0)
		redirect(303, '/setup');

	if (!event.locals.user && !isPublic) {
		if (p.startsWith('/api/')) return new Response('Nicht angemeldet', { status: 401 });
		redirect(303, `/login?next=${encodeURIComponent(p + event.url.search)}`);
	}

	// Darstellung schon im HTML setzen – kein kurzes Aufblitzen im falschen Modus
	const theme = event.locals.user?.theme ?? 'system';
	const response = await resolve(event, {
		transformPageChunk: ({ html }) => {
			html = html.replace('<html lang="de">', `<html lang="de" data-theme="${theme}">`);
			// fest gewählter Modus: Browserleiste passend färben, unabhängig vom Gerät
			if (theme === 'dark') html = html.replace('content="#F3EEE5" media="(prefers-color-scheme: light)"', 'content="#1C1916"');
			if (theme === 'light') html = html.replace('content="#1C1916" media="(prefers-color-scheme: dark)"', 'content="#F3EEE5"');
			return html;
		}
	});
	response.headers.set('X-Content-Type-Options', 'nosniff');
	response.headers.set('Referrer-Policy', 'same-origin');
	response.headers.set('X-Frame-Options', 'DENY');
	// HTML nur privat und immer frisch; Seiten mit Token im Pfad gar nicht speichern.
	// (no-store überall würde den Zurück-Cache des Browsers abschalten – spürbar langsamer am Handy)
	if (!response.headers.has('cache-control') && (response.headers.get('content-type') ?? '').includes('text/html'))
		response.headers.set('Cache-Control', /^\/(invite|passwort\/neu)\//.test(p) ? 'no-store' : 'private, no-cache');
	return response;
};
