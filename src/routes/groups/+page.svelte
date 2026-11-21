<script lang="ts">
	import { page } from '$app/state';
	let { data, form } = $props();
</script>

<svelte:head><title>Gruppen · Unser Jahr</title></svelte:head>

<div class="page">
	<h1>Gruppen</h1>
	{#if page.url.searchParams.has('left')}<p class="success" role="status">Du hast die Gruppe verlassen.</p>{/if}
	{#if page.url.searchParams.has('deleted')}<p class="success" role="status">Die Gruppe wurde gelöscht.</p>{/if}
	{#if data.groups.length === 0}
		<p class="muted">Du bist noch in keiner Gruppe. Lege eine an oder lass dich einladen.</p>
	{:else}
		<ul class="list">
			{#each data.groups as g (g.id)}
				<li>
					<a class="card row" href={`/g/${g.id}/${data.now.year}`}>
						<span class="hand name">{g.name}</span>
						<span class="muted">{g.role === 'admin' ? 'Admin' : 'Mitglied'}</span>
					</a>
				</li>
			{/each}
		</ul>
	{/if}

	<form method="POST" action="?/create" class="card stack">
		<h2>Neue Gruppe</h2>
		{#if form?.error}<p class="error" role="alert">{form.error}</p>{/if}
		<label class="field">Name<input name="name" required maxlength="60" placeholder="z. B. Wir zwei, Die Mädels …" /></label>
		<button class="btn primary" type="submit">Gruppe anlegen</button>
	</form>
</div>

<style>
	.page {
		max-width: 640px;
		margin: 0 auto;
		padding: 32px 20px;
		display: flex;
		flex-direction: column;
		gap: 20px;
	}
	h1 {
		font-size: 32px;
	}
	h2 {
		font-size: 18px;
	}
	.list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		text-decoration: none;
	}
	.name {
		font-size: 26px;
	}
</style>
