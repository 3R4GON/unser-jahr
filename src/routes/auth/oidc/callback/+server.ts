import { redirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { client, oidcConfig } from '#lib/server/oidc.ts';
import { config } from '#lib/server/config.ts';
import { db, schema } from '#lib/server/db/index.ts';
import { createSession, newId } from '#lib/server/auth.ts';
import { findInvite, redeemInTx, redeemInvite } from '#lib/server/invites.ts';
import { safeNext } from '#lib/server/forms.ts';
import type { RequestHandler } from './$types';

const fail = (msg: string) => redirect(303, `/login?error=${encodeURIComponent(msg)}`);

export const GET: RequestHandler = async ({ url, cookies }) => {
	const raw = cookies.get('uj_oidc');
	cookies.delete('uj_oidc', { path: '/auth/oidc' });
	if (!raw) fail('Die Anmeldung ist abgelaufen. Bitte erneut versuchen.');
	const stash = JSON.parse(raw!) as { v: string; s: string; next: string; invite: string };

	let claims: Record<string, unknown> | undefined;
	try {
		const cfg = await oidcConfig();
		// Hinter einem Reverse Proxy liefert url.origin dank ORIGIN die öffentliche Adresse
		const current = new URL(`${url.origin}${url.pathname}${url.search}`);
		const tokens = await client.authorizationCodeGrant(cfg, current, {
			pkceCodeVerifier: stash.v,
			expectedState: stash.s
		});
		const idClaims = tokens.claims();
		if (!idClaims?.sub) throw new Error('ID-Token ohne sub');
		// Viele Provider liefern E-Mail/Name nur über den UserInfo-Endpunkt
		let info: Record<string, unknown> = {};
		try {
			info = await client.fetchUserInfo(cfg, tokens.access_token, idClaims.sub);
		} catch (e) {
			console.warn('OIDC UserInfo nicht abrufbar, nutze nur ID-Token', e);
		}
		claims = { ...info, ...idClaims };
	} catch (e) {
		console.error('OIDC-Callback fehlgeschlagen', e);
		fail('Die Anmeldung beim Login-Anbieter ist fehlgeschlagen.');
	}
	if (!claims?.sub) fail('Der Login-Anbieter hat keine Benutzerkennung geliefert.');

	const sub = String(claims!.sub);
	const email = typeof claims!.email === 'string' ? claims!.email.toLowerCase() : null;
	const emailVerified = claims!.email_verified !== false;
	const name =
		(typeof claims!.name === 'string' && claims!.name) ||
		(typeof claims!.preferred_username === 'string' && claims!.preferred_username) ||
		email?.split('@')[0] ||
		'Neu';

	let user = db.select().from(schema.users).where(eq(schema.users.oidcSub, sub)).get();

	if (!user && email && emailVerified) {
		const byMail = db.select().from(schema.users).where(eq(schema.users.email, email)).get();
		if (byMail && !byMail.oidcSub) {
			db.update(schema.users).set({ oidcSub: sub }).where(eq(schema.users.id, byMail.id)).run();
			user = { ...byMail, oidcSub: sub };
		}
	}

	let joinedGroup: string | null = null;
	if (!user) {
		const id = newId();
		const now = new Date();
		// Anlegen + Einladung einlösen atomar: ohne gültige Einladung entsteht kein Account
		const outcome = db.transaction((tx) => {
			const first = !tx.select({ id: schema.users.id }).from(schema.users).limit(1).get();
			const invite = stash.invite ? findInvite(stash.invite, tx) : null;
			if (!first && !invite?.ok && !config.oidc.autoRegister) return 'denied' as const;
			const emailFree = email && !tx.select().from(schema.users).where(eq(schema.users.email, email)).get();
			tx.insert(schema.users)
				.values({ id, name: name.slice(0, 60), email: emailFree ? email : null, oidcSub: sub, isInstanceAdmin: first, createdAt: now })
				.run();
			if (first) {
				const groupId = newId();
				tx.insert(schema.groups).values({ id: groupId, name: 'Wir zwei', createdBy: id, createdAt: now }).run();
				tx.insert(schema.memberships).values({ groupId, userId: id, role: 'admin', joinedAt: now }).run();
			} else if (invite?.ok) {
				// in derselben Transaktion geprüft → kann hier nicht mehr fehlschlagen
				const r = redeemInTx(tx, stash.invite, id);
				if ('groupId' in r) joinedGroup = r.groupId;
			}
			return 'created' as const;
		});
		if (outcome === 'denied')
			fail('Für diesen Account gibt es noch keinen Zugang. Bitte über einen Einladungslink anmelden.');
		user = db.select().from(schema.users).where(eq(schema.users.id, id)).get()!;
	}

	createSession(cookies, user.id, url.protocol === 'https:');

	if (joinedGroup) redirect(303, `/g/${joinedGroup}/settings?joined=1`);
	if (stash.invite) {
		// Bestehender Account folgt einem Einladungslink
		const r = redeemInvite(stash.invite, user.id);
		if ('groupId' in r) redirect(303, `/g/${r.groupId}/settings?joined=1`);
	}
	redirect(303, safeNext(stash.next));
};
