import { error } from '@sveltejs/kit';
import { requireGroup } from '#lib/server/access.ts';
import { loadYearReview } from '#lib/server/review.ts';
import { loadYearPlaces } from '#lib/server/year-map.ts';
import { pdfFilename, renderYearPdf } from '#lib/server/pdf.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, locals }) => {
	const me = locals.user;
	if (!me) error(401, 'Bitte anmelden.');
	const year = Number(params.year);
	if (year < 1970 || year > 9999) error(404, 'Jahr ungültig.');
	const { group } = requireGroup(params.gid, me);

	// PDF-Erzeugung ist aufwendig → pro Person begrenzen
	const key = `pdf:${me.id}`;
	if (tooManyAttempts(key, 6, 60_000)) error(429, 'Bitte einen Moment warten, bevor du das PDF erneut erzeugst.');
	recordAttempt(key);

	const review = loadYearReview(group, year, me);
	const pdf = await renderYearPdf(review, loadYearPlaces(group, year, me));
	const name = pdfFilename(review);
	return new Response(new Uint8Array(pdf), {
		headers: {
			'Content-Type': 'application/pdf',
			'Content-Length': String(pdf.length),
			'Content-Disposition': `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`,
			'Cache-Control': 'private, no-store'
		}
	});
};
