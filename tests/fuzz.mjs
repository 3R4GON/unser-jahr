// Fuzzing aller Seiten, Endpunkte und Formular-Aktionen mit bösartigen und zufälligen Eingaben.
// Erwartung: nie ein 5xx, nie ein Stacktrace oder Datenbankfehler in der Antwort, Server bleibt gesund,
// Datenbank bleibt konsistent.
//
//   npm run build && node tests/fuzz.mjs [Anzahl Runden, Standard 1]
import sharp from 'sharp';
import { startServer, Client, makeRunner, assert, eq, period, setupCouple } from './harness.mjs';
import { startImmichMock, KEYS as IMMICH_KEYS } from './immich-mock.mjs';

const t = makeRunner();
const ROUNDS = Number(process.argv[2] ?? 1);
const immich = await startImmichMock({ year: period.Y - 1 });
const srv = await startServer({ UJ_DISABLE_SCHEDULER: '1', IMMICH_URL: immich.base });
const { base } = srv;
const { Y, M } = period;

// reproduzierbarer Zufall
let seed = 20261204;
const rnd = () => {
	seed |= 0;
	seed = (seed + 0x6d2b79f5) | 0;
	let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
	return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};
const pick = (a) => a[Math.floor(rnd() * a.length)];

const NASTY = [
	'',
	' ',
	'0',
	'-1',
	'1e309',
	'-0',
	'NaN',
	'Infinity',
	'null',
	'undefined',
	'true',
	'[]',
	'{}',
	'__proto__',
	'constructor',
	'prototype',
	'toString',
	'../../../../etc/passwd',
	'..%2F..%2F..%2Fetc%2Fpasswd',
	'%00',
	'\u0000',
	'￿',
	'\uD800',
	'<script>alert(1)</script>',
	'"><img src=x onerror=alert(1)>',
	"' OR '1'='1' --",
	'"; DROP TABLE users; --',
	'${7*7}',
	'{{7*7}}',
	'a'.repeat(5000),
	'😀'.repeat(300),
	'\r\nX-Injected: 1',
	'http://169.254.169.254/latest/meta-data/',
	'file:///etc/passwd',
	'javascript:alert(1)',
	'9'.repeat(40),
	'0.000000000000000000001',
	'1:1',
	'2026',
	'13',
	'a/b',
	'%E0%A4%A',
	'\\x00\\x01'
];
/** encodeURIComponent wirft bei einzelnen Surrogaten – dann ungültiges UTF-8 roh senden (auch ein guter Testfall) */
const enc = (v) => {
	try {
		return encodeURIComponent(v);
	} catch {
		return '%ED%A0%80';
	}
};
// echte Immich-IDs, damit auch die Wege bis zu Immich geprüft werden
NASTY.push(...Object.values(immich.ids), immich.album);
const value = () => (rnd() < 0.8 ? pick(NASTY) : Array.from({ length: Math.floor(rnd() * 40) }, () => String.fromCharCode(Math.floor(rnd() * 0xffff))).join(''));

const problems = [];
const STACK = /node_modules|at async |at Object\.|SqliteError|TypeError:|ReferenceError:|RangeError:|\.ts:\d+:\d+/;
async function check(label, res) {
	const body = await res.text().catch(() => '');
	// 502 bei Kacheln ist gewollt: in der Testumgebung gibt es keinen Kachel-Server;
	// bei /immich/ liefert der Test-Immich für Videos kein Rasterbild – 502 ist dort die richtige Antwort
	if (res.status >= 500 && !(res.status === 502 && (label.includes('/api/tiles/') || label.includes('/immich/thumb/')))) problems.push(`${label} → ${res.status}: ${body.slice(0, 160)}`);
	else if (STACK.test(body)) problems.push(`${label} → Stacktrace/Fehlerdetails in der Antwort: ${body.match(STACK)[0]}`);
	return res.status;
}

