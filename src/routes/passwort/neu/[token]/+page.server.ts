import { fail, redirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db, schema } from '#lib/server/db/index.ts';
import { createSession, hashPassword, validatePassword } from '#lib/server/auth.ts';
import { config } from '#lib/server/config.ts';
import { str } from '#lib/server/forms.ts';
import { consumeReset, findReset } from '#lib/server/password-reset.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const r = findReset(params.token);
	return { valid: Boolean(r) && config.allowLocalLogin, name: r?.name ?? '', localLogin: config.allowLocalLogin };
};

export const actions: Actions = {
	default: async ({ params, request, cookies, url }) => {
		if (!config.allowLocalLogin) return fail(403, { error: 'Anmeldung mit Passwort ist deaktiviert.' });
		const fd = await request.formData();
		const pw = str(fd, 'password', 200);
		if (pw !== str(fd, 'repeat', 200)) return fail(400, { error: 'Die beiden Passwörter stimmen nicht überein.' });
		const err = validatePassword(pw);
		if (err) return fail(400, { error: err });
		const passwordHash = await hashPassword(pw);
		const userId = consumeReset(params.token);
		if (!userId) return fail(400, { error: 'Der Link ist abgelaufen oder wurde schon benutzt.' });
		db.transaction((tx) => {
			tx.update(schema.users).set({ passwordHash }).where(eq(schema.users.id, userId)).run();
			// Alle bestehenden Sitzungen beenden – falls jemand anderes eingeloggt war
			tx.delete(schema.sessions).where(eq(schema.sessions.userId, userId)).run();
		});
		cookies.delete('uj_session', { path: '/' });
		createSession(cookies, userId, url.protocol === 'https:');
		redirect(303, '/?pw=1');
	}
};
