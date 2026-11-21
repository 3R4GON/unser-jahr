<script lang="ts">
	import AuthShell from '#lib/AuthShell.svelte';
	let { data, form } = $props();
	const oidcHref = $derived(`/auth/oidc${data.next ? `?next=${encodeURIComponent(data.next)}` : ''}`);
</script>

<svelte:head><title>Anmelden · Unser Jahr</title></svelte:head>

<AuthShell title="Anmelden">
	{#if data.deleted}<p class="success" role="status">Dein Account wurde gelöscht.</p>{/if}
	{#if data.oidcError}<p class="error" role="alert">{data.oidcError}</p>{/if}
	{#if data.oidcEnabled}
		<a class="btn primary block" href={oidcHref} data-sveltekit-reload>{data.oidcLabel}</a>
	{/if}
	{#if data.localLogin}
		{#if data.oidcEnabled}<p class="muted or">oder mit Passwort</p>{/if}
		<form method="POST" class="stack">
			{#if form?.error}<p class="error" role="alert">{form.error}</p>{/if}
			<input type="hidden" name="next" value={data.next} />
			<label class="field">E-Mail<input name="email" type="email" required autocomplete="email" value={(form as any)?.email ?? ''} /></label>
			<label class="field">Passwort<input name="password" type="password" required autocomplete="current-password" /></label>
			<button class={data.oidcEnabled ? 'btn block' : 'btn primary block'} type="submit">Anmelden</button>
		</form>
		<a class="muted hint" href="/passwort/vergessen">Passwort vergessen?</a>
	{/if}
	<p class="muted hint">Noch kein Account? Lass dir einen Einladungslink schicken.</p>
</AuthShell>

<style>
	.or,
	.hint {
		margin: 0;
		text-align: center;
		font-size: 14px;
	}
</style>
