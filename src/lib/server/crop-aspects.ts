import { FRAMES } from '#lib/frames.ts';
import { CALENDAR_ASPECTS } from './calendar';

/**
 * Erlaubte Seitenverhältnisse für eigene Ausschnitte: die Display-Formate (Bilderrahmen)
 * und die Bildflächen des Wandkalenders. Andere Werte werden abgewiesen.
 */
export function cropAspect(key: string | null): { w: number; h: number } | null {
	if (!key) return null;
	const frame = FRAMES.find((f) => f.key === key);
	if (frame) return { w: frame.w, h: frame.h };
	if (!CALENDAR_ASPECTS.has(key)) return null;
	const [w, h] = key.split(':').map(Number);
	return { w, h };
}
