import { haStatus, userForToken } from '#lib/server/api-tokens.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import type { RequestHandler } from './$types';

const headers = { 'Cache-Control': 'no-store' };

/** Lesezugriff für Home Assistant: GET mit `Authorization: Bearer uj_…`, optional `?group=<Name oder ID>` */
export const GET: RequestHandler = ({ request, url, getClientAddress }) => {
	const key = `api:${getClientAddress()}`;
	if (tooManyAttempts(key, 20)) return Response.json({ error: 'Zu viele ungültige Anfragen.' }, { status: 429, headers });
	const user = userForToken(request.headers.get('authorization'));
	if (!user) {
		recordAttempt(key);
		return Response.json({ error: 'Token fehlt oder ist ungültig.' }, { status: 401, headers: { ...headers, 'WWW-Authenticate': 'Bearer' } });
	}
	const status = haStatus(user, url.searchParams.get('group'), url.origin);
	if (!status) return Response.json({ error: 'Gruppe nicht gefunden.' }, { status: 404, headers });
	return Response.json(status, { headers });
};
