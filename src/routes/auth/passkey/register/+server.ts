import { error } from '@sveltejs/kit';
import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import { finishRegistration, passkeysEnabled, registrationOptions } from '#lib/server/passkeys.ts';
import { noStore, readJson } from '#lib/server/passkey-http.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import type { RequestHandler } from './$types';

/** {step:'options'} → Optionen; {step:'verify', response, name} → Passkey speichern. Nur angemeldet. */
export const POST: RequestHandler = async ({ request, url, cookies, locals }) => {
	const me = locals.user;
	if (!me) error(401, 'Bitte anmelden.');
	if (!passkeysEnabled()) error(404, 'Passkeys sind nicht eingerichtet.');
	const body = await readJson(request, url);
	const rl = `passkey-reg:${me.id}`;
	if (tooManyAttempts(rl, 20, 10 * 60_000)) error(429, 'Bitte ein paar Minuten warten.');
	recordAttempt(rl);
	const secure = url.protocol === 'https:';
	if (body.step === 'options') {
		try {
			return noStore(await registrationOptions(cookies, secure, me));
		} catch (e) {
			error(400, e instanceof Error ? e.message : 'Fehler');
		}
	}
	if (body.step === 'verify') {
		const name = typeof body.name === 'string' ? body.name.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
		const err = await finishRegistration(cookies, me.id, body.response as RegistrationResponseJSON, name);
		return err ? noStore({ error: err }, 400) : noStore({ ok: true });
	}
	error(400, 'Unbekannter Schritt.');
};
