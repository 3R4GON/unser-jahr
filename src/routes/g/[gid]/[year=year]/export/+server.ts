import { error } from '@sveltejs/kit';
import { requireGroup } from '#lib/server/access.ts';
import { ZIP_LIMIT, planYearExport, safeName, zipStream } from '#lib/server/export.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import type { RequestHandler } from './$types';

/** Datenexport eines Jahres als ZIP (Originale + daten.json) */
export const GET: RequestHandler = ({ params, locals }) => {
	const year = Number(params.year);
	const me = locals.user!;
	const { group } = requireGroup(params.gid, me);
	const rl = `export:${me.id}`;
	if (tooManyAttempts(rl, 10, 10 * 60_000)) error(429, 'Bitte ein paar Minuten warten.');
	recordAttempt(rl);
	const plan = planYearExport(group.id, group.name, year, me.id);
	if (plan.totalSize > ZIP_LIMIT) error(413, 'Dieses Jahr ist für einen ZIP-Export zu groß.');
	const file = `${safeName(`Unser Jahr ${year} - ${group.name}`, 80) || `Unser Jahr ${year}`}.zip`;
	return new Response(zipStream(plan), {
		headers: {
			'content-type': 'application/zip',
			'content-disposition': `attachment; filename="unser-jahr-${year}.zip"; filename*=UTF-8''${encodeURIComponent(file)}`,
			'cache-control': 'private, no-store',
			'x-content-type-options': 'nosniff'
		}
	});
};
