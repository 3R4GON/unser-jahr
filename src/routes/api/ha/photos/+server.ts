import { SCOPES, listHaPhotos, type Scope } from '#lib/server/ha-photos.ts';
import { haUser, noStore } from '#lib/server/ha-auth.ts';
import type { RequestHandler } from './$types';

/** Liste der für den Token-Besitzer sichtbaren Bilder: ?scope=year|month|year_ago|all&group=…&extras=1 */
export const GET: RequestHandler = ({ request, url, getClientAddress }) => {
	const auth = haUser(request, getClientAddress());
	if ('response' in auth) return auth.response;
	const scope = url.searchParams.get('scope') ?? 'year';
	if (!(SCOPES as readonly string[]).includes(scope)) return Response.json({ error: 'scope ungültig.' }, { status: 400, headers: noStore });
	const list = listHaPhotos(auth.user, url.searchParams.get('group'), scope as Scope, url.searchParams.get('extras') === '1');
	if (!list) return Response.json({ error: 'Gruppe nicht gefunden.' }, { status: 404, headers: noStore });
	return Response.json(list, { headers: noStore });
};
