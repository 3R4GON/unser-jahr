<script lang="ts">
	import { enhance } from '$app/forms';
	import Icon from '#lib/Icon.svelte';
	import { monthName } from '#lib/months.ts';

	let { data, form } = $props();
	const fav = $derived(data.fav);
	const byMonth = $derived(
		Array.from({ length: 12 }, (_, i) => ({ month: i + 1, photos: data.photos.filter((p) => p.month === i + 1) })).filter((m) => m.photos.length)
	);
	const yearHref = $derived(`/g/${data.group.id}/${data.year}`);
	const list = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} und ${names.at(-1)}`);
	let busy = $state('');
</script>

<svelte:head><title>Lieblingsbild {data.year} · {data.group.name}</title></svelte:head>

<div class="page stack">
	<header class="top">
		<a class="btn icon-btn" href={yearHref} aria-label="Zurück zum Jahr"><Icon name="left" /></a>
		<div>
			<h1>Lieblingsbild {data.year}</h1>
			<p class="hand muted">{data.group.name}</p>
		</div>
	</header>

	{#if !fav.open}
		<section class="card stack">
			<p>
				Ab dem <strong>30. Dezember {data.year}</strong> wählt hier jede und jeder das Lieblingsbild des Jahres. Was die anderen gewählt haben, siehst du,
				sobald du selbst gewählt hast.
			</p>
			<a class="btn" href={yearHref}>Zurück zum Jahr</a>
		</section>
	{:else}
		{#if form?.error}<p class="error" role="alert">{form.error}</p>{/if}

		{#if fav.picks.length}
			<section class="card stack" aria-labelledby="picks-h">
				<h2 id="picks-h">Eure Lieblingsbilder</h2>
				<ul class="picks">
					{#each fav.picks as p (p.name)}
						<li class="polaroid pick">
							{#if p.photo}
								<img src={`/api/photos/${p.photo.id}/thumb`} alt={p.photo.title || `Lieblingsbild von ${p.name}`} />
							{:else}
								<a class="hidden-pick" href={`/g/${data.group.id}/${data.year}/${p.month}`}>
									<Icon name="lock" size={22} />
									<span>aus dem {monthName(p.month)} – lade dein {monthName(p.month)}-Bild hoch, um es zu sehen</span>
								</a>
							{/if}
							<span class="hand cap">{p.isMe ? 'Deine Wahl' : p.name}</span>
							<span class="muted small">{monthName(p.month)}{p.ownerName ? ` · Bild von ${p.ownerName}` : ''}</span>
						</li>
					{/each}
				</ul>
				{#if fav.waitingFor.length}<p class="muted">{list(fav.waitingFor)} {fav.waitingFor.length === 1 ? 'wählt' : 'wählen'} noch.</p>{/if}
			</section>
		{:else}
			<section class="card stack intro">
				<p><strong>Welches Bild war für dich das schönste des Jahres?</strong> Tippe es an.</p>
				{#if fav.chosen.length}
					<p class="muted">{list(fav.chosen)} {fav.chosen.length === 1 ? 'hat' : 'haben'} schon gewählt – sobald du gewählt hast, siehst du, welches.</p>
				{:else}
					<p class="muted">Die Wahl der anderen siehst du, sobald du selbst gewählt hast.</p>
				{/if}
			</section>
		{/if}

		<section class="stack" aria-labelledby="choose-h">
			<h2 id="choose-h">{fav.minePhotoId ? 'Deine Wahl ändern' : 'Bilder des Jahres'}</h2>
			{#if !byMonth.length}
				<p class="muted">Für {data.year} sind für dich noch keine Bilder aufgedeckt.</p>
			{/if}
			{#each byMonth as m (m.month)}
				<h3 class="hand month">{monthName(m.month)}</h3>
				<ul class="grid">
					{#each m.photos as p (p.id)}
						<li>
							<form
								method="POST"
								action="?/pick"
								use:enhance={() => {
									busy = p.id;
									return async ({ update }) => {
										await update();
										busy = '';
									};
								}}
							>
								<input type="hidden" name="photoId" value={p.id} />
								<button
									class="tile"
									class:sel={fav.minePhotoId === p.id}
									type="submit"
									aria-pressed={fav.minePhotoId === p.id}
									disabled={!!busy}
								>
									<img src={`/api/photos/${p.id}/thumb`} alt="" loading="lazy" />
									<span class="who"
										><span class="sr-only">{p.main ? 'Bild' : 'Extrabild'} aus dem {monthName(m.month)} von </span>{p.person}{p.main ? '' : ' · Extra'}{#if p.title}<span
												class="sr-only">: {p.title}</span
											>{/if}</span
									>
									{#if fav.minePhotoId === p.id}<span class="badge"><Icon name="check" size={16} />Deine Wahl</span>{/if}
								</button>
							</form>
						</li>
					{/each}
				</ul>
			{/each}
		</section>
	{/if}
</div>

<style>
	.page {
		max-width: 960px;
		margin: 0 auto;
		padding: 16px;
	}
	.top {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	h1 {
		margin: 0;
	}
	.top p {
		margin: 0;
		font-size: 20px;
	}
	.small {
		font-size: 13px;
	}
	.picks {
		display: flex;
		flex-wrap: wrap;
		gap: 20px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.pick {
		display: flex;
		flex-direction: column;
		gap: 4px;
		width: calc(50% - 10px);
		max-width: 240px;
	}
	.pick img,
	.hidden-pick {
		width: 100%;
		aspect-ratio: 1;
		object-fit: cover;
	}
	.hidden-pick {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding: 16px;
		text-align: center;
		background: color-mix(in srgb, var(--ink) 8%, transparent);
		color: var(--muted);
		font-size: 14px;
	}
	.cap {
		font-size: 22px;
	}
	.month {
		margin: 8px 0 0;
		font-size: 24px;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
		gap: 10px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.tile {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 4px;
		width: 100%;
		padding: 6px;
		border: 3px solid transparent;
		border-radius: 10px;
		background: var(--paper, #fffdf9);
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
	.tile.sel {
		border-color: var(--accent);
	}
	.tile:focus-visible {
		outline: 3px solid var(--accent);
		outline-offset: 2px;
	}
	.tile img {
		width: 100%;
		aspect-ratio: 1;
		object-fit: cover;
		border-radius: 4px;
	}
	.who {
		font-size: 13px;
		color: var(--muted);
	}
	.badge {
		position: absolute;
		top: 10px;
		left: 10px;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--accent);
		color: var(--on-accent, #fff);
		font-size: 12px;
	}
</style>
