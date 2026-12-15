// Datenexport (ZIP): Inhalt, Aufdecken-Regel, Dateinamen, Zugriff.
//
//   npm run build && node tests/export.mjs
import crypto from 'node:crypto';
import { unzipSync, strFromU8 } from 'fflate';
import sharp from 'sharp';
import { startServer, Client, makeRunner, assert, eq, period, setupCouple } from './harness.mjs';

const t = makeRunner();
const Y = period.Y - 1;
const srv = await startServer({ UJ_DISABLE_SCHEDULER: '1' });
const { base } = srv;
const jpeg = (c, exif) => {
	const img = sharp({ create: { width: 640, height: 480, channels: 3, background: c } }).jpeg();
	return (exif ? img.withExif(exif) : img).toBuffer();
};
const upload = async (c, gid, m, title, { extras = 0, note = '', main } = {}) => {
	const fd = new FormData();
	fd.append('main', new Blob([main ?? (await jpeg('#' + crypto.createHash('md5').update(title).digest('hex').slice(0, 6)))], { type: 'image/jpeg' }), 'IMG_1234.JPG');
	for (let i = 0; i < extras; i++) fd.append('extras', new Blob([await jpeg('#38a')], { type: 'image/jpeg' }), `extra${i}.jpg`);
	fd.append('title', title);
	fd.append('note', note);
	return c.action(`/g/${gid}/${Y}/${m}?/upload`, fd);
};
const zipOf = async (c, gid, y = Y) => {
	const r = await c.req(`/g/${gid}/${y}/export`);
	return { r, files: r.status === 200 ? unzipSync(new Uint8Array(await r.arrayBuffer())) : null };
};
const sha = (u8) => crypto.createHash('sha256').update(u8).digest('hex');

