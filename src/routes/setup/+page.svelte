<script lang="ts">
	import AuthShell from '#lib/AuthShell.svelte';
	let { data, form } = $props();
</script>

<svelte:head><title>Einrichtung · Unser Jahr</title></svelte:head>

<AuthShell title="Willkommen!" subtitle="Lege den ersten Account an. Er wird Administrator dieser Instanz.">
	<form method="POST" class="stack">
		{#if form?.error}<p class="error" role="alert">{form.error}</p>{/if}
		<label class="field">Dein Name<input name="name" required autocomplete="name" value={form?.name ?? ''} /></label>
		<label class="field">E-Mail<input name="email" type="email" required autocomplete="email" value={form?.email ?? ''} /></label>
		<label class="field">Passwort (mind. 10 Zeichen)<input name="password" type="password" required minlength="10" autocomplete="new-password" /></label>
		<label class="field">Name eurer ersten Gruppe<input name="group" placeholder="Wir zwei" value={form?.groupName ?? ''} /></label>
		<button class="btn primary block" type="submit">Los geht’s</button>
	</form>
	{#if data.oidcEnabled}
		<a class="btn block" href="/auth/oidc" data-sveltekit-reload>{data.oidcLabel}</a>
	{/if}
</AuthShell>
