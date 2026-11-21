import { redirect, type Handle } from '@sveltejs/kit';
import { building } from '$app/environment';
import { purgeExpiredSessions, readSession, userCount } from '$lib/server/auth';
import { purgeTrash } from '$lib/server/photos';
import { startReminderScheduler } from '$lib/server/reminders';

const PUBLIC = ['/login', '/setup', '/invite/', '/auth/', '/api/health'];

if (!building) {
	const housekeeping = () => {
		try {
			purgeExpiredSessions();
		} catch (e) {
			console.error('Session-Aufräumen fehlgeschlagen', e);
		}
		purgeTrash().catch((e) => console.error('Papierkorb-Aufräumen fehlgeschlagen', e));
	};
	housekeeping();
	setInterval(housekeeping, 6 * 60 * 60 * 1000).unref();
	startReminderScheduler();
}

export const handle: Handle = async ({ event, resolve }) => {
	// Workaround für GHSA-pfhg-q3qv-9q6r (Open Redirect bei use:enhance auf Pfaden mit "//",
	// erst in SvelteKit 3 behoben): solche Pfade gar nicht erst routen
	if (event.url.pathname.startsWith('//') || event.url.pathname.includes('\\')) {
		return new Response('Not found', { status: 404 });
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

	const response = await resolve(event);
	response.headers.set('X-Content-Type-Options', 'nosniff');
	response.headers.set('Referrer-Policy', 'same-origin');
	response.headers.set('X-Frame-Options', 'DENY');
	return response;
};
