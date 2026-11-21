import { fail, redirect } from '@sveltejs/kit';
import { db, schema } from '#lib/server/db/index.ts';
import { createSession, hashPassword, newId, userCount, validatePassword } from '#lib/server/auth.ts';
import { isEmail, str } from '#lib/server/forms.ts';
import { config } from '#lib/server/config.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	if (userCount() > 0) redirect(303, '/');
	return { oidcEnabled: config.oidcEnabled, oidcLabel: config.oidc.buttonLabel };
};

export const actions: Actions = {
	default: async ({ request, cookies, url }) => {
		if (userCount() > 0) redirect(303, '/');
		const fd = await request.formData();
		const name = str(fd, 'name', 60);
		const email = str(fd, 'email', 200).toLowerCase();
		const password = str(fd, 'password', 200);
		const groupName = str(fd, 'group', 60) || 'Wir zwei';
		if (!name) return fail(400, { error: 'Bitte einen Namen angeben.', name, email, groupName });
		if (!isEmail(email)) return fail(400, { error: 'Bitte eine gültige E-Mail angeben.', name, email, groupName });
		const pwErr = validatePassword(password);
		if (pwErr) return fail(400, { error: pwErr, name, email, groupName });

		const userId = newId();
		const groupId = newId();
		const now = new Date();
		const passwordHash = await hashPassword(password);
		const created = db.transaction((tx) => {
			// erneut prüfen: zwei gleichzeitige Setup-Requests dürfen nicht zwei Admins erzeugen
			if (tx.select({ id: schema.users.id }).from(schema.users).limit(1).get()) return false;
			tx.insert(schema.users).values({ id: userId, name, email, passwordHash, isInstanceAdmin: true, createdAt: now }).run();
			tx.insert(schema.groups).values({ id: groupId, name: groupName, createdBy: userId, createdAt: now }).run();
			tx.insert(schema.memberships).values({ groupId, userId, role: 'admin', joinedAt: now }).run();
			return true;
		});
		if (!created) redirect(303, '/login');
		createSession(cookies, userId, url.protocol === 'https:');
		redirect(303, `/g/${groupId}/settings?welcome=1`);
	}
};
