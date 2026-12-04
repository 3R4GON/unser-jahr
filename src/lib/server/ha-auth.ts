import { userForToken } from './api-tokens';
import { recordAttempt, tooManyAttempts } from './ratelimit';

export const noStore = { 'Cache-Control': 'private, no-store' };

/** Bearer-Token prüfen; bei Fehlern fertige Response, sonst der User. */
export function haUser(request: Request, ip: string): { user: { id: string; name: string } } | { response: Response } {
	const key = `api:${ip}`;
	if (tooManyAttempts(key, 20)) return { response: Response.json({ error: 'Zu viele ungültige Anfragen.' }, { status: 429, headers: noStore }) };
	const user = userForToken(request.headers.get('authorization'));
	if (!user) {
		recordAttempt(key);
		return {
			response: Response.json({ error: 'Token fehlt oder ist ungültig.' }, { status: 401, headers: { ...noStore, 'WWW-Authenticate': 'Bearer' } })
		};
	}
	return { user };
}
