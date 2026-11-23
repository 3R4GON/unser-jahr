import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { config } from './config';

/**
 * Kartenkacheln: Der Container holt sie vom eingestellten Kachel-Server und speichert sie zwischen.
 * Browser fragen nur /api/tiles/… an – dadurch bleibt die CSP bei 'self', und der Kachel-Server sieht
 * nur die Anfragen des Servers, nicht die der einzelnen Geräte.
 */

const MAX_TILE_BYTES = 1024 * 1024;
const FRESH_MS = 30 * 24 * 3600 * 1000;
const MAX_PARALLEL = 6;
const USER_AGENT = 'UnserJahr/0.1 (self-hosted family photo app)';

export function tilesEnabled() {
	const u = config.map.tileUrl;
	if (!u || u === 'off') return false;
	return /^https?:\/\//.test(u) && u.includes('{z}') && u.includes('{x}') && u.includes('{y}');
}

/** Prüft Kachel-Koordinaten. Liefert null bei ungültigen Werten. */
export function parseTile(zs: string, xs: string, ys: string) {
	if (![zs, xs, ys].every((v) => /^\d{1,7}$/.test(v))) return null;
	const z = Number(zs);
	const x = Number(xs);
	const y = Number(ys);
	if (z > config.map.maxZoom) return null;
	const n = 2 ** z;
	if (x >= n || y >= n) return null;
	return { z, x, y };
}

export function tileMime(buf: Buffer) {
	if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
	if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
	if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
	return null;
}

const cachePath = (t: { z: number; x: number; y: number }) => path.join(config.map.cacheDir, String(t.z), String(t.x), `${t.y}.tile`);

let active = 0;
const queue: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
	if (active >= MAX_PARALLEL) await new Promise<void>((r) => queue.push(r));
	active++;
	try {
		return await fn();
	} finally {
		active--;
		queue.shift()?.();
	}
}

async function download(t: { z: number; x: number; y: number }): Promise<Buffer | null> {
	const url = config.map.tileUrl.replace('{z}', String(t.z)).replace('{x}', String(t.x)).replace('{y}', String(t.y));
	const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, redirect: 'error', signal: AbortSignal.timeout(8000) });
	if (!res.ok || !res.body) return null;
	const declared = Number(res.headers.get('content-length') ?? 0);
	if (declared > MAX_TILE_BYTES) return null;
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
		size += c.length;
		if (size > MAX_TILE_BYTES) return null;
		chunks.push(Buffer.from(c));
	}
	const buf = Buffer.concat(chunks);
	return tileMime(buf) ? buf : null;
}

const inflight = new Map<string, Promise<Buffer | null>>();
let writtenSincePurge = 0;

export async function isFresh(t: { z: number; x: number; y: number }) {
	try {
		return Date.now() - (await fs.stat(cachePath(t))).mtimeMs < FRESH_MS;
	} catch {
		return false;
	}
}

/** Nur aus dem Cache (auch veraltet). null = nicht vorhanden. */
export async function cachedTile(t: { z: number; x: number; y: number }): Promise<Buffer | null> {
	try {
		const buf = await fs.readFile(cachePath(t));
		return tileMime(buf) ? buf : null;
	} catch {
		return null;
	}
}

/** Kachel aus dem Cache oder vom Kachel-Server. null = nicht verfügbar. */
export async function getTile(t: { z: number; x: number; y: number }): Promise<Buffer | null> {
	if (!tilesEnabled()) return null;
	const file = cachePath(t);
	let stale: Buffer | null = null;
	try {
		const st = await fs.stat(file);
		const buf = await fs.readFile(file);
		if (tileMime(buf)) {
			if (Date.now() - st.mtimeMs < FRESH_MS) return buf;
			stale = buf;
		}
	} catch {
		/* nicht im Cache */
	}
	const key = `${t.z}/${t.x}/${t.y}`;
	let p = inflight.get(key);
	if (!p) {
		p = slot(() => download(t))
			.then(async (buf) => {
				if (buf) {
					await fs.mkdir(path.dirname(file), { recursive: true });
					await fs.writeFile(file, buf);
					// Cache wächst → zwischendurch aufräumen, nicht erst beim nächsten Housekeeping
					writtenSincePurge += buf.length;
					if (writtenSincePurge > config.map.cacheMb * 1024 * 1024 * 0.1) {
						writtenSincePurge = 0;
						purgeTileCache().catch(() => {});
					}
				}
				return buf;
			})
			.catch(() => null)
			.finally(() => inflight.delete(key));
		inflight.set(key, p);
	}
	return (await p) ?? stale;
}

