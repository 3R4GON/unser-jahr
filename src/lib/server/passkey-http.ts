/** Gemeinsames für die Passkey-Endpunkte: nur eigene Herkunft, nur kleines JSON */
import { error, json } from '@sveltejs/kit';

export async function readJson(request: Request, url: URL): Promise<Record<string, unknown>> {
	// JSON-Endpunkte prüft SvelteKits CSRF-Schutz nicht – darum hier selbst
	if (request.headers.get('origin') !== url.origin) error(403, 'Fremde Herkunft.');
	if (!(request.headers.get('content-type') ?? '').includes('application/json')) error(415, 'JSON erwartet.');
	if (Number(request.headers.get('content-length') ?? 0) > 64 * 1024) error(413, 'Zu groß.');
	const text = await request.text();
	if (text.length > 64 * 1024) error(413, 'Zu groß.');
	try {
		const body = text ? JSON.parse(text) : {};
		if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Error();
		return body;
	} catch {
		error(400, 'Ungültiges JSON.');
	}
}

export const noStore = (body: unknown, status = 200) => json(body, { status, headers: { 'cache-control': 'no-store' } });
