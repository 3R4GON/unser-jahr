/** Browser-Seite für Passkeys (Registrieren unter Konto, Anmelden auf /login) */
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';

export const passkeySupported = () => typeof window !== 'undefined' && browserSupportsWebAuthn();

async function post(path: string, body: unknown) {
	const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(data?.error ?? data?.message ?? 'Das hat nicht geklappt.');
	return data;
}

/** Abbruch durch die Person (Dialog geschlossen) ist kein Fehler */
const cancelled = (e: unknown) => e instanceof Error && (e.name === 'NotAllowedError' || e.name === 'AbortError');

export async function addPasskey(name: string): Promise<string | null> {
	try {
		const optionsJSON = await post('/auth/passkey/register', { step: 'options' });
		const response = await startRegistration({ optionsJSON });
		await post('/auth/passkey/register', { step: 'verify', response, name });
		return null;
	} catch (e) {
		if (cancelled(e)) return '';
		if (e instanceof Error && e.name === 'InvalidStateError') return 'Auf diesem Gerät ist schon ein Passkey für dich eingerichtet.';
		return e instanceof Error ? e.message : 'Das hat nicht geklappt.';
	}
}

export async function loginWithPasskey(next: string): Promise<{ redirect: string } | { error: string }> {
	try {
		const optionsJSON = await post('/auth/passkey/login', { step: 'options' });
		const response = await startAuthentication({ optionsJSON });
		const r = await post('/auth/passkey/login', { step: 'verify', response, next });
		return { redirect: r.redirect };
	} catch (e) {
		if (cancelled(e)) return { error: '' };
		return { error: e instanceof Error ? e.message : 'Anmeldung mit Passkey fehlgeschlagen.' };
	}
}
