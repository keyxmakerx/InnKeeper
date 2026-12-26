<script lang="ts">
  import { gist, headingOf, isFresh, type LedgerLine, type LedgerPage, type Outfit } from "./ledger";
  import Icon from "./Icon.svelte";
  import LedgerSheet from "./LedgerSheet.svelte";
  import Portrait from "./Portrait.svelte";
  import SearchField from "./SearchField.svelte";
  import type { Suggestion } from "./suggest";

  type Props = {
    /** Those who are here first. */
    pages: readonly LedgerPage[];
    /** Whose page is open. On a phone nobody means the list, on a computer the first. */
    open?: string;
    onchange: (who: string, line: LedgerLine) => void;
    onremove: (who: string, line: LedgerLine) => void;
    onallow: (who: string, name: string) => void;
    /** Saves an outfit with the character. Without it, there are no outfits. */
    onoutfit?: (who: string, outfit: Outfit) => void;
    /** Suggested for how someone feels. */
    moods?: (who: string) => readonly Suggestion[];
  };

  let { pages, open = $bindable(), onchange, onremove, onallow, onoutfit, moods }: Props = $props();
  let query = $state("");
  let place = $state<HTMLElement>();
  const page = $derived(pages.find(({ who }) => who.id === open));
  const shown = $derived(page ?? pages[0]);
  const found = $derived(pages.filter(({ who }) => who.name.toLowerCase().includes(query.trim().toLowerCase())));
  const groups = $derived([
    { title: "Here now", pages: found.filter(({ seen }) => !seen) },
    { title: "Away", pages: found.filter(({ seen }) => seen) },
  ]);

  // On a phone the list and the page take each other's place, so the focus has to follow.
  function go(to?: string) {
    const from = open;
    open = to;
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body && document.activeElement?.checkVisibility()) return;
      place?.querySelector<HTMLElement>(to ? ".back" : `[data-who="${CSS.escape(from ?? "")}"]`)?.focus();
      place?.scrollIntoView({ block: "nearest" });
    });
  }
</script>

<!-- What everyone is doing, wearing and feeling, worked out from the story. -->
<div class={["ledger", { one: page }]} bind:this={place}>
  <nav aria-label="Whose page">
    {#if pages.length > 12}<SearchField label="Find someone" bind:value={query} />{/if}
    {#each groups as group (group.title)}
      {#if group.pages.length}
        <h3>{group.title}</h3>
        <ul>
          {#each group.pages as one (one.who.id)}
            <li>
              <button type="button" class={{ seen: one.seen }} data-who={one.who.id} aria-current={one === shown ? "true" : undefined} onclick={() => go(one.who.id)}>
                <Portrait name={one.who.name} src={one.who.src} accent={one.who.accent} size="small" />
                <span class="words">
                  <span class="name">{one.who.name}{#if isFresh(one)}<span class="tag">Changed</span>{/if}</span>
                  <span class="gist">{one.seen ? `Last seen ${one.seen}` : gist(one)}</span>
                  {#if !one.seen && headingOf(one)}<span class="gist">{headingOf(one)}</span>{/if}
                </span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {/each}
    {#if !found.length}<p role="status">Nobody is called that.</p>{/if}
  </nav>
  {#if shown}
    <div class="page">
      <button type="button" class="back" onclick={() => go()}><Icon name="back" size={16} />Everyone</button>
      {#key shown.who.id}
        <LedgerSheet
          moods={moods?.(shown.who.id)}
          page={shown}
          onchange={(line) => onchange(shown.who.id, line)}
          onremove={(line) => onremove(shown.who.id, line)}
          onallow={(name) => onallow(shown.who.id, name)}
          onoutfit={onoutfit && ((outfit) => onoutfit(shown.who.id, outfit))}
        />
      {/key}
    </div>
  {/if}
</div>

<style>
  .ledger {
    display: grid;
    grid-template-columns: 236px minmax(0, 1fr);
    gap: 24px;
    align-items: start;
    min-height: min(620px, calc(100dvh - 140px)); /* one size, whoever is chosen */
  }
  nav {
    position: sticky;
    top: 0;
    max-height: min(620px, calc(100dvh - 150px));
    padding: 2px;
    overflow-y: auto;
    scrollbar-width: thin;
  }
  h3 {
    margin: 10px 8px 4px;
    color: var(--mut);
    font-size: 14px;
  }
  h3:first-child {
    margin-top: 0;
  }
  nav button {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 58px;
    padding: 6px 8px;
    border-radius: var(--r);
    text-align: left;
  }
  nav button:hover,
  [aria-current] {
    background: var(--soft);
  }
  .seen :global(.arch) {
    filter: grayscale(0.8);
  }
  .words {
    flex: 1;
    min-width: 0;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 600;
    line-height: 1.3;
  }
  .tag {
    margin-left: auto;
    padding: 0 6px;
    border-radius: var(--r-pill);
    background: var(--mark);
    color: var(--onmark);
    font-size: 12px;
  }
  .gist {
    display: block;
    overflow: hidden;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.35;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .back {
    display: none;
  }
  @media (max-width: 640px) {
    .ledger {
      display: block;
      min-height: calc(100dvh - 190px);
    }
    nav {
      position: static;
      max-height: none;
    }
    .one nav,
    .ledger:not(.one) .page {
      display: none;
    }
    nav [aria-current] {
      background: none;
    }
    .back {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      min-height: 44px;
      margin: -8px 0 4px;
      color: var(--acc);
      font-weight: 600;
    }
  }
</style>
