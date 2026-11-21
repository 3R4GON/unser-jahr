<script lang="ts">
	import Icon from '#lib/Icon.svelte';
	import { monthName } from '#lib/months.ts';

	let { groupId, ago }: { groupId: string; ago: { year: number; month: number; photos: { id: string; title: string }[] } } = $props();
</script>

<a class="card ago" href={`/g/${groupId}/${ago.year}/${ago.month}`} data-sveltekit-preload-data="tap">
	<span class="thumbs" aria-hidden="true">
		{#each ago.photos as p, i (p.id)}
			<img src={`/api/photos/${p.id}/thumb`} alt="" loading="lazy" style:--r={`${[-6, 4, -2][i]}deg`} />
		{/each}
	</span>
	<span class="text">
		<span class="kicker"><Icon name="history" size={15} />Vor einem Jahr</span>
		<strong>{monthName(ago.month)} {ago.year}</strong>
		{#if ago.photos[0]?.title}<span class="hand title">{ago.photos[0].title}</span>{/if}
	</span>
	<Icon name="right" size={18} />
</a>

<style>
	.ago {
		display: flex;
		align-items: center;
		gap: 16px;
		padding: 12px 16px;
		text-decoration: none;
		color: var(--ink);
	}
	.thumbs {
		display: flex;
		flex-shrink: 0;
	}
	.thumbs img {
		width: 52px;
		height: 60px;
		object-fit: cover;
		border: 4px solid var(--paper);
		border-bottom-width: 10px;
		box-shadow: 0 1px 4px rgba(38, 34, 29, 0.2);
		transform: rotate(var(--r));
		background: var(--placeholder);
	}
	.thumbs img + img {
		margin-left: -18px;
	}
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.kicker {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
		color: var(--muted);
	}
	.title {
		font-size: 20px;
		line-height: 1.1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
