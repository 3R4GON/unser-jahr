import { haStatus } from '#lib/server/api-tokens.ts';
import { haUser, noStore } from '#lib/server/ha-auth.ts';
import type { RequestHandler } from './$types';

/** Lesezugriff für Home Assistant: GET mit `Authorization: Bearer uj_…`, optional `?group=<Name oder ID>` */
export const GET: RequestHandler = ({ request, url, getClientAddress }) => {
	const auth = haUser(request, getClientAddress());
	if ('response' in auth) return auth.response;
	const status = haStatus(auth.user, url.searchParams.get('group'), url.origin);
	if (!status) return Response.json({ error: 'Gruppe nicht gefunden.' }, { status: 404, headers: noStore });
	return Response.json(status, { headers: noStore });
};
