<script lang="ts">
	import { centeredCrop, type CropRect } from '#lib/frames.ts';

	let {
		src,
		imgW,
		imgH,
		aw,
		ah,
		value = $bindable(),
		label
	}: { src: string; imgW: number; imgH: number; aw: number; ah: number; value: CropRect; label: string } = $props();

	// Höhe (normiert) aus Breite, damit das Seitenverhältnis in Pixeln stimmt
	const hFor = (w: number) => (w * imgW * ah) / (imgH * aw);
	const maxRect = $derived(centeredCrop(imgW, imgH, aw, ah));
	const minW = $derived(Math.min(maxRect.w, Math.max(64 / imgW, 0.08 * maxRect.w)));

	function fit(r: CropRect): CropRect {
		let w = Math.min(Math.max(r.w, minW), maxRect.w);
		let h = hFor(w);
		if (h > 1) {
			h = 1;
			w = (h * imgH * aw) / (imgW * ah);
		}
		const x = Math.min(Math.max(r.x, 0), 1 - w);
		const y = Math.min(Math.max(r.y, 0), 1 - h);
		return { x, y, w, h };
	}

	let box: HTMLDivElement;
	let drag: { mode: 'move' | 'nw' | 'ne' | 'sw' | 'se'; px: number; py: number; start: CropRect } | null = null;

	function down(e: PointerEvent, mode: 'move' | 'nw' | 'ne' | 'sw' | 'se') {
		e.preventDefault();
		e.stopPropagation();
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		drag = { mode, px: e.clientX, py: e.clientY, start: { ...value } };
	}

	function move(e: PointerEvent) {
		if (!drag) return;
		const rect = box.getBoundingClientRect();
		const dx = (e.clientX - drag.px) / rect.width;
		const dy = (e.clientY - drag.py) / rect.height;
		const s = drag.start;
		if (drag.mode === 'move') {
			value = fit({ ...s, x: s.x + dx, y: s.y + dy });
			return;
		}
		// Ecke ziehen: gegenüberliegende Ecke bleibt fest, Größe folgt der horizontalen Bewegung
		const sign = drag.mode === 'ne' || drag.mode === 'se' ? 1 : -1;
		const vertical = drag.mode === 'sw' || drag.mode === 'se' ? 1 : -1;
		const byX = sign * dx;
		const byY = (vertical * dy * imgH * aw) / (imgW * ah);
		let w = Math.min(Math.max(s.w + (Math.abs(byX) > Math.abs(byY) ? byX : byY), minW), maxRect.w);
		const right = s.x + s.w;
		const bottom = s.y + s.h;
		let x = sign > 0 ? s.x : right - w;
		let y = vertical > 0 ? s.y : bottom - hFor(w);
		// nicht über den Rand wachsen
		if (x < 0) {
			w += x;
			x = 0;
		}
		if (x + w > 1) w = 1 - x;
		let h = hFor(w);
		if (vertical < 0 && y < 0) {
			h += y;
			w = (h * imgH * aw) / (imgW * ah);
			y = 0;
			if (sign < 0) x = right - w;
		}
		if (y + h > 1) {
			h = 1 - y;
			w = (h * imgH * aw) / (imgW * ah);
			if (sign < 0) x = right - w;
		}
		value = fit({ x, y, w, h: hFor(w) });
	}

	function up() {
		drag = null;
	}

	function key(e: KeyboardEvent) {
		const step = e.shiftKey ? 0.05 : 0.01;
		let r = { ...value };
		switch (e.key) {
			case 'ArrowLeft':
				r.x -= step;
				break;
			case 'ArrowRight':
				r.x += step;
				break;
			case 'ArrowUp':
				r.y -= step;
				break;
			case 'ArrowDown':
				r.y += step;
				break;
			case '+':
			case '=':
			case '-':
			case '_': {
				const grow = e.key === '+' || e.key === '=';
				const w = Math.min(Math.max(r.w * (grow ? 1.05 : 1 / 1.05), minW), maxRect.w);
				const cx = r.x + r.w / 2;
				const cy = r.y + r.h / 2;
				r = { x: cx - w / 2, y: cy - hFor(w) / 2, w, h: hFor(w) };
				break;
			}
			default:
				return;
		}
		e.preventDefault();
		value = fit(r);
	}

	const pct = (n: number) => `${(n * 100).toFixed(3)}%`;
	const share = $derived(Math.round(value.w * value.h * 100));
