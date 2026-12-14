// Minimal-Typen für fontkit (nur was die Bild-Beschriftung braucht)
declare module 'fontkit' {
	interface Path {
		scale(sx: number, sy?: number): Path;
		translate(x: number, y: number): Path;
		toSVG(): string;
	}
	interface Glyph {
		id: number;
		path: Path;
	}
	interface Font {
		unitsPerEm: number;
		ascent: number;
		layout(text: string): { glyphs: Glyph[]; positions: { xAdvance: number; xOffset: number; yOffset: number }[] };
		glyphForCodePoint(cp: number): Glyph;
	}
	export function create(buffer: Buffer): Font;
}
