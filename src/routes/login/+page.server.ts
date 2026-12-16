import { fail, redirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db, schema } from '#lib/server/db/index.ts';
import { createSession, verifyPassword } from '#lib/server/auth.ts';
import { safeNext, str } from '#lib/server/forms.ts';
import { config } from '#lib/server/config.ts';
import { recordAttempt, resetAttempts, tooManyAttempts } from '#lib/server/ratelimit.ts';
import { passkeysEnabled } from '#lib/server/passkeys.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	if (locals.user) redirect(303, safeNext(url.searchParams.get('next')));
	return {
		localLogin: config.allowLocalLogin,
		passkeys: passkeysEnabled(),
		oidcEnabled: config.oidcEnabled,
		oidcLabel: config.oidc.buttonLabel,
		next: url.searchParams.get('next') ?? '',
		oidcError: url.searchParams.get('error') ?? '',
		deleted: url.searchParams.has('deleted')
	};
};

export const actions: Actions = {
	default: async ({ request, cookies, url, getClientAddress }) => {
		if (!config.allowLocalLogin) return fail(403, { error: 'Lokale Anmeldung ist deaktiviert.' });
		const fd = await request.formData();
		const email = str(fd, 'email', 200).toLowerCase();
		const password = str(fd, 'password', 200);
		const ip = getClientAddress();
		const keyUser = `login:${ip}:${email}`;
		const keyIp = `login-ip:${ip}`;
		if (tooManyAttempts(keyUser, 8) || tooManyAttempts(keyIp, 40))
			return fail(429, { error: 'Zu viele Versuche. Bitte in 15 Minuten erneut probieren.', email });
		const user = db.select().from(schema.users).where(eq(schema.users.email, email)).get();
		const ok = await verifyPassword(password, user?.passwordHash ?? null);
		if (!user || !ok) {
			recordAttempt(keyUser);
			recordAttempt(keyIp);
			return fail(400, { error: 'E-Mail oder Passwort stimmt nicht.', email });
		}
		resetAttempts(keyUser);
		createSession(cookies, user.id, url.protocol === 'https:');
		redirect(303, safeNext(str(fd, 'next', 500)));
	}
};
