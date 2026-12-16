/**
 * Anmeldung mit Passkeys (WebAuthn, über @simplewebauthn/server).
 *
 * - Nur mit ORIGIN (Relying Party = Hostname daraus) und wenn lokale Anmeldung erlaubt ist.
 * - Challenges liegen nur im Speicher, sind 5 Minuten gültig, an ein httpOnly-Cookie gebunden
 *   und genau einmal verwendbar (kein Replay).
 * - Gespeichert wird nur der öffentliche Schlüssel; ein Datenbank-Leck verrät keine Anmeldedaten.
 * - Anmeldung „ohne Benutzernamen“: das Gerät bietet die passenden Passkeys selbst an.
 */
import crypto from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import {
	generateAuthenticationOptions,
	generateRegistrationOptions,
	verifyAuthenticationResponse,
	verifyRegistrationResponse,
	type AuthenticationResponseJSON,
	type AuthenticatorTransportFuture,
	type RegistrationResponseJSON
} from '@simplewebauthn/server';
import { db, schema } from './db';
import { config } from './config';

const RP_NAME = 'Unser Jahr';
const CHALLENGE_COOKIE = 'uj_wa';
const TTL = 5 * 60_000;

const origin = (() => {
	try {
		const u = new URL(config.publicOrigin);
		// WebAuthn braucht einen Domainnamen (keine IP) und https – außer bei localhost
		if (/^[\d.]+$|^\[/.test(u.hostname)) return null;
		return u.protocol === 'https:' || u.hostname === 'localhost' ? u : null;
	} catch {
		return null;
	}
})();

/** Passkeys gibt es nur mit fester ORIGIN (https oder localhost) und erlaubter lokaler Anmeldung */
export const passkeysEnabled = () => !!origin && config.allowLocalLogin;
const rpID = () => origin!.hostname;
const expectedOrigin = () => origin!.origin;

type Pending = { challenge: string; kind: 'register' | 'login'; userId: string | null; expires: number };
const pending = new Map<string, Pending>();

function remember(cookies: Cookies, secure: boolean, p: Omit<Pending, 'expires'>) {
	const now = Date.now();
	for (const [k, v] of pending) if (v.expires < now) pending.delete(k);
	if (pending.size > 10_000) pending.clear(); // Schutz vor Speicherflut
	const id = crypto.randomBytes(24).toString('base64url');
	pending.set(id, { ...p, expires: now + TTL });
	cookies.set(CHALLENGE_COOKIE, id, { path: '/', httpOnly: true, sameSite: 'strict', secure, maxAge: TTL / 1000 });
}

/** Challenge holen und sofort verbrauchen */
function take(cookies: Cookies, kind: Pending['kind'], userId: string | null) {
	const id = cookies.get(CHALLENGE_COOKIE);
	cookies.delete(CHALLENGE_COOKIE, { path: '/' });
	if (!id) return null;
	const p = pending.get(id);
	pending.delete(id);
	if (!p || p.kind !== kind || p.userId !== userId || p.expires < Date.now()) return null;
	return p.challenge;
}

const transportsOf = (s: string | null): AuthenticatorTransportFuture[] | undefined => {
	try {
		const t = s ? JSON.parse(s) : null;
		const known = ['ble', 'cable', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb'];
		return Array.isArray(t) ? (t.filter((x) => known.includes(x)).slice(0, 8) as AuthenticatorTransportFuture[]) : undefined;
	} catch {
		return undefined;
	}
};

export const passkeysOf = (userId: string) =>
	db
		.select({ id: schema.passkeys.id, name: schema.passkeys.name, createdAt: schema.passkeys.createdAt, lastUsedAt: schema.passkeys.lastUsedAt })
		.from(schema.passkeys)
		.where(eq(schema.passkeys.userId, userId))
		.all();

export async function registrationOptions(cookies: Cookies, secure: boolean, user: { id: string; name: string; email: string | null }) {
	const existing = db.select({ id: schema.passkeys.id, transports: schema.passkeys.transports }).from(schema.passkeys).where(eq(schema.passkeys.userId, user.id)).all();
	if (existing.length >= 20) throw new Error('Höchstens 20 Passkeys pro Konto.');
	const options = await generateRegistrationOptions({
		rpName: RP_NAME,
		rpID: rpID(),
		userName: user.email ?? user.name,
		userDisplayName: user.name,
		userID: new TextEncoder().encode(user.id),
		attestationType: 'none',
		excludeCredentials: existing.map((c) => ({ id: c.id, transports: transportsOf(c.transports) })),
		authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' }
	});
	remember(cookies, secure, { challenge: options.challenge, kind: 'register', userId: user.id });
	return options;
}

export async function finishRegistration(cookies: Cookies, userId: string, response: RegistrationResponseJSON, name: string) {
	const challenge = take(cookies, 'register', userId);
	if (!challenge) return 'Die Anfrage ist abgelaufen – bitte noch einmal versuchen.';
	let v;
	try {
		v = await verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: expectedOrigin(), expectedRPID: rpID(), requireUserVerification: false });
	} catch {
		return 'Der Passkey konnte nicht geprüft werden.';
	}
	if (!v.verified || !v.registrationInfo) return 'Der Passkey konnte nicht geprüft werden.';
	const { credential } = v.registrationInfo;
	if (db.select({ id: schema.passkeys.id }).from(schema.passkeys).where(eq(schema.passkeys.id, credential.id)).get())
		return 'Dieser Passkey ist schon eingerichtet.';
	db.insert(schema.passkeys)
		.values({
			id: credential.id,
			userId,
			publicKey: Buffer.from(credential.publicKey).toString('base64url'),
			counter: credential.counter,
			transports: credential.transports ? JSON.stringify(credential.transports) : null,
			name: name.slice(0, 60) || 'Passkey',
			createdAt: new Date()
		})
		.run();
	return null;
}

