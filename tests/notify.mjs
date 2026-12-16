// Tests für Benachrichtigungen und Erinnerungen (M3) gegen lokale Mock-Server:
// HTTP-Senke für ntfy/Gotify/Webhook/Web-Push, SMTP-Server für E-Mail.
//
//   npm run build && node tests/notify.mjs
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SMTPServer } from 'smtp-server';
import sharp from 'sharp';
import { startServer, Client, makeRunner, assert, eq, freePort } from './harness.mjs';

const t = makeRunner();

// ---------- HTTP-Senke ----------
const sink = [];
const sinkStatus = new Map(); // Pfad → Statuscode
const sinkPort = await freePort();
const SINK = `http://127.0.0.1:${sinkPort}`;
const sinkServer = http
	.createServer((req, res) => {
		let body = Buffer.alloc(0);
		req.on('data', (d) => (body = Buffer.concat([body, d])));
		req.on('end', () => {
			sink.push({ method: req.method, path: req.url, headers: req.headers, body });
			res.statusCode = sinkStatus.get(req.url) ?? 200;
			res.end('ok');
		});
	})
	.listen(sinkPort, '127.0.0.1');
const hits = (prefix) => sink.filter((r) => r.path.startsWith(prefix));

// Web Push geht immer über HTTPS → selbstsignierte Senke (die App läuft im Test mit NODE_TLS_REJECT_UNAUTHORIZED=0)
const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uj-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1', '-keyout', path.join(certDir, 'k.pem'), '-out', path.join(certDir, 'c.pem')], { stdio: 'ignore' });
const pushPort = await freePort();
const PUSH = `https://127.0.0.1:${pushPort}`;
const pushServer = https
	.createServer({ key: fs.readFileSync(path.join(certDir, 'k.pem')), cert: fs.readFileSync(path.join(certDir, 'c.pem')) }, (req, res) => {
		let body = Buffer.alloc(0);
		req.on('data', (d) => (body = Buffer.concat([body, d])));
		req.on('end', () => {
			sink.push({ method: req.method, path: req.url, headers: req.headers, body });
			res.statusCode = sinkStatus.get(req.url) ?? 201;
			res.end();
		});
	})
	.listen(pushPort, '127.0.0.1');

// ---------- SMTP ----------
const mails = [];
const smtpPort = await freePort();
const smtp = new SMTPServer({
	authOptional: true,
	disabledCommands: ['STARTTLS'],
	onData(stream, session, cb) {
		let raw = '';
		stream.on('data', (d) => (raw += d));
		stream.on('end', () => {
			mails.push({ to: session.envelope.rcptTo.map((r) => r.address), raw });
			cb();
		});
	}
});
await new Promise((r) => smtp.listen(smtpPort, '127.0.0.1', r));

// „Jetzt“ für den Erinnerungslauf: 5 Tage vor Monatsende, 20 Uhr
const now = new Date();
const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
const fakeNow = new Date(now.getFullYear(), now.getMonth(), lastDay - 5, 20, 0, 0);
const Y = fakeNow.getFullYear();
const M = fakeNow.getMonth() + 1;

const srv = await startServer({
	// Haupt-Instanz verschickt nie selbst Erinnerungen; die Läufe lösen wir gezielt mit Zusatz-Instanzen aus
	REMINDER_DAYS_BEFORE: '0',
	REMINDER_HOUR: '24',
	SMTP_HOST: '127.0.0.1',
	SMTP_PORT: String(smtpPort),
	SMTP_FROM: 'Unser Jahr <jahr@example.com>',
	NODE_TLS_REJECT_UNAUTHORIZED: '0'
});
const { base } = srv;

