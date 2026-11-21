<script lang="ts">
	import type { Snippet } from 'svelte';
	let { title, subtitle, children }: { title: string; subtitle?: string; children: Snippet } = $props();
</script>

<div class="wrap">
	<div class="deco" aria-hidden="true">
		<div class="p p1"></div>
		<div class="p p2"></div>
	</div>
	<section class="card box">
		<div class="head">
			<span class="brand">Unser Jahr</span>
			<h1>{title}</h1>
			{#if subtitle}<p class="muted">{subtitle}</p>{/if}
		</div>
		{@render children()}
	</section>
</div>

<style>
	.wrap {
		min-height: 100dvh;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: 32px 20px;
		gap: 24px;
	}
	.deco {
		position: relative;
		width: 180px;
		height: 120px;
	}
	.p {
		position: absolute;
		width: 96px;
		height: 110px;
		background: var(--paper);
		padding: 7px 7px 22px;
		box-shadow: 0 2px 8px rgba(38, 34, 29, 0.16);
	}
	.p::after {
		content: '';
		display: block;
		height: 100%;
	}
	.p1 {
		left: 18px;
		transform: rotate(-7deg);
	}
	.p1::after {
		background: var(--accent);
	}
	.p2 {
		right: 18px;
		top: 8px;
		transform: rotate(6deg);
	}
	.p2::after {
		background: #8a9a7b;
	}
	.box {
		width: 100%;
		max-width: 420px;
		padding: 28px;
		display: flex;
		flex-direction: column;
		gap: 22px;
	}
	.head {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.brand {
		font-family: var(--hand);
		font-size: 26px;
		color: var(--accent-text);
	}
	h1 {
		font-size: 26px;
	}
	p {
		margin: 0;
		font-size: 15px;
	}
</style>
