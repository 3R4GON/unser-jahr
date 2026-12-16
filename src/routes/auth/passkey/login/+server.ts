import { error } from '@sveltejs/kit';
import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import { authenticationOptions, finishAuthentication, passkeysEnabled } from '#lib/server/passkeys.ts';
import { noStore, readJson } from '#lib/server/passkey-http.ts';
import { createSession } from '#lib/server/auth.ts';
import { safeNext } from '#lib/server/forms.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import type { RequestHandler } from './$types';

/** {step:'options'} → Optionen; {step:'verify', response, next} → Sitzung + Ziel */
export const POST: RequestHandler = async ({ request, url, cookies, getClientAddress }) => {
	if (!passkeysEnabled()) error(404, 'Passkeys sind nicht eingerichtet.');
	const body = await readJson(request, url);
	const rl = `passkey-login:${getClientAddress()}`;
	if (tooManyAttempts(rl, 40)) error(429, 'Zu viele Versuche. Bitte in 15 Minuten erneut probieren.');
	const secure = url.protocol === 'https:';
	if (body.step === 'options') return noStore(await authenticationOptions(cookies, secure));
	if (body.step === 'verify') {
		const userId = await finishAuthentication(cookies, body.response as AuthenticationResponseJSON);
		if (!userId) {
			recordAttempt(rl);
			return noStore({ error: 'Anmeldung mit Passkey fehlgeschlagen.' }, 400);
		}
		createSession(cookies, userId, secure);
		return noStore({ ok: true, redirect: safeNext(typeof body.next === 'string' ? body.next.slice(0, 500) : '') });
	}
	error(400, 'Unbekannter Schritt.');
};
