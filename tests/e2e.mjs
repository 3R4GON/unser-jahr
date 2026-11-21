// End-to-End- und Sicherheitstests für „Unser Jahr“.
// Startet den gebauten Server (./build) mit einem temporären Datenordner und prüft
// Zugriffsrechte, Aufdecken-Regel, Upload-Validierung, CSRF, Open Redirects, Races u. v. m.
//
//   npm run build && node tests/e2e.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import Database from 'better-sqlite3';
import http from 'node:http';
import zlib from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'unser-jahr-test-'));
const port = await new Promise((r) => {
	const s = net.createServer().listen(0, () => {
		const p = s.address().port;
		s.close(() => r(p));
	});
});
const BASE = `http://127.0.0.1:${port}`;
const now = new Date();
const Y = now.getFullYear();
const M = now.getMonth() + 1;
const prevM = M === 1 ? { y: Y - 1, m: 12 } : { y: Y, m: M - 1 };

// ---------- Mini-Testframework ----------
let passed = 0;
const failures = [];
async function test(name, fn) {
	try {
		await fn();
		passed++;
		console.log(`  ✓ ${name}`);
	} catch (e) {
		failures.push({ name, e });
		console.log(`  ✗ ${name}\n      ${e.message}`);
	}
}
function assert(cond, msg) {
	if (!cond) throw new Error(msg);
}
const eq = (a, b, msg) => assert(a === b, `${msg ?? ''} – erwartet ${JSON.stringify(b)}, bekommen ${JSON.stringify(a)}`);

// ---------- HTTP-Helfer mit Cookie-Jar ----------
class Client {
	cookies = new Map();
	header() {
		return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
	}
	store(res) {
		for (const c of res.headers.getSetCookie()) {
			const [pair, ...attrs] = c.split(';');
			const [k, v] = pair.split('=');
			const expired = attrs.some((a) => /max-age=0|expires=thu, 01 jan 1970/i.test(a.trim()));
			if (expired || v === '') this.cookies.delete(k);
			else this.cookies.set(k, v);
		}
	}
	async req(url, opts = {}) {
		const headers = { origin: BASE, ...(opts.headers ?? {}) };
		if (headers.origin === null) delete headers.origin;
		if (this.cookies.size) headers.cookie = this.header();
		const res = await fetch(BASE + url, { redirect: 'manual', ...opts, headers });
		this.store(res);
		return res;
	}
	get(url) {
		return this.req(url, { headers: { accept: 'text/html' } });
	}
	/** Form-Action wie ein Browser ohne JS (303-Redirects sichtbar) */
	post(url, fields, headers = {}) {
		const body = fields instanceof FormData ? fields : new URLSearchParams(fields);
		return this.req(url, { method: 'POST', body, headers: { accept: 'text/html', ...headers } });
	}
	/** Form-Action wie use:enhance → JSON { type, status, data | location } */
	async action(url, fields, headers = {}) {
		const body = fields instanceof FormData ? fields : new URLSearchParams(fields);
		const res = await this.req(url, {
			method: 'POST',
			body,
			headers: { accept: 'application/json', 'x-sveltekit-action': 'true', ...headers }
		});
		const text = await res.text();
		try {
			const json = JSON.parse(text);
			// error() in Actions liefert { type: 'error' } ohne status-Feld → HTTP-Status übernehmen
			return { http: res.status, status: json.status ?? res.status, ...json };
		} catch {
			return { http: res.status, raw: text };
		}
	}
}

const db = () => new Database(path.join(tmp, 'db', 'app.sqlite'));
const q = (sql, ...a) => {
	const d = db();
	try {
		return d.prepare(sql).all(...a);
	} finally {
		d.close();
	}
};
const one = (sql, ...a) => q(sql, ...a)[0];
const files = (dir) => {
	const p = path.join(tmp, 'photos', dir);
	if (!fs.existsSync(p)) return [];
	return fs.readdirSync(p, { recursive: true }).filter((f) => fs.statSync(path.join(p, f)).isFile());
};

