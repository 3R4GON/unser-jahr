<script lang="ts">
	import { enhance } from '$app/forms';
	import Icon from '$lib/Icon.svelte';
	let { data, form } = $props();

	let copied = $state('');
	async function copy(token: string) {
		const link = `${data.origin}/invite/${token}`;
		try {
			await navigator.clipboard.writeText(link);
			copied = token;
			setTimeout(() => (copied = ''), 2000);
		} catch {
			prompt('Link kopieren:', link);
		}
	}
	const fmt = (d: Date) => d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
</script>

<svelte:head><title>{data.group.name} · Gruppe</title></svelte:head>

<div class="page">
	<header>
		<span class="muted">Gruppe</span>
		<h1 class="hand">{data.group.name}</h1>
	</header>

	{#if data.welcome}
		<p class="success">Gruppe angelegt. Lade jetzt die anderen über einen Einladungslink ein.</p>
	{:else if data.joined}
		<p class="success">Willkommen in „{data.group.name}“! <a href={`/g/${data.group.id}/${new Date().getFullYear()}`}>Zur Jahresübersicht</a></p>
	{/if}

	<section class="card stack">
		<h2>Mitglieder</h2>
		<ul class="members">
			{#each data.members as m (m.id)}
				<li>
					<span class="avatar" aria-hidden="true">{m.name.slice(0, 1).toUpperCase()}</span>
					<span class="grow">{m.name}</span>
					<span class="muted">{m.role === 'admin' ? 'Admin' : 'Mitglied'}</span>
				</li>
			{/each}
		</ul>
	</section>

	{#if data.canModerate}
		<section class="card stack">
			<h2>Einladen</h2>
			<p class="muted">Ein Link ist {data.inviteValidDays} Tage gültig. Wer ihn öffnet, kann einen Account anlegen oder sich anmelden und tritt der Gruppe bei.</p>
			<form method="POST" action="?/invite" use:enhance class="row">
				<label class="field grow">Wie oft nutzbar?
					<select name="uses">
						<option value="1">1 Person</option>
						<option value="5">bis zu 5 Personen</option>
						<option value="20">bis zu 20 Personen</option>
					</select>
				</label>
				<button class="btn primary" type="submit"><Icon name="link" size={18} />Link erstellen</button>
			</form>
			{#if data.invites.length > 0}
				<ul class="invites">
					{#each data.invites as inv (inv.token)}
						<li class:fresh={form?.created === inv.token}>
							<code>…/invite/{inv.token.slice(0, 8)}…</code>
							<span class="muted small">{inv.uses}/{inv.maxUses} genutzt · bis {fmt(inv.expiresAt)}</span>
							<span class="actions">
								<button class="btn" type="button" onclick={() => copy(inv.token)}>{copied === inv.token ? 'Kopiert ✓' : 'Kopieren'}</button>
								<form method="POST" action="?/revoke" use:enhance>
									<input type="hidden" name="token" value={inv.token} />
									<button class="btn danger" type="submit">Widerrufen</button>
								</form>
							</span>
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		<section class="card">
			<form method="POST" action="?/rename" use:enhance class="row">
				<label class="field grow">Gruppenname<input name="name" value={data.group.name} maxlength="60" required /></label>
				<button class="btn" type="submit">Speichern</button>
			</form>
			{#if form?.error}<p class="error" role="alert">{form.error}</p>{/if}
		</section>
	{/if}
</div>

<style>
	.page {
		max-width: 720px;
		margin: 0 auto;
		padding: 32px 20px;
		display: flex;
		flex-direction: column;
		gap: 20px;
	}
	header h1 {
		font-size: 44px;
		font-weight: 700;
	}
	h2 {
		font-size: 18px;
	}
	p {
		margin: 0;
	}
	.members,
	.invites {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.members li {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.avatar {
		width: 36px;
		height: 36px;
		border-radius: 50%;
		background: var(--accent);
		color: var(--on-accent);
		display: flex;
		align-items: center;
		justify-content: center;
		font-weight: 700;
	}
	.grow {
		flex: 1;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 12px;
	}
	.invites li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		padding: 10px 12px;
		border: 1px solid var(--line);
		border-radius: 10px;
	}
	.invites li.fresh {
		border-color: var(--accent);
	}
	.actions {
		display: flex;
		gap: 8px;
		margin-left: auto;
	}
	.small {
		font-size: 13px;
	}
	code {
		font-size: 13px;
	}
</style>
