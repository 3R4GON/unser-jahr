// Tests für Meilenstein 4: Rückblick-Story, PDF-Export und PWA-Dateien.
//
//   npm run build && node tests/review.mjs
// PDF-Inhalte werden mit pdftotext/pdfinfo (poppler-utils) geprüft, falls vorhanden.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { startServer, Client, makeRunner, assert, eq, period, requireTools } from './harness.mjs';

requireTools(['pdftotext', 'pdfinfo', 'pdfimages'], 'Paket poppler-utils installieren (z. B. sudo apt install poppler-utils)');

const t = makeRunner();
const { Y, M } = period;
// drei vergangene Monate dieses Jahres (oder des Vorjahres, wenn es noch zu früh im Jahr ist)
const YR = M >= 4 ? Y : Y - 1;
const [mA, mB, mC] = M >= 4 ? [1, 2, 3] : [5, 6, 7];

const hasPoppler = (() => {
	try {
		execFileSync('pdftotext', ['-v'], { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
})();
const pdfText = (buf) => execFileSync('pdftotext', ['-', '-'], { input: buf }).toString();
const pdfPages = (buf) => Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', ['-'], { input: buf }).toString())?.[1]);

const srv = await startServer();
const { base } = srv;
const jpg = await sharp({ create: { width: 900, height: 1100, channels: 3, background: '#2f5d50' } }).jpeg().toBuffer();
const upload = (title, note = '', extras = 0) => {
	const fd = new FormData();
	fd.append('main', new Blob([jpg], { type: 'image/jpeg' }), 'a.jpg');
	for (let i = 0; i < extras; i++) fd.append('extras', new Blob([jpg], { type: 'image/jpeg' }), 'x.jpg');
	fd.append('title', title);
	fd.append('note', note);
	return fd;
};

const admin = new Client(base);
const partner = new Client(base);
const stranger = new Client(base);
const anon = new Client(base);

try {
	await admin.post('/setup', { name: 'Chris', email: 'chris@example.com', password: 'geheimgeheim1', group: 'Wir zwei' });
	const gid = srv.one('select id from groups').id;
	await admin.action(`/g/${gid}/settings?/invite`, { uses: '2' });
	const tok = srv.one('select token from invites').token;
	await partner.post(`/invite/${tok}?/register`, { name: 'Sam', email: 'sam@example.com', password: 'geheimgeheim2' });
	await stranger.post(`/invite/${tok}?/register`, { name: 'Kim', email: 'kim@example.com', password: 'geheimgeheim3' });
	srv.exec("delete from memberships where user_id=(select id from users where email='kim@example.com')");
	await stranger.post('/groups?/create', { name: 'Kims Gruppe' });

	// Monat A: beide · Monat B: nur Sam (für Chris verdeckt) · Monat C: nur Chris
	await admin.action(`/g/${gid}/${YR}/${mA}?/upload`, upload('Titel-A-Chris', 'Notiz mit Umlauten: schön, Größe 😀', 2));
	await partner.action(`/g/${gid}/${YR}/${mA}?/upload`, upload('Titel-A-Sam'));
	await partner.action(`/g/${gid}/${YR}/${mB}?/upload`, upload('GEHEIM-B', 'GEHEIME-NOTIZ'));
	await admin.action(`/g/${gid}/${YR}/${mC}?/upload`, upload('Titel-C-Chris'));
	const samA = srv.one("select e.id from entries e join users u on u.id=e.user_id where u.email='sam@example.com' and e.month=? and e.year=?", mA, YR).id;
	const samB = srv.one("select e.id from entries e join users u on u.id=e.user_id where u.email='sam@example.com' and e.month=? and e.year=?", mB, YR).id;
	await admin.action(`/g/${gid}/${YR}/${mA}?/react`, { entryId: samA, type: 'heart' });
	await admin.action(`/g/${gid}/${YR}/${mA}?/comment`, { entryId: samA, text: 'Kommentar-A 🎉' });
	await partner.action(`/g/${gid}/${YR}/${mB}?/comment`, { entryId: samB, text: 'GEHEIMER-KOMMENTAR' });

	const story = `/g/${gid}/${YR}/rueckblick`;
	const pdf = `/g/${gid}/${YR}/pdf`;

	console.log('\nRückblick-Story');
	await t.test('zeigt nur aufgedeckte Monate, verdeckte nur als Anzahl', async () => {
		const r = await admin.get(story);
		eq(r.status, 200);
		const html = await r.text();
		for (const s of ['Titel-A-Chris', 'Titel-A-Sam', 'Titel-C-Chris', 'Kommentar-A']) assert(html.includes(s), `${s} fehlt`);
		for (const s of ['GEHEIM-B', 'GEHEIME-NOTIZ', 'GEHEIMER-KOMMENTAR', samB]) assert(!html.includes(s), `${s} geleakt`);
		// Der Hinweis steht auf der letzten Folie, die erst im Browser gerendert wird – im Payload muss die Anzahl stehen
		assert(/hiddenMonths:1\b/.test(html), 'Anzahl verdeckter Monate fehlt');
	});
	await t.test('Gruppenfremde: 404; nicht angemeldet: Login', async () => {
		eq((await stranger.get(story)).status, 404);
		const r = await anon.get(story);
		eq(r.status, 303);
		assert(r.headers.get('location').startsWith('/login'), 'kein Login-Redirect');
	});
	await t.test('ungültiges Jahr → 404, Jahr ohne Bilder → freundlicher Hinweis', async () => {
		eq((await admin.get(`/g/${gid}/0/rueckblick`)).status, 404);
		const html = await (await admin.get(`/g/${gid}/${YR - 3}/rueckblick`)).text();
		assert(html.includes('Noch nichts aufgedeckt'), 'Hinweis fehlt');
	});
	await t.test('Story ohne Navigation (Vollbild)', async () => {
		const html = await (await admin.get(story)).text();
		assert(!html.includes('class="bottom-nav"') && !html.includes('class="sidebar"'), 'Navigation wird gerendert');
	});

	console.log('\nPDF-Export');
	let pdfBuf;
	await t.test('liefert ein gültiges PDF als Download', async () => {
		const r = await admin.get(pdf);
		eq(r.status, 200);
		eq(r.headers.get('content-type'), 'application/pdf');
		assert(/attachment; filename="Unser-Jahr-\d{4}-Wir-zwei\.pdf"/.test(r.headers.get('content-disposition')), r.headers.get('content-disposition'));
		assert(/no-store/.test(r.headers.get('cache-control')), 'Cache-Control');
		pdfBuf = Buffer.from(await r.arrayBuffer());
		eq(pdfBuf.subarray(0, 5).toString(), '%PDF-');
	});
	await t.test('enthält nur aufgedeckte Monate (Deckblatt + 2 Monatsseiten), Umlaute korrekt', async () => {
		if (!hasPoppler) return t.warn('pdftotext nicht installiert – PDF-Inhalt nicht geprüft');
		const text = pdfText(pdfBuf);
		for (const s of ['Titel-A-Chris', 'Titel-A-Sam', 'Titel-C-Chris', 'schön, Größe', 'Kommentar-A', 'Herz von Du']) assert(text.includes(s), `${s} fehlt im PDF`);
		for (const s of ['GEHEIM-B', 'GEHEIME-NOTIZ', 'GEHEIMER-KOMMENTAR']) assert(!text.includes(s), `${s} im PDF`);
		assert(/1 Monat ist nicht enthalten/.test(text), 'Hinweis auf fehlenden Monat');
		eq(pdfPages(pdfBuf), 3, 'Seitenzahl');
	});
	await t.test('Partner bekommt sein eigenes PDF mit seinen aufgedeckten Monaten', async () => {
		if (!hasPoppler) return;
		const text = pdfText(Buffer.from(await (await partner.get(pdf)).arrayBuffer()));
		assert(text.includes('GEHEIM-B') && text.includes('Titel-A-Chris'), 'Monate fehlen');
		assert(!text.includes('Titel-C-Chris'), 'Monat C ist für Sam verdeckt');
	});
	await t.test('Gruppenfremde: 404; nicht angemeldet: kein PDF', async () => {
		eq((await stranger.get(pdf)).status, 404);
		const r = await anon.get(pdf);
		assert([303, 401].includes(r.status), `Status ${r.status}`);
		assert(!(r.headers.get('content-type') ?? '').includes('pdf'), 'PDF ausgeliefert');
	});
	await t.test('fehlende Bildvariante → PDF wird trotzdem erzeugt', async () => {
		const p = srv.one("select p.id from photos p join entries e on e.id=p.entry_id where e.title='Titel-C-Chris'").id;
		fs.rmSync(path.join(srv.tmp, 'photos', 'derived', `${p}_large.webp`));
		fs.rmSync(path.join(srv.tmp, 'photos', 'derived', `${p}_thumb.webp`));
		const r = await partner.get(pdf); // Sam: anderes Rate-Limit-Konto
		eq(r.status, 200);
		const r2 = await admin.get(pdf);
		eq(r2.status, 200);
	});
	await t.test('Gruppenname mit Sonderzeichen ergibt sicheren Dateinamen', async () => {
		await admin.action(`/g/${gid}/settings?/rename`, { name: 'Wir "zwei"\\..;/Ölfeld' });
		const r = await partner.get(pdf);
		const cd = r.headers.get('content-disposition');
		const plain = /filename="([^"]*)"/.exec(cd)?.[1] ?? '';
		assert(/^[A-Za-z0-9._-]+\.pdf$/.test(plain), cd);
		assert(!plain.includes('..') && !plain.includes('/'), cd);
		await admin.action(`/g/${gid}/settings?/rename`, { name: 'Wir zwei' });
	});
	await t.test('Rate-Limit: höchstens 6 PDFs pro Minute', async () => {
		const c = new Client(base);
		await c.post('/login', { email: 'kim@example.com', password: 'geheimgeheim3' });
		const kimGid = srv.one("select group_id from memberships where user_id=(select id from users where email='kim@example.com')").group_id;
		const statuses = [];
		for (let i = 0; i < 7; i++) statuses.push((await c.get(`/g/${kimGid}/${YR}/pdf`)).status);
		eq(statuses.slice(0, 6).every((s) => s === 200), true, statuses.join());
		eq(statuses[6], 429);
	});
	await t.test('volles Jahr (12 Monate × 2 Bilder + Extras) in < 15 s', async () => {
		const c1 = new Client(base);
		const c2 = new Client(base);
		await c1.post('/login', { email: 'chris@example.com', password: 'geheimgeheim1' });
		await c2.post('/login', { email: 'sam@example.com', password: 'geheimgeheim2' });
		const yr = YR - 1;
		for (let m = 1; m <= 12; m++) {
			await c1.action(`/g/${gid}/${yr}/${m}?/upload`, upload(`Monat ${m}`, 'Ein längerer Text '.repeat(8), 3));
			await c2.action(`/g/${gid}/${yr}/${m}?/upload`, upload(`Monat ${m} Sam`, '', 1));
		}
		const s0 = performance.now();
		const r = await c1.get(`/g/${gid}/${yr}/pdf`);
		const ms = performance.now() - s0;
		eq(r.status, 200);
		const buf = Buffer.from(await r.arrayBuffer());
		assert(ms < 15000, `${Math.round(ms)} ms`);
		if (hasPoppler) assert(pdfPages(buf) >= 13, `nur ${pdfPages(buf)} Seiten`);
		t.warn(`Volles Jahr: ${Math.round(ms)} ms, ${(buf.length / 1024 / 1024).toFixed(1)} MB${hasPoppler ? `, ${pdfPages(buf)} Seiten` : ''}`);
	});

	console.log('\nPWA-Dateien');
	await t.test('Manifest ist gültig und verweist auf vorhandene Icons', async () => {
		const r = await anon.req('/manifest.webmanifest');
		eq(r.status, 200);
		assert(/manifest\+json|json/.test(r.headers.get('content-type')), r.headers.get('content-type'));
		const m = await r.json();
		eq(m.display, 'standalone');
		eq(m.start_url, '/');
		assert(m.icons.some((i) => i.purpose === 'maskable'), 'kein maskable Icon');
		for (const icon of m.icons) {
			const ir = await anon.req(icon.src);
			eq(ir.status, 200, icon.src);
			const meta = await sharp(Buffer.from(await ir.arrayBuffer())).metadata();
			eq(`${meta.width}x${meta.height}`, icon.sizes, icon.src);
		}
	});
	await t.test('Seiten verlinken Manifest und Apple-Touch-Icon', async () => {
		const html = await (await admin.get(`/g/${gid}/${YR}`)).text();
		assert(html.includes('rel="manifest"') && html.includes('apple-touch-icon'), 'Links fehlen');
		eq((await anon.req('/icons/apple-touch-icon.png')).status, 200);
	});
	await t.test('Offline-Seite und Service Worker werden ohne Login ausgeliefert', async () => {
		const o = await anon.req('/offline.html');
		eq(o.status, 200);
		assert((await o.text()).includes('keine Verbindung'), 'Offline-Text');
		const sw = await anon.req('/service-worker.js');
		eq(sw.status, 200);
		assert(/javascript/.test(sw.headers.get('content-type')), sw.headers.get('content-type'));
	});
	await t.test('Service Worker cacht keine privaten Inhalte', async () => {
		const js = await (await anon.req('/service-worker.js')).text();
		assert(!/\/api\/photos/.test(js), 'Foto-API im Service Worker');
	});
} finally {
	const failed = t.summary();
	if (failed) console.log('\n--- Server-Log ---\n' + srv.log.slice(-3000));
	srv.stop();
	process.exit(failed ? 1 : 0);
}
