import { userCount } from '#lib/server/auth.ts';

export const GET = () => {
	userCount(); // prüft, ob die Datenbank antwortet
	return Response.json({ ok: true });
};
