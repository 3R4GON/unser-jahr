import type { SessionUser } from '$lib/server/auth';
import type { MonthData } from '$lib/server/month';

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
