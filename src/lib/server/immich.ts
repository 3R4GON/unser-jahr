/**
 * Bilder aus Immich übernehmen.
 *
 * Der Server spricht mit Immich, nicht der Browser: Die Adresse legt der Admin fest (IMMICH_URL),
 * jede Person hinterlegt ihren eigenen API-Schlüssel. Der Schlüssel liegt verschlüsselt in der
 * Datenbank und geht nie an den Browser. Asset-IDs werden als UUID geprüft, Antworten auf Typ,
 * Größe und Aufbau – ein falscher Server führt zu einer Fehlermeldung, nicht zu einem Absturz.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { db, schema } from './db';
import { config } from './config';

export class ImmichError extends Error {
	/** HTTP-Status für unsere Endpunkte: 404 = gibt es (für dich) nicht, 502 = Immich antwortet falsch/gar nicht */
	constructor(message: string, readonly status = 502) {
		super(message);
	}
}

/** Basisadresse ohne „/“ und ohne „/api“ am Ende – oder null, wenn nicht (gültig) eingerichtet */
export const immichBase = (() => {
	const raw = (process.env.IMMICH_URL ?? '').trim();
	if (!raw) return null;
	try {
		const u = new URL(raw);
		if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new Error();
		return u.href.replace(/\/+$/, '').replace(/\/api$/, '');
	} catch {
		console.error('IMMICH_URL ist keine gültige http(s)-Adresse – Immich-Import ist abgeschaltet.');
		return null;
	}
})();

export const immichEnabled = () => immichBase !== null;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isAssetId = (s: unknown): s is string => typeof s === 'string' && UUID.test(s);

// ---------- Schlüssel verschlüsselt speichern ----------

let secretCache: Buffer | null = null;
function secret() {
	if (secretCache) return secretCache;
	const file = path.join(path.dirname(config.dbPath), 'secret.key');
	try {
		secretCache = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
	} catch {
		const key = crypto.randomBytes(32);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		try {
			fs.writeFileSync(file, key.toString('base64'), { mode: 0o600, flag: 'wx' });
			secretCache = key;
		} catch {
			// gleichzeitig angelegt – die vorhandene Datei gilt
			secretCache = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
		}
	}
	if (secretCache.length !== 32) throw new Error('secret.key ist beschädigt (erwartet 32 Byte).');
	return secretCache;
}

function encrypt(plain: string) {
	const iv = crypto.randomBytes(12);
	const c = crypto.createCipheriv('aes-256-gcm', secret(), iv);
	const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
	return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}

function decrypt(stored: string) {
	const [v, iv, tag, enc] = stored.split(':');
	if (v !== 'v1') throw new Error('unbekanntes Format');
	const d = crypto.createDecipheriv('aes-256-gcm', secret(), Buffer.from(iv, 'base64'));
	d.setAuthTag(Buffer.from(tag, 'base64'));
	return Buffer.concat([d.update(Buffer.from(enc, 'base64')), d.final()]).toString('utf8');
}

/** Immich-Schlüssel: Buchstaben, Ziffern, wenige Sonderzeichen – keine Zeilenumbrüche (Header-Injection) */
export const looksLikeKey = (k: string) => /^[A-Za-z0-9_\-.=+/]{20,200}$/.test(k);

/** verbunden = Schlüssel vorhanden und mit der aktuellen secret.key lesbar */
export const hasKey = (userId: string) => keyOf(userId) !== null;

export function keyOf(userId: string): string | null {
	const row = db.select().from(schema.immichKeys).where(eq(schema.immichKeys.userId, userId)).get();
	if (!row) return null;
	try {
		return decrypt(row.keyEnc);
	} catch {
		return null; // secret.key fehlt/gewechselt → neu verbinden
	}
}

export function saveKey(userId: string, key: string) {
	const keyEnc = encrypt(key);
	db.insert(schema.immichKeys)
		.values({ userId, keyEnc, createdAt: new Date() })
		.onConflictDoUpdate({ target: schema.immichKeys.userId, set: { keyEnc, createdAt: new Date(), immichUserId: null } })
		.run();
}

export function removeKey(userId: string) {
	db.delete(schema.immichKeys).where(eq(schema.immichKeys.userId, userId)).run();
}

// ---------- HTTP ----------

const JSON_MAX = 4 * 1024 * 1024;
const THUMB_MAX = 8 * 1024 * 1024;

