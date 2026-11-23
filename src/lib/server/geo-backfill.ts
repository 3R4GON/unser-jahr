import fs from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { db, schema } from './db';
import { absolutePath, readExif } from './photos';

let running = false;

/** Liest den Aufnahmeort älterer Fotos nach (vor Einführung der Karte hochgeladen). Läuft im Hintergrund in kleinen Portionen. */
export async function backfillGeo(batch = 25) {
	if (running) return 0;
	running = true;
	let done = 0;
	try {
		for (;;) {
			const rows = db
				.select({ id: schema.photos.id, originalPath: schema.photos.originalPath })
				.from(schema.photos)
				.where(eq(schema.photos.geoChecked, false))
				.limit(batch)
				.all();
			if (!rows.length) break;
			for (const r of rows) {
				let lat: number | null = null;
				let lng: number | null = null;
				try {
					({ lat, lng } = await readExif(await fs.readFile(absolutePath(r.originalPath))));
				} catch {
					/* Original fehlt oder unlesbar → ohne Ort */
				}
				db.update(schema.photos).set({ lat, lng, geoChecked: true }).where(eq(schema.photos.id, r.id)).run();
				done++;
			}
			await new Promise((res) => setImmediate(res));
		}
	} finally {
		running = false;
	}
	if (done) console.log(`Aufnahmeorte nachgetragen: ${done} Fotos`);
	return done;
}