let token;
try {
	const { chris, sam, gid } = await setupCouple(srv);
	const jpg = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#b4532a' } }).jpeg().toBuffer();
	for (const c of [chris, sam]) {
		const fd = new FormData();
		fd.append('main', new Blob([jpg], { type: 'image/jpeg' }), 'a.jpg');
		await c.action(`/g/${gid}/${Y}/${M}?/upload`, fd);
	}
	const pid = srv.one('select id from photos limit 1').id;
	token = /uj_[A-Za-z0-9_-]{40,}/.exec((await chris.action('/settings?/createToken', { name: 'HA' })).data)[0];
	await chris.action('/settings?/immichSave', { key: IMMICH_KEYS.chris });

	const GET = [
		'/',
		'/login',
		'/setup',
		'/groups',
		'/settings',
		'/passwort/vergessen',
		'/passwort/neu/{x}',
		'/invite/{x}',
		'/g/{gid}',
		'/g/{gid}/{y}',
		'/g/{gid}/{y}/{m}',
		'/g/{gid}/{y}/rueckblick',
		'/g/{gid}/{y}/pdf',
		'/g/{gid}/{y}/karte',
		'/g/{gid}/{y}/kalender',
		'/g/{gid}/{y}/bilderrahmen',
		'/g/{gid}/{y}/bilderrahmen/vorschau/{pid}',
		'/g/{gid}/{y}/kalender/ausschnitte',
		'/g/{gid}/{y}/lieblingsbild',
		'/g/{gid}/{y}/export',
		'/g/{gid}/settings',
		'/api/health',
		'/api/photos/{pid}/{x}',
		'/api/tiles/{x}/{x}/{x}.png',
		'/api/ha/status',
		'/api/ha/photos',
		'/api/ha/photo/{pid}',
		'/immich/assets',
		'/immich/albums',
		'/immich/thumb/{x}',
		'/auth/oidc',
		'/auth/oidc/callback'
	];
	const ACTIONS = {
		'/login': ['default', ['email', 'password', 'next']],
		'/setup': ['default', ['name', 'email', 'password', 'group']],
		'/passwort/vergessen': ['default', ['email']],
		'/passwort/neu/{x}': ['default', ['password', 'repeat']],
		'/invite/{x}': ['register', ['name', 'email', 'password']],
		'/groups': ['create', ['name']],
		'/settings': [
			['notifyPrefs', 'createToken', 'deleteToken', 'addChannel', 'toggleChannel', 'deleteChannel', 'testChannel', 'profile', 'password', 'immichSave', 'albumEnable', 'albumSync', 'albumDisable', 'logoutOthers', 'passkeyDelete'],
			['name', 'id', 'type', 'url', 'topic', 'token', 'secret', 'accent', 'current', 'password', 'repeat', 'channelId', 'reminder', 'uploads', 'key', 'groupId', 'theme']
		],
		'/g/{gid}/settings': [
			['rename', 'setPrompts', 'invite', 'setRole', 'restore', 'purge', 'resetLink', 'revoke'],
			['name', 'uses', 'userId', 'role', 'trashId', 'token', 'prompts', 'confirmName']
		],
		'/g/{gid}/{y}/{m}': [['react', 'comment', 'uncomment', 'remove', 'upload'], ['entryId', 'type', 'text', 'reason', 'title', 'note', 'immichMain', 'immichExtras']],
		'/g/{gid}/{y}/bilderrahmen': [['save', 'reset'], ['photoId', 'format', 'x', 'y', 'w', 'h']],
		'/g/{gid}/{y}/lieblingsbild': ['pick', ['photoId']]
	};
	const ENDPOINTS_POST = ['/g/{gid}/{y}/kalender/pdf', '/api/push'];

	const fill = (p) =>
		p
			.replaceAll('{gid}', rnd() < 0.7 ? gid : enc(value()))
			.replaceAll('{y}', rnd() < 0.7 ? String(Y) : enc(value()))
			.replaceAll('{m}', rnd() < 0.7 ? String(M) : enc(value()))
			.replaceAll('{pid}', rnd() < 0.6 ? pid : enc(value()))
			.replaceAll('{x}', enc(value()));
	const query = () => {
		const q = new URLSearchParams();
		for (let i = Math.floor(rnd() * 4); i > 0; i--) q.append(pick(['format', 'bilder', 'beschnitt', 'group', 'scope', 'caption', 'page', 'fav', 'album', 'year', 'month', 'size', 'w', 'h', 'fit', 'bg', 'crop', 'next', 'extras', 'code', 'state', 'x']), value());
		const s = q.toString();
		return s ? `?${s}` : '';
	};
	const randomFile = () =>
		pick([
			() => new Blob([Buffer.from(Array.from({ length: 2000 }, () => Math.floor(rnd() * 256)))], { type: 'image/jpeg' }),
			() => new Blob([jpg.subarray(0, 300)], { type: 'image/jpeg' }),
			() => new Blob(['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'], { type: 'image/svg+xml' }),
			// PNG-Kopf mit 100000 × 100000 Pixeln
			() => new Blob([Buffer.from('89504e470d0a1a0a0000000d49484452000186a0000186a00806000000', 'hex')], { type: 'image/png' }),
			() => new Blob([Buffer.from('ftypheic', 'latin1')], { type: 'image/heic' }),
			() => new Blob([], { type: 'image/jpeg' })
		])();

	for (let round = 0; round < ROUNDS; round++) {
		console.log(`\nRunde ${round + 1}`);
		await t.test('GET: Seiten und Endpunkte mit manipulierten Pfaden und Parametern', async () => {
			let n = 0;
			for (const p of GET)
				for (let i = 0; i < 12; i++) {
					const url = fill(p) + query();
					const who = pick([chris, sam, new Client(base)]);
					const headers = p.startsWith('/api/ha') ? { authorization: rnd() < 0.5 ? `Bearer ${token}` : `Bearer ${value()}` } : {};
					await check(`GET ${url.slice(0, 120)}`, await who.get(url, headers).catch(async () => fetch(base + url, { headers })));
					n++;
				}
			assert(n > 200);
		});
		await t.test('POST: alle Formular-Aktionen mit zufälligen Feldern', async () => {
			for (const [p, [actions, fields]] of Object.entries(ACTIONS))
				for (let i = 0; i < 15; i++) {
					const action = Array.isArray(actions) ? pick(actions) : actions;
					const fd = new FormData();
					for (const f of fields) if (rnd() < 0.8) fd.append(f, value());
					if (rnd() < 0.3) fd.append(value().slice(0, 50) || 'x', value());
					if (action === 'upload') for (const k of ['main', 'extras', 'extras']) if (rnd() < 0.7) fd.append(k, randomFile(), value().slice(0, 40) || 'f.jpg');
					const url = `${fill(p)}${action === 'default' ? '' : `?/${action}`}`;
					const who = pick([chris, sam, new Client(base)]);
					await check(`POST ${url.slice(0, 100)}`, await fetch(base + url, { method: 'POST', body: fd, redirect: 'manual', headers: { origin: base, cookie: who.cookieHeader?.() ?? `uj_session=${who.cookies?.get('uj_session') ?? ''}`, 'x-sveltekit-action': 'true' } }));
				}
		});
		await t.test('POST: Endpunkte mit Formularen, JSON und Müll', async () => {
			for (const p of ENDPOINTS_POST)
				for (let i = 0; i < 20; i++) {
					const kind = pick(['form', 'json', 'raw']);
					const body =
						kind === 'form'
							? new URLSearchParams(Object.fromEntries(['fuer', 'format', 'bilder', 'land', 'titel', 'besondere', 'karte', 'beschnitt', 'subscription'].map((k) => [k, value()])))
							: kind === 'json'
								? JSON.stringify({ subscription: value(), endpoint: value(), keys: { p256dh: value(), auth: value() } })
								: value();
					const ct = kind === 'form' ? 'application/x-www-form-urlencoded' : kind === 'json' ? 'application/json' : pick(['text/plain', 'application/octet-stream', 'application/json']);
					await check(`POST ${p} (${kind})`, await fetch(base + fill(p), { method: 'POST', body, redirect: 'manual', headers: { origin: base, 'content-type': ct, cookie: `uj_session=${chris.cookies.get('uj_session')}` } }));
				}
		});
	}

	console.log('\nNachher');
	await t.test('keine 5xx, keine Stacktraces', async () => {
		eq(problems.length, 0, `\n  ${[...new Set(problems)].slice(0, 15).join('\n  ')}`);
	});
	await t.test('Server gesund, Datenbank konsistent, Anmeldung klappt weiter', async () => {
		eq((await fetch(`${base}/api/health`)).status, 200);
		eq(srv.one('pragma integrity_check').integrity_check, 'ok');
		eq(srv.q('pragma foreign_key_check').length, 0, 'Fremdschlüssel');
		// Anmeldung per Formular ist nach dem Fuzzing vom IP-Limit gesperrt (gewollt) – also: Sitzung lebt, Daten unverändert
		eq((await chris.get('/settings')).status, 200, 'Sitzung');
		const u = srv.one("select email, name from users where email='chris@example.com'");
		assert(u, 'Chris’ E-Mail wurde verändert');
		const r = await new Client(base).post('/login', { email: 'chris@example.com', password: 'geheimgeheim1' });
		assert(r.status === 429 || (r.status === 303 && !r.headers.get('location').startsWith('/login')), `Login: ${r.status}`);
	});
} finally {
	const failed = t.summary();
	if (failed) console.log('\n--- Server-Log ---\n' + srv.log.slice(-4000));
	srv.stop();
	await immich.stop();
	process.exit(failed ? 1 : 0);
}
