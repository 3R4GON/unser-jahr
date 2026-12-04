<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from '#lib/Icon.svelte';

	/** Kopf einer Unterseite eines Jahres: Zurück-Knopf, Titel, Unterzeile */
	let { back, backLabel, title, children }: { back: string; backLabel: string; title: string; children?: Snippet } = $props();
</script>

<header class="top">
	<a class="btn icon-btn" href={back} aria-label={backLabel}><Icon name="left" /></a>
	<div>
		<h1>{title}</h1>
		{@render children?.()}
	</div>
</header>

<style>
	.top {
		display: flex;
		align-items: flex-start;
		gap: 12px;
	}
	/* sonst drückt ein langer Text den Zurück-Knopf auf dem Handy zusammen */
	.icon-btn {
		flex: none;
	}
	h1 {
		margin: 0;
		font-size: clamp(24px, 5vw, 34px);
	}
	.top :global(p) {
		margin: 4px 0 0;
	}
</style>
