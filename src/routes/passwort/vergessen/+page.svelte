<script lang="ts">
	import AuthShell from '#lib/AuthShell.svelte';
	let { data, form } = $props();
	const f = $derived(form as Record<string, any> | null);
</script>

<svelte:head><title>Passwort vergessen · Unser Jahr</title></svelte:head>

<AuthShell title="Passwort vergessen?" subtitle={data.mailEnabled ? 'Wir schicken dir einen Link, mit dem du ein neues Passwort festlegst.' : undefined}>
	{#if !data.mailEnabled}
		<p class="muted">Auf diesem Server ist kein E-Mail-Versand eingerichtet. Bitte wende dich an die Person, die Unser Jahr betreibt – sie kann dir einen Link zum Zurücksetzen erstellen.</p>
	{:else if f?.sent}
		<p class="success" role="status">Falls es einen Account mit <strong>{f.email}</strong> gibt, ist jetzt eine E-Mail unterwegs. Der Link ist eine Stunde gültig.</p>
	{:else}
		<form method="POST" class="stack">
			{#if f?.error}<p class="error" role="alert">{f.error}</p>{/if}
			<label class="field">E-Mail<input name="email" type="email" required autocomplete="email" value={f?.email ?? ''} /></label>
			<button class="btn primary block" type="submit">Link anfordern</button>
		</form>
	{/if}
	<a class="muted small" href="/login">Zurück zur Anmeldung</a>
</AuthShell>

<style>
	p {
		margin: 0;
	}
	.small {
		font-size: 14px;
		text-align: center;
	}
</style>