const jpg = await sharp({ create: { width: 400, height: 500, channels: 3, background: '#2f5d50' } }).jpeg().toBuffer();
const upload = () => {
	const fd = new FormData();
	fd.append('main', new Blob([jpg], { type: 'image/jpeg' }), 'a.jpg');
	return fd;
};
function pushKeys() {
	const ecdh = crypto.createECDH('prime256v1');
	ecdh.generateKeys();
	return { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
}

const admin = new Client(base);
const partner = new Client(base);
const kim = new Client(base);

try {
	await admin.post('/setup', { name: 'Chris', email: 'chris@example.com', password: 'geheimgeheim1', group: 'Wir zwei' });
	const gid = srv.one('select id from groups').id;
	await admin.action(`/g/${gid}/settings?/invite`, { uses: '2' });
	const tok = srv.one('select token from invites').token;
	await partner.post(`/invite/${tok}?/register`, { name: 'Sam', email: 'sam@example.com', password: 'geheimgeheim2' });
	await kim.post(`/invite/${tok}?/register`, { name: 'Kim', email: 'kim@example.com', password: 'geheimgeheim3' });

	console.log('\nKanäle anlegen & prüfen');
	const add = (c, fields) => c.action('/settings?/addChannel', fields);
	await t.test('ungültige Adressen/Topics werden abgelehnt', async () => {
		for (const f of [
			{ type: 'webhook', url: 'javascript:alert(1)' },
			{ type: 'webhook', url: 'file:///etc/passwd' },
			{ type: 'webhook', url: 'ftp://x.example/' },
			{ type: 'webhook', url: 'http://user:pass@x.example/' },
			{ type: 'ntfy', server: SINK, topic: '../admin' },
			{ type: 'ntfy', server: SINK, topic: '' },
			{ type: 'gotify', server: SINK, token: '' },
			{ type: 'email', to: 'kein-mail' },
			{ type: 'sms', to: '123' }
		])
			eq((await add(admin, f)).type, 'failure', JSON.stringify(f));
		eq(srv.q('select * from notification_channels').length, 0);
	});

	await t.test('ntfy, Gotify, Webhook, E-Mail lassen sich anlegen', async () => {
		eq((await add(admin, { type: 'ntfy', server: `${SINK}/ntfy/`, topic: 'jahr-chris', token: 'tk_geheim123' })).type, 'success', 'ntfy');
		eq((await add(admin, { type: 'gotify', server: `${SINK}/gotify`, token: 'AbCdEf123' })).type, 'success', 'gotify');
		eq((await add(admin, { type: 'webhook', url: `${SINK}/hook/abc`, secret: 'hook-secret' })).type, 'success', 'webhook');
		eq((await add(admin, { type: 'email', to: 'Chris@Example.com' })).type, 'success', 'email');
		eq(srv.q('select * from notification_channels').length, 4);
	});

	await t.test('Tokens und Secrets erscheinen nicht im HTML', async () => {
		const html = await (await admin.get('/settings')).text();
		for (const s of ['tk_geheim123', 'AbCdEf123', 'hook-secret']) assert(!html.includes(s), `${s} im HTML`);
		assert(html.includes('jahr-chris'), 'Topic fehlt in Übersicht');
	});

	const ids = Object.fromEntries(srv.q("select type, id from notification_channels where user_id=(select id from users where email='chris@example.com')").map((r) => [r.type, r.id]));

	await t.test('Test-Button: ntfy mit Titel (UTF-8), Token und Klick-Link', async () => {
		const r = await admin.action('/settings?/testChannel', { id: ids.ntfy });
		eq(r.type, 'success', JSON.stringify(r));
		const h = hits('/ntfy/jahr-chris').at(-1);
		assert(h, 'kein Request');
		eq(h.headers.authorization, 'Bearer tk_geheim123');
		assert(h.headers.title?.includes('Unser Jahr'), 'Titel fehlt');
		assert(h.headers.click?.startsWith(base), 'Click-Link fehlt');
		assert(h.body.toString().includes('Erinnerungen'), 'Text fehlt');
	});

	await t.test('Test-Button: Gotify mit Key-Header und JSON', async () => {
		eq((await admin.action('/settings?/testChannel', { id: ids.gotify })).type, 'success');
		const h = hits('/gotify/message').at(-1);
		eq(h.headers['x-gotify-key'], 'AbCdEf123');
		const j = JSON.parse(h.body);
		assert(j.title && j.message && j.extras?.['client::notification']?.click?.url, JSON.stringify(j));
	});

	await t.test('Test-Button: Webhook mit gültiger HMAC-Signatur', async () => {
		eq((await admin.action('/settings?/testChannel', { id: ids.webhook })).type, 'success');
		const h = hits('/hook/abc').at(-1);
		const expected = 'sha256=' + crypto.createHmac('sha256', 'hook-secret').update(h.body).digest('hex');
		eq(h.headers['x-unserjahr-signature'], expected);
		eq(JSON.parse(h.body).event, 'test');
	});

	await t.test('Test-Button: E-Mail kommt an', async () => {
		eq((await admin.action('/settings?/testChannel', { id: ids.email })).type, 'success');
		await new Promise((r) => setTimeout(r, 300));
		const m = mails.at(-1);
		assert(m && m.to.includes('chris@example.com'), JSON.stringify(m?.to));
		assert(/^Subject: Unser Jahr: Test/m.test(m.raw), `Betreff fehlt:\n${m.raw.slice(0, 400)}`);
	});

	await t.test('Fehlerhafte Gegenstelle → verständliche Meldung, kein Absturz', async () => {
		sinkStatus.set('/hook/abc', 500);
		const r = await admin.action('/settings?/testChannel', { id: ids.webhook });
		eq(r.type, 'failure');
		sinkStatus.delete('/hook/abc');
		const unreachable = await add(admin, { type: 'webhook', url: 'http://127.0.0.1:1/' });
		eq(unreachable.type, 'success');
		const id = srv.one("select id from notification_channels where config like '%127.0.0.1:1/%'").id;
		const r2 = await admin.action('/settings?/testChannel', { id });
		eq(r2.type, 'failure');
		await admin.action('/settings?/deleteChannel', { id });
	});

	await t.test('fremde Kanäle: Test, Pausieren, Löschen nicht möglich', async () => {
		for (const a of ['testChannel', 'toggleChannel', 'deleteChannel']) eq((await partner.action(`/settings?/${a}`, { id: ids.ntfy })).status, 404, a);
		eq(srv.one('select enabled from notification_channels where id=?', ids.ntfy).enabled, 1);
	});

	console.log('\nWeb Push');
	const subscribe = (c, body, headers = {}) =>
		c.req('/api/push', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });
	await t.test('Push-API: CSRF, Content-Type, Login und Eingaben werden geprüft', async () => {
		const sub = { endpoint: `${PUSH}/push/sam`, keys: pushKeys() };
		eq((await subscribe(partner, sub, { origin: 'http://evil.example' })).status, 403, 'fremde Origin');
		eq((await partner.req('/api/push', { method: 'POST', body: JSON.stringify(sub), headers: { 'content-type': 'text/plain' } })).status, 415, 'text/plain');
		eq((await subscribe(new Client(base), sub)).status, 401, 'ohne Login');
		for (const bad of [{}, { endpoint: 'javascript:alert(1)', keys: pushKeys() }, { endpoint: `${PUSH}/x`, keys: { p256dh: '<script>', auth: 'x' } }, { endpoint: `${SINK}/http-ist-verboten`, keys: pushKeys() }, { endpoint: 'x'.repeat(3000), keys: pushKeys() }])
			eq((await subscribe(partner, bad)).status, 400, JSON.stringify(bad).slice(0, 60));
	});

	await t.test('Push-Abo speichern (doppelt = einmal) und Test-Push geht verschlüsselt raus', async () => {
		const sub = { endpoint: `${PUSH}/push/sam`, keys: pushKeys(), device: 'Chrome auf Android' };
		eq((await subscribe(partner, sub)).status, 200);
		eq((await subscribe(partner, sub)).status, 200);
		const rows = srv.q("select id from notification_channels where type='webpush'");
		eq(rows.length, 1, 'Anzahl Abos');
		const r = await partner.action('/settings?/testChannel', { id: rows[0].id });
		eq(r.type, 'success', JSON.stringify(r));
		const h = hits('/push/sam').at(-1);
		assert(h.headers.authorization?.startsWith('vapid t='), `Authorization: ${h.headers.authorization}`);
		eq(h.headers['content-encoding'], 'aes128gcm');
		assert(!h.body.toString().includes('Unser Jahr'), 'Payload unverschlüsselt');
	});

	await t.test('abgemeldetes Gerät (HTTP 410) wird automatisch entfernt', async () => {
		const sub = { endpoint: `${PUSH}/push/gone`, keys: pushKeys() };
		await subscribe(kim, sub);
		sinkStatus.set('/push/gone', 410);
		const id = srv.one("select id from notification_channels where config like '%/push/gone%'").id;
		eq((await kim.action('/settings?/testChannel', { id })).type, 'failure');
		eq(srv.q('select * from notification_channels where id=?', id).length, 0);
	});

	await t.test('höchstens 10 Kanäle pro Person', async () => {
		for (let i = 0; i < 12; i++) await add(kim, { type: 'webhook', url: `${SINK}/kim/${i}` });
		eq(srv.q("select * from notification_channels where user_id=(select id from users where email='kim@example.com')").length, 10);
		for (const r of srv.q("select id from notification_channels where user_id=(select id from users where email='kim@example.com')"))
			await kim.action('/settings?/deleteChannel', { id: r.id });
	});

	console.log('\nErinnerungen');
	// Sam hat diesen Monat schon hochgeladen → keine Erinnerung; Chris nicht → Erinnerung über alle Kanäle;
	// Kim hat keine Kanäle → nichts, und auch kein Log-Eintrag (sie bekäme sonst nie eine, wenn sie später einen Kanal anlegt)
	eq((await partner.action(`/g/${gid}/${Y}/${M}?/upload`, upload())).type, 'success');
	await admin.action('/settings?/toggleChannel', { id: ids.gotify }); // pausiert → darf nichts bekommen
	const before = { ntfy: hits('/ntfy/').length, gotify: hits('/gotify/').length, hook: hits('/hook/').length, mail: mails.length, push: hits('/push/sam').length };

	// Erinnerungslauf auslösen: Server neu starten wäre umständlich – der Scheduler läuft 0,5 s nach Start,
	// also starten wir eine zweite Instanz auf denselben Daten.
	const second = await startServer({
		DATA_DIR: srv.tmp,
		UJ_TEST_NOW: fakeNow.toISOString(),
		SMTP_HOST: '127.0.0.1',
		SMTP_PORT: String(smtpPort),
		NODE_TLS_REJECT_UNAUTHORIZED: '0',
		ORIGIN: base
	});
	await new Promise((r) => setTimeout(r, 2500));

	await t.test('fehlendes Bild → Erinnerung über alle aktiven Kanäle', async () => {
		eq(hits('/ntfy/').length, before.ntfy + 1, 'ntfy');
		eq(hits('/hook/').length, before.hook + 1, 'webhook');
		eq(mails.length, before.mail + 1, 'mail');
		const h = hits('/ntfy/').at(-1);
		assert(h.headers.click === `${base}/g/${gid}/${Y}/${M}`, `Click: ${h.headers.click}`);
		assert(/Noch 5 Tage/.test(h.body.toString()), h.body.toString());
		assert(JSON.parse(hits('/hook/').at(-1).body).event === 'reminder', 'Webhook-Event');
	});
	await t.test('pausierter Kanal bekommt nichts', async () => eq(hits('/gotify/').length, before.gotify));
	await t.test('wer schon hochgeladen hat, wird nicht erinnert', async () => eq(hits('/push/sam').length, before.push));
	await t.test('Log nur für tatsächlich Erinnerte (nicht für Kim ohne Kanäle)', async () => {
		const log = srv.q('select u.email from reminder_log r join users u on u.id=r.user_id');
		eq(JSON.stringify(log.map((l) => l.email)), JSON.stringify(['chris@example.com']));
	});

	second.stop(); // eigener (leerer) Temp-Ordner wird gelöscht, die gemeinsamen Daten bleiben
	await t.test('zweiter Lauf im selben Monat verschickt nichts doppelt', async () => {
		const third = await startServer({ DATA_DIR: srv.tmp, UJ_TEST_NOW: fakeNow.toISOString(), SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtpPort), ORIGIN: base });
		const n = hits('/ntfy/').length;
		await new Promise((r) => setTimeout(r, 2000));
		eq(hits('/ntfy/').length, n);
		third.stop();
	});

	await t.test('zu früh im Monat → keine Erinnerung', async () => {
		srv.exec('delete from reminder_log');
		const early = new Date(Y, M - 1, 3, 20, 0, 0);
		const n = hits('/ntfy/').length;
		const s = await startServer({ DATA_DIR: srv.tmp, UJ_TEST_NOW: early.toISOString(), ORIGIN: base });
		await new Promise((r) => setTimeout(r, 2000));
		eq(hits('/ntfy/').length, n);
		s.stop();
	});
	console.log('\nE-Mail-Adresse ändern');
	await t.test('alte Adresse bekommt einen Hinweis, die neue nicht', async () => {
		const n = mails.length;
		const r = await kim.action('/settings?/email', { email: 'kim.neu@example.com', password: 'geheimgeheim3' });
		eq(r.type, 'success', r.data);
		for (let i = 0; i < 40 && mails.length === n; i++) await new Promise((res) => setTimeout(res, 100));
		const fresh = mails.slice(n);
		eq(fresh.length, 1, JSON.stringify(fresh.map((m) => m.to)));
		eq(fresh[0].to[0], 'kim@example.com');
		assert(/kim\.neu@example\.com/.test(fresh[0].raw), 'neue Adresse fehlt im Hinweis');
	});
} finally {
	const failed = t.summary();
	if (failed) console.log('\n--- Server-Log ---\n' + srv.log.slice(-3000));
	srv.stop();
	sinkServer.close();
	pushServer.close();
	fs.rmSync(certDir, { recursive: true, force: true });
	smtp.close();
	process.exit(failed ? 1 : 0);
}
