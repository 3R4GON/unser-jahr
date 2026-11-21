<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head><title>{page.status} · Unser Jahr</title></svelte:head>

<div class="wrap">
	<p class="hand code">{page.status}</p>
	<h1>{page.error?.message ?? 'Da ist etwas schiefgelaufen.'}</h1>
	<a class="btn" href="/">Zur Startseite</a>
</div>

<style>
	.wrap {
		min-height: 70dvh;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 16px;
		padding: 24px;
		text-align: center;
	}
	.code {
		margin: 0;
		font-size: 64px;
		color: var(--accent-text);
	}
	h1 {
		font-size: 22px;
	}
</style>
