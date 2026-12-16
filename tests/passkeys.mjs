// Passkeys (WebAuthn) mit virtuellem Authenticator in Chrome + Pentests.
//
//   npm run build && node tests/passkeys.mjs
import dns from 'node:dns';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';
import { startServer, Client, makeRunner, assert, eq, setupCouple } from './harness.mjs';

const require = createRequire(import.meta.url);
const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const CHROME = process.env.CHROME_PATH ?? ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
if (!CHROME) {
	console.log('Kein Chrome gefunden – CHROME_PATH setzen. Passkey-Tests übersprungen.');
	process.exit(0);
}

dns.setDefaultResultOrder('ipv4first'); // localhost → 127.0.0.1 (dort lauscht der Testserver)
const t = makeRunner();
// WebAuthn verlangt einen Domainnamen → localhost statt 127.0.0.1
const srv = await startServer({ UJ_DISABLE_SCHEDULER: '1', UJ_TEST_HOST: 'localhost' });
const { base } = srv;
const browser = await chromium.launch({ executablePath: CHROME, args: ['--host-resolver-rules=MAP localhost 127.0.0.1'] });

async function axe(page, label) {
	await page.addScriptTag({ content: axeSource });
	const r = await page.evaluate(async () => await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa'] }));
	const bad = r.violations.filter((v) => ['serious', 'critical'].includes(v.impact));
	assert(!bad.length, `${label}: ${bad.map((v) => `${v.id} (${v.nodes[0]?.target})`).join(', ')}`);
}
/** Browser-Kontext mit virtuellem Passkey-Gerät (Plattform-Authenticator mit Fingerabdruck) */
async function device(session) {
	const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, bypassCSP: true });
	if (session) await ctx.addCookies([{ name: 'uj_session', value: session, url: base }]);
	const page = await ctx.newPage();
	page.errors = [];
	page.on('pageerror', (e) => page.errors.push(e.message));
	const cdp = await ctx.newCDPSession(page);
	await cdp.send('WebAuthn.enable');
	const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
		options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true }
	});
	return { ctx, page, cdp, authenticatorId };
}
const sessionOf = async (ctx) => (await ctx.cookies()).find((c) => c.name === 'uj_session')?.value;

