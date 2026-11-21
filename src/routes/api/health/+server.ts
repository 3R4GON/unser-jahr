import { json } from '@sveltejs/kit';
import { userCount } from '$lib/server/auth';

export const GET = () => {
	userCount(); // prüft, ob die Datenbank antwortet
	return json({ ok: true });
};