async function request(
	key: string,
	p: string,
	init: { method?: string; body?: unknown; form?: FormData; maxBytes: number; timeoutMs?: number; notFound?: string }
) {
	if (!immichBase) throw new ImmichError('Immich ist nicht eingerichtet.');
	let res: Response;
	try {
		res = await fetch(immichBase + p, {
			method: init.method ?? 'GET',
			headers: { 'x-api-key': key, accept: '*/*', ...(init.body ? { 'content-type': 'application/json' } : {}) },
			body: init.form ?? (init.body ? JSON.stringify(init.body) : undefined),
			redirect: 'manual',
			signal: AbortSignal.timeout(init.timeoutMs ?? 15_000)
		});
	} catch {
		throw new ImmichError('Immich ist nicht erreichbar.');
	}
	if (res.status === 401) throw new ImmichError('Immich hat den Schlüssel abgelehnt – bitte in den Einstellungen neu verbinden.');
	if (res.status === 403) throw new ImmichError('Dem Immich-Schlüssel fehlt eine Berechtigung (siehe Einstellungen).');
	if (res.status === 404 || (res.status === 400 && init.notFound))
		throw new ImmichError(init.notFound ?? 'Unter IMMICH_URL antwortet kein Immich-Server.', init.notFound ? 404 : 502);
	if (res.status === 204) return { buf: Buffer.alloc(0), type: '' };
	if (!res.ok || !res.body) throw new ImmichError(`Immich antwortet mit einem Fehler (${res.status}).`);
	const declared = Number(res.headers.get('content-length') ?? 0);
	if (declared > init.maxBytes) throw new ImmichError('Die Antwort von Immich ist zu groß.');
	const chunks: Buffer[] = [];
	let size = 0;
	try {
		for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
			size += c.length;
			if (size > init.maxBytes) throw new ImmichError('Die Antwort von Immich ist zu groß.');
			chunks.push(Buffer.from(c));
		}
	} catch (e) {
		if (e instanceof ImmichError) throw e;
		throw new ImmichError('Die Verbindung zu Immich ist abgebrochen.');
	}
	return { buf: Buffer.concat(chunks), type: res.headers.get('content-type') ?? '' };
}

const GONE = 'Das Bild gibt es in Immich nicht (mehr).';

async function json(key: string, p: string, body?: unknown, notFound?: string): Promise<unknown> {
	const { buf, type } = await request(key, p, { method: body ? 'POST' : 'GET', body, maxBytes: JSON_MAX, notFound });
	if (!type.includes('json')) throw new ImmichError('Unter IMMICH_URL antwortet kein Immich-Server.');
	try {
		return JSON.parse(buf.toString('utf8'));
	} catch {
		throw new ImmichError('Unter IMMICH_URL antwortet kein Immich-Server.');
	}
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const cleanName = (s: unknown) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f/\\]/g, '').slice(0, 120) : '') || 'immich.jpg';

// ---------- API ----------

export type ImmichAsset = { id: string; name: string; date: string | null; favorite: boolean };

/** Bilder suchen: mit Zeitraum nach Aufnahmedatum, sonst die ganze Bibliothek – neueste zuerst */
export async function searchAssets(
	key: string,
	o: { from?: Date; to?: Date; page: number; favorites?: boolean; albumId?: string; size?: number }
): Promise<{ items: ImmichAsset[]; nextPage: number | null }> {
	const body: Record<string, unknown> = { type: 'IMAGE', page: o.page, size: o.size ?? 60, order: 'desc' };
	if (o.from) body.takenAfter = o.from.toISOString();
	if (o.to) body.takenBefore = new Date(o.to.getTime() - 1).toISOString();
	if (o.favorites) body.isFavorite = true;
	if (o.albumId && isAssetId(o.albumId)) body.albumIds = [o.albumId];
	const r = await json(key, '/api/search/metadata', body);
	const assets = isObj(r) && isObj(r.assets) ? r.assets : null;
	if (!assets || !Array.isArray(assets.items)) throw new ImmichError('Unerwartete Antwort von Immich.');
	const items = assets.items
		.filter((a): a is Record<string, unknown> => isObj(a) && isAssetId(a.id) && (a.type === undefined || a.type === 'IMAGE'))
		.slice(0, 200)
		.map((a) => {
			const d = typeof a.localDateTime === 'string' ? a.localDateTime : typeof a.fileCreatedAt === 'string' ? a.fileCreatedAt : '';
			return { id: (a.id as string).toLowerCase(), name: cleanName(a.originalFileName), date: /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null, favorite: a.isFavorite === true };
		});
	const n = Number(assets.nextPage);
	return { items, nextPage: Number.isInteger(n) && n > o.page && n < 10_000 ? n : null };
}

