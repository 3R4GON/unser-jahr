import { fail } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db, schema } from '#lib/server/db/index.ts';
import { config } from '#lib/server/config.ts';
import { isEmail, str } from '#lib/server/forms.ts';
import { createReset, RESET_MAIL_TTL } from '#lib/server/password-reset.ts';
import { sendMail } from '#lib/server/notify.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({ mailEnabled: Boolean(config.smtp.host) && config.allowLocalLogin });

export const actions: Actions = {
	default: async ({ request, url, getClientAddress }) => {
		if (!config.smtp.host || !config.allowLocalLogin) return fail(400, { error: 'Zurücksetzen per E-Mail ist auf diesem Server nicht eingerichtet.' });
		const email = str(await request.formData(), 'email', 200).toLowerCase();
		if (!isEmail(email)) return fail(400, { error: 'Bitte eine gültige E-Mail-Adresse angeben.', email });
		const ip = getClientAddress();
		if (tooManyAttempts(`reset-ip:${ip}`, 10) || tooManyAttempts(`reset-mail:${email}`, 3, 60 * 60 * 1000))
			return fail(429, { error: 'Zu viele Anfragen. Bitte später erneut versuchen.', email });
		recordAttempt(`reset-ip:${ip}`);
		recordAttempt(`reset-mail:${email}`);

		const user = db.select().from(schema.users).where(eq(schema.users.email, email)).get();
		if (user) {
			const token = createReset(user.id, null, RESET_MAIL_TTL);
			const link = `${url.origin}/passwort/neu/${token}`;
			// Versand nicht abwarten: gleiche Antwortzeit, egal ob es den Account gibt
			sendMail(
				email,
				'Unser Jahr: Passwort zurücksetzen',
				`Hallo ${user.name},\n\nüber diesen Link kannst du ein neues Passwort festlegen. Er ist eine Stunde gültig und funktioniert nur einmal:\n\n${link}\n\nWenn du das nicht angefordert hast, kannst du diese Mail ignorieren – dein Passwort bleibt unverändert.`
			).catch((e) => console.error('Reset-Mail fehlgeschlagen', e));
		}
		// Immer dieselbe Antwort – verrät nicht, ob es die Adresse gibt
		return { sent: true, email };
	}
};
