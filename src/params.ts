import { defineParams } from '@sveltejs/kit/params';

const matchInt = (param: string) => (/^\d{1,4}$/).test(param);

export const params = defineParams({
	int: (param) => (matchInt(param) ? param : undefined),
	// Jahre außerhalb 1970–9999 → 404, ohne Prüfung in jeder Route
	year: (param) => (/^\d{4}$/.test(param) && Number(param) >= 1970 ? param : undefined)
});
