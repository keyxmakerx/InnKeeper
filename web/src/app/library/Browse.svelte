<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import SearchField from "../../ui/SearchField.svelte";
  import Segments from "../../ui/Segments.svelte";
  import Select from "../../ui/Select.svelte";
  import { address } from "../shell/address";
  import { common, search } from "./catalogue";
  import ChoicesDialog from "./ChoicesDialog.svelte";
  import Entries from "./Entries.svelte";
  import type { Library } from "./library.svelte";

  let { library }: { library: Library } = $props();

  const find = $derived(library.find);
  const ofKind = $derived(library.shown.filter(({ kind }) => kind === find.kind));
  const tags = $derived(common(ofKind.map((entry) => entry.tags)));
  // What was chosen may be gone or hidden since.
  const tag = $derived(tags.includes(find.tag) ? find.tag : "");
  const found = $derived(search(library.shown, { ...find, tag }));
  const names = { character: "characters", scene: "scenes", lorebook: "lorebooks" };

  let choosing = $state(false);

  // Back from an item, the list is where it was.
  const main = () => document.querySelector("main");
  onMount(() => {
    const at = library.scrolled;
    if (at) requestAnimationFrame(() => requestAnimationFrame(() => main()?.scrollTo(0, at)));
  });
  onDestroy(() => {
    library.scrolled = main()?.scrollTop ?? 0;
  });
</script>

<div class="page">
  <div class="top">
    <h1>Library</h1>
    <div class="buttons">
      <Button icon="eye" onclick={() => (choosing = true)}>What you see</Button>
      <Button icon="quill" href={address.libraryYours}>What you published</Button>
      <Button look="main" icon="share" href={address.libraryPublish()}>Publish</Button>
    </div>
  </div>
  <p class="quiet">Made by people on this server. Take a copy, and it is yours to play and change.</p>

  {#if library.problem}
    <Notice look="problem">
      {library.problem}
      <Button small onclick={() => library.refresh()}>Try again</Button>
    </Notice>
  {/if}
  {#if library.updates.length}
    <Notice title="There is something new">
      <ul>
        {#each library.updates as { entry } (entry.id)}
          <li><a href={address.libraryItem(entry.id)}>{entry.name}</a>, which you copied, has an update.</li>
        {/each}
      </ul>
    </Notice>
  {/if}

  <div class="find">
    <Segments
      label="What to show"
      options={[
        { value: "character", label: "Characters" },
        { value: "scene", label: "Scenes" },
        { value: "lorebook", label: "Lorebooks" },
      ]}
      bind:value={library.find.kind}
    />
    <div class="search"><SearchField label="Search {names[find.kind]}" bind:value={library.find.words} /></div>
  </div>
  <div class="find">
    {#if tags.length}
      <Select
        label="With the tag"
        options={[{ value: "", label: "Any" }, ...tags.map((one) => ({ value: one, label: one }))]}
        bind:value={() => tag, (value) => (library.find.tag = value ?? "")}
      />
    {/if}
    <Select
      label="Order"
      options={[
        { value: "newest", label: "Newest first" },
        { value: "name", label: "By name" },
      ]}
      bind:value={
        () => find.order, (value) => (library.find.order = value === "name" ? "name" : "newest")
      }
    />
  </div>

  <p class="quiet" role="status">
    {#if !library.ready || (library.loading && !library.shown.length)}Opening the library…
    {:else if found.length !== ofKind.length}{found.length} of {ofKind.length} found.
    {:else if ofKind.length}{ofKind.length} in all.{/if}
    {#if library.hidden}
      {library.hidden === 1 ? "One more thing is" : `${library.hidden} more things are`} in the library
      and hidden by what you chose to see.
    {/if}
  </p>

  {#if library.ready && !library.loading && !library.problem && !ofKind.length}
    <p>No {names[find.kind]} here yet. Yours could be the first.</p>
  {:else}
    <Entries
      {library}
      kind={find.kind}
      entries={found}
      label={{ character: "Characters", scene: "Scenes", lorebook: "Lorebooks" }[find.kind]}
    />
  {/if}
</div>

{#if choosing}<ChoicesDialog {library} onclose={() => (choosing = false)} />{/if}

<style>
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    max-width: 1080px;
  }
  .top,
  .buttons,
  .find {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
  }
  .top {
    justify-content: space-between;
  }
  .buttons {
    gap: 8px;
  }
  .find {
    align-items: end;
  }
  .search {
    flex: 1 1 240px;
  }
  .quiet {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    overflow-wrap: anywhere;
  }
</style>
