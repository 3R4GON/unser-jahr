<script lang="ts">
	import AuthShell from '#lib/AuthShell.svelte';
	let { data, form } = $props();
	const f = $derived(form as Record<string, any> | null);
</script>

<svelte:head><title>Neues Passwort · Unser Jahr</title></svelte:head>

{#if !data.valid}
	<AuthShell title="Link ungültig" subtitle={data.localLogin ? 'Der Link ist abgelaufen oder wurde schon benutzt.' : 'Anmeldung mit Passwort ist auf diesem Server deaktiviert.'}>
		<a class="btn block" href="/passwort/vergessen">Neuen Link anfordern</a>
	</AuthShell>
{:else}
	<AuthShell title="Neues Passwort" subtitle={`Für ${data.name}. Danach bist du direkt angemeldet; alle anderen Geräte werden abgemeldet.`}>
		<form method="POST" class="stack">
			{#if f?.error}<p class="error" role="alert">{f.error}</p>{/if}
			<label class="field">Neues Passwort (mind. 10 Zeichen)<input name="password" type="password" required minlength="10" autocomplete="new-password" /></label>
			<label class="field">Wiederholen<input name="repeat" type="password" required minlength="10" autocomplete="new-password" /></label>
			<button class="btn primary block" type="submit">Passwort speichern</button>
		</form>
	</AuthShell>
{/if}
