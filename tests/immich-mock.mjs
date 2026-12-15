// Minimaler Immich-Server für Tests – nur die Endpunkte, die Unser Jahr nutzt.
// Mit mock.mode lassen sich bösartige/kaputte Antworten erzwingen.
import http from 'node:http';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { freePort } from './harness.mjs';

const uuid = () => crypto.randomUUID();
const jpeg = (color, w = 800, h = 600) =>
	sharp({ create: { width: w, height: h, channels: 3, background: color } }).jpeg().toBuffer();

/**
 * Bibliotheken pro Schlüssel. Datumsangaben als localDateTime (Immich: Aufnahmezeit, lokal).
 * `copied` hat ein falsches Datum (Kopie) – gehört inhaltlich in einen anderen Monat.
 */
export async function startImmichMock({ year }) {
	const assets = new Map(); // id → { owner, type, name, date, favorite, album, buf }
	const add = async (owner, o) => {
		const id = uuid();
		assets.set(id, { owner, type: 'IMAGE', favorite: false, album: null, ...o, buf: o.buf ?? (await jpeg(o.color ?? '#c0392b')) });
		return id;
	};
	const album = uuid();
	const ids = {
		// Ort nur in Immich (z. B. Sidecar/nachgetragen), nicht in der Datei
		march1: await add('chris', { name: 'IMG_0301.jpg', date: `${year}-03-05T10:00:00.000Z`, color: '#ff0000', exifInfo: { latitude: 53.551086, longitude: 9.993682, dateTimeOriginal: `${year}-03-05T10:00:00.000Z` } }),
		march2: await add('chris', { name: 'IMG_0302.jpg', date: `${year}-03-20T18:30:00.000Z`, favorite: true, album, color: '#00ff00', exifInfo: { latitude: 999, longitude: 'x', dateTimeOriginal: 'kaputt' } }),
		// 1. März 00:30 Ortszeit = 28./29. Feb UTC – muss trotzdem zum März zählen
		marchEarly: await add('chris', { name: 'IMG_0300.jpg', date: `${year}-02-28T23:30:00.000Z`, color: '#ffff00' }),
		// Datei hat eigenes GPS (München), Immich meint Hamburg → Datei gewinnt
		april: await add('chris', {
			name: 'IMG_0401.heic.jpg',
			date: `${year}-04-02T12:00:00.000Z`,
			exifInfo: { latitude: 53.55, longitude: 9.99 },
			buf: await sharp({ create: { width: 800, height: 600, channels: 3, background: '#0000ff' } })
				.jpeg()
				.withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '48/1 8/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '11/1 34/1 0/1' } })
				.toBuffer()
		}),
		copied: await add('chris', { name: 'Kopie von Urlaub.jpg', date: `${year + 1}-01-15T09:00:00.000Z`, color: '#ff00ff' }),
		video: await add('chris', { type: 'VIDEO', name: 'clip.mp4', date: `${year}-03-10T10:00:00.000Z`, buf: Buffer.from('nicht wirklich ein Video') }),
		notImage: await add('chris', { name: 'evil.jpg', date: `${year}-05-01T10:00:00.000Z`, buf: Buffer.from('<?php system($_GET[1]); ?>'.padEnd(200, ' ')) }),
		// zwei Fotos mit identischer Aufnahmezeit und Größe → nicht eindeutig
		dupA: await add('chris', { name: 'BURST_1.jpg', date: `${year}-06-01T10:00:00.000Z`, exifInfo: { latitude: 50.1, longitude: 8.6 } }),
		dupB: await add('chris', { name: 'BURST_2.jpg', date: `${year}-06-01T10:00:00.000Z`, exifInfo: { latitude: 51.2, longitude: 6.7 } }),
		sam: await add('sam', { name: 'SAM_1.jpg', date: `${year}-03-07T10:00:00.000Z`, color: '#00ffff' })
	};
	for (let i = 0; i < 70; i++) await add('chris', { name: `OLD_${i}.jpg`, date: `${year - 1}-06-${String((i % 28) + 1).padStart(2, '0')}T10:00:00.000Z`, color: '#888888' });

	const keys = {
		'chris-key-0123456789abcdef': { owner: 'chris', perms: 'all' },
		'sam-key-0123456789abcdef00': { owner: 'sam', perms: 'all' },
		'noalbum-key-0123456789abcd': { owner: 'chris', perms: 'noalbum' },
		'readonly-key-0123456789abc': { owner: 'sam', perms: 'readonly' }
	};

	const userIds = { chris: uuid(), sam: uuid() };
	const mock = { mode: 'normal', requests: [], ids, album, assets, albums: new Map(), uploads: [], userIds, port: 0, base: '', server: null };
	const send = (res, status, body, type = 'application/json') => {
		res.writeHead(status, { 'content-type': type });
		res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
	};

	mock.server = http.createServer(async (req, res) => {
		const url = new URL(req.url, 'http://x');
		const chunks = [];
		for await (const c of req) chunks.push(c);
		const raw = Buffer.concat(chunks);
		const isJson = (req.headers['content-type'] ?? '').includes('json');
		const body = isJson ? raw.toString('utf8') : '';
		const key = req.headers['x-api-key'];
		mock.requests.push({ method: req.method, path: url.pathname, search: url.search, key, body: body ? JSON.parse(body) : null });
		const k = keys[key];
		if (!k) return send(res, 401, { message: 'Invalid API key' });
		const deny = (perm) => (k.perms === 'readonly' && !['asset.read', 'asset.view', 'asset.download', 'album.read'].includes(perm) ? (send(res, 403, { message: `Missing required permission: ${perm}` }), true) : false);
		const me = userIds[k.owner];

		if (mock.mode === 'redirect') {
			res.writeHead(302, { location: `${mock.base}/stolen?x=1` });
			return res.end();
		}
		if (mock.mode === 'html') return send(res, 200, '<html>Proxy-Fehlerseite</html>', 'text/html');
		if (mock.mode === 'badjson') return send(res, 200, '{"assets": [', 'application/json');
		if (mock.mode === 'down') return req.socket.destroy();

		let m;
		if (req.method === 'POST' && url.pathname === '/api/search/metadata') {
			const q = JSON.parse(body);
			let list = [...assets.entries()].filter(([, a]) => a.owner === k.owner && (!q.type || a.type === q.type || mock.mode === 'leakvideo'));
			if (q.takenAfter) list = list.filter(([, a]) => a.date >= q.takenAfter);
			if (q.takenBefore) list = list.filter(([, a]) => a.date <= q.takenBefore);
			if (q.isFavorite) list = list.filter(([, a]) => a.favorite);
			if (q.albumIds) list = list.filter(([, a]) => q.albumIds.includes(a.album));
			if (q.originalFileName) list = list.filter(([, a]) => a.name.toLowerCase().includes(String(q.originalFileName).toLowerCase()));
			list.sort((a, b) => (a[1].date < b[1].date ? 1 : -1));
			const size = q.size ?? 250, page = q.page ?? 1;
			const items = list.slice((page - 1) * size, page * size).map(([id, a]) => ({
				id,
				type: a.type,
				originalFileName: mock.mode === 'evilnames' ? '../../<script>alert(1)</script>\n.jpg' : a.name,
				localDateTime: new Date(a.date).toLocaleString('sv-SE', { timeZone: 'Europe/Berlin' }).replace(' ', 'T') + '.000Z',
				fileCreatedAt: a.date,
				isFavorite: a.favorite
			}));
			if (mock.mode === 'evilnames') items.push({ id: '../../etc/passwd', type: 'IMAGE' }, { id: 42 }, null);
			return send(res, 200, { albums: { items: [] }, assets: { total: list.length, count: items.length, items, nextPage: page * size < list.length ? String(page + 1) : null } });
		}
		if (req.method === 'GET' && url.pathname === '/api/albums') {
			if (k.perms === 'noalbum') return send(res, 403, { message: 'Missing permission: album.read' });
			return send(res, 200, [{ id: album, albumName: 'Urlaub', assetCount: 1 }, { id: 'kaputt', albumName: 'x' }]);
		}
		// ---------- Album-Endpunkte (gemeinsames Album) ----------
		if (req.method === 'GET' && url.pathname === '/api/users/me') {
			if (deny('user.read')) return;
			return send(res, 200, { id: me, email: `${k.owner}@example.com`, name: k.owner });
		}
		if (req.method === 'POST' && url.pathname === '/api/assets') {
			if (deny('asset.upload')) return;
			const form = await new Response(raw, { headers: { 'content-type': req.headers['content-type'] } }).formData();
			const file = form.get('assetData');
			if (!(file instanceof Blob) || !form.get('deviceAssetId') || !form.get('deviceId') || !form.get('fileCreatedAt') || !form.get('fileModifiedAt'))
				return send(res, 400, { message: 'missing fields' });
			const buf = Buffer.from(await file.arrayBuffer());
			const sum = crypto.createHash('sha1').update(buf).digest('hex');
			const dup = [...assets.entries()].find(([, a]) => a.owner === k.owner && a.sha1 === sum);
			if (dup) return send(res, 200, { id: dup[0], status: 'duplicate' });
			const id = uuid();
			assets.set(id, { owner: k.owner, type: 'IMAGE', name: file.name ?? 'upload.jpg', date: String(form.get('fileCreatedAt')), buf, sha1: sum, uploaded: true });
			mock.uploads.push({ id, owner: k.owner, name: file.name, deviceAssetId: String(form.get('deviceAssetId')) });
			return send(res, 201, { id, status: 'created' });
		}
		if (req.method === 'POST' && url.pathname === '/api/albums') {
			if (deny('album.create')) return;
			const q = JSON.parse(body);
			const id = uuid();
			mock.albums.set(id, { owner: k.owner, name: q.albumName, description: q.description, users: new Set(), assets: new Set() });
			return send(res, 201, { id, albumName: q.albumName });
		}
		if ((m = /^\/api\/albums\/([^/]+)(\/users|\/assets)?$/.exec(url.pathname))) {
			const al = mock.albums.get(m[1]);
			const can = al && (al.owner === k.owner || al.users.has(me));
			if (!can) return send(res, 400, { message: 'Not found or no album.read access' });
			if (req.method === 'GET') return send(res, 200, { id: m[1], ownerId: userIds[al.owner], owner: { id: userIds[al.owner] }, albumUsers: [...al.users].map((u) => ({ user: { id: u }, role: 'editor' })) });
			if (m[2] === '/users' && req.method === 'PUT') {
				if (deny('albumUser.create')) return;
				if (al.owner !== k.owner) return send(res, 403, { message: 'not owner' });
				for (const u of JSON.parse(body).albumUsers) {
					if (al.users.has(u.userId)) return send(res, 400, { message: 'User already added' });
					al.users.add(u.userId);
				}
				return send(res, 200, { id: m[1] });
			}
			if (m[2] === '/assets' && req.method === 'PUT') {
				if (deny('albumAsset.create')) return;
				return send(res, 200, JSON.parse(body).ids.map((id) => {
					const a = assets.get(id);
					if (!a || a.owner !== k.owner) return { id, success: false, error: 'no_permission' };
					if (al.assets.has(id)) return { id, success: false, error: 'duplicate' };
					al.assets.add(id);
					return { id, success: true };
				}));
			}
			if (m[2] === '/assets' && req.method === 'DELETE') {
				if (deny('albumAsset.delete')) return;
				return send(res, 200, JSON.parse(body).ids.map((id) => ({ id, success: al.assets.delete(id) })));
			}
		}
		if ((m = /^\/api\/assets\/([^/]+)(\/thumbnail|\/original)?$/.exec(url.pathname))) {
			const a = assets.get(m[1]);
			if (!a || a.owner !== k.owner) return send(res, 404, { message: 'Not found' });
			if (!m[2]) return send(res, 200, { id: mock.mode === 'wrongid' ? uuid() : m[1], type: a.type, originalFileName: a.name, ...(a.exifInfo ? { exifInfo: { exifImageWidth: 800, exifImageHeight: 600, ...a.exifInfo } } : {}) });
			if (m[2] === '/thumbnail') {
				if (mock.mode === 'svgthumb') return send(res, 200, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'image/svg+xml');
				return send(res, 200, await sharp(a.buf).resize(250).webp().toBuffer().catch(() => a.buf), 'image/webp');
			}
			if (mock.mode === 'huge') {
				res.writeHead(200, { 'content-type': 'image/jpeg' });
				const chunk = Buffer.alloc(256 * 1024, 0xff);
				for (let i = 0; i < 40 && !res.destroyed; i++) await new Promise((r) => res.write(chunk, r));
				return res.end();
			}
			return send(res, 200, a.buf, 'application/octet-stream');
		}
		send(res, 404, { message: 'Not found' });
	});
	mock.port = await freePort();
	mock.base = `http://127.0.0.1:${mock.port}`;
	await new Promise((r) => mock.server.listen(mock.port, '127.0.0.1', r));
	mock.stop = () => new Promise((r) => mock.server.close(r));
	return mock;
}

export const KEYS = { chris: 'chris-key-0123456789abcdef', sam: 'sam-key-0123456789abcdef00', noalbum: 'noalbum-key-0123456789abcd', readonly: 'readonly-key-0123456789abc' };
