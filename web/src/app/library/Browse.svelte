<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Choice from "../../ui/Choice.svelte";
  import Notice from "../../ui/Notice.svelte";
  import SearchField from "../../ui/SearchField.svelte";
  import Segments from "../../ui/Segments.svelte";
  import SeenPicker from "../../ui/SeenPicker.svelte";
  import { voiceClass } from "../../ui/theme";
  import { toast } from "../../ui/toasts.svelte.ts";
  import Shown from "../characters/Shown.svelte";
  import { address } from "../shell/address";
  import Back from "./Back.svelte";
  import { search } from "./catalogue";
  import type { Library } from "./library.svelte";
  import { tidy } from "./publish";
  import Wall from "./Wall.svelte";

  type Props = {
    library: Library;
    /** Only what this creator published. */
    by?: string;
    /** Asked for from a story's map. */
    only?: "maps" | undefined;
  };
  let { library, by, only }: Props = $props();

  const kinds = [
    { value: "all", label: "All" },
    { value: "scene", label: "Scenes" },
    { value: "character", label: "People" },
    { value: "lorebook", label: "Lore" },
    { value: "map", label: "Maps" },
  ] as const;
  const orders = [
    { value: "newest", label: "Newest first" },
    { value: "name", label: "By name" },
  ] as const;

  // A creator's page starts with everything of theirs.
  // svelte-ignore state_referenced_locally
  let find = $state(by ? { kind: "all" as const, words: "", order: "newest" as const } : library.find);
  // svelte-ignore state_referenced_locally
  if (only) find.kind = "map";
  const here = $derived(by ? library.shown.filter(({ creator }) => creator.id === by) : library.shown);
  const found = $derived(search(here, find));
  const name = $derived(here.at(-1)?.creator.name);
  const opening = $derived(!library.ready || (library.loading && !library.shown.length));

  // Back from an item, the list is where it was.
  const main = () => document.querySelector("main");
  onMount(() => {
    if (by) return;
    const at = library.scrolled;
    if (at) requestAnimationFrame(() => requestAnimationFrame(() => main()?.scrollTo(0, at)));
  });
  onDestroy(() => {
    if (!by) library.scrolled = main()?.scrollTop ?? 0;
  });
</script>

{#if by}
  <Back href={address.library}>Library</Back>
  <header class={["pen", voiceClass("gold")]}>
    {#if name}
      <span class="seal" aria-hidden="true">{[...name][0]}</span>
      <div>
        <h1><Shown text={name} /></h1>
        <p class="mut">{here.length === 1 ? "One thing" : `${here.length} things`} for you to see.</p>
      </div>
    {:else}
      <div>
        <h1>{opening ? "Library" : "Nothing to show"}</h1>
        {#if !opening}
          <p class="mut">There is nothing by this creator, or what you chose to see hides it.</p>
        {/if}
      </div>
    {/if}
  </header>
{:else}
  <header class="top">
    <h1>Library</h1>
    <div class="buttons">
      <Button href={address.libraryYours}>What you published</Button>
      <Button icon="share" href={address.libraryPublish()}>Publish something</Button>
    </div>
  </header>
{/if}

{#if library.problem}
  <div class="notice">
    <Notice look="problem">
      {library.problem}
      <Button small onclick={() => library.refresh()}>Try again</Button>
    </Notice>
  </div>
{/if}
{#if !by && library.updates.length}
  <div class="notice">
    <Notice title="There is something new">
      <ul>
        {#each library.updates as { entry } (entry.id)}
          <li>
            <a href={address.libraryItem(entry.id)}><Shown text={entry.name} /></a>, which you copied, has
            a newer version.
          </li>
        {/each}
      </ul>
    </Notice>
  </div>
{/if}

{#if !by || name}
  <div class="find">
    <SearchField label={by ? `Search ${name}` : "Search the library"} bind:value={find.words} />
    <Segments label="Kind" options={kinds} bind:value={find.kind} />
  </div>
  <div class="about">
    {#if by}<span></span>
    {:else}
      <SeenPicker
        seen={library.notes.choices}
        left={library.shown.length}
        away={library.hidden}
        onchange={(next) =>
          library
            .choose({ ...next, hidden: tidy(next.hidden) })
            .catch(() => toast("Your choice could not be saved. Try again."))}
      />
    {/if}
    <Choice aria-label="Order" quiet options={orders} bind:value={find.order} />
  </div>
{/if}

{#if opening}<p class="none" role="status">Opening the library…</p>
{:else if found.length}<Wall {library} entries={found} />
{:else if !by || name}
  <p class="none" role="status">
    {here.length ? "Nothing matches." : library.problem ? "" : "Nothing here yet. Yours could be the first."}
    {#if library.hidden && !by}
      {library.hidden === 1 ? "One more thing is" : `${library.hidden} more are`} hidden by what you chose
      to see.
    {/if}
  </p>
{/if}

<style>
  .top,
  .pen,
  .buttons {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 18px;
  }
  .top {
    justify-content: space-between;
  }
  .buttons {
    gap: 10px;
  }
  .pen {
    flex-wrap: nowrap;
    margin-top: 14px;
  }
  h1 {
    overflow-wrap: anywhere;
  }
  .seal {
    display: grid;
    flex: none;
    place-items: center;
    width: 76px;
    height: 88px;
    border: 3px solid var(--voice);
    border-radius: 60px 60px 14px 14px;
    color: var(--voice);
    font: 700 44px/1 var(--head);
  }
  .mut {
    color: var(--mut);
    font-size: 15px;
  }
  .notice {
    max-width: 760px;
    margin-top: 16px;
    overflow-wrap: anywhere;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .find {
    display: grid;
    grid-template-columns: minmax(200px, 420px) auto;
    justify-content: start;
    gap: 12px;
    margin-top: 16px;
  }
  .about {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin: 6px 0 16px;
  }
  .none {
    padding: 50px 0;
    color: var(--mut);
    text-align: center;
  }
  @media (max-width: 640px) {
    .find {
      grid-template-columns: minmax(0, 1fr);
    }
    .seal {
      width: 60px;
      height: 70px;
      font-size: 34px;
    }
  }
</style>
