<script lang="ts">
	import Icon from '#lib/Icon.svelte';
	import type { LightboxImage } from '#lib/lightbox.ts';

	let {
		images,
		index = $bindable(0),
		open = $bindable(false)
	}: { images: LightboxImage[]; index?: number; open?: boolean } = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let startX: number | null = null;
	const current = $derived(images[Math.min(index, images.length - 1)]);

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) dialog.showModal();
		else if (!open && dialog.open) dialog.close();
	});

	const go = (d: number) => {
		if (images.length < 2) return;
		index = (index + d + images.length) % images.length;
	};

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowRight') go(1);
		else if (e.key === 'ArrowLeft') go(-1);
		else return;
		e.preventDefault();
		e.stopPropagation(); // Overlay/Seite sollen nicht zusätzlich den Monat wechseln
	}
	function onpointerdown(e: PointerEvent) {
		startX = e.clientX;
	}
	function onpointerup(e: PointerEvent) {
		if (startX === null) return;
		const dx = e.clientX - startX;
		startX = null;
		if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
	}
	function onclick(e: MouseEvent) {
		// Klick auf den abgedunkelten Hintergrund schließt
		if (e.target === dialog) open = false;
	}
</script>

<dialog
	bind:this={dialog}
	class="lightbox"
	aria-label="Bildansicht"
	onclose={() => (open = false)}
	{onkeydown}
	{onclick}
>
	{#if open && current}
		<div class="bar">
			<span class="count">{index + 1} / {images.length}</span>
			<a class="btn icon-btn light" href={`/api/photos/${current.id}/original`} download aria-label="Original herunterladen"><Icon name="download" /></a>
			<button class="btn icon-btn light" type="button" onclick={() => (open = false)} aria-label="Schließen"><Icon name="close" /></button>
		</div>
		<figure {onpointerdown} {onpointerup}>
			<img src={`/api/photos/${current.id}/large`} alt={current.alt} draggable="false" />
			{#if current.caption}<figcaption class="hand">{current.caption}</figcaption>{/if}
		</figure>
		{#if images.length > 1}
			<button class="nav prev btn icon-btn light" type="button" onclick={() => go(-1)} aria-label="Vorheriges Bild"><Icon name="left" /></button>
			<button class="nav next btn icon-btn light" type="button" onclick={() => go(1)} aria-label="Nächstes Bild"><Icon name="right" /></button>
		{/if}
	{/if}
</dialog>

<style>
	.lightbox {
		width: 100vw;
		height: 100dvh;
		max-width: none;
		max-height: none;
		margin: 0;
		padding: 0;
		border: 0;
		background: rgba(20, 18, 15, 0.94);
		color: #f3eee5;
	}
	.lightbox::backdrop {
		background: transparent;
	}
	.bar {
		position: absolute;
		inset: 0 0 auto 0;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 12px 16px;
		z-index: 2;
	}
	.count {
		flex: 1;
		font-size: 14px;
	}
	figure {
		margin: 0;
		height: 100%;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 12px;
		padding: 64px 16px 24px;
		box-sizing: border-box;
		touch-action: pan-y;
	}
	img {
		max-width: 100%;
		max-height: calc(100% - 48px);
		object-fit: contain;
		user-select: none;
	}
	figcaption {
		font-size: 24px;
	}
	.light {
		color: #f3eee5;
		border-color: rgba(243, 238, 229, 0.3);
		background: rgba(20, 18, 15, 0.4);
	}
	.nav {
		position: absolute;
		top: 50%;
		transform: translateY(-50%);
	}
	.prev {
		left: 16px;
	}
	.next {
		right: 16px;
	}
	@media (max-width: 600px) {
		.nav {
			display: none;
		}
	}
</style>