/** Hält den Cache unter MAP_TILE_CACHE_MB (älteste Kacheln zuerst). */
export async function purgeTileCache() {
	const limit = config.map.cacheMb * 1024 * 1024;
	const files: { f: string; size: number; mtime: number }[] = [];
	async function walk(dir: string) {
		let entries;
		try {
			entries = await fs.readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const e of entries) {
			const f = path.join(dir, e.name);
			if (e.isDirectory()) await walk(f);
			else {
				const st = await fs.stat(f);
				files.push({ f, size: st.size, mtime: st.mtimeMs });
			}
		}
	}
	await walk(config.map.cacheDir);
	let total = files.reduce((s, x) => s + x.size, 0);
	if (total <= limit) return 0;
	files.sort((a, b) => a.mtime - b.mtime);
	let removed = 0;
	for (const x of files) {
		if (total <= limit * 0.8) break;
		await fs.rm(x.f, { force: true });
		total -= x.size;
		removed++;
	}
	return removed;
}

// ---------- statische Karte (für PDFs) ----------

export type GeoPoint = { lat: number; lng: number };

const TILE = 256;
const worldX = (lng: number, z: number) => ((lng + 180) / 360) * TILE * 2 ** z;
const worldY = (lat: number, z: number) => {
	const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
	return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z;
};

/**
 * Rendert eine Karte w×h (Pixel), auf der alle Punkte mit Rand Platz haben.
 * Liefert das Bild (JPEG) und eine Projektion Punkt → Pixel. image = null, wenn keine Kachel geladen werden konnte.
 */
export async function renderStaticMap(points: GeoPoint[], w: number, h: number, pad = 0.12) {
	const lats = points.map((p) => p.lat);
	const lngs = points.map((p) => p.lng);
	const [minLat, maxLat, minLng, maxLng] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
	let z = 13;
	for (; z > 1; z--) {
		const spanX = worldX(maxLng, z) - worldX(minLng, z);
		const spanY = worldY(minLat, z) - worldY(maxLat, z);
		if (spanX <= w * (1 - 2 * pad) && spanY <= h * (1 - 2 * pad)) break;
	}
	const cx = (worldX(minLng, z) + worldX(maxLng, z)) / 2;
	const cy = (worldY(minLat, z) + worldY(maxLat, z)) / 2;
	const left = cx - w / 2;
	const top = cy - h / 2;
	const project = (p: GeoPoint) => ({ x: worldX(p.lng, z) - left, y: worldY(p.lat, z) - top });

	let image: Buffer | null = null;
	if (tilesEnabled()) {
		const n = 2 ** z;
		const tiles: { t: { z: number; x: number; y: number }; px: number; py: number }[] = [];
		for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + h) / TILE); ty++) {
			if (ty < 0 || ty >= n) continue;
			for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + w) / TILE); tx++) {
				const wrapped = ((tx % n) + n) % n;
				tiles.push({ t: { z, x: wrapped, y: ty }, px: Math.round(tx * TILE - left), py: Math.round(ty * TILE - top) });
			}
		}
		const loaded = await Promise.all(tiles.map(async (x) => ({ ...x, buf: await getTile(x.t) })));
		const layers = [];
		for (const l of loaded) {
			if (!l.buf) continue;
			// Kacheln am Rand zuschneiden, sharp erlaubt keine Überstände
			const cl = Math.max(0, -l.px);
			const ct = Math.max(0, -l.py);
			const cw = Math.min(TILE - cl, w - Math.max(0, l.px));
			const ch = Math.min(TILE - ct, h - Math.max(0, l.py));
			if (cw <= 0 || ch <= 0) continue;
			try {
				const input = await sharp(l.buf).extract({ left: cl, top: ct, width: cw, height: ch }).png().toBuffer();
				layers.push({ input, left: Math.max(0, l.px), top: Math.max(0, l.py) });
			} catch {
				/* defekte Kachel überspringen */
			}
		}
		if (layers.length) {
			image = await sharp({ create: { width: w, height: h, channels: 3, background: '#E8E2D6' } })
				.composite(layers)
				.modulate({ saturation: 0.55 })
				.jpeg({ quality: 85 })
				.toBuffer();
		}
	}
	return { image, project, zoom: z };
}