export async function authenticationOptions(cookies: Cookies, secure: boolean) {
	const options = await generateAuthenticationOptions({ rpID: rpID(), userVerification: 'preferred', allowCredentials: [] });
	remember(cookies, secure, { challenge: options.challenge, kind: 'login', userId: null });
	return options;
}

/** Prüft die Anmeldung und gibt die Benutzer-ID zurück – oder null */
export async function finishAuthentication(cookies: Cookies, response: AuthenticationResponseJSON): Promise<string | null> {
	const challenge = take(cookies, 'login', null);
	if (!challenge || typeof response?.id !== 'string' || response.id.length > 1400) return null;
	const pk = db.select().from(schema.passkeys).where(eq(schema.passkeys.id, response.id)).get();
	if (!pk) return null;
	let v;
	try {
		v = await verifyAuthenticationResponse({
			response,
			expectedChallenge: challenge,
			expectedOrigin: expectedOrigin(),
			expectedRPID: rpID(),
			credential: { id: pk.id, publicKey: new Uint8Array(Buffer.from(pk.publicKey, 'base64url')), counter: pk.counter, transports: transportsOf(pk.transports) },
			requireUserVerification: false
		});
	} catch {
		return null;
	}
	if (!v.verified) return null;
	// gehört die userHandle (falls mitgeschickt) zu diesem Passkey?
	if (response.response.userHandle) {
		const handle = Buffer.from(response.response.userHandle, 'base64url').toString('utf8');
		if (handle !== pk.userId) return null;
	}
	db.update(schema.passkeys).set({ counter: v.authenticationInfo.newCounter, lastUsedAt: new Date() }).where(eq(schema.passkeys.id, pk.id)).run();
	return pk.userId;
}

export function deletePasskey(userId: string, id: string) {
	return db.delete(schema.passkeys).where(and(eq(schema.passkeys.id, id), eq(schema.passkeys.userId, userId))).run().changes > 0;
}

export function renamePasskey(userId: string, id: string, name: string) {
	return db.update(schema.passkeys).set({ name: name.slice(0, 60) || 'Passkey' }).where(and(eq(schema.passkeys.id, id), eq(schema.passkeys.userId, userId))).run().changes > 0;
}
