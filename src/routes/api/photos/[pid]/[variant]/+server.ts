import fs from 'node:fs';
import { Readable } from 'node:stream';
import { error } from '@sveltejs/kit';
import { canSeeEntry, membership, photoWithEntry } from '#lib/server/access.ts';
import { absolutePath, derivedRel, VARIANTS, type Variant } from '#lib/server/photos.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, locals }) => {
	const user = locals.user;
	if (!user) error(401);
	const variant = params.variant;
	if (variant !== 'original' && !Object.hasOwn(VARIANTS, variant)) error(404);

	const row = photoWithEntry(params.pid);
	if (!row || !membership(row.entry.groupId, user.id)) error(404);
	// Verschwommene Vorschau dürfen alle Mitglieder sehen, alles andere nur nach eigenem Upload
	if (variant !== 'blur' && !canSeeEntry(user.id, row.entry)) error(404);

	const rel = variant === 'original' ? row.photo.originalPath : derivedRel(row.photo.id, variant as Variant);
	const file = absolutePath(rel);
	let size: number;
	try {
		size = (await fs.promises.stat(file)).size;
	} catch {
		error(404);
	}

	const headers: Record<string, string> = {
		'Content-Type': variant === 'original' ? row.photo.mime : 'image/webp',
		'Content-Length': String(size),
		'Cache-Control': 'private, max-age=31536000, immutable'
	};
	if (variant === 'original') {
		const name = row.photo.originalName || `${row.photo.id}`;
		headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(name)}`;
	}
	return new Response(Readable.toWeb(fs.createReadStream(file)) as ReadableStream, { headers });
};
