// Tests für Gruppenverwaltung, Papierkorb, Passwort vergessen, Account löschen und „Vor einem Jahr“.
//
//   npm run build && node tests/manage.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { SMTPServer } from 'smtp-server';
import sharp from 'sharp';
import { startServer, Client, makeRunner, assert, eq, freePort, period, root } from './harness.mjs';

const t = makeRunner();
const { Y, M, prev } = period;

// SMTP-Mock für „Passwort vergessen“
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

const srv = await startServer({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtpPort), SMTP_FROM: 'Unser Jahr <jahr@example.com>' });
const { base } = srv;
const jpg = await sharp({ create: { width: 600, height: 800, channels: 3, background: '#3d4f7a' } }).jpeg().toBuffer();
const upload = (title = '', extras = 0) => {
	const fd = new FormData();
	fd.append('main', new Blob([jpg], { type: 'image/jpeg' }), 'a.jpg');
	for (let i = 0; i < extras; i++) fd.append('extras', new Blob([jpg], { type: 'image/jpeg' }), 'x.jpg');
	fd.append('title', title);
	return fd;
};
const files = (dir) => {
	const p = path.join(srv.tmp, 'photos', dir);
	return fs.existsSync(p) ? fs.readdirSync(p, { recursive: true }).filter((f) => fs.statSync(path.join(p, f)).isFile()) : [];
};
const uid = (email) => srv.one('select id from users where email=?', email)?.id;
const entryOf = (email, y, m) => srv.one('select e.id from entries e join users u on u.id=e.user_id where u.email=? and e.year=? and e.month=?', email, y, m)?.id;
const login = async (email, password) => {
	const c = new Client(base);
	await c.post('/login', { email, password });
	return c;
};
async function register(gid, inviter, name, email, password = 'geheimgeheim9') {
	await inviter.action(`/g/${gid}/settings?/invite`, { uses: '1' });
	const tok = srv.one('select token from invites where group_id=? and uses=0 order by created_at desc', gid).token;
	const c = new Client(base);
	await c.post(`/invite/${tok}?/register`, { name, email, password });
	return c;
}