try {
	const { chris, sam } = await setupCouple(srv);
	let dev;
	let capturedLogin;

	await t.test('Konto: Passkey hinzufügen (barrierefrei), nur öffentlicher Schlüssel gespeichert', async () => {
		dev = await device(chris.cookies.get('uj_session'));
		await dev.page.goto(`${base}/settings`);
		await dev.page.getByRole('heading', { name: 'Passkeys' }).waitFor();
		await axe(dev.page, 'Konto mit Passkeys');
		await dev.page.getByLabel('Name des Geräts').fill('Testhandy');
		await dev.page.getByRole('button', { name: 'Passkey hinzufügen' }).click();
		await dev.page.getByText('Passkey eingerichtet.').waitFor();
		await dev.page.getByText('Testhandy').waitFor();
		const row = srv.one('select * from passkeys');
		eq(row.name, 'Testhandy');
		assert(row.public_key.length > 40, 'Schlüssel fehlt');
		eq(row.user_id, srv.one("select id from users where name='Chris'").id);
	});
	await t.test('Gleiches Gerät nicht doppelt', async () => {
		await dev.page.getByRole('button', { name: 'Passkey hinzufügen' }).click();
		await dev.page.getByText('schon ein Passkey').waitFor();
		eq(srv.q('select * from passkeys').length, 1);
	});
	await t.test('Anmelden mit Passkey (ohne E-Mail/Passwort), Ziel aus ?next', async () => {
		await dev.ctx.clearCookies();
		dev.page.on('request', (r) => {
			if (r.url().endsWith('/auth/passkey/login') && r.postData()?.includes('"verify"')) capturedLogin = r.postData();
		});
		await dev.page.goto(`${base}/login?next=${encodeURIComponent('/settings')}`);
		await axe(dev.page, 'Login mit Passkey-Knopf');
		await dev.page.getByRole('button', { name: 'Mit Passkey anmelden' }).click();
		await dev.page.waitForURL(`${base}/settings`);
		await dev.page.getByRole('heading', { name: 'Konto' }).waitFor();
		const html = await (await fetch(`${base}/settings`, { headers: { cookie: `uj_session=${await sessionOf(dev.ctx)}` } })).text();
		assert(html.includes('value="Chris"'), 'als falsche Person angemeldet');
		assert(srv.one('select last_used_at from passkeys').last_used_at, 'zuletzt benutzt fehlt');
		eq(dev.page.errors.length, 0, dev.page.errors.join('\n'));
	});
	await t.test('Replay: abgefangene Anmeldung lässt sich nicht wiederverwenden', async () => {
		assert(capturedLogin, 'nichts abgefangen');
		const post = (body, cookie = '') =>
			fetch(`${base}/auth/passkey/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, cookie }, body });
		let r = await post(capturedLogin);
		eq(r.status, 400, 'ohne Challenge');
		assert(!(r.headers.get('set-cookie') ?? '').includes('uj_session='), 'Sitzung erzeugt');
		// neue Challenge holen, alte Antwort schicken
		const opt = await post(JSON.stringify({ step: 'options' }));
		const wa = /uj_wa=([^;]+)/.exec(opt.headers.get('set-cookie'))[1];
		r = await post(capturedLogin, `uj_wa=${wa}`);
		eq(r.status, 400, 'mit fremder Challenge');
		assert(!(r.headers.get('set-cookie') ?? '').includes('uj_session='), 'Sitzung erzeugt');
	});
	await t.test('Fremde Herkunft, falscher Typ, zu groß, ohne Anmeldung', async () => {
		const post = (path, body, headers = {}) =>
			fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...headers }, body });
		eq((await post('/auth/passkey/login', '{"step":"options"}', { origin: 'https://evil.example' })).status, 403);
		eq((await post('/auth/passkey/login', '{"step":"options"}', { origin: '' })).status, 403);
		eq((await post('/auth/passkey/login', 'step=options', { 'content-type': 'text/plain' })).status, 415);
		eq((await post('/auth/passkey/login', JSON.stringify({ step: 'verify', response: { id: 'x'.repeat(70_000) } }))).status, 413);
		eq((await post('/auth/passkey/login', '[1,2]')).status, 400);
		eq((await post('/auth/passkey/register', '{"step":"options"}')).status, 401);
		eq((await post('/auth/passkey/login', '{"step":"verify","response":{"id":"erfunden","response":{}}}')).status, 400);
	});
	await t.test('Sam kann Chris’ Passkey weder sehen noch löschen', async () => {
		const id = srv.one('select id from passkeys').id;
		const html = await (await sam.req('/settings')).text();
		assert(!html.includes(id) && !html.includes('Testhandy'), 'fremder Passkey sichtbar');
		eq((await sam.action('/settings?/passkeyDelete', { id })).status, 404);
		eq(srv.q('select * from passkeys').length, 1);
		eq((await chris.action('/settings?/passkeyDelete', { id }, { origin: 'https://evil.example' })).http, 403, 'CSRF');
	});
	await t.test('Passkey entfernen → Anmeldung damit nicht mehr möglich', async () => {
		const id = srv.one('select id from passkeys').id;
		eq((await chris.action('/settings?/passkeyDelete', { id })).type, 'success');
		eq(srv.q('select * from passkeys').length, 0);
		await dev.ctx.clearCookies();
		await dev.page.goto(`${base}/login`);
		await dev.page.getByRole('button', { name: 'Mit Passkey anmelden' }).click();
		await dev.page.getByText('fehlgeschlagen').waitFor();
		eq(await sessionOf(dev.ctx), undefined);
	});
	await t.test('Konto gelöscht → Passkeys weg', async () => {
		const d = await device(sam.cookies.get('uj_session'));
		await d.page.goto(`${base}/settings`);
		await d.page.getByRole('button', { name: 'Passkey hinzufügen' }).click();
		await d.page.getByText('Passkey eingerichtet.').waitFor();
		const samId = srv.one("select id from users where name='Sam'").id;
		eq(srv.q('select * from passkeys where user_id=?', samId).length, 1);
		srv.exec('delete from users where id=?', samId);
		eq(srv.q('select * from passkeys where user_id=?', samId).length, 0);
		await d.ctx.close();
	});
	await t.test('Keine Stacktraces im Log', async () => {
		assert(!/at .*\.js:\d+/.test(srv.log), srv.log.slice(-600));
	});
	await dev.ctx.close();
} finally {
	await browser.close();
	srv.stop();
}

// Ohne Domain (IP als ORIGIN) oder ohne lokale Anmeldung: Passkeys aus
for (const [label, env] of [
	['IP-Adresse als ORIGIN', {}],
	['ALLOW_LOCAL_LOGIN=false', { UJ_TEST_HOST: 'localhost', ALLOW_LOCAL_LOGIN: 'false' }]
]) {
	const s = await startServer({ UJ_DISABLE_SCHEDULER: '1', ...env });
	try {
		await t.test(`${label}: kein Knopf, Endpunkte 404`, async () => {
			assert(!(await (await fetch(`${s.base}/login`)).text()).includes('Mit Passkey'), 'Knopf sichtbar');
			const r = await fetch(`${s.base}/auth/passkey/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: s.base }, body: '{"step":"options"}' });
			eq(r.status, 404);
		});
	} finally {
		s.stop();
	}
}
process.exit(t.summary() ? 1 : 0);
