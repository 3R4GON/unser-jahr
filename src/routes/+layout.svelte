<script lang="ts">
	import { accentOf } from '#lib/months.ts';
	import '../app.css';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import Icon from '#lib/Icon.svelte';
	import { initInstall } from '#lib/install.svelte.ts';
	import { loadDraft, markRedirected } from '#lib/upload-draft.ts';

	let { data, children } = $props();
	const accent = $derived(accentOf(data.user?.accent));
	// Darstellung nach dem Speichern sofort übernehmen (beim Laden setzt sie schon der Server)
	$effect(() => {
		document.documentElement.dataset.theme = data.user?.theme ?? 'system';
	});
	onMount(() => {
		initInstall();
		// Android hat die App während der Fotoauswahl beendet und auf der Startseite neu gestartet:
		// einmal zurück zum Monat, dort wird die Auswahl wiederhergestellt
		if (data.user)
			void loadDraft(data.user.id).then(async (d) => {
				if (!d || d.redirected || location.pathname === d.path) return;
				await markRedirected(d);
				await goto(d.path, { replaceState: true });
			});
	});

	const gid = $derived(page.params.gid ?? data.groups[0]?.id);
	const group = $derived(data.groups.find((g) => g.id === gid));
	const nav = $derived(
		gid
			? [
					{ href: `/g/${gid}/${page.params.year ?? data.now.year}`, label: 'Jahr', icon: 'grid', match: new RegExp(`^/g/[^/]+/\\d{4}(/\\d+)?$(?<!/${data.now.year}/${data.now.month})`) },
					{ href: `/g/${gid}/${data.now.year}/${data.now.month}`, label: 'Hochladen', icon: 'upload', match: new RegExp(`^/g/[^/]+/${data.now.year}/${data.now.month}$`) },
					{ href: `/g/${gid}/settings`, label: 'Gruppe', icon: 'users', match: /^\/g\/[^/]+\/settings$/ },
					{ href: '/settings', label: 'Konto', icon: 'settings', match: /^\/settings/ }
				]
			: [
					{ href: '/groups', label: 'Gruppen', icon: 'users', match: /^\/groups/ },
					{ href: '/settings', label: 'Konto', icon: 'settings', match: /^\/settings/ }
				]
	);
	const isActive = (m: RegExp) => m.test(page.url.pathname);
	// Vollbild-Ansichten ohne Navigation
	const immersive = $derived(!!page.route.id?.endsWith('/rueckblick'));
	const chrome = $derived(!!data.user && !immersive);
</script>

<svelte:head>
	<title>Unser Jahr</title>
</svelte:head>

<div
	class="app"
	style:--accent={accent.value}
	style:--on-accent={accent.on ?? null}
	style:--accent-text-light={accent.text ?? null}
>
	{#if chrome}
		<aside class="sidebar">
			<div class="brand">
				<span class="brand-name">Unser Jahr</span>
				{#if group}<span class="hand brand-group">{group.name}</span>{/if}
			</div>
			<nav aria-label="Hauptnavigation" class="side-nav">
				{#each nav as item (item.href)}
					<a href={item.href} class:active={isActive(item.match)} aria-current={isActive(item.match) ? 'page' : undefined}>
						<Icon name={item.icon} />{item.label}
					</a>
				{/each}
			</nav>
			{#if data.groups.length > 0}
				<div class="side-groups">
					<span class="side-label">GRUPPEN</span>
					{#each data.groups as g (g.id)}
						<a href={`/g/${g.id}/${data.now.year}`} class:active={g.id === gid}>{g.name}</a>
					{/each}
					<a href="/groups" class="muted">+ Neue Gruppe</a>
				</div>
			{/if}
			<form method="POST" action="/logout" class="logout">
				<button class="btn" type="submit"><Icon name="logout" size={18} />Abmelden</button>
			</form>
		</aside>
	{/if}

	<main class:with-nav={chrome}>
		{@render children()}
	</main>

	{#if chrome}
		<nav aria-label="Hauptnavigation" class="bottom-nav">
			{#each nav as item (item.href)}
				<a href={item.href} class:active={isActive(item.match)} aria-current={isActive(item.match) ? 'page' : undefined}>
					<Icon name={item.icon} size={22} />{item.label}
				</a>
			{/each}
		</nav>
	{/if}
</div>

<style>
	.app {
		min-height: 100dvh;
		display: flex;
	}
	main {
		flex: 1;
		min-width: 0;
	}
	.sidebar {
		display: none;
	}
	.bottom-nav {
		position: fixed;
		inset: auto 0 0 0;
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: 1fr;
		background: var(--paper);
		border-top: 1px solid var(--line);
		padding: 4px 8px calc(8px + env(safe-area-inset-bottom));
		z-index: 10;
	}
	.bottom-nav a {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		padding: 8px 0;
		font-size: 11px;
		text-decoration: none;
		color: var(--muted);
	}
	.bottom-nav a.active {
		color: var(--accent-text);
		font-weight: 700;
	}
	main.with-nav {
		padding-bottom: 90px;
	}

	@media (min-width: 900px) {
		.bottom-nav {
			display: none;
		}
		main.with-nav {
			padding-bottom: 0;
		}
		.sidebar {
			position: sticky;
			top: 0;
			height: 100dvh;
			width: 260px;
			flex-shrink: 0;
			display: flex;
			flex-direction: column;
			gap: 28px;
			padding: 32px 20px;
			background: var(--paper);
			border-right: 1px solid var(--line);
			overflow-y: auto;
		}
		.brand {
			display: flex;
			flex-direction: column;
		}
		.brand-name {
			font-size: 20px;
			font-weight: 700;
		}
		.brand-group {
			font-size: 22px;
			color: var(--muted);
		}
		.side-nav,
		.side-groups {
			display: flex;
			flex-direction: column;
			gap: 4px;
		}
		.side-nav a,
		.side-groups a {
			min-height: 44px;
			display: flex;
			align-items: center;
			gap: 12px;
			padding: 0 12px;
			border-radius: 10px;
			text-decoration: none;
			font-size: 15px;
		}
		.side-nav a.active {
			background: var(--bg);
			color: var(--accent-text);
			font-weight: 700;
		}
		.side-groups a.active {
			font-weight: 700;
		}
		.side-label {
			font-size: 12px;
			font-weight: 700;
			color: var(--muted);
			padding: 0 12px;
		}
		.logout {
			margin-top: auto;
		}
	}
</style>
