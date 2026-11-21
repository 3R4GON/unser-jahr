import { defineParams } from '@sveltejs/kit/params';

const matchInt = (param: string) => (/^\d{1,4}$/).test(param);

export const params = defineParams({
	int: (param) => (matchInt(param) ? param : undefined)
});
