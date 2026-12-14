import type { SessionUser } from '#lib/server/auth.ts';
import type { MonthData } from '#lib/server/month.ts';

declare global {
	const __APP_VERSION__: string;
	const __APP_COMMIT__: string;
	const __APP_BUILT__: string;
	const __APP_REPO__: string;
	namespace App {
		interface Locals {
			user: SessionUser | null;
		}
		interface PageState {
			/** Monats-Detail als Overlay über der Jahresansicht (Shallow Routing) */
			month?: MonthData;
		}
	}
}

export {};
