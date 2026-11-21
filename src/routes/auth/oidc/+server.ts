import { redirect } from '@sveltejs/kit';
import { client, oidcConfig } from '#lib/server/oidc.ts';
import { config } from '#lib/server/config.ts';
import { safeNext } from '#lib/server/forms.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url, cookies }) => {
	if (!config.oidcEnabled) redirect(303, '/login');
	let cfg;
	try {
		cfg = await oidcConfig();
	} catch (e) {
		console.error('OIDC discovery fehlgeschlagen', e);
		redirect(303, `/login?error=${encodeURIComponent('Der Login-Anbieter ist nicht erreichbar.')}`);
	}
	const verifier = client.randomPKCECodeVerifier();
	const challenge = await client.calculatePKCECodeChallenge(verifier);
	const state = client.randomState();
	cookies.set(
		'uj_oidc',
		JSON.stringify({
			v: verifier,
			s: state,
			next: safeNext(url.searchParams.get('next')),
			invite: url.searchParams.get('invite') ?? ''
		}),
		{ path: '/auth/oidc', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', maxAge: 600 }
	);
	const authUrl = client.buildAuthorizationUrl(cfg, {
		redirect_uri: `${url.origin}/auth/oidc/callback`,
		scope: 'openid profile email',
		code_challenge: challenge,
		code_challenge_method: 'S256',
		state
	});
	// Externe Weiterleitung nur zum Login-Anbieter (SvelteKit 3 verlangt die explizite Freigabe)
	redirect(303, authUrl.href, { external: [authUrl.origin] });
};