try {
	const { chris, sam, eve, gid, other } = await setupCouple(srv, { eve: true });
	const gps = { IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '53/1 33/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '9/1 59/1 0/1' } };
	eq((await upload(chris, gid, 3, 'Hafen', { extras: 2, note: 'Fischbrötchen', main: await jpeg('#b45', gps) })).type, 'success');
	eq((await upload(sam, gid, 3, '../../../etc/passwd')).type, 'success');
	eq((await upload(chris, gid, 4, 'CON')).type, 'success');
	eq((await upload(sam, gid, 4, 'a/b\\c:*?"<>| 🌊 Ümläut')).type, 'success');
	eq((await upload(sam, gid, 5, 'GEHEIM Mai')).type, 'success'); // Chris hat im Mai nichts → verdeckt
	eq((await upload(eve, other, 3, 'Eves Bild')).type, 'success');
	const entry = (title) => srv.one('select id from entries where title=?', title).id;
	await chris.action(`/g/${gid}/${Y}/3?/comment`, { entryId: entry('../../../etc/passwd'), text: 'Schön!' });
	await sam.action(`/g/${gid}/${Y}/3?/react`, { entryId: entry('Hafen'), type: 'heart' });

	await t.test('ZIP: alle sichtbaren Originale unverändert, nach Monat sortiert, plus daten.json', async () => {
		const { r, files } = await zipOf(chris, gid);
		eq(r.status, 200);
		eq(r.headers.get('content-type'), 'application/zip');
		assert(/attachment; filename="unser-jahr-\d{4}\.zip"; filename\*=UTF-8''Unser%20Jahr/.test(r.headers.get('content-disposition')), r.headers.get('content-disposition'));
		assert(r.headers.get('cache-control').includes('no-store'));
		const names = Object.keys(files);
		const pics = names.filter((n) => !n.endsWith('daten.json'));
		eq(pics.length, 6, names.join('\n')); // März: 1+2+1, April: 1+1
		assert(names.every((n) => n.startsWith(`Unser Jahr ${Y} - Wir zwei/`)), names[0]);
		assert(names.some((n) => n.includes('/03 März/Chris - Hafen.jpg')), names.join('\n'));
		assert(names.some((n) => n.includes('/03 März/Chris - Extra 1.jpg')) && names.some((n) => n.includes('/03 März/Chris - Extra 2.jpg')), 'Extras');
		// Originale bitgenau (inkl. GPS)
		const dbHashes = new Set(srv.q("select sha256 from photos p join entries e on e.id=p.entry_id where e.title != 'GEHEIM Mai' and e.group_id=?", gid).map((x) => x.sha256));
		for (const n of pics) assert(dbHashes.has(sha(files[n])), `${n} verändert`);
	});
	await t.test('Dateinamen: kein Pfad-Ausbruch, keine Sonderzeichen, Windows-tauglich, eindeutig', async () => {
		const { files } = await zipOf(chris, gid);
		for (const n of Object.keys(files)) {
			const parts = n.split('/');
			assert(!n.startsWith('/') && !parts.includes('..') && !parts.includes('.'), `Pfad-Ausbruch: ${n}`);
			assert(!/[\\:*?"<>|\u0000-\u001f]/.test(n), `Sonderzeichen: ${n}`);
			assert(parts.every((p) => !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p)), `reservierter Name: ${n}`);
			assert(parts.every((p) => p === p.trim() && !p.endsWith('.')), `Leer/Punkt am Ende: ${n}`);
		}
		eq(new Set(Object.keys(files).map((n) => n.toLowerCase())).size, Object.keys(files).length, 'doppelte Namen');
	});
	await t.test('Verdeckter Monat fehlt komplett (Bild, Titel, Daten)', async () => {
		const { files } = await zipOf(chris, gid);
		const json = strFromU8(files[Object.keys(files).find((n) => n.endsWith('daten.json'))]);
		assert(!json.includes('GEHEIM') && !Object.keys(files).some((n) => n.includes('Mai')), 'verdeckter Monat im Export');
		const mayHash = srv.one("select sha256 from photos p join entries e on e.id=p.entry_id where e.title='GEHEIM Mai'").sha256;
		assert(!Object.values(files).some((f) => sha(f) === mayHash), 'verdecktes Bild im ZIP');
		// Sam sieht seinen Mai
		const sams = await zipOf(sam, gid);
		assert(Object.keys(sams.files).some((n) => n.includes('/05 Mai/Sam - GEHEIM Mai.jpg')), 'Sams eigenes Bild fehlt');
	});
	await t.test('daten.json: Titel, Notiz, Fragen, Kommentare, Reaktionen, Orte, Dateiverweise', async () => {
		const { files } = await zipOf(chris, gid);
		const data = JSON.parse(strFromU8(files[Object.keys(files).find((n) => n.endsWith('daten.json'))]));
		eq(data.app, 'Unser Jahr');
		eq(data.year, Y);
		const march = data.months.find((m) => m.month === 3);
		const hafen = march.entries.find((e) => e.title === 'Hafen');
		eq(hafen.note, 'Fischbrötchen');
		eq(hafen.photos.length, 3);
		assert(Math.abs(hafen.photos[0].location.lat - 53.55) < 0.01, 'Ort');
		eq(hafen.photos[0].originalName, 'IMG_1234.JPG');
		eq(hafen.reactions[0].person, 'Sam');
		eq(march.entries.find((e) => e.person === 'Sam').comments[0].text, 'Schön!');
		const root = Object.keys(files)[0].split('/')[0];
		for (const m of data.months) for (const e of m.entries) for (const p of e.photos) assert(files[`${root}/${p.file}`], `Verweis ins Leere: ${p.file}`);
	});
	await t.test('Lieblingsbilder stehen mit Dateiverweis drin', async () => {
		const s2 = await startServer({ DATA_DIR: srv.tmp, UJ_DISABLE_SCHEDULER: '1', UJ_TEST_NOW: `${period.Y}-06-15T12:00:00` });
		try {
			const c = new Client(s2.base);
			eq((await c.post('/login', { email: 'chris@example.com', password: 'geheimgeheim1' })).status, 303);
			const pid = srv.one("select p.id from photos p join entries e on e.id=p.entry_id where e.title='Hafen' and p.kind='main'").id;
			eq((await c.action(`/g/${gid}/${Y}/lieblingsbild?/pick`, { photoId: pid })).type, 'success');
			const { files } = await zipOf(c, gid);
			const data = JSON.parse(strFromU8(files[Object.keys(files).find((n) => n.endsWith('daten.json'))]));
			eq(data.favorites.length, 1);
			assert(data.favorites[0].file?.endsWith('Chris - Hafen.jpg'), JSON.stringify(data.favorites));
		} finally {
			s2.stop();
		}
	});
	await t.test('Zugriff: nur Mitglieder, nur angemeldet; leeres Jahr ergibt gültiges ZIP', async () => {
		eq((await eve.req(`/g/${gid}/${Y}/export`)).status, 404);
		eq((await new Client(base).req(`/g/${gid}/${Y}/export`)).status, 303);
		const { r, files } = await zipOf(chris, gid, Y - 5);
		eq(r.status, 200);
		eq(Object.keys(files).length, 1, 'nur daten.json');
		const eves = await zipOf(eve, other);
		assert(Object.keys(eves.files).every((n) => !n.includes('Hafen')), 'fremde Gruppe im Export');
	});
	await t.test('Abbruch mitten im Download: Server bleibt gesund', async () => {
		const ctrl = new AbortController();
		const r = await fetch(`${base}/g/${gid}/${Y}/export`, { headers: { cookie: `uj_session=${chris.cookies.get('uj_session')}` }, signal: ctrl.signal });
		const reader = r.body.getReader();
		await reader.read();
		ctrl.abort();
		await new Promise((res) => setTimeout(res, 300));
		eq((await fetch(`${base}/api/health`)).status, 200);
	});
	await t.test('Konto zeigt Exporte je Gruppe und Jahr; Rate-Limit', async () => {
		const html = await (await chris.req('/settings')).text();
		assert(html.includes('id="export-h"') && html.includes(`/g/${gid}/${Y}/export`), 'Export-Liste fehlt');
		let last;
		for (let i = 0; i < 12; i++) last = await sam.req(`/g/${gid}/${Y}/export`).then(async (r) => (await r.arrayBuffer(), r.status));
		eq(last, 429);
	});
	await t.test('Keine Stacktraces im Log', async () => {
		assert(!/at .*\.js:\d+/.test(srv.log), srv.log.slice(-600));
	});
} finally {
	srv.stop();
}
process.exit(t.summary() ? 1 : 0);
