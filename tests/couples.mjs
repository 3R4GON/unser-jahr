// Tests für die Pärchen-Funktionen (Monatsfrage, „… hat hochgeladen“, „Vor einem Jahr“, Jahresrückblick-Nachricht)
// und die Home-Assistant-API.
//
//   npm run build && node tests/couples.mjs
import http from 'node:http';
import sharp from 'sharp';
import { startServer, Client, makeRunner, assert, eq, freePort, period } from './harness.mjs';

const t = makeRunner();
const { Y, M, prev } = period;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Webhook-Senke: Pfad = Empfänger
const sink = [];
const sinkPort = await freePort();
const SINK = `http://127.0.0.1:${sinkPort}`;
const sinkServer = http
	.createServer((req, res) => {
		let body = '';
		req.on('data', (d) => (body += d));
		req.on('end', () => {
			try {
				sink.push({ to: req.url.slice(1), ...JSON.parse(body) });
			} catch {
				/* ignorieren */
			}
			res.end('ok');
		});
	})
	.listen(sinkPort, '127.0.0.1');
const inbox = (who, event) => sink.filter((m) => m.to === who && (!event || m.event === event));

const srv = await startServer({ UPLOAD_NOTIFY_DELAY_SECONDS: '1', UJ_DISABLE_SCHEDULER: '1' });
const { base } = srv;
const jpg = await sharp({ create: { width: 400, height: 500, channels: 3, background: '#b04a6e' } }).jpeg().toBuffer();
const upload = (title = '', note = '') => {
	const fd = new FormData();
	fd.append('main', new Blob([jpg], { type: 'image/jpeg' }), 'a.jpg');
	fd.append('title', title);
	fd.append('note', note);
	return fd;
};
/** Zusatz-Instanz mit fester „Jetzt“-Zeit startet den Zeitplan einmal auf denselben Daten */
async function runScheduler(at, env = {}) {
	const s = await startServer({ DATA_DIR: srv.tmp, ORIGIN: base, UJ_TEST_NOW: at.toISOString(), REMINDER_DAYS_BEFORE: '0', REMINDER_HOUR: '18', ...env });
	await wait(2200);
	s.stop();
}
const ha = (token, query = '') => fetch(`${base}/api/ha/status${query}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });

const chris = new Client(base);
try {
	await chris.post('/setup', { name: 'Chris', email: 'chris@example.com', password: 'geheimgeheim1', group: 'Wir zwei' });
	const gid = srv.one('select id from groups').id;
	await chris.action(`/g/${gid}/settings?/invite`, { uses: '1' });
	const sam = new Client(base);
	await sam.post(`/invite/${srv.one('select token from invites').token}?/register`, { name: 'Sam', email: 'sam@example.com', password: 'geheimgeheim2' });
	await chris.action('/settings?/addChannel', { type: 'webhook', url: `${SINK}/chris` });
	await sam.action('/settings?/addChannel', { type: 'webhook', url: `${SINK}/sam` });

	console.log('\nFrage des Monats');
	let prompt;
	await t.test('beide sehen beim Hochladen dieselbe Frage', async () => {
		const a = await (await chris.get(`/g/${gid}/${Y}/${M}`)).text();
		const b = await (await sam.get(`/g/${gid}/${Y}/${M}`)).text();
		const re = /Frage des Monats<\/span>([^<]+)</;
		prompt = re.exec(a)?.[1];
		assert(prompt && prompt.endsWith('?'), 'keine Frage');
		eq(re.exec(b)?.[1], prompt);
	});
	await t.test('Frage wird mit dem Eintrag gespeichert und bleibt nach dem Abschalten erhalten', async () => {
		await sam.action(`/g/${gid}/${Y}/${M}?/upload`, upload('GEHEIMTITEL-SAM', 'geheime Notiz'));
		eq(srv.one('select prompt from entries where title=?', 'GEHEIMTITEL-SAM').prompt, prompt);
		eq((await sam.action(`/g/${gid}/settings?/setPrompts`, {})).status, 403, 'nur Admins');
		eq((await chris.action(`/g/${gid}/settings?/setPrompts`, {})).type, 'success');
		eq(srv.one('select prompts from groups').prompts, 0);
		assert(!(await (await chris.get(`/g/${gid}/${Y}/${M}`)).text()).includes('Frage des Monats'), 'Frage trotz Abschalten');
		assert((await (await sam.get(`/g/${gid}/${Y}/${M}`)).text()).includes(prompt), 'gespeicherte Frage fehlt');
		await chris.action(`/g/${gid}/settings?/setPrompts`, { prompts: 'on' });
	});

	console.log('\n„… hat hochgeladen“');
	await t.test('Partner bekommt Nachricht ohne Titel, Uploader selbst nicht', async () => {
		await wait(1800);
		const m = inbox('chris', 'upload');
		eq(m.length, 1, 'Anzahl');
		assert(m[0].title.startsWith('Sam hat das Bild für'), m[0].title);
		assert(/Lade deins hoch/.test(m[0].message), m[0].message);
		assert(!JSON.stringify(m[0]).includes('GEHEIM'), 'Inhalt geleakt');
		assert(m[0].url?.endsWith(`/g/${gid}/${Y}/${M}`), m[0].url);
		eq(inbox('sam', 'upload').length, 0, 'an sich selbst');
	});
	await t.test('nach dem eigenen Upload: „Ihr habt beide hochgeladen“', async () => {
		await chris.action(`/g/${gid}/${Y}/${M}?/upload`, upload('Chris Titel'));
		await wait(1800);
		const m = inbox('sam', 'upload');
		eq(m.length, 1);
		assert(/beide hochgeladen/.test(m[0].message), m[0].message);
	});
	await t.test('mehrere nachgetragene Monate → eine gebündelte Nachricht', async () => {
		const months = [3, 2, 1].map((k) => {
			const d = new Date(Y, M - 1 - k, 1);
			return [d.getFullYear(), d.getMonth() + 1];
		});
		const n = inbox('chris', 'upload').length;
		for (const [y, m] of months) await sam.action(`/g/${gid}/${y}/${m}?/upload`, upload());
		await wait(1800);
		const got = inbox('chris', 'upload').slice(n);
		eq(got.length, 1, 'Anzahl');
		assert(got[0].title === 'Sam hat 3 Monate nachgetragen', got[0].title);
		assert(/fehlt noch dein Bild/.test(got[0].message), got[0].message);
	});
	await t.test('sofort wieder entfernter Eintrag löst nichts aus', async () => {
		const d = new Date(Y, M - 6, 1);
		const n = inbox('chris', 'upload').length;
		await sam.action(`/g/${gid}/${d.getFullYear()}/${d.getMonth() + 1}?/upload`, upload());
		const e = srv.one('select id from entries where year=? and month=? and user_id=(select id from users where name=?)', d.getFullYear(), d.getMonth() + 1, 'Sam');
		await chris.action(`/g/${gid}/${d.getFullYear()}/${d.getMonth() + 1}?/remove`, { entryId: e.id });
		await wait(1800);
		eq(inbox('chris', 'upload').length, n);
	});
	await t.test('abbestellt → keine Nachricht', async () => {
		eq((await chris.action('/settings?/notifyPrefs', { reminder: 'on', review: 'on', yearAgo: 'on' })).type, 'success');
		const u = srv.one("select * from users where name='Chris'");
		eq([u.notify_reminder, u.notify_uploads, u.notify_year_ago, u.notify_review].join(), '1,0,1,1');
		const d = new Date(Y, M - 8, 1);
		const n = inbox('chris', 'upload').length;
		await sam.action(`/g/${gid}/${d.getFullYear()}/${d.getMonth() + 1}?/upload`, upload());
		await wait(1800);
		eq(inbox('chris', 'upload').length, n);
	});

	console.log('\nVor einem Jahr');
	await t.test('Anfang des Monats: Nachricht mit eigenem Titel, nur wer es eingeschaltet hat', async () => {
		await chris.action(`/g/${gid}/${Y - 1}/${M}?/upload`, upload('Unser Sommerfest'));
		await sam.action(`/g/${gid}/${Y - 1}/${M}?/upload`, upload('SAMS-ALTER-TITEL'));
		await wait(1500);
		const n = { c: inbox('chris', 'year_ago').length, s: inbox('sam', 'year_ago').length };
		await runScheduler(new Date(Y, M - 1, 2, 9, 0));
		const m = inbox('chris', 'year_ago').slice(n.c);
		eq(m.length, 1, 'Chris');
		assert(m[0].title.startsWith('Vor einem Jahr: ') && m[0].title.endsWith(String(Y - 1)), m[0].title);
		assert(m[0].message.includes('Unser Sommerfest') && !m[0].message.includes('SAMS'), m[0].message);
		eq(inbox('sam', 'year_ago').length, n.s, 'Sam hat es nicht eingeschaltet');
	});
	await t.test('kein zweites Mal im selben Monat, nicht nach dem 7.', async () => {
		const n = inbox('chris', 'year_ago').length;
		await runScheduler(new Date(Y, M - 1, 3, 9, 0));
		eq(inbox('chris', 'year_ago').length, n, 'doppelt');
		srv.exec("delete from notification_log where kind='year_ago'");
		await runScheduler(new Date(Y, M - 1, 10, 9, 0));
		eq(inbox('chris', 'year_ago').length, n, 'nach dem 7.');
	});

	console.log('\nJahresrückblick fertig');
	await t.test('im Januar erst, wenn alle ihr Dezember-Bild haben …', async () => {
		// Im Dezember hat der „Vor einem Jahr“-Test schon Sams Dezember angelegt → für diesen Test entfernen
		const samDec = srv.one("select e.id from entries e join users u on u.id=e.user_id where u.name='Sam' and e.year=? and e.month=12", Y - 1);
		if (samDec) eq((await chris.action(`/g/${gid}/${Y - 1}/12?/remove`, { entryId: samDec.id })).type, 'success');
		// Sam braucht mindestens ein Bild im Vorjahr (außer Dezember)
		if (!srv.one("select e.id from entries e join users u on u.id=e.user_id where u.name='Sam' and e.year=? and e.month=6", Y - 1))
			eq((await sam.action(`/g/${gid}/${Y - 1}/6?/upload`, upload())).type, 'success');
		await chris.action(`/g/${gid}/${Y - 1}/12?/upload`, upload());
		await runScheduler(new Date(Y, 0, 2, 19, 0));
		eq(inbox('chris', 'review').length + inbox('sam', 'review').length, 0);
	});
	await t.test('… spätestens am 15. – an alle mit Bildern im Jahr', async () => {
		await runScheduler(new Date(Y, 0, 16, 19, 0));
		const c = inbox('chris', 'review');
		eq(c.length, 1, 'Chris');
		eq(inbox('sam', 'review').length, 1, 'Sam');
		eq(c[0].title, `Euer Jahr ${Y - 1} ist fertig`);
		assert(c[0].url.endsWith(`/g/${gid}/${Y - 1}/rueckblick`), c[0].url);
		await runScheduler(new Date(Y, 0, 17, 19, 0));
		eq(inbox('chris', 'review').length, 1, 'doppelt');
	});
	await t.test('Dezember komplett → schon am 1. Januar abends; abbestellt → nichts', async () => {
		srv.exec("delete from notification_log where kind='review'");
		await sam.action(`/g/${gid}/${Y - 1}/12?/upload`, upload());
		await sam.action('/settings?/notifyPrefs', { reminder: 'on', uploads: 'on' });
		await wait(1500);
		await runScheduler(new Date(Y, 0, 1, 17, 0));
		eq(inbox('chris', 'review').length, 1, 'vor REMINDER_HOUR');
		await runScheduler(new Date(Y, 0, 1, 19, 0));
		eq(inbox('chris', 'review').length, 2, 'Chris');
		eq(inbox('sam', 'review').length, 1, 'Sam hat abbestellt');
	});
	await t.test('Erinnerung lässt sich abbestellen', async () => {
		const lastDay = new Date(Y, M, 0).getDate();
		// in „Wir zwei“ hat Chris schon hochgeladen → neue Gruppe mit offenem Monat
		await chris.post('/groups?/create', { name: 'Familie' });
		await chris.action('/settings?/notifyPrefs', { review: 'on' }); // Erinnerung aus
		const n = inbox('chris', 'reminder').length;
		await runScheduler(new Date(Y, M - 1, lastDay, 19, 0));
		eq(inbox('chris', 'reminder').length, n, 'trotz Abbestellen');
		await chris.action('/settings?/notifyPrefs', { reminder: 'on' });
		await runScheduler(new Date(Y, M - 1, lastDay, 19, 0));
		const r = inbox('chris', 'reminder').slice(n);
		eq(r.length, 1, 'Erinnerung');
		assert(r[0].message.includes('Frage des Monats:'), 'Frage fehlt in der Erinnerung');
	});

	console.log('\nHome Assistant');
	let token;
	await t.test('ohne oder mit falschem Token → 401, Sitzungscookie reicht nicht', async () => {
		const a = await ha();
		eq(a.status, 401);
		assert(a.headers.get('www-authenticate') === 'Bearer');
		eq((await ha('uj_falschfalschfalschfalschfalsch')).status, 401);
		eq((await chris.get('/api/ha/status')).status, 401, 'Cookie');
	});
	await t.test('Token wird einmal angezeigt und nur gehasht gespeichert', async () => {
		const r = await chris.action('/settings?/createToken', { name: 'HA Wohnzimmer' });
		eq(r.type, 'success');
		token = /uj_[A-Za-z0-9_-]{40,}/.exec(r.data)?.[0];
		assert(token, r.data);
		eq(srv.q('select * from api_tokens where id=?', token).length, 0, 'Klartext in DB');
		const html = await (await chris.get('/settings')).text();
		assert(html.includes('HA Wohnzimmer') && !html.includes(token), 'Token erneut angezeigt');
	});
	await t.test('Status: richtige Werte, keine Inhalte', async () => {
		const r = await ha(token);
		eq(r.status, 200);
		eq(r.headers.get('cache-control'), 'private, no-store');
		const j = await r.json();
		eq(j.user, 'Chris');
		eq(j.group, 'Wir zwei');
		eq(j.month, M);
		eq(j.missing, false);
		eq(j.others_uploaded, true);
		eq(j.complete, true);
		eq(j.missing_groups.join(), 'Familie');
		eq(j.groups.length, 2);
		const fam = j.groups.find((g) => g.name === 'Familie');
		eq(fam.uploaded, false);
		eq(fam.others_uploaded, false, 'allein in der Gruppe');
		assert(typeof j.days_left === 'number' && j.days_left >= 0);
		assert(j.prompt?.endsWith('?'), 'Frage');
		const raw = JSON.stringify(j);
		assert(!/GEHEIM|SAMS|Sommerfest|Notiz/.test(raw), 'Inhalt geleakt');
		assert(srv.one('select last_used_at from api_tokens').last_used_at, 'zuletzt benutzt');
	});
	await t.test('?group= wählt die Gruppe, fremde/unbekannte → 404', async () => {
		const j = await (await ha(token, '?group=familie')).json();
		eq(j.group, 'Familie');
		eq(j.missing, true);
		eq((await ha(token, '?group=Gibtsnicht')).status, 404);
		const r = await sam.action('/settings?/createToken', { name: 'Sam' });
		const samToken = /uj_[A-Za-z0-9_-]{40,}/.exec(r.data)[0];
		const s = await (await ha(samToken)).json();
		eq(s.groups.map((g) => g.name).join(), 'Wir zwei', 'Sam sieht nur eigene Gruppen');
		eq((await ha(samToken, '?group=Familie')).status, 404);
	});
	await t.test('Widerrufen: nur eigene Tokens, danach 401', async () => {
		const id = /name="id" value="([0-9a-f]{16})"/.exec(await (await chris.get('/settings')).text())?.[1];
		assert(id, 'Kennung fehlt');
		eq((await sam.action('/settings?/deleteToken', { id })).type, 'failure', 'fremdes Token');
		eq((await ha(token)).status, 200);
		eq((await chris.action('/settings?/deleteToken', { id })).type, 'success');
		eq((await ha(token)).status, 401);
	});
	await t.test('höchstens 5 Tokens', async () => {
		for (let i = 0; i < 5; i++) eq((await chris.action('/settings?/createToken', { name: `T${i}` })).type, 'success');
		eq((await chris.action('/settings?/createToken', { name: 'zu viel' })).type, 'failure');
	});
	await t.test('Rate-Limit bei ungültigen Tokens', async () => {
		let last;
		for (let i = 0; i < 25; i++) last = await ha('uj_ratelimitratelimitratelimit');
		eq(last.status, 429);
	});
} finally {
	const failed = t.summary();
	if (failed) console.log('\n--- Server-Log ---\n' + srv.log.slice(-3000));
	srv.stop();
	sinkServer.close();
	process.exit(failed ? 1 : 0);
}