export type ImmichAlbum = { id: string; name: string; count: number };

/** Eigene und geteilte Alben; ohne Berechtigung album.read einfach keine Alben */
export async function listAlbums(key: string): Promise<ImmichAlbum[]> {
	let r: unknown;
	try {
		r = await json(key, '/api/albums');
	} catch (e) {
		if (e instanceof ImmichError && e.message.includes('Berechtigung')) return [];
		throw e;
	}
	if (!Array.isArray(r)) throw new ImmichError('Unerwartete Antwort von Immich.');
	const seen = new Set<string>();
	return r
		.filter((a): a is Record<string, unknown> => isObj(a) && isAssetId(a.id))
		.map((a) => ({ id: (a.id as string).toLowerCase(), name: cleanName(a.albumName).slice(0, 80), count: Number(a.assetCount) || 0 }))
		.filter((a) => !seen.has(a.id) && seen.add(a.id))
		.sort((a, b) => a.name.localeCompare(b.name, 'de'))
		.slice(0, 500);
}

const IMAGE_SNIFF: [string, (b: Buffer) => boolean][] = [
	['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8],
	['image/webp', (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP'],
	['image/png', (b) => b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG']
];

/** Vorschaubild (klein fürs Raster, groß für die Upload-Vorschau) – nur JPEG/WebP/PNG wird durchgereicht */
export async function thumbnail(key: string, id: string, size: 'thumbnail' | 'preview') {
	if (!isAssetId(id)) throw new ImmichError('Ungültige Bild-ID.');
	const { buf } = await request(key, `/api/assets/${id}/thumbnail?size=${size}`, { maxBytes: THUMB_MAX, notFound: GONE });
	const type = IMAGE_SNIFF.find(([, ok]) => buf.length > 12 && ok(buf))?.[0];
	if (!type) throw new ImmichError('Immich hat kein Vorschaubild geliefert.');
	return { buf, type };
}

/** Ort/Datum, die Immich kennt – auch wenn sie nicht in der Datei stehen (Sidecar, in Immich nachgetragen) */
function immichMeta(info: Record<string, unknown>) {
	const ex = isObj(info.exifInfo) ? info.exifInfo : {};
	const lat = typeof ex.latitude === 'number' ? ex.latitude : NaN;
	const lng = typeof ex.longitude === 'number' ? ex.longitude : NaN;
	const geo = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
	const d = typeof ex.dateTimeOriginal === 'string' ? new Date(ex.dateTimeOriginal) : null;
	return {
		lat: geo ? Math.round(lat * 1e6) / 1e6 : null,
		lng: geo ? Math.round(lng * 1e6) / 1e6 : null,
		takenAt: d && !isNaN(d.getTime()) && d.getFullYear() > 1900 && d.getFullYear() < 2200 ? d : null
	};
}

/** Original herunterladen – als File für die normale Upload-Verarbeitung (Format prüft storePhoto) */
export async function original(key: string, id: string): Promise<{ file: File; meta: ReturnType<typeof immichMeta>; assetId: string }> {
	if (!isAssetId(id)) throw new ImmichError('Ungültige Bild-ID.');
	const info = await json(key, `/api/assets/${id}`, undefined, GONE);
	if (!isObj(info) || typeof info.id !== 'string' || info.id.toLowerCase() !== id.toLowerCase())
		throw new ImmichError('Unerwartete Antwort von Immich.');
	if (info.type !== 'IMAGE') throw new ImmichError('Aus Immich können nur Fotos übernommen werden, keine Videos.');
	const name = cleanName(info.originalFileName);
	const { buf } = await request(key, `/api/assets/${id}/original`, {
		maxBytes: config.maxUploadMb * 1024 * 1024,
		timeoutMs: 120_000,
		notFound: GONE
	}).catch((e) => {
		if (e instanceof ImmichError && e.message.includes('zu groß')) throw new ImmichError(`„${name}“ ist größer als ${config.maxUploadMb} MB.`);
		throw e;
	});
	return { file: new File([new Uint8Array(buf)], name), meta: immichMeta(info), assetId: id.toLowerCase() };
}

/** Schlüssel beim Speichern prüfen – eine Mini-Suche braucht nur asset.read */
export async function verifyKey(key: string) {
	await searchAssets(key, { page: 1, size: 1 });
}

/** Für die Endpunkte: Schlüssel der angemeldeten Person oder passender Fehlerstatus */
export function keyOrStatus(userId: string): { key: string } | { status: number; message: string } {
	if (!immichEnabled()) return { status: 404, message: 'Immich ist nicht eingerichtet.' };
	const key = keyOf(userId);
	return key ? { key } : { status: 409, message: 'Bitte zuerst in den Einstellungen mit Immich verbinden.' };
}

// ---------- Ort für vorhandene Bilder nachtragen ----------

const wallTime = (d: Date) => {
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
const stem = (n: string) => n.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/\.(heic|heif)$/, '');
const searchItems = (r: unknown) => (isObj(r) && isObj(r.assets) && Array.isArray(r.assets.items) ? r.assets.items : []);

/**
 * Dasselbe Foto in Immich finden.
 * 1. gleiche Aufnahmezeit (Sekunde, Ortszeit), bei mehreren Treffern Dateiname bzw. Bildgröße als Entscheidung
 * 2. ohne Aufnahmezeit: gleicher Dateiname, nur wenn eindeutig
 * Nie raten: mehrere gleich gute Treffer → 'ambiguous'.
 */
export async function findAsset(
	key: string,
	photo: { takenAt: Date | null; name: string; width: number; height: number }
): Promise<{ id: string; meta: ReturnType<typeof immichMeta> } | 'none' | 'ambiguous'> {
	let candidates: { id: string; name: string }[] = [];
	if (photo.takenAt) {
		const t = photo.takenAt.getTime();
		// ±14 h: Immich rechnet die Zeit je nach Zeitzone des Fotos in UTC um – verglichen wird danach die Ortszeit
		const r = await json(key, '/api/search/metadata', {
			type: 'IMAGE',
			takenAfter: new Date(t - 14 * 3600_000).toISOString(),
			takenBefore: new Date(t + 14 * 3600_000).toISOString(),
			size: 200,
			page: 1
		});
		const want = wallTime(photo.takenAt);
		candidates = searchItems(r)
			.filter((a): a is Record<string, unknown> => isObj(a) && isAssetId(a.id) && typeof a.localDateTime === 'string' && a.localDateTime.slice(0, 19) === want)
			.map((a) => ({ id: (a.id as string).toLowerCase(), name: cleanName(a.originalFileName) }));
	}
	if (!candidates.length && photo.name && !/^(image|datei|immich)\.(jpe?g|png|heic|webp)$/i.test(photo.name)) {
		const r = await json(key, '/api/search/metadata', { type: 'IMAGE', originalFileName: photo.name, size: 20, page: 1 });
		candidates = searchItems(r)
			.filter((a): a is Record<string, unknown> => isObj(a) && isAssetId(a.id) && stem(cleanName(a.originalFileName)) === stem(photo.name))
			.map((a) => ({ id: (a.id as string).toLowerCase(), name: cleanName(a.originalFileName) }));
		if (candidates.length > 1) return 'ambiguous';
	}
	if (!candidates.length) return 'none';

	const infos = [];
	for (const c of candidates.slice(0, 10)) {
		const info = await json(key, `/api/assets/${c.id}`, undefined, GONE).catch(() => null);
		if (!isObj(info)) continue;
		const ex = isObj(info.exifInfo) ? info.exifInfo : {};
		const w = Number(ex.exifImageWidth);
		const h = Number(ex.exifImageHeight);
		infos.push({ ...c, meta: immichMeta(info), sameSize: (w === photo.width && h === photo.height) || (w === photo.height && h === photo.width) });
	}
	let best = infos;
	if (best.length > 1) {
		const byName = best.filter((i) => stem(i.name) === stem(photo.name));
		if (byName.length) best = byName;
	}
	if (best.length > 1) {
		const bySize = best.filter((i) => i.sameSize);
		if (bySize.length) best = bySize;
	}
	if (best.length !== 1) return best.length ? 'ambiguous' : 'none';
	return { id: best[0].id, meta: best[0].meta };
}

export type GeoMatch = { lat: number; lng: number } | 'none' | 'ambiguous' | 'nolocation';

/** Ort für ein vorhandenes Bild aus dem passenden Immich-Foto */
export async function findLocation(key: string, photo: { takenAt: Date | null; name: string; width: number; height: number }): Promise<GeoMatch> {
	const m = await findAsset(key, photo);
	if (typeof m === 'string') return m;
	return m.meta.lat !== null && m.meta.lng !== null ? { lat: m.meta.lat, lng: m.meta.lng } : 'nolocation';
}

// ---------- Album „Unsere gemeinsamen Jahre“ ----------

/** JSON-Aufruf mit beliebiger Methode (Antwort darf leer sein) */
async function call(key: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', p: string, body?: unknown, notFound?: string): Promise<unknown> {
	const { buf, type } = await request(key, p, { method, body, maxBytes: JSON_MAX, notFound });
	if (!buf.length) return null;
	if (!type.includes('json')) throw new ImmichError('Unter IMMICH_URL antwortet kein Immich-Server.');
	try {
		return JSON.parse(buf.toString('utf8'));
	} catch {
		throw new ImmichError('Unter IMMICH_URL antwortet kein Immich-Server.');
	}
}

export const ALBUM_GONE = 'Das Album gibt es in Immich nicht mehr.';

/** Eigene Immich-Benutzer-ID (braucht user.read) */
export async function immichUserId(key: string) {
	const r = await call(key, 'GET', '/api/users/me');
	if (!isObj(r) || !isAssetId(r.id)) throw new ImmichError('Unerwartete Antwort von Immich.');
	return (r.id as string).toLowerCase();
}

export async function createAlbum(key: string, name: string, description: string) {
	const r = await call(key, 'POST', '/api/albums', { albumName: name, description });
	if (!isObj(r) || !isAssetId(r.id)) throw new ImmichError('Unerwartete Antwort von Immich.');
	return (r.id as string).toLowerCase();
}

/** Immich-Benutzer-IDs, die das Album sehen (Besitzer + geteilte) */
export async function albumUsers(key: string, albumId: string) {
	const r = await call(key, 'GET', `/api/albums/${albumId}?withoutAssets=true`, undefined, ALBUM_GONE);
	if (!isObj(r)) throw new ImmichError('Unerwartete Antwort von Immich.');
	const ids = new Set<string>();
	if (isObj(r.owner) && isAssetId(r.owner.id)) ids.add(r.owner.id.toLowerCase());
	if (isAssetId(r.ownerId)) ids.add(r.ownerId.toLowerCase());
	for (const u of Array.isArray(r.albumUsers) ? r.albumUsers : [])
		if (isObj(u) && isObj(u.user) && isAssetId(u.user.id)) ids.add((u.user.id as string).toLowerCase());
	return ids;
}

export async function shareAlbum(ownerKey: string, albumId: string, userId: string) {
	await call(ownerKey, 'PUT', `/api/albums/${albumId}/users`, { albumUsers: [{ userId, role: 'editor' }] }, ALBUM_GONE);
}

/** Assets ins Album – gibt die IDs zurück, die jetzt drin sind (neu oder schon vorhanden) */
export async function addToAlbum(key: string, albumId: string, ids: string[]) {
	if (!ids.length) return new Set<string>();
	const r = await call(key, 'PUT', `/api/albums/${albumId}/assets`, { ids }, ALBUM_GONE);
	const ok = new Set<string>();
	for (const x of Array.isArray(r) ? r : [])
		if (isObj(x) && isAssetId(x.id) && (x.success === true || x.error === 'duplicate')) ok.add((x.id as string).toLowerCase());
	return ok;
}

export async function removeFromAlbum(key: string, albumId: string, ids: string[]) {
	if (ids.length) await call(key, 'DELETE', `/api/albums/${albumId}/assets`, { ids }, ALBUM_GONE);
}

/** Datei in die eigene Immich-Bibliothek hochladen (Immich erkennt Dubletten selbst) */
export async function uploadAsset(key: string, file: { data: Buffer; name: string; takenAt: Date; deviceAssetId: string }) {
	const form = new FormData();
	form.append('assetData', new Blob([new Uint8Array(file.data)]), file.name);
	form.append('deviceAssetId', file.deviceAssetId);
	form.append('deviceId', 'unser-jahr');
	form.append('fileCreatedAt', file.takenAt.toISOString());
	form.append('fileModifiedAt', file.takenAt.toISOString());
	form.append('filename', file.name);
	const { buf } = await request(key, '/api/assets', { method: 'POST', form, maxBytes: JSON_MAX, timeoutMs: 120_000 });
	let r: unknown;
	try {
		r = JSON.parse(buf.toString('utf8'));
	} catch {
		throw new ImmichError('Unerwartete Antwort von Immich.');
	}
	if (!isObj(r) || !isAssetId(r.id)) throw new ImmichError('Unerwartete Antwort von Immich.');
	return (r.id as string).toLowerCase();
}
