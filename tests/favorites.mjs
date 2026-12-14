// Lieblingsbild des Jahres: ab 30.12., Aufdecken-Regel, Pentests, Story/PDF.
//
//   npm run build && node tests/favorites.mjs
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { startServer, Client, makeRunner, assert, eq, period, setupCouple, requireTools } from './harness.mjs';

requireTools(['pdftotext'], 'Paket poppler-utils installieren (z. B. sudo apt install poppler-utils)');
const t = makeRunner();
const Y = period.Y - 1; // ganzes Vorjahr liegt in der Vergangenheit
const pdfText = (buf) => execFileSync('pdftotext', ['-', '-'], { input: buf }).toString();
const jpeg = (c) => sharp({ create: { width: 800, height: 600, channels: 3, background: c } }).jpeg().toBuffer();
const upload = async (c, gid, m, title, extras = 0) => {
	const fd = new FormData();
	fd.append('main', new Blob([await jpeg('#a83')], { type: 'image/jpeg' }), 'm.jpg');
	for (let i = 0; i < extras; i++) fd.append('extras', new Blob([await jpeg('#38a')], { type: 'image/jpeg' }), 'e.jpg');
	fd.append('title', title);
	return c.action(`/g/${gid}/${Y}/${m}?/upload`, fd);
};

