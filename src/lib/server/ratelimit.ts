/**
 * Einfaches In-Memory-Rate-Limit (reicht für eine Single-Instance-App im LAN).
 * Zählt Fehlversuche pro Schlüssel in einem gleitenden Zeitfenster.
 */
type Bucket = number[];
const buckets = new Map<string, Bucket>();

const WINDOW_MS = 15 * 60 * 1000;

export function tooManyAttempts(key: string, limit: number, windowMs = WINDOW_MS) {
	const now = Date.now();
	const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
	buckets.set(key, hits);
	return hits.length >= limit;
}

export function recordAttempt(key: string) {
	const hits = buckets.get(key) ?? [];
	hits.push(Date.now());
	buckets.set(key, hits);
}

export function resetAttempts(key: string) {
	buckets.delete(key);
}

/** Speicher klein halten */
setInterval(() => {
	const now = Date.now();
	for (const [k, v] of buckets) if (v.every((t) => now - t >= WINDOW_MS)) buckets.delete(k);
}, WINDOW_MS).unref();
