/** Bilderrahmen-Formate (Seitenverhältnisse der unterstützten Displays). */
export const FRAMES = [
	{ key: '1:1', w: 1, h: 1, label: 'Guition 4″ (480 × 480)', px: [480, 480] },
	{ key: '5:3', w: 5, h: 3, label: '4,3″ / 5″ (800 × 480)', px: [800, 480] },
	{ key: '128:75', w: 128, h: 75, label: '7″ (1024 × 600)', px: [1024, 600] },
	{ key: '8:5', w: 8, h: 5, label: '10,1″ (1280 × 800)', px: [1280, 800] }
] as const;

export type Frame = (typeof FRAMES)[number];

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Gekürztes Seitenverhältnis */
export function aspectOf(w: number, h: number): [number, number] {
	const g = gcd(w, h) || 1;
	return [w / g, h / g];
}

export type CropRect = { x: number; y: number; w: number; h: number };

/** Größtmöglicher zentrierter Ausschnitt im Seitenverhältnis (Startwert im Editor) */
export function centeredCrop(imgW: number, imgH: number, aw: number, ah: number): CropRect {
	const target = aw / ah;
	const img = imgW / imgH;
	if (img > target) {
		const w = (imgH * target) / imgW;
		return { x: (1 - w) / 2, y: 0, w, h: 1 };
	}
	const h = imgW / target / imgH;
	return { x: 0, y: (1 - h) / 2, w: 1, h };
}