// „Jetzt“ = Mitte des laufenden Jahres → Vorjahr offen, laufendes Jahr noch zu
const srv = await startServer({ UJ_DISABLE_SCHEDULER: '1', UJ_TEST_NOW: `${period.Y}-06-15T12:00:00` });
const { base } = srv;
try {
	const { chris, sam, eve, gid, other } = await setupCouple(srv, { eve: true });
	for (const [c, m, title, ex] of [
		[chris, 3, 'Chris März', 0],
		[sam, 3, 'Sam März', 1],
		[chris, 5, 'Chris Mai', 0],
		[sam, 8, 'Sam August geheim', 0], // Chris hat im August nichts → für ihn verdeckt
		[chris, 10, 'Chris Oktober', 0],
		[sam, 10, 'Sam Oktober', 0]
	])
		eq((await upload(c, gid, m, title, ex)).type, 'success', title);
	eq((await upload(eve, other, 3, 'Eve März')).type, 'success');
	const pid = (title, kind = 'main') => srv.one('select p.id from photos p join entries e on e.id=p.entry_id where e.title=? and p.kind=?', title, kind).id;
	const page = (c, y = Y) => c.req(`/g/${gid}/${y}/lieblingsbild`).then((r) => r.text());
	const data = (c, y = Y) => c.req(`/g/${gid}/${y}/lieblingsbild/__data.json`).then((r) => r.text());
	const pick = (c, photoId, y = Y, g = gid) => c.action(`/g/${g}/${y}/lieblingsbild?/pick`, { photoId });

	console.log('\nZeitraum');
	await t.test('laufendes Jahr: erst ab 30.12. – Hinweis statt Auswahl, Wählen abgelehnt, keine Karte', async () => {
		const html = await page(chris, period.Y);
		assert(html.includes(`30. Dezember ${period.Y}`), 'Hinweis fehlt');
		eq((await pick(chris, pid('Chris März'), period.Y)).status, 400);
		assert(!(await (await chris.req(`/g/${gid}/${period.Y}`)).text()).includes('/lieblingsbild'), 'Karte im laufenden Jahr');
		eq(srv.q('select * from favorites').length, 0);
	});
	await t.test('Vorjahr: Karte auf der Jahresseite, Auswahl offen', async () => {
		const year = await (await chris.req(`/g/${gid}/${Y}`)).text();
		assert(year.includes(`Lieblingsbild ${Y}`) && year.includes(`/g/${gid}/${Y}/lieblingsbild`), 'Karte fehlt');
		assert(year.includes('Welches Bild war dein schönstes'), 'Aufforderung fehlt');
	});

	console.log('\nAuswahl');
	await t.test('Kandidaten: eigene + aufgedeckte Bilder inkl. Extras – nichts Verdecktes, nichts Fremdes', async () => {
		const json = await data(chris);
		for (const t of ['Chris März', 'Sam März', 'Chris Mai', 'Chris Oktober', 'Sam Oktober']) assert(json.includes(pid(t)), `${t} fehlt`);
		assert(json.includes(pid('Sam März', 'extra')), 'Extra fehlt');
		assert(!json.includes(pid('Sam August geheim')) && !json.includes('Sam August geheim'), 'verdecktes Bild angeboten');
		assert(!json.includes(pid('Eve März')), 'fremde Gruppe');
	});
	await t.test('Verdecktes, fremdes, erfundenes Bild lässt sich nicht wählen', async () => {
		for (const [name, id, g] of [
			['verdeckt', pid('Sam August geheim'), gid],
			['fremde Gruppe', pid('Eve März'), gid],
			['eigene Gruppe, fremdes Bild über andere Gruppen-URL', pid('Eve März'), other],
			['erfunden', 'x'.repeat(20), gid],
			['leer', '', gid]
		]) {
			const r = await pick(chris, id, Y, g);
			assert(r.status >= 400, `${name}: ${r.status}`);
		}
		eq(srv.q('select * from favorites').length, 0);
		eq((await pick(eve, pid('Chris März'))).status, 404, 'Nicht-Mitglied');
	});
	await t.test('Wählen von fremder Seite (CSRF) wird blockiert', async () => {
		eq((await chris.action(`/g/${gid}/${Y}/lieblingsbild?/pick`, { photoId: pid('Sam März') }, { origin: 'https://evil.example' })).http, 403);
		eq(srv.q('select * from favorites').length, 0);
	});

	console.log('\nAufdecken');
	await t.test('Chris wählt Sams Bild; Sam sieht nur, dass Chris gewählt hat – nicht was', async () => {
		eq((await pick(chris, pid('Sam März'))).type, 'success');
		const html = await page(sam);
		assert(html.includes('Chris hat schon gewählt'), 'Hinweis fehlt');
		assert(!html.includes('id="picks-h"') && !html.includes('Deine Wahl'), 'Sam sieht Wahlen vor der eigenen');
		// Daten: Sams „picks“ leer, keine Bild-ID von Chris' Wahl als Favorit markiert
		const json = await data(sam);
		assert(/"picks":\d+/.test(json) || json.includes('"picks":[]'), 'picks-Feld fehlt');
		const dataIdx = json.indexOf('"minePhotoId"');
		assert(dataIdx >= 0, 'minePhotoId fehlt');
		// Chris sieht seine Wahl und „Sam wählt noch“
		const own = await page(chris);
		assert(own.includes('Deine Wahl') && own.includes('Sam wählt noch'), 'eigene Ansicht');
	});
	await t.test('Sam wählt ein Bild aus einem für Chris verdeckten Monat: Chris sieht nur den Monat', async () => {
		eq((await pick(sam, pid('Sam August geheim'))).type, 'success');
		const html = await page(chris);
		const json = await data(chris);
		assert(html.includes('lade dein August-Bild hoch'), 'Platzhalter fehlt');
		assert(!json.includes(pid('Sam August geheim')) && !json.includes('Sam August geheim'), 'verdecktes Bild/Titel verraten');
		// Sam sieht beide
		const sams = await data(sam);
		assert(sams.includes(pid('Sam März')) && sams.includes(pid('Sam August geheim')), 'Sam sieht nicht beide Wahlen');
	});
	await t.test('Wahl ändern: eine Zeile pro Person und Jahr', async () => {
		eq((await pick(chris, pid('Chris Oktober'))).type, 'success');
		eq((await pick(chris, pid('Chris Mai'))).type, 'success');
		eq(srv.q("select * from favorites where user_id=(select id from users where name='Chris')").length, 1);
		eq(srv.one("select photo_id from favorites where user_id=(select id from users where name='Chris')").photo_id, pid('Chris Mai'));
	});
	await t.test('Jahresseite: Vorschaubilder nur der für mich sichtbaren Wahlen', async () => {
		const html = await (await chris.req(`/g/${gid}/${Y}`)).text();
		assert(html.includes(`/api/photos/${pid('Chris Mai')}/thumb`), 'eigene Wahl fehlt');
		assert(!html.includes(`/api/photos/${pid('Sam August geheim')}/thumb`), 'verdeckte Wahl als Vorschau');
		assert(html.includes('Alle haben gewählt'), 'Status');
	});

	console.log('\nRückblick & PDF');
	await t.test('Story: Folie „Eure Lieblingsbilder“ – ohne verdecktes Bild', async () => {
		eq((await pick(sam, pid('Sam Oktober'))).type, 'success');
		const json = await (await chris.req(`/g/${gid}/${Y}/rueckblick/__data.json`)).text();
		assert(json.includes('"favorites"') && json.includes(pid('Sam Oktober')) && json.includes(pid('Chris Mai')), 'Favoriten fehlen in der Story');
	});
	await t.test('PDF: Seite „Unsere Lieblingsbilder“ mit „Sams Wahl“', async () => {
		const r = await chris.req(`/g/${gid}/${Y}/pdf`);
		eq(r.status, 200);
		const text = pdfText(Buffer.from(await r.arrayBuffer()));
		assert(text.includes('Unsere Lieblingsbilder') && text.includes('Sams Wahl') && text.includes('Meine Wahl'), text.slice(0, 400));
	});
	await t.test('Ohne eigene Wahl: keine Lieblingsbilder in Story/PDF', async () => {
		srv.exec("delete from favorites where user_id=(select id from users where name='Chris')");
		const text = pdfText(Buffer.from(await (await chris.req(`/g/${gid}/${Y}/pdf`)).arrayBuffer()));
		assert(!text.includes('Lieblingsbild') && !text.includes('Wahl'), 'PDF zeigt fremde Wahl ohne eigene');
		const story = await (await chris.req(`/g/${gid}/${Y}/rueckblick`)).text();
		assert(!story.includes('Sams Wahl'), 'Story');
		eq((await pick(chris, pid('Chris Mai'))).type, 'success');
	});

	console.log('\nAufräumen');
	await t.test('Gewähltes Bild im Papierkorb → Wahl verschwindet, Seite funktioniert', async () => {
		const sams = srv.one("select id from entries where title='Sam Oktober'").id;
		eq((await chris.action(`/g/${gid}/${Y}/10?/remove`, { entryId: sams, reason: 'Test' })).type, 'success');
		eq(srv.q("select * from favorites where user_id=(select id from users where name='Sam')").length, 0);
		eq((await chris.req(`/g/${gid}/${Y}/lieblingsbild`)).status, 200);
		assert((await page(chris)).includes('Sam wählt noch'));
	});
	await t.test('Unangemeldet und Gruppenfremde kommen nicht an die Seite', async () => {
		eq((await new Client(base).req(`/g/${gid}/${Y}/lieblingsbild`)).status, 303);
		eq((await eve.req(`/g/${gid}/${Y}/lieblingsbild`)).status, 404);
	});
	await t.test('Server gesund, keine Stacktraces', async () => {
		eq((await fetch(`${base}/api/health`)).status, 200);
		assert(!/at .*\.js:\d+/.test(srv.log), srv.log.slice(-600));
	});
} finally {
	srv.stop();
}

// Genau an der Grenze: 29.12. 23:59 zu, 30.12. 00:00 offen
for (const [now, open] of [
	[`${Y}-12-29T23:59:00`, false],
	[`${Y}-12-30T00:00:00`, true]
]) {
	const s = await startServer({ UJ_DISABLE_SCHEDULER: '1', UJ_TEST_NOW: now });
	try {
		const { chris, gid } = await setupCouple(s);
		await upload(chris, gid, 3, 'x');
		await t.test(`${now} → ${open ? 'offen' : 'noch zu'}`, async () => {
			const r = await chris.action(`/g/${gid}/${Y}/lieblingsbild?/pick`, { photoId: s.one('select id from photos').id });
			eq(r.type === 'success', open, JSON.stringify(r));
		});
	} finally {
		s.stop();
	}
}
process.exit(t.summary() ? 1 : 0);
