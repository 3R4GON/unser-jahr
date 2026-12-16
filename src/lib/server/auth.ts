import crypto from 'node:crypto';
import { promisify } from 'node:util';
import type { Cookies } from '@sveltejs/kit';
import { and, eq, lt, ne } from 'drizzle-orm';
import { db, schema } from './db';

const scrypt = promisify(crypto.scrypt) as (
	pw: string,
	salt: Buffer,
	keylen: number,
	opts: crypto.ScryptOptions
) => Promise<Buffer>;

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SESSION_COOKIE = 'uj_session';
const SESSION_DAYS = 30;

export type SessionUser = {
	id: string;
	name: string;
	email: string | null;
	isInstanceAdmin: boolean;
	accent: string;
	theme: 'system' | 'light' | 'dark';
	hasPassword: boolean;
};

export const newId = () => crypto.randomUUID();
export const randomToken = (bytes = 24) => crypto.randomBytes(bytes).toString('base64url');
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export async function hashPassword(password: string) {
	const salt = crypto.randomBytes(16);
	const key = await scrypt(password, salt, 64, SCRYPT);
	return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

// Gegen Timing-Angriffe: auch bei unbekanntem Account einmal scrypt rechnen
let dummyHash: Promise<string> | null = null;

export async function verifyPassword(password: string, stored: string | null) {
	if (!stored) {
		dummyHash ??= hashPassword(crypto.randomBytes(16).toString('hex'));
		await verifyPassword(password, await dummyHash);
		return false;
	}
	const [algo, saltB64, keyB64] = stored.split('$');
	if (algo !== 'scrypt' || !saltB64 || !keyB64) return false;
	const expected = Buffer.from(keyB64, 'base64');
	const key = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, SCRYPT);
	return crypto.timingSafeEqual(key, expected);
}

export function validatePassword(pw: string) {
	if (pw.length < 10) return 'Das Passwort muss mindestens 10 Zeichen lang sein.';
	return null;
}

export function createSession(cookies: Cookies, userId: string, secure: boolean) {
	const token = randomToken(32);
	const expiresAt = new Date(Date.now() + SESSION_DAYS * 864e5);
	db.insert(schema.sessions).values({ id: sha256(token), userId, expiresAt }).run();
	cookies.set(SESSION_COOKIE, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure,
		expires: expiresAt
	});
}

export function destroySession(cookies: Cookies) {
	const token = cookies.get(SESSION_COOKIE);
	if (token) db.delete(schema.sessions).where(eq(schema.sessions.id, sha256(token))).run();
	cookies.delete(SESSION_COOKIE, { path: '/' });
}

/** Alle anderen Sitzungen beenden (Passwortwechsel, „überall abmelden“) – die aktuelle bleibt; gibt die Anzahl zurück */
export function endOtherSessions(cookies: Cookies, userId: string) {
	const token = cookies.get(SESSION_COOKIE);
	const keep = token ? sha256(token) : '';
	return db.delete(schema.sessions).where(and(eq(schema.sessions.userId, userId), ne(schema.sessions.id, keep))).run().changes;
}

export function readSession(cookies: Cookies, secure: boolean): SessionUser | null {
	const token = cookies.get(SESSION_COOKIE);
	if (!token) return null;
	const id = sha256(token);
	const row = db
		.select({ session: schema.sessions, user: schema.users })
		.from(schema.sessions)
		.innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
		.where(eq(schema.sessions.id, id))
		.get();
	if (!row || row.session.expiresAt.getTime() < Date.now()) {
		if (row) db.delete(schema.sessions).where(eq(schema.sessions.id, id)).run();
		cookies.delete(SESSION_COOKIE, { path: '/' });
		return null;
	}
	// Sliding expiry: verlängern, wenn weniger als die Hälfte übrig ist
	if (row.session.expiresAt.getTime() - Date.now() < (SESSION_DAYS / 2) * 864e5) {
		const expiresAt = new Date(Date.now() + SESSION_DAYS * 864e5);
		db.update(schema.sessions).set({ expiresAt }).where(eq(schema.sessions.id, id)).run();
		cookies.set(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure, expires: expiresAt });
	}
	const u = row.user;
	return {
		id: u.id,
		name: u.name,
		email: u.email,
		isInstanceAdmin: u.isInstanceAdmin,
		accent: u.accent,
		theme: u.theme === 'light' || u.theme === 'dark' ? u.theme : 'system',
		hasPassword: Boolean(u.passwordHash)
	};
}

export function purgeExpiredSessions() {
	db.delete(schema.sessions).where(lt(schema.sessions.expiresAt, new Date())).run();
}

export function userCount() {
	return db.select({ id: schema.users.id }).from(schema.users).all().length;
}
