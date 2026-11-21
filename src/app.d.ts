import type { SessionUser } from '#lib/server/auth.ts';
import type { MonthData } from '#lib/server/month.ts';

declare global {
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
