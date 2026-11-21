<script lang="ts">
	import { page } from '$app/state';
	import AuthShell from '#lib/AuthShell.svelte';
	let { data, form } = $props();
	const token = $derived(page.params.token);
</script>

<svelte:head><title>Einladung · Unser Jahr</title></svelte:head>

{#if !data.valid}
	<AuthShell title="Einladung ungültig" subtitle={data.reason}>
		<a class="btn block" href="/login">Zur Anmeldung</a>
	</AuthShell>
{:else}
	<AuthShell title={`Einladung zu „${data.groupName}“`} subtitle="Haltet jeden Monat einen Moment fest und schaut euch am Jahresende alles gemeinsam an.">
		{#if form?.error}<p class="error" role="alert">{form.error}</p>{/if}
		{#if data.loggedIn}
			<form method="POST" action="?/join">
				<button class="btn primary block" type="submit">Gruppe beitreten</button>
			</form>
		{:else}
			{#if data.oidcEnabled}
				<a class="btn primary block" href={`/auth/oidc?invite=${token}`} data-sveltekit-reload>{data.oidcLabel}</a>
			{/if}
			{#if data.localLogin}
				<form method="POST" action="?/register" class="stack">
					<label class="field">Dein Name<input name="name" required autocomplete="name" value={(form as any)?.name ?? ''} /></label>
					<label class="field">E-Mail<input name="email" type="email" required autocomplete="email" value={(form as any)?.email ?? ''} /></label>
					<label class="field">Passwort (mind. 10 Zeichen)<input name="password" type="password" required minlength="10" autocomplete="new-password" /></label>
					<button class={data.oidcEnabled ? 'btn block' : 'btn primary block'} type="submit">Account anlegen &amp; beitreten</button>
				</form>
			{/if}
			<a class="muted small" href={`/login?next=/invite/${token}`}>Ich habe schon einen Account</a>
		{/if}
	</AuthShell>
{/if}

<style>
	.small {
		font-size: 14px;
		text-align: center;
	}
</style>
