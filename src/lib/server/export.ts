/**
 * Datenexport als ZIP: alle Bilder eines Jahres, die ich sehen darf (Originale, unverändert),
 * sortiert nach Monat, plus daten.json mit Titeln, Notizen, Fragen, Kommentaren, Reaktionen,
 * Orten und Lieblingsbildern. Ohne App lesbar.
 *
 * Gestreamt (fflate, ohne Kompression – Fotos sind schon komprimiert): kein Zwischenspeicher,
 * konstanter Speicherbedarf. ZIP ohne ZIP64 → ein Export höchstens ~3,9 GB, daher pro Jahr.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Zip, ZipPassThrough } from 'fflate';
import { asc, inArray } from 'drizzle-orm';
import { db, schema } from './db';
import { config } from './config';
import { displayNames, groupMembers } from './access';
import { photosOf, revealedYear } from './reveal';
import { favoritesOf } from './favorites';
import { monthName } from '#lib/months.ts';
import { APP } from './version';

export const ZIP_LIMIT = 3_900_000_000;

/** Dateiname ohne Pfadtrenner, Steuer- und Windows-Sonderzeichen, nicht zu lang */
export function safeName(s: string, max = 60) {
	const clean = s
		.normalize('NFC')
		.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, ' ')
		.replace(/\s+/g, ' ')
		.replace(/^[\s.]+|[\s.]+$/g, '')
		.slice(0, max)
		.trim();
	return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean) ? `_${clean}` : clean;
}

const ext = (p: string) => (path.extname(p).toLowerCase().match(/^\.(jpe?g|png|webp|heic|heif|avif)$/)?.[0] ?? '.jpg');
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export function planYearExport(groupId: string, groupName: string, year: number, userId: string) {
	const members = groupMembers(groupId);
	const { visible } = revealedYear(groupId, year, userId);
	const photos = photosOf(visible);
	const ids = visible.map((e) => e.id);
	const comments = ids.length ? db.select().from(schema.comments).where(inArray(schema.comments.entryId, ids)).orderBy(asc(schema.comments.createdAt)).all() : [];
	const reactions = ids.length ? db.select().from(schema.reactions).where(inArray(schema.reactions.entryId, ids)).all() : [];
	const name = displayNames([...visible.map((e) => e.userId), ...comments.map((c) => c.userId), ...reactions.map((r) => r.userId)], members);

	const root = safeName(`Unser Jahr ${year} - ${groupName}`, 80) || `Unser Jahr ${year}`;
	const files: { zipPath: string; abs: string; size: number }[] = [];
	const used = new Set<string>();
	const fileOf = new Map<string, string>(); // Foto-ID → Pfad im ZIP (für Lieblingsbilder)
	const unique = (p: string) => {
		let candidate = p;
		for (let i = 2; used.has(candidate.toLowerCase()); i++) candidate = p.replace(/(\.[a-z]+)$/, ` (${i})$1`);
		used.add(candidate.toLowerCase());
		return candidate;
	};

	const months = Array.from({ length: 12 }, (_, i) => i + 1)
		.map((month) => {
			const dir = `${String(month).padStart(2, '0')} ${monthName(month)}`;
			const entries = visible
				.filter((e) => e.month === month)
				.map((e) => {
					const person = name(e.userId);
					const pics = photos
						.filter((p) => p.entryId === e.id)
						.sort((a, b) => a.position - b.position)
						.flatMap((p) => {
							const abs = path.join(config.photosDir, p.originalPath);
							// nur Dateien innerhalb des Fotoordners (Datenbank gilt als vertrauenswürdig, trotzdem prüfen)
							if (!abs.startsWith(path.resolve(config.photosDir) + path.sep)) return [];
							let size = 0;
							try {
								size = fs.statSync(abs).size;
							} catch {
								return [];
							}
							const label = p.kind === 'main' ? safeName(`${person}${e.title ? ` - ${e.title}` : ''}`) || person : `${safeName(person)} - Extra ${p.position}`;
							const zipPath = unique(`${root}/${dir}/${label}${ext(p.originalPath)}`);
							files.push({ zipPath, abs, size });
							fileOf.set(p.id, zipPath.slice(root.length + 1));
							return [
								{
									file: zipPath.slice(root.length + 1),
									kind: p.kind,
									originalName: p.originalName || null,
									width: p.width,
									height: p.height,
									takenAt: iso(p.takenAt),
									location: p.lat !== null && p.lng !== null ? { lat: p.lat, lng: p.lng } : null
								}
							];
						});
					return {
						person,
						title: e.title || null,
						note: e.note || null,
						question: e.prompt || null,
						uploadedAt: iso(e.createdAt),
						photos: pics,
						reactions: reactions.filter((r) => r.entryId === e.id).map((r) => ({ person: name(r.userId), type: r.type })),
						comments: comments.filter((c) => c.entryId === e.id).map((c) => ({ person: name(c.userId), text: c.text, at: iso(c.createdAt) }))
					};
				});
			return { month, name: monthName(month), entries };
		})
		.filter((m) => m.entries.length);

	const fav = favoritesOf(groupId, year, userId);
	const data = {
		app: 'Unser Jahr',
		version: APP.version,
		exportedAt: new Date().toISOString(),
		group: groupName,
		year,
		note: 'Nur Bilder, die du zum Zeitpunkt des Exports sehen durftest. Monate, für die du selbst nichts hochgeladen hast, fehlen.',
		months,
		favorites: fav.picks.map((p) => ({ person: p.name, month: p.month, file: p.photo ? (fileOf.get(p.photo.id) ?? null) : null }))
	};
	return { root, files, data, totalSize: files.reduce((s, f) => s + f.size, 0) };
}

/** ZIP als ReadableStream – liest erst weiter, wenn der Browser Daten abholt (kein Puffern ganzer Jahre) */
export function zipStream(plan: ReturnType<typeof planYearExport>): ReadableStream<Uint8Array> {
	const queue: Uint8Array[] = [];
	let finished = false;
	const zip = new Zip((err, chunk, final) => {
		if (err) throw err;
		queue.push(chunk);
		if (final) finished = true;
	});
	const steps = (async function* () {
		for (const f of plan.files) {
			const entry = new ZipPassThrough(f.zipPath);
			zip.add(entry);
			for await (const chunk of fs.createReadStream(f.abs, { highWaterMark: 256 * 1024 })) {
				entry.push(new Uint8Array(chunk as Buffer));
				yield;
			}
			entry.push(new Uint8Array(0), true);
			yield;
		}
		const json = new ZipPassThrough(`${plan.root}/daten.json`);
		zip.add(json);
		json.push(new TextEncoder().encode(JSON.stringify(plan.data, null, 2)), true);
		zip.end();
	})();
	return new ReadableStream<Uint8Array>({
		async pull(controller) {
			try {
				while (!queue.length && !finished) if ((await steps.next()).done) break;
				while (queue.length) controller.enqueue(queue.shift()!);
				if (finished && !queue.length) controller.close();
			} catch (e) {
				controller.error(e);
			}
		},
		async cancel() {
			zip.terminate();
			await steps.return(undefined);
		}
	});
}
