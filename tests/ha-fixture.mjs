// Startet Unser Jahr mit Testdaten für die Python-Tests der HA-Integration.
// Gibt eine JSON-Zeile mit Adresse und Tokens aus und läuft, bis stdin geschlossen wird.
import sharp from 'sharp';
import { startServer, Client, period } from './harness.mjs';

const srv = await startServer({ UJ_DISABLE_SCHEDULER: '1' });
const { base } = srv;
const color = (c, w = 1600, h = 1200) => sharp({ create: { width: w, height: h, channels: 3, background: c } }).jpeg().toBuffer();
const up = async (c, gid, y, m, buf, title) => {
	const fd = new FormData();
	fd.append('main', new Blob([buf], { type: 'image/jpeg' }), 'a.jpg');
	fd.append('title', title);
	const r = await c.action(`/g/${gid}/${y}/${m}?/upload`, fd);
	if (r.type !== 'success') throw new Error(`Upload ${y}/${m}: ${JSON.stringify(r).slice(0, 200)}`);
};
const token = async (c, name) => /uj_[A-Za-z0-9_-]{40,}/.exec((await c.action('/settings?/createToken', { name })).data)[0];

const chris = new Client(base);
await chris.post('/setup', { name: 'Chris', email: 'chris@example.com', password: 'geheimgeheim1', group: 'Wir zwei' });
const gid = srv.one('select id from groups').id;
await chris.action(`/g/${gid}/settings?/invite`, { uses: '1' });
const sam = new Client(base);
await sam.post(`/invite/${srv.one('select token from invites').token}?/register`, { name: 'Sam', email: 'sam@example.com', password: 'geheimgeheim2' });
const { Y, M, prev } = period;
await up(chris, gid, prev.y, prev.m, await color('#b4532a'), 'Chris Vormonat');
await up(sam, gid, prev.y, prev.m, await color('#3d4f7a', 1200, 1600), 'Sam Vormonat');
// Chris aktuell: links rot, rechts blau (2:1) – für den Test des eigenen Bildausschnitts
const split = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#ff0000' } })
	.composite([{ input: await sharp({ create: { width: 1200, height: 1200, channels: 3, background: '#0000ff' } }).png().toBuffer(), left: 1200, top: 0 }])
	.jpeg()
	.toBuffer();
await up(chris, gid, Y, M, split, 'Chris aktuell');
// Sams aktueller Monat: für Chris erst nach dessen Upload sichtbar – hier ist Chris schon da, also sichtbar
await up(sam, gid, Y, M, await color('#b04a6e'), 'Sam aktuell');
// Verdeckt für Chris: Sam im Monat davor (Chris fehlt)
const hidden = new Date(Y, M - 3, 1);
await up(sam, gid, hidden.getFullYear(), hidden.getMonth() + 1, await color('#00ff00'), 'GEHEIM');
const hiddenPhoto = srv.one("select p.id from photos p join entries e on e.id=p.entry_id where e.title='GEHEIM'").id;
const splitPhoto = srv.one("select p.id from photos p join entries e on e.id=p.entry_id where e.title='Chris aktuell'").id;
// Chris wählt für 1:1 die rechte (blaue) Hälfte
const cr = await chris.action(`/g/${gid}/${Y}/bilderrahmen?/save`, { photoId: splitPhoto, format: '1:1', x: '0.5', y: '0', w: '0.5', h: '1' });
if (cr.type !== 'success') throw new Error(`Ausschnitt: ${JSON.stringify(cr).slice(0, 200)}`);
// zweite Gruppe für Chris
await chris.post('/groups?/create', { name: 'Familie' });

console.log(JSON.stringify({ base, chris: await token(chris, 'HA'), sam: await token(sam, 'HA'), hiddenPhoto, splitPhoto, year: Y, month: M }));
process.stdin.resume();
process.stdin.on('end', () => {
	srv.stop();
	process.exit(0);
});
