<script lang="ts">
  import type { LibraryKind } from "../../protocol/LibraryKind";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Shown from "../characters/Shown.svelte";
  import { address } from "../shell/address";
  import Entries from "./Entries.svelte";
  import type { Library } from "./library.svelte";

  let { library, id }: { library: Library; id: string } = $props();

  const all = $derived(library.shown.filter(({ creator }) => creator.id === id).toReversed());
  const name = $derived(all[0]?.creator.name);
  const groups: { kind: LibraryKind; label: string }[] = [
    { kind: "character", label: "Characters" },
    { kind: "scene", label: "Scenes" },
    { kind: "lorebook", label: "Lorebooks" },
  ];
</script>

<div class="page">
  <div><Button small icon="back" href={address.library}>Library</Button></div>
  {#if name}
    <h1><Shown text={name} /></h1>
    {#each groups as { kind, label } (kind)}
      {const entries = $derived(all.filter((entry) => entry.kind === kind))}
      {#if entries.length}
        <section aria-labelledby="by-{kind}">
          <h2 id="by-{kind}">{label}</h2>
          <Entries {library} {kind} {label} {entries} />
        </section>
      {/if}
    {/each}
  {:else if library.problem}
    <h1>Library</h1>
    <Notice look="problem">{library.problem}</Notice>
  {:else if library.loading || !library.ready}
    <h1>Library</h1>
    <p role="status">Opening…</p>
  {:else}
    <h1>Nothing to show</h1>
    <p>There is nothing by this creator, or what you chose to see hides it.</p>
  {/if}
</div>

<style>
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
    max-width: 1080px;
  }
  h1 {
    margin: 0;
    overflow-wrap: anywhere;
  }
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
</style>