const admin = new Client(base);
try {
	await admin.post('/setup', { name: 'Chris', email: 'chris@example.com', password: 'geheimgeheim1', group: 'Wir zwei' });
	const gid = srv.one('select id from groups').id;
	const sam = await register(gid, admin, 'Sam', 'sam@example.com', 'geheimgeheim2');
	const kim = await register(gid, admin, 'Kim', 'kim@example.com', 'geheimgeheim3');
	const settings = `/g/${gid}/settings`;

	console.log('\nGruppen verwalten');
	await t.test('Mitglied darf weder Rollen ändern noch entfernen', async () => {
		eq((await sam.action(`${settings}?/setRole`, { userId: uid('kim@example.com'), role: 'admin' })).status, 403);
		eq((await sam.action(`${settings}?/removeMember`, { userId: uid('kim@example.com') })).status, 403);
		eq((await sam.action(`${settings}?/deleteGroup`, { confirmName: 'Wir zwei' })).status, 403);
		eq((await sam.action(`${settings}?/restore`, { trashId: 'x' })).status, 403);
	});
	await t.test('der letzte Admin kann sich nicht herabstufen, nicht entfernt werden und nicht gehen', async () => {
		eq((await admin.action(`${settings}?/setRole`, { userId: uid('chris@example.com'), role: 'member' })).type, 'failure');
		eq((await admin.action(`${settings}?/leave`, {})).type, 'failure');
		eq(srv.one('select role from memberships where user_id=?', uid('chris@example.com')).role, 'admin');
	});
	await t.test('Admin-Rolle übertragen: Sam wird Admin, danach darf Chris Admin abgeben', async () => {
		eq((await admin.action(`${settings}?/setRole`, { userId: uid('sam@example.com'), role: 'admin' })).type, 'success');
		eq((await admin.action(`${settings}?/setRole`, { userId: uid('chris@example.com'), role: 'member' })).type, 'success');
		eq((await sam.action(`${settings}?/setRole`, { userId: uid('chris@example.com'), role: 'admin' })).type, 'success');
		eq(srv.q("select * from memberships where group_id=? and role='admin'", gid).length, 2);
	});
	await t.test('ungültige Rolle oder fremde Gruppe → abgelehnt', async () => {
		eq((await admin.action(`${settings}?/setRole`, { userId: uid('kim@example.com'), role: 'owner' })).type, 'failure');
		const other = new Client(base);
		await other.post('/setup', {}); // ohne Wirkung
		const kimGroup = await (async () => {
			await kim.post('/groups?/create', { name: 'Kims Gruppe' });
			return srv.one("select g.id from groups g where g.name='Kims Gruppe'").id;
		})();
		// Chris ist dort nicht Mitglied → 404
		eq((await admin.action(`/g/${kimGroup}/settings?/removeMember`, { userId: uid('kim@example.com') })).status, 404);
		eq((await admin.action(`/g/${kimGroup}/settings?/deleteGroup`, { confirmName: 'Kims Gruppe' })).status, 404);
	});
	await t.test('entferntes Mitglied verliert sofort den Zugriff, seine Bilder bleiben als „ehemalig“', async () => {
		eq((await kim.action(`/g/${gid}/${prev.y}/${prev.m}?/upload`, upload('Kims Bild'))).type, 'success');
		eq((await admin.action(`/g/${gid}/${prev.y}/${prev.m}?/upload`, upload('Chris Bild'))).type, 'success');
		const kimPhoto = srv.one("select p.id from photos p join entries e on e.id=p.entry_id where e.title='Kims Bild'").id;
		eq((await admin.action(`${settings}?/removeMember`, { userId: uid('kim@example.com') })).type, 'success');
		eq((await kim.get(`/g/${gid}/${Y}`)).status, 404, 'Jahresansicht');
		eq((await kim.get(`/api/photos/${kimPhoto}/thumb`)).status, 404, 'eigenes Foto in der Gruppe');
		const html = await (await admin.get(`/g/${gid}/${prev.y}/${prev.m}`)).text();
		assert(html.includes('Kim (ehemalig)') && html.includes('Kims Bild'), 'ehemaliges Mitglied fehlt');
		eq((await admin.get(`/api/photos/${kimPhoto}/thumb`)).status, 200);
		eq(srv.q("select * from admin_log where action='remove_member'").length, 1, 'Log');
	});
	await t.test('Mitglied entfernen mit „Bilder in den Papierkorb“', async () => {
		const lea = await register(gid, admin, 'Lea', 'lea@example.com');
		eq((await lea.action(`/g/${gid}/${prev.y}/${prev.m}?/upload`, upload('Leas Bild', 1))).type, 'success');
		eq((await admin.action(`${settings}?/removeMember`, { userId: uid('lea@example.com'), removeEntries: 'on' })).type, 'success');
		eq(entryOf('lea@example.com', prev.y, prev.m), undefined, 'Eintrag noch da');
		eq(srv.q('select * from trash_entries where user_id=?', uid('lea@example.com')).length, 1, 'Papierkorb');
	});
	await t.test('Wiederherstellen eines entfernten Mitglieds-Eintrags scheitert verständlich', async () => {
		const tr = srv.one('select id from trash_entries where user_id=?', uid('lea@example.com')).id;
		const r = await admin.action(`${settings}?/restore`, { trashId: tr });
		eq(r.type, 'failure');
		assert(/nicht mehr in der Gruppe/.test(r.data ?? ''), r.data);
	});
	await t.test('Gruppe verlassen: Bilder bleiben – oder werden auf Wunsch sofort endgültig gelöscht', async () => {
		const max = await register(gid, admin, 'Max', 'max@example.com');
		const ben = await register(gid, admin, 'Ben', 'ben@example.com');
		await max.action(`/g/${gid}/${prev.y}/${prev.m}?/upload`, upload('Max Bild'));
		await ben.action(`/g/${gid}/${prev.y}/${prev.m}?/upload`, upload('Bens Bild', 2));
		const before = files('originals').length;
		eq((await max.post(`${settings}?/leave`, {})).status, 303);
		assert(entryOf('max@example.com', prev.y, prev.m), 'Max Bild wurde gelöscht');
		eq((await ben.post(`${settings}?/leave`, { deleteMine: 'on' })).status, 303);
		eq(entryOf('ben@example.com', prev.y, prev.m), undefined, 'Bens Eintrag');
		eq(files('originals').length, before - 3, 'Bens Originale');
		eq(srv.q('select * from trash_entries where user_id=?', uid('ben@example.com')).length, 0, 'nicht im Papierkorb');
		eq((await ben.get(`/g/${gid}/${Y}`)).status, 404);
	});

	console.log('\nPapierkorb');
	await t.test('Admin-Entfernen → Papierkorb; Inhalte erscheinen dort nicht', async () => {
		const e = entryOf('sam@example.com', prev.y, prev.m) ?? (await sam.action(`/g/${gid}/${prev.y}/${prev.m}?/upload`, upload('GEHEIMER-SAM-TITEL', 2)), entryOf('sam@example.com', prev.y, prev.m));
		await admin.action(`/g/${gid}/${prev.y}/${prev.m}?/react`, { entryId: e, type: 'heart' });
		await admin.action(`/g/${gid}/${prev.y}/${prev.m}?/comment`, { entryId: e, text: 'Kommentar bleibt erhalten' });
		eq((await sam.action(`/g/${gid}/${prev.y}/${prev.m}?/remove`, { entryId: entryOf('chris@example.com', prev.y, prev.m) })).type, 'success', 'Sam (Admin) entfernt Chris');
		const r = await admin.action(`/g/${gid}/${prev.y}/${prev.m}?/remove`, { entryId: e, reason: 'Test' });
		eq(r.type, 'success');
		const html = await (await admin.get(settings)).text();
		assert(html.includes('Papierkorb') && !html.includes('GEHEIMER-SAM-TITEL'), 'Titel im Papierkorb sichtbar');
		eq(files('trash').filter((f) => f.includes('originals')).length >= 4, true, 'Originale im Papierkorb');
	});
	await t.test('Wiederherstellen: Eintrag, Fotos, Reaktionen und Kommentare sind zurück', async () => {
		const tr = srv.one('select id, snapshot from trash_entries where user_id=? order by created_at desc', uid('sam@example.com'));
		const snap = JSON.parse(tr.snapshot);
		eq((await admin.action(`${settings}?/restore`, { trashId: tr.id })).type, 'success');
		const e = entryOf('sam@example.com', prev.y, prev.m);
		eq(e, snap.entry.id, 'gleiche ID');
		eq(srv.q('select * from photos where entry_id=?', e).length, 3, 'Fotos');
		eq(srv.q('select * from reactions where entry_id=?', e).length, 1, 'Reaktion');
		eq(srv.q('select * from comments where entry_id=?', e).length, 1, 'Kommentar');
		for (const p of srv.q('select id from photos where entry_id=?', e)) {
			eq((await sam.get(`/api/photos/${p.id}/original`)).status, 200, 'Original');
			eq((await sam.get(`/api/photos/${p.id}/thumb`)).status, 200, 'Variante');
		}
		eq(srv.q('select * from trash_entries where id=?', tr.id).length, 0, 'Papierkorb-Zeile');
		assert(!fs.existsSync(path.join(srv.tmp, 'photos', 'trash', tr.id)), 'Ordner noch da');
	});
	await t.test('Wiederherstellen scheitert, wenn der Monat neu befüllt wurde', async () => {
		const tr = srv.one('select id from trash_entries where user_id=?', uid('chris@example.com')).id;
		eq((await admin.action(`/g/${gid}/${prev.y}/${prev.m}?/upload`, upload('Neu von Chris'))).type, 'success');
		const r = await sam.action(`${settings}?/restore`, { trashId: tr });
		eq(r.type, 'failure');
		assert(/neuen Eintrag/.test(r.data ?? ''), r.data);
	});
	await t.test('endgültig löschen entfernt Zeile und Dateien; fremde Gruppe kann nicht', async () => {
		const tr = srv.one('select id, folder from trash_entries where user_id=?', uid('chris@example.com'));
		eq((await kim.action(`/g/${srv.one("select id from groups where name='Kims Gruppe'").id}/settings?/purge`, { trashId: tr.id })).type, 'failure', 'fremde Gruppe');
		eq((await sam.action(`${settings}?/purge`, { trashId: tr.id })).type, 'success');
		assert(!fs.existsSync(path.join(srv.tmp, 'photos', tr.folder)), 'Ordner noch da');
	});
	await t.test('abgelaufene Einträge werden automatisch gelöscht', async () => {
		await admin.action(`/g/${gid}/${prev.y}/${prev.m}?/remove`, { entryId: entryOf('sam@example.com', prev.y, prev.m) });
		const tr = srv.one('select id, folder from trash_entries where user_id=?', uid('sam@example.com'));
		srv.exec('update trash_entries set created_at=? where id=?', Date.now() - 31 * 864e5, tr.id);
		// Aufräumen läuft beim Start: zweite Instanz auf denselben Daten
		const s2 = await startServer({ DATA_DIR: srv.tmp, ORIGIN: base });
		await fetch(`${s2.base}/login`);
		await new Promise((r) => setTimeout(r, 800));
		s2.stop();
		eq(srv.q('select * from trash_entries where id=?', tr.id).length, 0, 'Zeile');
		assert(!fs.existsSync(path.join(srv.tmp, 'photos', tr.folder)), 'Ordner');
	});

	console.log('\nPasswort vergessen');
	const resetLinkFromMail = () => /https?:\/\/\S+\/passwort\/neu\/[A-Za-z0-9_=-]+/.exec(mails.at(-1)?.raw.replace(/=\r?\n/g, '') ?? '')?.[0];
	await t.test('gleiche Antwort für bekannte und unbekannte Adressen, Mail nur an bekannte', async () => {
		const n = mails.length;
		const a = await new Client(base).action('/passwort/vergessen', { email: 'niemand@example.com' });
		const b = await new Client(base).action('/passwort/vergessen', { email: 'SAM@example.com' });
		eq(a.type, 'success');
		eq(b.type, 'success');
		await new Promise((r) => setTimeout(r, 500));
		eq(mails.length, n + 1, 'Anzahl Mails');
		assert(mails.at(-1).to.includes('sam@example.com'), 'Empfänger');
		assert(resetLinkFromMail(), 'kein Link in der Mail');
	});
	await t.test('Token wird nur gehasht gespeichert', async () => {
		const token = resetLinkFromMail().split('/').at(-1);
		eq(srv.q('select * from password_resets where id=?', token).length, 0);
		eq(srv.q('select * from password_resets').length, 1);
	});
	await t.test('Link setzt Passwort, meldet überall ab, ist nur einmal nutzbar', async () => {
		const link = new URL(resetLinkFromMail());
		const oldSession = await login('sam@example.com', 'geheimgeheim2');
		const c = new Client(base);
		eq((await c.get(link.pathname)).status, 200);
		eq((await c.action(link.pathname, { password: 'kurz', repeat: 'kurz' })).type, 'failure', 'zu kurz');
		eq((await c.action(link.pathname, { password: 'neuesPasswort1', repeat: 'anderes1234' })).type, 'failure', 'ungleich');
		const ok = await c.post(link.pathname, { password: 'neuesPasswort1', repeat: 'neuesPasswort1' });
		eq(ok.status, 303);
		assert(c.cookies.has('uj_session'), 'nicht angemeldet');
		eq((await oldSession.get('/settings')).status, 303, 'alte Sitzung gilt noch');
		eq((await new Client(base).action(link.pathname, { password: 'nochmalNeu12', repeat: 'nochmalNeu12' })).type, 'failure', 'zweite Nutzung');
		const l = await new Client(base).post('/login', { email: 'sam@example.com', password: 'neuesPasswort1' });
		assert(!l.headers.get('location').startsWith('/login'), 'Login mit neuem Passwort');
		eq((await sam.get('/settings')).status, 303, 'Sams alte Sitzung');
		await sam.post('/login', { email: 'sam@example.com', password: 'neuesPasswort1' });
	});
	await t.test('abgelaufener oder erfundener Link wird abgewiesen', async () => {
		await new Client(base).action('/passwort/vergessen', { email: 'chris@example.com' });
		await new Promise((r) => setTimeout(r, 400));
		const link = new URL(resetLinkFromMail());
		srv.exec('update password_resets set expires_at=?', Date.now() - 1000);
		const html = await (await new Client(base).get(link.pathname)).text();
		assert(html.includes('Link ungültig'), 'abgelaufen');
		eq((await new Client(base).action(link.pathname, { password: 'neuesPasswort1', repeat: 'neuesPasswort1' })).type, 'failure');
		eq((await new Client(base).action('/passwort/neu/erfunden', { password: 'neuesPasswort1', repeat: 'neuesPasswort1' })).type, 'failure');
	});
	await t.test('Rate-Limit: max. 3 Mails pro Adresse und Stunde', async () => {
		srv.exec('delete from password_resets');
		let last;
		for (let i = 0; i < 4; i++) last = await new Client(base).action('/passwort/vergessen', { email: 'kim@example.com' });
		eq(last.status, 429);
	});
	await t.test('Passwort-Link durch Admin: nur Instanz-Admin, nur für Mitglieder', async () => {
		const r = await admin.action(`${settings}?/resetLink`, { userId: uid('sam@example.com') });
		eq(r.type, 'success');
		assert(/\/passwort\/neu\//.test(r.data), 'Link fehlt');
		eq((await sam.action(`${settings}?/resetLink`, { userId: uid('chris@example.com') })).status, 403, 'Gruppen-Admin ohne Instanzrechte');
		eq((await admin.action(`${settings}?/resetLink`, { userId: uid('kim@example.com') })).type, 'failure', 'kein Mitglied');
		eq((await admin.action(`${settings}?/resetLink`, { userId: uid('chris@example.com') })).type, 'failure', 'sich selbst');
	});
	await t.test('Notfall-Skript erzeugt funktionierenden Link', async () => {
		const out = execFileSync(process.execPath, [path.join(root, 'scripts/reset-password.mjs'), 'chris@example.com'], {
			env: { ...process.env, DATA_DIR: srv.tmp, ORIGIN: base }
		}).toString();
		const link = /https?:\/\/\S+/.exec(out)?.[0];
		assert(link, out);
		const c = new Client(base);
		eq((await c.post(new URL(link).pathname, { password: 'adminNeu12345', repeat: 'adminNeu12345' })).status, 303);
		const l = await new Client(base).post('/login', { email: 'chris@example.com', password: 'adminNeu12345' });
		assert(!l.headers.get('location').startsWith('/login'), 'Login');
		await admin.post('/login', { email: 'chris@example.com', password: 'adminNeu12345' });
	});

	console.log('\nAccount löschen');
	await t.test('falsches Passwort → nichts passiert', async () => {
		eq((await kim.action('/settings?/deleteAccount', { password: 'falsch' })).type, 'failure');
		assert(uid('kim@example.com'), 'gelöscht');
	});
	await t.test('Instanz-Admin kann sich nicht löschen, solange es andere gibt', async () => {
		eq((await admin.action('/settings?/deleteAccount', { password: 'adminNeu12345' })).type, 'failure');
		assert(uid('chris@example.com'));
	});
	await t.test('Löschen: alleinige Gruppe weg, Bilder/Dateien weg, Sitzung beendet', async () => {
		const kimGroup = srv.one("select id from groups where name='Kims Gruppe'").id;
		await kim.action(`/g/${kimGroup}/${prev.y}/${prev.m}?/upload`, upload('Kim allein', 1));
		const kimPhotos = srv.q('select p.id, p.original_path from photos p join entries e on e.id=p.entry_id where e.user_id=?', uid('kim@example.com'));
		assert(kimPhotos.length >= 2, 'Testdaten');
		const r = await kim.post('/settings?/deleteAccount', { password: 'geheimgeheim3' });
		eq(r.status, 303);
		eq(uid('kim@example.com'), undefined, 'Account');
		eq(srv.q('select * from groups where id=?', kimGroup).length, 0, 'Gruppe');
		for (const p of kimPhotos) assert(!fs.existsSync(path.join(srv.tmp, 'photos', p.original_path)), 'Datei noch da');
		eq((await kim.get('/settings')).status, 303, 'Sitzung');
		const html = await (await admin.get(`/g/${gid}/${prev.y}/${prev.m}`)).text();
		assert(!html.includes('Kims Bild'), 'Bild in alter Gruppe noch sichtbar');
	});
	await t.test('einziger Admin löscht sich → ältestes Mitglied wird Admin', async () => {
		const g2 = await (async () => {
			await sam.post('/groups?/create', { name: 'Sams Gruppe' });
			return srv.one("select id from groups where name='Sams Gruppe'").id;
		})();
		await sam.action(`/g/${g2}/settings?/invite`, { uses: '2' });
		const tok = srv.one('select token from invites where group_id=?', g2).token;
		const zoe = new Client(base);
		await zoe.post(`/invite/${tok}?/register`, { name: 'Zoe', email: 'zoe@example.com', password: 'geheimgeheim7' });
		const yan = new Client(base);
		await yan.post(`/invite/${tok}?/register`, { name: 'Yan', email: 'yan@example.com', password: 'geheimgeheim8' });
		// Sam ist auch Admin in „Wir zwei“ – dort gibt es mit Chris einen weiteren Admin
		eq((await sam.post('/settings?/deleteAccount', { password: 'neuesPasswort1' })).status, 303);
		eq(srv.one('select role from memberships where group_id=? and user_id=?', g2, uid('zoe@example.com')).role, 'admin', 'Zoe');
		eq(srv.one('select role from memberships where group_id=? and user_id=?', g2, uid('yan@example.com')).role, 'member', 'Yan');
	});

	console.log('\nVor einem Jahr');
	await t.test('erscheint nur, wenn der Vorjahresmonat für mich aufgedeckt ist', async () => {
		const zoe = await login('zoe@example.com', 'geheimgeheim7');
		const yan = await login('yan@example.com', 'geheimgeheim8');
		const g2 = srv.one("select id from groups where name='Sams Gruppe'").id;
		await yan.action(`/g/${g2}/${Y - 1}/${M}?/upload`, upload('Letztes Jahr Yan'));
		let html = await (await zoe.get(`/g/${g2}/${Y}`)).text();
		assert(!html.includes('Vor einem Jahr'), 'Karte trotz verdecktem Monat');
		assert(!html.includes('Letztes Jahr Yan'), 'Titel geleakt');
		await zoe.action(`/g/${g2}/${Y - 1}/${M}?/upload`, upload('Letztes Jahr Zoe'));
		html = await (await zoe.get(`/g/${g2}/${Y}`)).text();
		assert(html.includes('Vor einem Jahr') && html.includes(`/g/${g2}/${Y - 1}/${M}`), 'Karte fehlt');
		html = await (await zoe.get(`/g/${g2}/${Y}/${M}`)).text();
		assert(html.includes('Vor einem Jahr'), 'Karte in Monatsansicht fehlt');
	});

	console.log('\nGruppe löschen');
	await t.test('nur mit exakt eingegebenem Namen; danach alles weg', async () => {
		const zoe = await login('zoe@example.com', 'geheimgeheim7');
		const g2 = srv.one("select id from groups where name='Sams Gruppe'").id;
		eq((await zoe.action(`/g/${g2}/settings?/deleteGroup`, { confirmName: 'sams gruppe' })).type, 'failure');
		const originals = srv.q('select p.original_path from photos p join entries e on e.id=p.entry_id where e.group_id=?', g2);
		eq((await zoe.post(`/g/${g2}/settings?/deleteGroup`, { confirmName: 'Sams Gruppe' })).status, 303);
		eq(srv.q('select * from groups where id=?', g2).length, 0);
		eq(srv.q('select * from entries where group_id=?', g2).length, 0);
		for (const o of originals) assert(!fs.existsSync(path.join(srv.tmp, 'photos', o.original_path)), 'Datei noch da');
		assert(!fs.existsSync(path.join(srv.tmp, 'photos', 'originals', g2)), 'Gruppenordner noch da');
	});
} finally {
	const failed = t.summary();
	if (failed) console.log('\n--- Server-Log ---\n' + srv.log.slice(-3000));
	srv.stop();
	smtp.close();
	process.exit(failed ? 1 : 0);
}
