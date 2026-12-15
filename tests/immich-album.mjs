// Gemeinsames Immich-Album „Unsere gemeinsamen Jahre“ (mit nachgebautem Immich).
//
//   npm run build && node tests/immich-album.mjs
import crypto from 'node:crypto';
import sharp from 'sharp';
import { startServer, Client, makeRunner, assert, eq, period, setupCouple } from './harness.mjs';
import { startImmichMock, KEYS } from './immich-mock.mjs';

const t = makeRunner();
const Y = period.Y - 1;
const mock = await startImmichMock({ year: Y });
const srv = await startServer({ UJ_DISABLE_SCHEDULER: '1', IMMICH_URL: mock.base });
const { base } = srv;
const { ids } = mock;
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const wall = (iso) => new Date(iso).toLocaleString('sv-SE', { timeZone: 'Europe/Berlin' }).replace(/-/g, ':');
const jpeg = (color, wallTime) => {
	const img = sharp({ create: { width: 800, height: 600, channels: 3, background: color } }).jpeg();
	return (wallTime ? img.withExif({ IFD2: { DateTimeOriginal: wallTime } }) : img).toBuffer();
};
const upload = async (c, gid, m, title, { main, immichMain, extras = [] } = {}) => {
	const fd = new FormData();
	if (immichMain) fd.append('immichMain', immichMain);
	else fd.append('main', new Blob([main ?? (await jpeg(`#${crypto.createHash('md5').update(title).digest('hex').slice(0, 6)}`))], { type: 'image/jpeg' }), `${title}.jpg`);
	for (const e of extras) fd.append('extras', new Blob([e], { type: 'image/jpeg' }), 'extra.jpg');
	fd.append('title', title);
	return c.action(`/g/${gid}/${Y}/${m}?/upload`, fd);
};
const member = (name) => srv.one('select m.* from immich_album_members m join users u on u.id=m.user_id where u.name=?', name);
/** warten, bis der Hintergrund-Abgleich einer Person durch ist */
async function settle(name, since) {
	for (let i = 0; i < 100; i++) {
		const m = member(name);
		if (m?.last_sync_at && (!since || m.last_sync_at > since)) {
			// noch laufende Wiederholung abwarten
			await new Promise((r) => setTimeout(r, 150));
			return member(name);
		}
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error(`Abgleich von ${name} nicht fertig`);
}
const theAlbum = () => [...mock.albums.values()][0];

try {
	const { chris, sam, eve, gid } = await setupCouple(srv, { eve: true });
	eq((await chris.action('/settings?/immichSave', { key: KEYS.chris })).type, 'success');
	eq((await sam.action('/settings?/immichSave', { key: KEYS.sam })).type, 'success');

	// Chris: 1 aus Immich, 2 vom Handy (Zeit passt zu einem Immich-Foto), 3 vom Handy ohne Treffer + Extra
	eq((await upload(chris, gid, 1, 'Aus Immich', { immichMain: ids.march1 })).type, 'success');
	eq((await upload(chris, gid, 2, 'Handy mit Treffer', { main: await jpeg('#123', wall(`${Y}-03-20T18:30:00.000Z`)) })).type, 'success');
	eq((await upload(chris, gid, 3, 'Handy ohne Treffer', { extras: [await jpeg('#456')] })).type, 'success');

	await t.test('Ohne Einschalten: kein Album, nichts hochgeladen', async () => {
		eq(mock.albums.size, 0);
		eq(mock.uploads.length, 0);
		const html = await (await chris.req('/settings')).text();
		assert(html.includes('Gemeinsames Album') && html.includes('Album anlegen'), 'Bereich fehlt');
	});

	await t.test('Chris legt das Album an: übernommene + gefundene Fotos ohne Upload, Rest hochgeladen', async () => {
		eq((await chris.action('/settings?/albumEnable', { groupId: gid })).type, 'success');
		const m = await settle('Chris');
		eq(m.last_error, null);
		eq(mock.albums.size, 1);
		const al = theAlbum();
		eq(al.name, 'Unsere gemeinsamen Jahre');
		assert(al.description.includes('Wir zwei'), al.description);
		assert(al.assets.has(ids.march1), 'aus Immich übernommenes Foto fehlt');
		assert(al.assets.has(ids.march2), 'gefundenes Foto fehlt');
		eq(mock.uploads.length, 2, 'nur Hauptbild + Extra ohne Treffer hochladen');
		eq(al.assets.size, 4);
		// hochgeladene Dateien = unveränderte Originale
		for (const u of mock.uploads) {
			const p = srv.one('select sha256 from photos where id=?', u.deviceAssetId.replace('unser-jahr-', ''));
			eq(sha256(mock.assets.get(u.id).buf), p.sha256, 'Datei verändert');
		}
		const html = await (await chris.req('/settings')).text();
		assert(html.includes('4 von 4 deiner Bilder im Album'), 'Status fehlt');
	});
	await t.test('Nochmal abgleichen: nichts doppelt', async () => {
		const before = member('Chris').last_sync_at;
		eq((await chris.action('/settings?/albumSync', { groupId: gid })).type, 'success');
		await settle('Chris', before);
		eq(mock.uploads.length, 2);
		eq(theAlbum().assets.size, 4);
	});
	await t.test('Neues Bild kommt automatisch dazu', async () => {
		const before = member('Chris').last_sync_at;
		eq((await upload(chris, gid, 4, 'Automatisch')).type, 'success');
		await settle('Chris', before);
		eq(theAlbum().assets.size, 5);
	});

	await t.test('Sam macht mit: Album wird für Sam freigegeben, Sams Bilder mit Sams Schlüssel', async () => {
		eq((await upload(sam, gid, 1, 'Sam Januar')).type, 'success');
		eq(theAlbum().assets.size, 5, 'Sam ist noch nicht dabei');
		const html = await (await sam.req('/settings')).text();
		assert(html.includes('Chris hat das Album angelegt') && html.includes('Meine Bilder hinzufügen'), 'Hinweis für Sam fehlt');
		eq((await sam.action('/settings?/albumEnable', { groupId: gid })).type, 'success');
		const m = await settle('Sam');
		eq(m.last_error, null);
		assert(theAlbum().users.has(mock.userIds.sam), 'nicht freigegeben');
		eq(mock.albums.size, 1, 'zweites Album angelegt');
		eq(theAlbum().assets.size, 6);
		const samsUpload = mock.uploads.at(-1);
		eq(samsUpload.owner, 'sam', 'Sams Bild nicht in Sams Bibliothek');
		// Freigabe nur einmal
		const shares = mock.requests.filter((r) => r.path.endsWith('/users') && r.method === 'PUT').length;
		const before = member('Sam').last_sync_at;
		await sam.action('/settings?/albumSync', { groupId: gid });
		await settle('Sam', before);
		eq(mock.requests.filter((r) => r.path.endsWith('/users') && r.method === 'PUT').length, shares);
	});

	await t.test('Papierkorb nimmt das Bild aus dem Album, Wiederherstellen fügt es wieder hinzu', async () => {
		const samEntry = srv.one("select id from entries where title='Sam Januar'").id;
		const samAsset = srv.one("select pi.asset_id from photo_immich pi join photos p on p.id=pi.photo_id where p.entry_id=?", samEntry).asset_id;
		eq((await chris.action(`/g/${gid}/${Y}/1?/remove`, { entryId: samEntry, reason: 'Test' })).type, 'success');
		for (let i = 0; i < 50 && theAlbum().assets.has(samAsset); i++) await new Promise((r) => setTimeout(r, 100));
		assert(!theAlbum().assets.has(samAsset), 'noch im Album');
		assert(mock.assets.has(samAsset), 'Foto in Immich gelöscht – darf nicht passieren');
		const trashId = srv.one('select id from trash_entries').id;
		const before = member('Sam').last_sync_at;
		eq((await chris.action(`/g/${gid}/settings?/restore`, { trashId })).type, 'success');
		await settle('Sam', before);
		assert(theAlbum().assets.has(samAsset), 'nach Wiederherstellen fehlt es (Dublette sollte erkannt werden)');
		eq(mock.uploads.filter((u) => u.owner === 'sam').length, 1, 'doppelt hochgeladen');
	});

	await t.test('Album in Immich gelöscht → wird neu angelegt und wieder befüllt', async () => {
		const oldId = srv.one('select album_id from immich_albums').album_id;
		mock.albums.clear();
		const before = member('Chris').last_sync_at;
		await chris.action('/settings?/albumSync', { groupId: gid });
		const m = await settle('Chris', before);
		eq(m.last_error, null);
		const newId = srv.one('select album_id from immich_albums').album_id;
		assert(newId !== oldId && mock.albums.has(newId), 'nicht neu angelegt');
		eq(theAlbum().assets.size, 5, 'Chris’ Bilder');
		// Sam wird beim nächsten eigenen Abgleich wieder freigegeben
		const b2 = member('Sam').last_sync_at;
		await sam.action('/settings?/albumSync', { groupId: gid });
		await settle('Sam', b2);
		assert(theAlbum().users.has(mock.userIds.sam) && theAlbum().assets.size === 6, 'Sam fehlt im neuen Album');
	});

	await t.test('Sam verliert den Zugriff (in Immich entfernt) → wird neu freigegeben, kein zweites Album', async () => {
		theAlbum().users.delete(mock.userIds.sam);
		const before = member('Sam').last_sync_at;
		eq((await upload(sam, gid, 3, 'Sam März')).type, 'success');
		const m = await settle('Sam', before);
		eq(m.last_error, null);
		eq(mock.albums.size, 1, 'zweites Album angelegt');
		assert(theAlbum().users.has(mock.userIds.sam), 'nicht neu freigegeben');
		eq(theAlbum().assets.size, 7);
	});
	await t.test('Fehlende Berechtigung: verständliche Meldung, kein Absturz', async () => {
		eq((await sam.action('/settings?/immichSave', { key: KEYS.readonly })).type, 'success');
		const before = member('Sam').last_sync_at;
		eq((await upload(sam, gid, 2, 'Sam Februar')).type, 'success');
		const m = await settle('Sam', before);
		assert(m.last_error?.includes('Berechtigung'), m.last_error);
		const html = await (await sam.req('/settings')).text();
		assert(html.includes('Berechtigung'), 'Fehler nicht angezeigt');
		eq((await sam.action('/settings?/immichSave', { key: KEYS.sam })).type, 'success');
	});

	await t.test('Ausschalten: neue Bilder kommen nicht mehr dazu', async () => {
		eq((await chris.action('/settings?/albumDisable', { groupId: gid })).type, 'success');
		const size = theAlbum().assets.size;
		eq((await upload(chris, gid, 5, 'Nach dem Ausschalten')).type, 'success');
		await new Promise((r) => setTimeout(r, 800));
		eq(theAlbum().assets.size, size);
		assert((await (await chris.req('/settings')).text()).includes('Meine Bilder hinzufügen'));
	});

	await t.test('Zugriff: fremde Gruppe 404, CSRF 403, ohne Anmeldung kein Zugriff, Schlüssel nie in der URL', async () => {
		eq((await eve.action('/settings?/albumEnable', { groupId: gid })).status, 404);
		eq((await eve.action('/settings?/albumSync', { groupId: gid })).status, 404);
		eq((await chris.action('/settings?/albumEnable', { groupId: gid }, { origin: 'https://evil.example' })).http, 403);
		const anon = await new Client(base).action('/settings?/albumEnable', { groupId: gid });
		assert(anon.type === 'redirect' || anon.http === 303, JSON.stringify(anon));
		eq(srv.q('select * from immich_album_members').length, 1, 'nur Sam ist noch dabei');
		assert(mock.requests.every((r) => !r.search.includes('key')), 'Schlüssel in der URL');
		assert(!/at .*\.js:\d+/.test(srv.log), srv.log.slice(-600));
	});
} finally {
	srv.stop();
	await mock.stop();
}
process.exit(t.summary() ? 1 : 0);