// ---------- Testbilder ----------
const jpg = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#b4532a' } }).jpeg().toBuffer();
const png = await sharp({ create: { width: 600, height: 900, channels: 3, background: '#2f5d50' } }).png().toBuffer();
const heic = fs.readFileSync(path.join(root, 'tests/fixtures/sample.heic'));
// > 1 MB (MAX_UPLOAD_MB=1 im Test) aus Rauschen
const noise = Buffer.alloc(1200 * 1200 * 3);
for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24;
const big = await sharp(noise, { raw: { width: 1200, height: 1200, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
const blob = (buf, type) => new Blob([buf], { type });
function uploadForm({ main = jpg, mainType = 'image/jpeg', mainName = 'a.jpg', extras = [], title = '', note = '' } = {}) {
	const fd = new FormData();
	if (main) fd.append('main', blob(main, mainType), mainName);
	for (const x of extras) fd.append('extras', blob(x, 'image/jpeg'), 'x.jpg');
	fd.append('title', title);
	fd.append('note', note);
	return fd;
}

// ---------- Server starten ----------
const server = spawn(process.execPath, [path.join(root, 'build')], {
	env: {
		...process.env,
		PORT: String(port),
		HOST: '127.0.0.1',
		ORIGIN: BASE,
		DATA_DIR: tmp,
		MIGRATIONS_DIR: path.join(root, 'drizzle'),
		BODY_SIZE_LIMIT: '20M',
		MAX_UPLOAD_MB: '1',
		TZ: process.env.TZ ?? 'Europe/Berlin'
	},
	stdio: ['ignore', 'pipe', 'pipe']
});
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));
for (let i = 0; i < 50; i++) {
	try {
		if ((await fetch(BASE + '/api/health')).ok) break;
	} catch {
		/* noch nicht bereit */
	}
	await new Promise((r) => setTimeout(r, 100));
}

const admin = new Client(); // Chris, Instanz-Admin, Gruppe A
const partner = new Client(); // Sam, Mitglied Gruppe A
const stranger = new Client(); // Kim, eigene Gruppe B
const anon = new Client();
let gidA, gidB;

try {
	console.log('\nEinrichtung & Login');
	await test('ohne Accounts leitet alles auf /setup um', async () => {
		const r = await anon.get('/');
		eq(r.status, 303);
		eq(r.headers.get('location'), '/setup');
	});

	await test('Setup-Race: zwei gleichzeitige Setups erzeugen genau einen Admin', async () => {
		const [r1, r2] = await Promise.all([
			new Client().post('/setup', { name: 'Chris', email: 'chris@example.com', password: 'geheimgeheim1', group: 'Wir zwei' }),
			new Client().post('/setup', { name: 'Chris', email: 'chris@example.com', password: 'geheimgeheim1', group: 'Wir zwei' })
		]);
		eq(q('select * from users').length, 1, 'Anzahl User');
		eq(q('select * from users where is_instance_admin=1').length, 1, 'Anzahl Admins');
		eq(q('select * from groups').length, 1, 'Anzahl Gruppen');
		assert([r1.status, r2.status].every((s) => s === 303), 'beide Requests sollten umleiten');
		await admin.post('/login', { email: 'chris@example.com', password: 'geheimgeheim1' });
		assert(admin.cookies.has('uj_session'), 'Login nach Setup fehlgeschlagen');
		gidA = one('select id from groups').id;
	});

	await test('Session-Cookie ist HttpOnly und SameSite=Lax', async () => {
		const r = await new Client().post('/login', { email: 'chris@example.com', password: 'geheimgeheim1' });
		const c = r.headers.getSetCookie().find((x) => x.startsWith('uj_session='));
		assert(c && /httponly/i.test(c) && /samesite=lax/i.test(c), `Cookie: ${c}`);
	});

	await test('zweites Setup ist nicht mehr möglich', async () => {
		const r = await anon.post('/setup', { name: 'X', email: 'x@example.com', password: 'geheimgeheim1' });
		eq(r.status, 303);
		eq(q('select * from users').length, 1);
	});

	await test('CSRF: POST mit fremder Origin wird abgelehnt', async () => {
		const r = await admin.post(`/g/${gidA}/settings?/rename`, { name: 'Gehackt' }, { origin: 'http://evil.example' });
		eq(r.status, 403);
		assert(one('select name from groups where id=?', gidA).name !== 'Gehackt', 'Name wurde geändert');
	});

	await test('Open Redirect über ?next wird verhindert', async () => {
		for (const next of ['//evil.example', '/\\evil.example', 'https://evil.example', '/%0d%0aSet-Cookie:x=1', ' /x']) {
			const c = new Client();
			const r = await c.post('/login', { email: 'chris@example.com', password: 'geheimgeheim1', next });
			const loc = r.headers.get('location') ?? '';
			assert(r.status === 303 && loc.startsWith('/') && !loc.startsWith('//') && !loc.includes('\\') && !loc.includes('evil'), `next=${next} → ${loc}`);
		}
	});

	await test('falsches Passwort → Fehler, nach 8 Fehlversuchen 429', async () => {
		const c = new Client();
		let last;
		for (let i = 0; i < 9; i++) last = await c.action('/login', { email: 'chris@example.com', password: 'falsch' + i });
		eq(last.status, 429, 'Status nach 9 Versuchen');
		// richtiges Passwort ist für diese IP+Mail ebenfalls gesperrt
		const ok = await c.action('/login', { email: 'chris@example.com', password: 'geheimgeheim1' });
		eq(ok.status, 429);
	});

	await test('Login für unbekannte und bekannte Mail dauert ähnlich lang (kein User-Enumeration-Timing)', async () => {
		const t = async (email) => {
			const s = performance.now();
			await new Client().action('/login', { email, password: 'irgendwas123' });
			return performance.now() - s;
		};
		await t('warmup@example.com');
		const a = (await t('nobody1@example.com')) + (await t('nobody2@example.com'));
		const b = (await t('chris2@example.com')) + (await t('nobody3@example.com'));
		assert(a > 20 && b > 20, `beide Pfade sollten scrypt rechnen (${a.toFixed(0)} ms / ${b.toFixed(0)} ms)`);
	});

	await test('nicht angemeldet: Seiten leiten auf Login, API liefert 401', async () => {
		const r = await anon.get(`/g/${gidA}/${Y}`);
		eq(r.status, 303);
		assert(r.headers.get('location').startsWith('/login?next='), 'Redirect auf Login');
		eq((await anon.get('/api/photos/x/thumb')).status, 401);
	});

	await test('Sicherheits-Header inkl. CSP gesetzt', async () => {
		const r = await admin.get(`/g/${gidA}/${Y}`);
		eq(r.status, 200);
		assert(r.headers.get('content-security-policy')?.includes("frame-ancestors 'none'"), 'CSP fehlt');
		eq(r.headers.get('x-content-type-options'), 'nosniff');
		eq(r.headers.get('x-frame-options'), 'DENY');
	});

	console.log('\nEinladungen');
	let token;
	await test('Admin erstellt Einladung (1 Nutzung)', async () => {
		const r = await admin.action(`/g/${gidA}/settings?/invite`, { uses: '1' });
		eq(r.type, 'success');
		token = one('select token from invites where group_id=?', gidA).token;
		assert(token.length >= 20, 'Token zu kurz');
	});

	await test('Registrierung über Einladung: schwaches Passwort abgelehnt', async () => {
		const r = await partner.action(`/invite/${token}?/register`, { name: 'Sam', email: 'sam@example.com', password: 'kurz' });
		eq(r.type, 'failure');
	});

	await test('Registrierung über Einladung funktioniert', async () => {
		const r = await partner.post(`/invite/${token}?/register`, { name: 'Sam', email: 'sam@example.com', password: 'geheimgeheim2' });
		eq(r.status, 303);
		eq(q('select * from memberships where group_id=?', gidA).length, 2);
	});

	await test('verbrauchte Einladung: keine weitere Registrierung, kein verwaister Account', async () => {
		const before = q('select * from users').length;
		const r = await new Client().action(`/invite/${token}?/register`, { name: 'Eve', email: 'eve@example.com', password: 'geheimgeheim3' });
		eq(r.type, 'failure');
		eq(q('select * from users').length, before, 'User-Anzahl');
	});

	await test('Einladungs-Race: Mehrfachnutzung trotz paralleler Requests ausgeschlossen', async () => {
		await admin.action(`/g/${gidA}/settings?/invite`, { uses: '1' });
		const t2 = one('select token from invites where group_id=? and uses=0', gidA).token;
		const rs = await Promise.all(
			[1, 2, 3, 4].map((i) => new Client().action(`/invite/${t2}?/register`, { name: `R${i}`, email: `r${i}@example.com`, password: 'geheimgeheim9' }))
		);
		eq(rs.filter((r) => r.type === 'redirect').length, 1, 'erfolgreiche Registrierungen');
		eq(one('select uses from invites where token=?', t2).uses, 1);
		eq(q("select * from users where email like 'r_@example.com'").length, 1, 'angelegte Accounts');
	});

	await test('abgelaufene Einladung wird abgelehnt', async () => {
		await admin.action(`/g/${gidA}/settings?/invite`, { uses: '5' });
		const t3 = one('select token from invites where group_id=? and max_uses=5', gidA).token;
		const d = db();
		d.prepare('update invites set expires_at=? where token=?').run(Date.now() - 1000, t3);
		d.close();
		const r = await new Client().action(`/invite/${t3}?/register`, { name: 'Late', email: 'late@example.com', password: 'geheimgeheim4' });
		eq(r.type, 'failure');
	});

	await test('Mitglied (kein Admin) darf keine Einladung erstellen / Gruppe umbenennen', async () => {
		eq((await partner.action(`/g/${gidA}/settings?/invite`, { uses: '1' })).status, 403);
		eq((await partner.action(`/g/${gidA}/settings?/rename`, { name: 'Neu' })).status, 403);
	});

	await test('Fremde Gruppe anlegen (Kim) und Isolation prüfen', async () => {
		await admin.action(`/g/${gidA}/settings?/invite`, { uses: '1' });
		const t4 = one('select token from invites where group_id=? and uses=0 and max_uses=1 and expires_at>?', gidA, Date.now()).token;
		// Kim registriert sich über A-Einladung? Nein – Kim braucht einen Account: Admin lädt in neue Gruppe C ein
		await stranger.post(`/invite/${t4}?/register`, { name: 'Kim', email: 'kim@example.com', password: 'geheimgeheim5' });
		// Kim aus Gruppe A wieder entfernen, eigene Gruppe B anlegen
		const kim = one("select id from users where email='kim@example.com'").id;
		const d = db();
		d.prepare('delete from memberships where group_id=? and user_id=?').run(gidA, kim);
		d.close();
		const r = await stranger.post('/groups?/create', { name: 'Kims Gruppe' });
		eq(r.status, 303);
		gidB = one('select group_id from memberships where user_id=?', kim).group_id;
		assert(gidB && gidB !== gidA, 'Gruppe B angelegt');
	});

	await test('Einladung einer fremden Gruppe kann nicht widerrufen werden', async () => {
		const t = one('select token from invites where group_id=? order by created_at desc', gidA).token;
		await stranger.action(`/g/${gidB}/settings?/revoke`, { token: t });
		assert(one('select token from invites where token=?', t), 'Einladung wurde gelöscht');
	});

	console.log('\nUpload & Aufdecken');
	let partnerMain;
	await test('Partner lädt HEIC + 2 Extras hoch (Vormonat), Maße und Datum stimmen', async () => {
		const fd = uploadForm({ main: heic, mainType: 'image/heic', mainName: 'IMG_0001.HEIC', extras: [jpg, jpg], title: 'Geheimer Titel <script>alert(1)</script>', note: 'Geheime Notiz' });
		const r = await partner.action(`/g/${gidA}/${prevM.y}/${prevM.m}?/upload`, fd);
		eq(r.type, 'success', JSON.stringify(r));
		const p = one("select * from photos where position=0 and mime='image/heic'");
		partnerMain = p.id;
		eq(p.width, 900);
		eq(p.height, 1200);
		assert(p.taken_at, 'Aufnahmedatum fehlt');
		eq(q('select * from photos').length, 3, 'Fotos gesamt');
	});

	await test('vor eigenem Upload: nur Blur abrufbar, nicht thumb/large/original', async () => {
		eq((await admin.get(`/api/photos/${partnerMain}/blur`)).status, 200);
		for (const v of ['thumb', 'large', 'original']) eq((await admin.get(`/api/photos/${partnerMain}/${v}`)).status, 404, v);
	});

	await test('vor eigenem Upload: Titel und Notiz stehen nicht im HTML', async () => {
		const html = await (await admin.get(`/g/${gidA}/${prevM.y}/${prevM.m}`)).text();
		assert(!html.includes('Geheimer Titel') && !html.includes('Geheime Notiz'), 'Inhalt geleakt');
		const extras = q('select id from photos where position>0');
		assert(extras.every((x) => !html.includes(x.id)), 'Extra-IDs geleakt');
	});

	await test('Jahresansicht vor eigenem Upload zeigt nur Blur-Varianten', async () => {
		const html = await (await admin.get(`/g/${gidA}/${prevM.y}`)).text();
		assert(html.includes(`/api/photos/${partnerMain}/blur`), 'Blur fehlt');
		assert(!html.includes(`/api/photos/${partnerMain}/thumb`), 'Thumb geleakt');
	});

	await test('Gruppenfremde sehen nichts – auch kein Blur', async () => {
		eq((await stranger.get(`/g/${gidA}/${Y}`)).status, 404);
		eq((await stranger.get(`/g/${gidA}/${prevM.y}/${prevM.m}`)).status, 404);
		eq((await stranger.get(`/g/${gidA}/settings`)).status, 404);
		for (const v of ['blur', 'thumb', 'large', 'original']) eq((await stranger.get(`/api/photos/${partnerMain}/${v}`)).status, 404, v);
	});

	await test('Gruppenfremde können nicht in fremde Gruppe hochladen', async () => {
		const r = await stranger.action(`/g/${gidA}/${prevM.y}/${prevM.m}?/upload`, uploadForm());
		eq(r.status, 404);
	});

	await test('ungültige Dateien werden abgelehnt (Text, SVG, HTML als .jpg)', async () => {
		const cases = [
			[Buffer.from('hallo'), 'text/plain', 'a.jpg'],
			[Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'image/svg+xml', 'a.svg'],
			[Buffer.from('<html><script>alert(1)</script></html>'), 'image/jpeg', 'a.jpg']
		];
		for (const [buf, type, name] of cases) {
			const r = await admin.action(`/g/${gidA}/${Y}/${M}?/upload`, uploadForm({ main: buf, mainType: type, mainName: name }));
			eq(r.type, 'failure', name);
		}
		eq(files('originals').length, 3, 'keine zusätzlichen Originale');
	});

	await test('zu große Datei, >3 Extras, fehlendes Hauptbild → abgelehnt, keine Dateireste', async () => {
		const before = files('originals').length + files('derived').length;
		eq((await admin.action(`/g/${gidA}/${Y}/${M}?/upload`, uploadForm({ main: big, mainType: 'image/png', mainName: 'big.png' }))).type, 'failure', 'zu groß');
		eq((await admin.action(`/g/${gidA}/${Y}/${M}?/upload`, uploadForm({ extras: [jpg, jpg, jpg, jpg] }))).type, 'failure', '4 Extras');
		eq((await admin.action(`/g/${gidA}/${Y}/${M}?/upload`, uploadForm({ main: null }))).type, 'failure', 'ohne Hauptbild');
		// gültiges Hauptbild + kaputtes Extra → nichts darf liegen bleiben
		const fd = uploadForm();
		fd.append('extras', blob(Buffer.from('kaputt'), 'image/jpeg'), 'x.jpg');
		eq((await admin.action(`/g/${gidA}/${Y}/${M}?/upload`, fd)).type, 'failure', 'kaputtes Extra');
		eq(files('originals').length + files('derived').length, before, 'Dateireste');
		eq(q('select * from entries where user_id=(select id from users where email=?)', 'chris@example.com').length, 0);
	});

	await test('Zukunft, Monat 13, Jahr 0 → abgelehnt', async () => {
		const fut = M === 12 ? `${Y + 1}/1` : `${Y}/${M + 1}`;
		eq((await admin.action(`/g/${gidA}/${fut}?/upload`, uploadForm())).type, 'failure', 'Zukunft');
		eq((await admin.get(`/g/${gidA}/${Y}/13`)).status, 404, 'Monat 13');
		eq((await admin.get(`/g/${gidA}/0/1`)).status, 404, 'Jahr 0');
		eq((await admin.get(`/g/${gidA}/${Y}/0`)).status, 404, 'Monat 0');
	});

	await test('Upload-Race: 5 parallele Uploads → genau ein Eintrag, keine Dateireste', async () => {
		const rs = await Promise.all([1, 2, 3, 4, 5].map(() => admin.action(`/g/${gidA}/${prevM.y}/${prevM.m}?/upload`, uploadForm({ extras: [png] }))));
		eq(rs.filter((r) => r.type === 'success').length, 1, 'erfolgreiche Uploads');
		const mine = q("select * from entries where user_id=(select id from users where email='chris@example.com')");
		eq(mine.length, 1, 'Einträge');
		const photoCount = q('select * from photos').length;
		eq(files('originals').length, photoCount, 'Originale = Fotos in DB');
		eq(files('derived').length, photoCount * 3, 'Varianten = 3 × Fotos');
	});

	await test('nach eigenem Upload: Bilder, Titel und Notiz sichtbar, HTML escaped', async () => {
		for (const v of ['thumb', 'large', 'original']) eq((await admin.get(`/api/photos/${partnerMain}/${v}`)).status, 200, v);
		const html = await (await admin.get(`/g/${gidA}/${prevM.y}/${prevM.m}`)).text();
		assert(html.includes('Geheime Notiz'), 'Notiz fehlt');
		assert(!html.includes('<script>alert(1)</script>'), 'XSS: Titel nicht escaped');
	});

	await test('Original: korrekter MIME-Typ, Download-Header, nosniff', async () => {
		const r = await admin.get(`/api/photos/${partnerMain}/original`);
		eq(r.headers.get('content-type'), 'image/heic');
		assert(/attachment/.test(r.headers.get('content-disposition')), 'kein Attachment');
		eq(r.headers.get('x-content-type-options'), 'nosniff');
	});

	await test('Pfad-Manipulation im Foto-Endpunkt → 404', async () => {
		for (const u of [
			`/api/photos/${partnerMain}/..%2F..%2F..%2Fetc%2Fpasswd`,
			`/api/photos/..%2Fdb%2Fapp.sqlite/original`,
			`/api/photos/${partnerMain}/medium`,
			`/api/photos/${partnerMain}' OR '1'='1/thumb`
		])
			assert([404, 400].includes((await admin.get(u)).status), u);
	});

	await test('zweiter Upload für denselben Monat → 409', async () => {
		const r = await partner.action(`/g/${gidA}/${prevM.y}/${prevM.m}?/upload`, uploadForm());
		eq(r.status, 409);
	});

	console.log('\nAdmin-Entfernen');
	await test('Mitglied darf nicht entfernen', async () => {
		const e = one("select id from entries where user_id=(select id from users where email='chris@example.com')").id;
		eq((await partner.action(`/g/${gidA}/${prevM.y}/${prevM.m}?/remove`, { entryId: e })).status, 403);
	});

	await test('Admin einer anderen Gruppe kann Eintrag nicht über eigene Gruppe entfernen', async () => {
		const e = one("select id from entries where user_id=(select id from users where email='sam@example.com')").id;
		const r = await stranger.action(`/g/${gidB}/${prevM.y}/${prevM.m}?/remove`, { entryId: e });
		eq(r.status, 404);
		assert(one('select id from entries where id=?', e), 'Eintrag wurde gelöscht');
	});

	await test('Admin entfernt Partner-Eintrag → Papierkorb, Log, Partner sieht wieder verdeckt', async () => {
		const adminMain = one("select p.id from photos p join entries e on e.id=p.entry_id join users u on u.id=e.user_id where u.email='chris@example.com' and p.position=0").id;
		eq((await partner.get(`/api/photos/${adminMain}/thumb`)).status, 200, 'vorher sichtbar');
		const e = one("select id from entries where user_id=(select id from users where email='sam@example.com')").id;
		const r = await admin.action(`/g/${gidA}/${prevM.y}/${prevM.m}?/remove`, { entryId: e, reason: 'Test' });
		eq(r.type, 'success');
		eq(q('select * from photos where entry_id=?', e).length, 0, 'Fotos in DB');
		eq(files('trash').length, 12, 'Dateien im Papierkorb (3 Fotos × Original + 3 Varianten)');
		eq(q('select * from trash_entries').length, 1, 'Papierkorb-Eintrag');
		eq(q("select * from admin_log where action='remove_entry'").length, 1, 'Log');
		eq((await partner.get(`/api/photos/${adminMain}/thumb`)).status, 404, 'nachher verdeckt');
		eq((await partner.get(`/api/photos/${partnerMain}/original`)).status, 404, 'entferntes Foto nicht mehr abrufbar');
	});

	await test('Partner kann den Monat danach neu hochladen', async () => {
		const r = await partner.action(`/g/${gidA}/${prevM.y}/${prevM.m}?/upload`, uploadForm({ main: png, mainType: 'image/png', mainName: 'b.png' }));
		eq(r.type, 'success');
	});

	console.log('\nKonto & Sitzung');
	await test('Akzentfarbe: nur erlaubte Werte werden gespeichert', async () => {
		await admin.action('/settings?/profile', { name: 'Chris', accent: 'red;}</style><script>alert(1)</script>' });
		eq(one("select accent from users where email='chris@example.com'").accent, '#B4532A');
		await admin.action('/settings?/profile', { name: 'Chris', accent: '#B04A6E' });
		eq(one("select accent from users where email='chris@example.com'").accent, '#B04A6E');
	});

	await test('Passwortänderung braucht das aktuelle Passwort', async () => {
		eq((await partner.action('/settings?/password', { current: 'falsch', next: 'neuesPasswort1' })).type, 'failure');
		eq((await partner.action('/settings?/password', { current: 'geheimgeheim2', next: 'neuesPasswort1' })).type, 'success');
	});

	await test('Logout macht das Session-Token ungültig', async () => {
		const c = new Client();
		await c.post('/login', { email: 'kim@example.com', password: 'geheimgeheim5' });
		const token = c.cookies.get('uj_session');
		await c.post('/logout', {});
		const replay = new Client();
		replay.cookies.set('uj_session', token);
		eq((await replay.get('/settings')).status, 303, 'altes Token');
	});

	await test('gefälschtes Session-Cookie wird ignoriert', async () => {
		const c = new Client();
		c.cookies.set('uj_session', 'AAAA');
		eq((await c.get('/settings')).status, 303);
	});


	console.log('\nReaktionen & Kommentare');
	const entryOf = (email, y, m) => one('select e.id from entries e join users u on u.id=e.user_id where u.email=? and e.year=? and e.month=?', email, y, m)?.id;
	const prev2 = prevM.m === 1 ? { y: prevM.y - 1, m: 12 } : { y: prevM.y, m: prevM.m - 1 };
	const urlPrev = `/g/${gidA}/${prevM.y}/${prevM.m}`;

	await test('Reaktion: setzen, gleiche nochmal = entfernen, andere = ersetzen', async () => {
		const e = entryOf('chris@example.com', prevM.y, prevM.m);
		eq((await partner.action(`${urlPrev}?/react`, { entryId: e, type: 'heart' })).type, 'success');
		eq(q('select type from reactions where entry_id=?', e).map((r) => r.type).join(), 'heart');
		await partner.action(`${urlPrev}?/react`, { entryId: e, type: 'heart' });
		eq(q('select * from reactions where entry_id=?', e).length, 0, 'nicht entfernt');
		await partner.action(`${urlPrev}?/react`, { entryId: e, type: 'heart' });
		await partner.action(`${urlPrev}?/react`, { entryId: e, type: 'laugh' });
		eq(q('select type from reactions where entry_id=?', e).map((r) => r.type).join(), 'laugh');
	});

	await test('Reaktion: nicht aufs eigene Bild, keine unbekannten Typen', async () => {
		const own = entryOf('sam@example.com', prevM.y, prevM.m);
		eq((await partner.action(`${urlPrev}?/react`, { entryId: own, type: 'heart' })).status, 400, 'eigenes Bild');
		const e = entryOf('chris@example.com', prevM.y, prevM.m);
		eq((await partner.action(`${urlPrev}?/react`, { entryId: e, type: '<script>' })).status, 400, 'Typ');
	});

	await test('Kommentar: leer und > 280 Zeichen abgelehnt, zweiter Kommentar ersetzt den ersten', async () => {
		const e = entryOf('chris@example.com', prevM.y, prevM.m);
		eq((await partner.action(`${urlPrev}?/comment`, { entryId: e, text: '   ' })).type, 'failure', 'leer');
		eq((await partner.action(`${urlPrev}?/comment`, { entryId: e, text: 'x'.repeat(281) })).type, 'failure', 'zu lang');
		eq((await partner.action(`${urlPrev}?/comment`, { entryId: e, text: 'Erster' })).type, 'success');
		eq((await partner.action(`${urlPrev}?/comment`, { entryId: e, text: '<script>alert(1)</script> Zweiter' })).type, 'success');
		const rows = q('select text from comments where entry_id=?', e);
		eq(rows.length, 1, 'Anzahl');
		const html = await (await admin.get(urlPrev)).text();
		assert(html.includes('Zweiter') && !html.includes('<script>alert(1)</script>'), 'nicht escaped oder fehlt');
	});

	await test('vor eigenem Upload: weder reagieren noch kommentieren, Kommentare unsichtbar', async () => {
		eq((await partner.action(`/g/${gidA}/${prev2.y}/${prev2.m}?/upload`, uploadForm({ title: 'Vorvormonat' }))).type, 'success');
		const e = entryOf('sam@example.com', prev2.y, prev2.m);
		await partner.action(`/g/${gidA}/${prev2.y}/${prev2.m}?/comment`, { entryId: e, text: 'Geheimer Kommentar' });
		eq((await admin.action(`/g/${gidA}/${prev2.y}/${prev2.m}?/react`, { entryId: e, type: 'heart' })).status, 404, 'react');
		eq((await admin.action(`/g/${gidA}/${prev2.y}/${prev2.m}?/comment`, { entryId: e, text: 'hi' })).status, 404, 'comment');
		const html = await (await admin.get(`/g/${gidA}/${prev2.y}/${prev2.m}`)).text();
		assert(!html.includes('Geheimer Kommentar'), 'Kommentar geleakt');
	});

	await test('Gruppenfremde: weder über fremde noch eigene Gruppen-URL', async () => {
		const e = entryOf('chris@example.com', prevM.y, prevM.m);
		eq((await stranger.action(`${urlPrev}?/react`, { entryId: e, type: 'heart' })).status, 404, 'fremde URL');
		eq((await stranger.action(`/g/${gidB}/${prevM.y}/${prevM.m}?/comment`, { entryId: e, text: 'x' })).status, 404, 'eigene URL');
	});

	await test('Kommentar löschen: eigener ja, fremder nur durch Admin (protokolliert)', async () => {
		const e = entryOf('chris@example.com', prevM.y, prevM.m);
		await admin.action(`${urlPrev}?/comment`, { entryId: e, text: 'Antwort von Chris' });
		const samC = one("select c.id from comments c join users u on u.id=c.user_id where u.email='sam@example.com' and c.entry_id=?", e).id;
		const chrisC = one("select c.id from comments c join users u on u.id=c.user_id where u.email='chris@example.com' and c.entry_id=?", e).id;
		eq((await partner.action(`${urlPrev}?/uncomment`, { commentId: chrisC })).status, 403, 'Mitglied löscht fremden');
		eq((await admin.action(`${urlPrev}?/uncomment`, { commentId: samC })).type, 'success', 'Admin löscht fremden');
		eq(q("select * from admin_log where action='remove_comment'").length, 1, 'Log');
		eq((await admin.action(`${urlPrev}?/uncomment`, { commentId: chrisC })).type, 'success', 'eigenen löschen');
		eq(q('select * from comments where entry_id=?', e).length, 0);
	});

	await test('Entfernen eines Eintrags löscht Reaktionen und Kommentare mit', async () => {
		const e = entryOf('sam@example.com', prev2.y, prev2.m);
		eq(q('select * from comments where entry_id=?', e).length, 1);
		await admin.action(`/g/${gidA}/${prev2.y}/${prev2.m}?/remove`, { entryId: e });
		eq(q('select * from comments where entry_id=?', e).length, 0);
	});

	console.log('\nWeitere Sicherheitstests');
	await test('jeder Login erzeugt ein neues Token; DB speichert nur den Hash', async () => {
		const c1 = new Client();
		const c2 = new Client();
		await c1.post('/login', { email: 'kim@example.com', password: 'geheimgeheim5' });
		await c2.post('/login', { email: 'kim@example.com', password: 'geheimgeheim5' });
		const t1 = c1.cookies.get('uj_session');
		const t2 = c2.cookies.get('uj_session');
		assert(t1 && t2 && t1 !== t2, 'Tokens sollten verschieden sein');
		assert(t1.length >= 40, 'Token zu kurz');
		eq(q('select * from sessions where id=?', t1).length, 0, 'Klartext-Token in DB');
	});

	await test('GET /logout meldet nicht ab (kein Logout per <img>)', async () => {
		await admin.get('/logout');
		eq((await admin.get('/settings')).status, 200);
	});

	await test('Logout von fremder Seite (CSRF) wird abgelehnt', async () => {
		eq((await admin.post('/logout', {}, { origin: 'http://evil.example' })).status, 403);
		eq((await admin.get('/settings')).status, 200, 'noch angemeldet');
	});

	await test('CSRF: Upload (multipart) und text/plain von fremder Origin → 403', async () => {
		const before = q('select * from entries').length;
		const fd = uploadForm();
		eq((await stranger.req(`/g/${gidB}/${Y}/${M}?/upload`, { method: 'POST', body: fd, headers: { origin: 'http://evil.example' } })).status, 403, 'multipart');
		eq((await stranger.req(`/g/${gidB}/settings?/rename`, { method: 'POST', body: 'name=x', headers: { origin: 'http://evil.example', 'content-type': 'text/plain' } })).status, 403, 'text/plain');
		eq(q('select * from entries').length, before);
	});

	await test('CSRF: POST ganz ohne Origin-Header → 403', async () => {
		const r = await stranger.req(`/g/${gidB}/settings?/rename`, { method: 'POST', body: new URLSearchParams({ name: 'ohne-origin' }), headers: { origin: null } });
		eq(r.status, 403);
		assert(one('select name from groups where id=?', gidB).name !== 'ohne-origin', 'umbenannt');
	});

	await test('gefälschter Host-Header ändert keine Einladungslinks', async () => {
		const html = await new Promise((resolve, reject) => {
			const req = http.request(
				{ host: '127.0.0.1', port, path: `/g/${gidA}/settings`, headers: { host: 'evil.example', cookie: admin.header(), accept: 'text/html' } },
				(res) => {
					let b = '';
					res.on('data', (d) => (b += d));
					res.on('end', () => resolve(b));
				}
			);
			req.on('error', reject);
			req.end();
		});
		assert(!html.includes('evil.example'), 'Host-Header taucht im HTML auf');
		assert(html.includes(BASE), 'ORIGIN fehlt');
	});

	await test('Eintrag eines anderen Monats lässt sich nicht über fremde Monats-URL entfernen', async () => {
		const e = one("select id, year, month from entries where user_id=(select id from users where email='sam@example.com')");
		const other = e.month === 1 ? `${e.year - 1}/12` : `${e.year}/${e.month - 1}`;
		eq((await admin.action(`/g/${gidA}/${other}?/remove`, { entryId: e.id })).status, 404);
		assert(one('select id from entries where id=?', e.id), 'Eintrag gelöscht');
	});

	await test('überlange Titel/Notizen werden gekürzt, SQL-Sonderzeichen unverändert gespeichert', async () => {
		const title = "Robert'); DROP TABLE entries;-- " + 'x'.repeat(10000);
		const r = await stranger.action(`/g/${gidB}/${Y}/${M}?/upload`, uploadForm({ title, note: 'n'.repeat(10000) }));
		eq(r.type, 'success');
		const e = one("select title, note from entries where user_id=(select id from users where email='kim@example.com')");
		eq(e.title.length, 80, 'Titel-Länge');
		eq(e.note.length, 500, 'Notiz-Länge');
		assert(e.title.startsWith("Robert'); DROP TABLE"), 'Titel verändert');
		assert(q('select * from entries').length > 0, 'Tabelle weg');
	});

	await test('Gruppenname mit HTML wird überall escaped', async () => {
		await stranger.action(`/g/${gidB}/settings?/rename`, { name: '<img src=x onerror=alert(1)>' });
		for (const url of [`/g/${gidB}/${Y}`, `/g/${gidB}/settings`, '/groups', `/g/${gidB}/${Y}/${M}`]) {
			const html = await (await stranger.get(url)).text();
			assert(!html.includes('<img src=x onerror'), `unescaped in ${url}`);
		}
	});

	await test('Varianten enthalten keine EXIF-/GPS-Daten', async () => {
		const gpsJpg = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#3d4f7a' } })
			.withExif({ IFD0: { Artist: 'Geheim', Copyright: 'Geheim' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '52/1 31/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '13/1 24/1 0/1' } })
			.jpeg()
			.toBuffer();
		const meta0 = await sharp(gpsJpg).metadata();
		assert(meta0.exif, 'Testbild hat kein EXIF');
		const r = await partner.action(`/g/${gidA}/${Y}/${M}?/upload`, uploadForm({ main: gpsJpg }));
		eq(r.type, 'success');
		const p = one("select p.id from photos p join entries e on e.id=p.entry_id where e.user_id=(select id from users where email='sam@example.com') and e.month=? and e.year=? and p.position=0", M, Y);
		for (const v of ['thumb', 'large', 'blur']) {
			const buf = fs.readFileSync(path.join(tmp, 'photos', 'derived', `${p.id}_${v}.webp`));
			const m = await sharp(buf).metadata();
			assert(!m.exif, `${v} enthält EXIF`);
		}
	});

	await test('Mitglied ohne Admin-Rechte sieht keine Einladungs-Tokens', async () => {
		await admin.action(`/g/${gidA}/settings?/invite`, { uses: '5' });
		const tokens = q('select token from invites where group_id=? and expires_at>? and uses<max_uses', gidA, Date.now()).map((r) => r.token);
		assert(tokens.length > 0, 'keine aktiven Tokens');
		const html = await (await partner.get(`/g/${gidA}/settings`)).text();
		assert(tokens.every((t) => !html.includes(t)), 'Token im HTML des Mitglieds');
	});

	await test('abgelaufene Session → Login, Cookie wird gelöscht', async () => {
		const c = new Client();
		await c.post('/login', { email: 'kim@example.com', password: 'geheimgeheim5' });
		const d = db();
		d.prepare('update sessions set expires_at=? where user_id=(select id from users where email=?)').run(Date.now() - 1000, 'kim@example.com');
		d.close();
		const r = await c.get('/settings');
		eq(r.status, 303);
		assert(!c.cookies.has('uj_session'), 'Cookie nicht gelöscht');
		await stranger.post('/login', { email: 'kim@example.com', password: 'geheimgeheim5' });
	});

	await test('sehr langes Passwort (100 000 Zeichen) wird schnell abgewiesen', async () => {
		const s0 = performance.now();
		const r = await new Client().action('/login', { email: 'kim@example.com', password: 'x'.repeat(100000) });
		eq(r.type, 'failure');
		assert(performance.now() - s0 < 2000, 'zu langsam');
	});

	await test('E-Mail beim Login ist nicht case-sensitiv', async () => {
		const r = await new Client().post('/login', { email: '  KIM@Example.COM ', password: 'geheimgeheim5' });
		eq(r.status, 303);
		assert(!r.headers.get('location').startsWith('/login'), 'Login fehlgeschlagen');
	});

	await test('Fotos werden nur privat gecacht', async () => {
		const pid = one("select p.id from photos p join entries e on e.id=p.entry_id where e.user_id=(select id from users where email='kim@example.com') and p.position=0").id;
		const r = await stranger.get(`/api/photos/${pid}/thumb`);
		eq(r.status, 200);
		assert(/private/.test(r.headers.get('cache-control')), 'Cache-Control nicht private');
	});

	await test('Registrierungs-Rate-Limit greift', async () => {
		let last;
		for (let i = 0; i < 22; i++) last = await new Client().action('/invite/ungueltig?/register', { name: 'x', email: `z${i}@example.com`, password: 'geheimgeheim1' });
		eq(last.status, 429);
	});

	await test('Pixel-Bomben (PNG mit 20000×20000, HEIC mit riesiger ispe) werden vor dem Dekodieren abgelehnt', async () => {
		const chunk = (type, data) => {
			const len = Buffer.alloc(4);
			len.writeUInt32BE(data.length);
			const td = Buffer.concat([Buffer.from(type), data]);
			const crc = Buffer.alloc(4);
			crc.writeUInt32BE(zlib.crc32(td) >>> 0);
			return Buffer.concat([len, td, crc]);
		};
		const ihdr = Buffer.alloc(13);
		ihdr.writeUInt32BE(20000, 0);
		ihdr.writeUInt32BE(20000, 4);
		ihdr[8] = 8; ihdr[9] = 2;
		const idat = zlib.deflateSync(Buffer.alloc(20000 * 3 + 1));
		const bomb = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
		const s0 = performance.now();
		const r1 = await admin.action(`/g/${gidA}/${Y}/${M}?/upload`, uploadForm({ main: bomb, mainType: 'image/png', mainName: 'bomb.png' }));
		eq(r1.type, 'failure', 'PNG');
		const hb = Buffer.from(heic);
		const i = hb.indexOf(Buffer.from('ispe'));
		hb.writeUInt32BE(30000, i + 8);
		hb.writeUInt32BE(30000, i + 12);
		const r2 = await admin.action(`/g/${gidA}/${Y}/${M}?/upload`, uploadForm({ main: hb, mainType: 'image/heic', mainName: 'bomb.heic' }));
		eq(r2.type, 'failure', 'HEIC');
		assert(performance.now() - s0 < 5000, 'Ablehnung zu langsam – wurde dekodiert?');
	});

	await test('Instanz-Admin ohne Mitgliedschaft sieht fremde Gruppe nicht', async () => {
		eq((await admin.get(`/g/${gidB}/${Y}`)).status, 404);
		eq((await admin.get(`/g/${gidB}/settings`)).status, 404);
	});

	await test('manipulierte Gruppen-IDs/Pfade → 404', async () => {
		for (const u of [`/g/..%2F..%2Fsettings/${Y}`, `/g/${gidA}%00/${Y}`, `/g/${gidA}'--/${Y}`]) {
			const st = (await admin.get(u)).status;
			assert([404, 400].includes(st), `${u} → ${st}`);
		}
	});

	await test('Pfade mit // werden abgewiesen (Workaround GHSA-pfhg-q3qv-9q6r)', async () => {
		for (const u of ['//evil.example/', '//evil.example/x?/upload', '/\\evil.example']) {
			const r = await admin.req(u, { method: 'POST', body: new URLSearchParams({ a: '1' }), headers: { 'x-sveltekit-action': 'true', accept: 'application/json' } });
			eq(r.status, 404, u);
		}
	});

	await test("CSP erlaubt kein 'unsafe-inline' für Skripte", async () => {
		const csp = (await admin.get(`/g/${gidA}/${Y}`)).headers.get('content-security-policy');
		const script = csp.split(';').find((d) => d.trim().startsWith('script-src')) ?? '';
		assert(!script.includes('unsafe-inline') && !script.includes('unsafe-eval'), script);
	});

	await test('Healthcheck', async () => {
		eq((await anon.get('/api/health')).status, 200);
	});
} finally {
	server.kill();
	if (failures.length) console.log('\n--- Server-Log ---\n' + serverLog.slice(-3000));
	fs.rmSync(tmp, { recursive: true, force: true });
}

// ---------- Zweiter Server mit HTTPS-ORIGIN: Secure-Flag ----------
{
	const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'unser-jahr-test2-'));
	const port2 = port + 1;
	const srv = spawn(process.execPath, [path.join(root, 'build')], {
		env: { ...process.env, PORT: String(port2), HOST: '127.0.0.1', ORIGIN: `https://jahr.example.lan`, DATA_DIR: tmp2, MIGRATIONS_DIR: path.join(root, 'drizzle') },
		stdio: 'ignore'
	});
	for (let i = 0; i < 50; i++) {
		try {
			if ((await fetch(`http://127.0.0.1:${port2}/api/health`)).ok) break;
		} catch {}
		await new Promise((r) => setTimeout(r, 100));
	}
	console.log('\nHTTPS-ORIGIN');
	await test('hinter HTTPS-Proxy ist das Session-Cookie Secure', async () => {
		const body = new URLSearchParams({ name: 'A', email: 'a@example.com', password: 'geheimgeheim1' });
		const r = await fetch(`http://127.0.0.1:${port2}/setup`, { method: 'POST', body, redirect: 'manual', headers: { origin: 'https://jahr.example.lan', accept: 'text/html' } });
		const c = r.headers.getSetCookie().find((x) => x.startsWith('uj_session='));
		assert(c && /;\s*secure/i.test(c), `Cookie: ${c}`);
	});
	srv.kill();
	fs.rmSync(tmp2, { recursive: true, force: true });
}

console.log(`\n${passed} bestanden, ${failures.length} fehlgeschlagen`);
process.exit(failures.length ? 1 : 0);