</script>

<div class="editor">
	<!-- svelte-ignore a11y_no_static_element_interactions (nur Zeiger-Verfolgung beim Ziehen; Tastatur am Rahmen) -->
	<div
		class="stage"
		bind:this={box}
		style:aspect-ratio={`${imgW} / ${imgH}`}
		style:--ratio={imgW / imgH}
		onpointermove={move}
		onpointerup={up}
		onpointercancel={up}
	>
		<div class="clip">
			<img {src} alt="" draggable="false" />
			<div class="shade" style:left={pct(value.x)} style:top={pct(value.y)} style:width={pct(value.w)} style:height={pct(value.h)}></div>
		</div>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (eigenes 2D-Bedienelement: role=application, Tastatur siehe aria-label) -->
		<div
			class="crop"
			role="application"
			tabindex="0"
			aria-label={`${label}. Pfeiltasten verschieben, Plus und Minus ändern die Größe, mit Umschalt in größeren Schritten.`}
			aria-describedby="crop-state"
			style:left={pct(value.x)}
			style:top={pct(value.y)}
			style:width={pct(value.w)}
			style:height={pct(value.h)}
			onpointerdown={(e) => down(e, 'move')}
			onkeydown={key}
		>
			{#each ['nw', 'ne', 'sw', 'se'] as const as c (c)}
				<span class={`handle ${c}`} aria-hidden="true" onpointerdown={(e) => down(e, c)}></span>
			{/each}
		</div>
	</div>
	<p id="crop-state" class="sr-only" aria-live="polite">Ausschnitt zeigt {share} Prozent des Bildes.</p>
</div>

<style>
	.editor {
		display: flex;
		justify-content: center;
		padding: 16px;
	}
	.stage {
		position: relative;
		width: min(100%, calc(60vh * var(--ratio, 1)));
		touch-action: none;
		user-select: none;
	}
	.clip {
		position: absolute;
		inset: 0;
		overflow: hidden;
		border-radius: 8px;
		background: #222;
	}
	.shade {
		position: absolute;
		box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.55);
		pointer-events: none;
	}
	.stage img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: fill;
		pointer-events: none;
	}
	.crop {
		position: absolute;
		outline: 2px solid #fff;
		cursor: move;
	}
	.crop:focus-visible {
		outline: 3px solid var(--accent, #b4532a);
	}
	.crop::before,
	.crop::after {
		/* Drittel-Linien als Orientierung */
		content: '';
		position: absolute;
		inset: 33.33% 0;
		border-top: 1px solid rgba(255, 255, 255, 0.45);
		border-bottom: 1px solid rgba(255, 255, 255, 0.45);
		pointer-events: none;
	}
	.crop::after {
		inset: 0 33.33%;
		border: 0;
		border-left: 1px solid rgba(255, 255, 255, 0.45);
		border-right: 1px solid rgba(255, 255, 255, 0.45);
	}
	.handle {
		position: absolute;
		width: 28px;
		height: 28px;
		border: 3px solid #fff;
		background: rgba(0, 0, 0, 0.25);
		border-radius: 50%;
		z-index: 1;
	}
	.handle.nw {
		left: -14px;
		top: -14px;
		cursor: nwse-resize;
	}
	.handle.ne {
		right: -14px;
		top: -14px;
		cursor: nesw-resize;
	}
	.handle.sw {
		left: -14px;
		bottom: -14px;
		cursor: nesw-resize;
	}
	.handle.se {
		right: -14px;
		bottom: -14px;
		cursor: nwse-resize;
	}
</style>
