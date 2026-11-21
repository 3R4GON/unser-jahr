import { fail, redirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db, schema } from '#lib/server/db/index.ts';
import { createSession, hashPassword, newId, validatePassword } from '#lib/server/auth.ts';
import { findInvite, redeemInTx, redeemInvite } from '#lib/server/invites.ts';
import { isEmail, str } from '#lib/server/forms.ts';
import { config } from '#lib/server/config.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, locals }) => {
	const found = findInvite(params.token);
	return {
		valid: found.ok,
		reason: found.ok ? '' : found.reason,
		groupName: found.ok ? found.groupName : '',
		loggedIn: Boolean(locals.user),
		localLogin: config.allowLocalLogin,
		oidcEnabled: config.oidcEnabled,
		oidcLabel: config.oidc.buttonLabel
	};
};

export const actions: Actions = {
	join: ({ params, locals }) => {
		if (!locals.user) redirect(303, `/login?next=/invite/${params.token}`);
		const r = redeemInvite(params.token, locals.user.id);
		if ('error' in r) return fail(400, { error: r.error });
		redirect(303, `/g/${r.groupId}/settings?joined=1`);
	},
	register: async ({ params, request, cookies, url, getClientAddress }) => {
		if (!config.allowLocalLogin) return fail(403, { error: 'Registrierung mit Passwort ist deaktiviert.' });
		const rlKey = `register:${getClientAddress()}`;
		if (tooManyAttempts(rlKey, 20)) return fail(429, { error: 'Zu viele Versuche. Bitte später erneut probieren.' });
		recordAttempt(rlKey);
		const found = findInvite(params.token);
		if (!found.ok) return fail(400, { error: found.reason });
		const fd = await request.formData();
		const name = str(fd, 'name', 60);
		const email = str(fd, 'email', 200).toLowerCase();
		const password = str(fd, 'password', 200);
		if (!name) return fail(400, { error: 'Bitte einen Namen angeben.', name, email });
		if (!isEmail(email)) return fail(400, { error: 'Bitte eine gültige E-Mail angeben.', name, email });
		if (db.select().from(schema.users).where(eq(schema.users.email, email)).get())
			return fail(400, { error: 'Mit dieser E-Mail gibt es schon einen Account. Bitte anmelden.', name, email });
		const pwErr = validatePassword(password);
		if (pwErr) return fail(400, { error: pwErr, name, email });

		const id = newId();
		const passwordHash = await hashPassword(password);
		// Account anlegen und Einladung einlösen in einer Transaktion: keine verwaisten Accounts,
		// wenn die Einladung parallel verbraucht wurde
		const r = db.transaction((tx) => {
			if (tx.select().from(schema.users).where(eq(schema.users.email, email)).get())
				return { error: 'Mit dieser E-Mail gibt es schon einen Account. Bitte anmelden.' };
			const check = findInvite(params.token, tx);
			if (!check.ok) return { error: check.reason };
			tx.insert(schema.users).values({ id, name, email, passwordHash, createdAt: new Date() }).run();
			return redeemInTx(tx, params.token, id);
		});
		if ('error' in r) return fail(400, { error: r.error, name, email });
		createSession(cookies, id, url.protocol === 'https:');
		redirect(303, `/g/${r.groupId}/settings?joined=1`);
	}
};
