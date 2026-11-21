<script lang="ts">
	import { enhance } from '$app/forms';
	import Icon from '#lib/Icon.svelte';
	import { monthName } from '#lib/months.ts';
	let { data, form } = $props();
	const f = $derived(form as Record<string, any> | null);

	async function copyText(text: string, key: string) {
		try {
			await navigator.clipboard.writeText(text);
			copied = key;
			setTimeout(() => (copied = ''), 2000);
		} catch {
			prompt('Link kopieren:', text);
		}
	}
	const confirmSubmit = (msg: string) => (e: Event) => {
		if (!confirm(msg)) e.preventDefault();
	};
	const daysLeft = (d: Date) => Math.max(0, Math.ceil((new Date(d).getTime() - Date.now()) / 864e5));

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

	<section class="card stack" aria-labelledby="members-h">
		<h2 id="members-h">Mitglieder</h2>
		{#if f?.memberError}<p class="error" role="alert">{f.memberError}</p>{/if}
		{#if f?.memberRemoved}<p class="success" role="status">{f.memberRemoved} ist nicht mehr in der Gruppe.</p>{/if}
		<ul class="members">
			{#each data.members as m (m.id)}
				<li>
					<div class="member-row">
						<span class="avatar" aria-hidden="true">{m.name.slice(0, 1).toUpperCase()}</span>
						<span class="grow">{m.name}{m.id === data.me ? ' (du)' : ''}</span>
						<span class="muted">{m.role === 'admin' ? 'Admin' : 'Mitglied'}</span>
					</div>
					{#if data.canModerate && m.id !== data.me}
						<div class="member-actions">
							<form method="POST" action="?/setRole" use:enhance>
								<input type="hidden" name="userId" value={m.id} />
								<input type="hidden" name="role" value={m.role === 'admin' ? 'member' : 'admin'} />
								<button class="btn" type="submit">{m.role === 'admin' ? 'Admin-Rechte entziehen' : 'Zum Admin machen'}</button>
							</form>
							{#if data.isInstanceAdmin}
								<form method="POST" action="?/resetLink" use:enhance>
									<input type="hidden" name="userId" value={m.id} />
									<button class="btn" type="submit">Passwort-Link</button>
								</form>
							{/if}
							<details class="danger-details">
								<summary>Entfernen …</summary>
								<form method="POST" action="?/removeMember" use:enhance class="stack">
									<input type="hidden" name="userId" value={m.id} />
									<label class="check"><input type="checkbox" name="removeEntries" /> Bilder von {m.name} in den Papierkorb legen</label>
									<p class="muted small">Ohne Haken bleiben die Bilder als Erinnerung in der Gruppe und werden als „ehemalig“ markiert.</p>
									<button class="btn danger" type="submit" onclick={confirmSubmit(`${m.name} wirklich aus der Gruppe entfernen?`)}>{m.name} entfernen</button>
								</form>
							</details>
						</div>
						{#if f?.resetLink?.userId === m.id}
							<div class="reset-link" role="status">
								<p class="small">Einmaliger Link für {m.name}, 24 Stunden gültig. Gib ihn nur an {m.name} weiter:</p>
								<code>{f.resetLink.url}</code>
								<button class="btn" type="button" onclick={() => copyText(f!.resetLink.url, 'reset')}>{copied === 'reset' ? 'Kopiert ✓' : 'Kopieren'}</button>
							</div>
						{/if}
					{/if}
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

		<section class="card stack" aria-labelledby="prompts-h">
			<h2 id="prompts-h">Frage des Monats</h2>
			<p class="muted small">Beim Hochladen und in der Erinnerung erscheint jeden Monat eine kleine Anregung, z. B. „Was hat euch diesen Monat zum Lachen gebracht?“. Alle in der Gruppe sehen dieselbe Frage.</p>
			<form method="POST" action="?/setPrompts" use:enhance class="row">
				<label class="check grow"><input type="checkbox" name="prompts" checked={data.group.prompts} /> Frage des Monats anzeigen</label>
				<button class="btn" type="submit">Speichern</button>
			</form>
			{#if f?.promptsSaved}<p class="success" role="status">Gespeichert.</p>{/if}
		</section>
	{/if}
	{#if data.canModerate}
		<section class="card stack" aria-labelledby="trash-h">
			<h2 id="trash-h">Papierkorb</h2>
			<p class="muted small">Entfernte Einträge bleiben 30 Tage hier und werden dann endgültig gelöscht. Inhalte werden hier nicht angezeigt, damit die Aufdecken-Regel auch für Admins gilt.</p>
			{#if f?.trashError}<p class="error" role="alert">{f.trashError}</p>{/if}
			{#if f?.restored}<p class="success" role="status">Wiederhergestellt.</p>{/if}
			{#if data.trash.length}
				<ul class="trash">
					{#each data.trash as t (t.id)}
						<li>
							<div class="grow">
								<strong>{t.who} · {monthName(t.month)} {t.year}</strong>
								<span class="muted small">
									{t.photoCount} {t.photoCount === 1 ? 'Bild' : 'Bilder'} · entfernt von {t.removedBy} am {fmt(t.removedAt)}{t.reason ? ` · „${t.reason}“` : ''} · noch {daysLeft(t.expiresAt)} Tage
								</span>
							</div>
							<span class="actions">
								<form method="POST" action="?/restore" use:enhance>
									<input type="hidden" name="trashId" value={t.id} />
									<button class="btn" type="submit">Wiederherstellen</button>
								</form>
								<form method="POST" action="?/purge" use:enhance>
									<input type="hidden" name="trashId" value={t.id} />
									<button class="btn danger" type="submit" onclick={confirmSubmit('Endgültig löschen? Das lässt sich nicht rückgängig machen.')}>Endgültig löschen</button>
								</form>
							</span>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="muted">Der Papierkorb ist leer.</p>
			{/if}
		</section>
	{/if}

	<section class="card stack danger-zone" aria-labelledby="leave-h">
		<h2 id="leave-h">Gruppe verlassen</h2>
		{#if f?.leaveError}<p class="error" role="alert">{f.leaveError}</p>{/if}
		{#if data.members.length === 1}
			<p class="muted">Du bist das letzte Mitglied. {data.canModerate ? 'Du kannst die Gruppe unten löschen.' : ''}</p>
		{:else if data.canModerate && data.admins === 1}
			<p class="muted">Du bist der einzige Admin. Mache zuerst jemand anderen zum Admin, dann kannst du gehen.</p>
		{:else}
			<form method="POST" action="?/leave" class="stack">
				<label class="check"><input type="checkbox" name="deleteMine" /> Meine Bilder in dieser Gruppe sofort endgültig löschen</label>
				<p class="muted small">Ohne Haken bleiben deine Bilder als Erinnerung für die anderen erhalten.</p>
				<button class="btn danger" type="submit" onclick={confirmSubmit(`„${data.group.name}“ wirklich verlassen?`)}>Gruppe verlassen</button>
			</form>
		{/if}

		{#if data.canModerate}
			<h2 id="delete-h">Gruppe löschen</h2>
			<p class="muted small">Löscht die Gruppe mit allen Bildern, Kommentaren und dem Papierkorb – für alle Mitglieder und endgültig.</p>
			{#if f?.deleteError}<p class="error" role="alert">{f.deleteError}</p>{/if}
			<form method="POST" action="?/deleteGroup" class="stack">
				<label class="field">Zur Bestätigung den Gruppennamen „{data.group.name}“ eingeben
					<input name="confirmName" autocomplete="off" required />
				</label>
				<button class="btn danger" type="submit">Gruppe endgültig löschen</button>
			</form>
		{/if}
	</section>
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
		flex-direction: column;
		gap: 8px;
		padding-bottom: 10px;
		border-bottom: 1px solid var(--line);
	}
	.members li:last-child {
		border-bottom: 0;
		padding-bottom: 0;
	}
	.member-row {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.member-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: 8px;
		padding-left: 48px;
		min-width: 0;
	}
	.member-actions > :global(*) {
		min-width: 0;
		max-width: 100%;
	}
	@media (max-width: 420px) {
		.member-actions {
			padding-left: 0;
		}
		.reset-link {
			margin-left: 0;
		}
	}
	.danger-details summary {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 16px;
		border-radius: 22px;
		border: 1px solid var(--danger);
		color: var(--danger);
		font-weight: 700;
		font-size: 15px;
		cursor: pointer;
		list-style: none;
	}
	.danger-details summary::-webkit-details-marker {
		display: none;
	}
	.danger-details[open] summary {
		margin-bottom: 10px;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 44px;
		font-size: 15px;
		cursor: pointer;
	}
	.check input {
		flex: none;
		width: 24px;
		height: 24px;
		margin: 0;
		accent-color: var(--accent);
	}
	.reset-link {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 12px;
		border-radius: 10px;
		background: var(--bg);
		margin-left: 48px;
	}
	.reset-link p {
		margin: 0;
	}
	.reset-link code {
		overflow-wrap: anywhere;
		font-size: 13px;
	}
	.trash {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.trash li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 12px;
		padding: 10px 12px;
		border: 1px solid var(--line);
		border-radius: 10px;
	}
	.trash .grow {
		display: flex;
		flex-direction: column;
		flex: 1 1 200px;
		min-width: 0;
	}
	.trash .actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.danger-zone h2 + * {
		margin-top: 0;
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
