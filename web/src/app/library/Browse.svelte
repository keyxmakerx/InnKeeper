<script lang="ts">
  import { onDestroy, onMount, type Snippet } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Choice from "../../ui/Choice.svelte";
  import Empty from "../../ui/Empty.svelte";
  import Notice from "../../ui/Notice.svelte";
  import SearchField from "../../ui/SearchField.svelte";
  import SeenPicker from "../../ui/SeenPicker.svelte";
  import { voiceClass } from "../../ui/theme";
  import { toast } from "../../ui/toasts.svelte.ts";
  import Shown from "../characters/Shown.svelte";
  import { address } from "../shell/address";
  import Back from "./Back.svelte";
  import { common, search } from "./catalogue";
  import Feature from "./Feature.svelte";
  import FollowButton from "./FollowButton.svelte";
  import Following from "./Following.svelte";
  import type { Library } from "./library.svelte";
  import News from "./News.svelte";
  import { tidy } from "./publish";
  import Wall from "./Wall.svelte";

  type Props = {
    library: Library;
    /** Only what this creator published. */
    by?: string;
    /** Asked for from a story's map. */
    only?: "maps" | undefined;
    /** Stories that come with InnKeeper, for a library that has nothing to show. */
    ready?: Snippet;
  };
  let { library, by, only, ready }: Props = $props();

  const kinds = [
    { value: "all", label: "Everything" },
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
  let find = $state(by ? { kind: "all" as const, words: "", tag: "", order: "newest" as const } : library.find);
  // svelte-ignore state_referenced_locally
  if (only) find.kind = "map";
  const here = $derived(by ? library.shown.filter(({ creator }) => creator.id === by) : library.shown);
  const found = $derived(search(here, find));
  /** The words that creators gave most things of this kind. The one in use stays. */
  const MOST_TAGS = 10;
  const tags = $derived.by(() => {
    const some = here.filter(({ kind }) => find.kind === "all" || kind === find.kind);
    const most = common(some.map((one) => one.tags)).slice(0, MOST_TAGS);
    return find.tag && !most.includes(find.tag) ? [find.tag, ...most] : most;
  });
  /** The newest scene with a picture, unless somebody looks for something certain. */
  const feature = $derived(
    by || find.words.trim() || find.order !== "newest"
      ? undefined
      : found.find(({ kind, picture }) => kind === "scene" && picture !== null),
  );
  const rest = $derived(feature ? found.filter((one) => one !== feature) : found);
  const name = $derived(here.at(-1)?.creator.name);
  const opening = $derived(!library.ready || (library.loading && !library.shown.length));
  const away = $derived(library.hidden === 1 ? "One more thing is" : `${library.hidden} more are`);
  /** Nobody published anything that this person may see. */
  const empty = $derived(!by && !opening && !here.length);

  // Their page shows all of theirs. Nothing is new there afterwards.
  $effect(() => {
    if (by && !opening) void library.saw(here).catch(() => {});
  });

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

{#snippet buttons(where: "wide" | "narrow")}
  <div class={["buttons", where]}>
    <Button small href={address.libraryYours}>What you published</Button>
    <Button small icon="share" href={address.libraryPublish()}>Publish something</Button>
  </div>
{/snippet}

{#if by}
  <Back />
  <header class={["pen", voiceClass("gold")]}>
    {#if name}
      <span class="seal" aria-hidden="true">{[...name][0]}</span>
      <div>
        <h1><Shown text={name} /></h1>
        <p class="mut">{here.length === 1 ? "One thing" : `${here.length} things`} for you to see.</p>
      </div>
      <div class="follow"><FollowButton {library} creator={by} {name} /></div>
    {:else}
      <div>
        <h1>{opening ? "Find" : "Nothing to show"}</h1>
        {#if !opening}
          <p class="mut">There is nothing by this creator, or what you chose to see hides it.</p>
        {/if}
      </div>
    {/if}
  </header>
{:else}
  <header class="top">
    <div class="title">
      <h1>Find something to play</h1>
      <p class="mut">Stories, people, lore and maps from others</p>
    </div>
    {#if !empty}{@render buttons("wide")}{/if}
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

{#if !by && library.news.length}<div class="notice"><News {library} /></div>{/if}

{#if !by || name}
  <!-- Only if it is so for everybody. Its pictures are asked for, and that must not tell what
       somebody chose to see. -->
  {#if empty && !library.hidden && ready && !only}
    <section class="ready" aria-labelledby="ready">
      <h2 id="ready">From InnKeeper, ready to play</h2>
      {@render ready()}
    </section>
  {/if}
  {#if !empty}
    <div class="find">
      <SearchField label={by ? `Search ${name}` : "Search the library"} bind:value={find.words} />
      <Choice aria-label="Kind" options={kinds} bind:value={find.kind} />
    </div>
  {/if}
  {#if tags.length}
    <div class="tags" role="group" aria-label="Tags">
      <Button small look={find.tag ? "plain" : "main"} aria-pressed={!find.tag} onclick={() => (find.tag = "")}>All</Button>
      {#each tags as tag (tag)}
        {const on = $derived(find.tag === tag)}
        <Button small look={on ? "main" : "plain"} aria-pressed={on} onclick={() => (find.tag = on ? "" : tag)}>
          <Shown text={tag} />
        </Button>
      {/each}
    </div>
  {/if}
  {#if feature}
    <div class="feature">{#key feature.id}<Feature {library} entry={feature} />{/key}</div>
  {/if}
  <!-- On a phone the first picture comes before these. -->
  {#if !by && !empty}{@render buttons("narrow")}{/if}
  {#if !by && library.following.length}<div class="notice"><Following {library} /></div>{/if}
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
    {#if !empty}<Choice aria-label="Order" quiet options={orders} bind:value={find.order} />{/if}
  </div>
{/if}

{#if opening}<p class="none" role="status">Opening the library…</p>
{:else if rest.length}<Wall {library} entries={rest} />
{:else if empty}
  {#if !library.problem}
    <div role="status">
      <Empty
        icon="browse"
        title={library.hidden ? "Nothing from others to show." : "Nobody here has published anything yet."}
        line={library.hidden ? `${away} hidden by what you chose to see.` : "Yours could be the first."}
      >
        <Button icon="share" href={address.libraryPublish()}>Publish something</Button>
        <Button href={address.libraryYours}>What you published</Button>
      </Empty>
    </div>
  {/if}
{:else if !feature && (!by || name)}
  <p class="none" role="status">
    Nothing matches. {#if library.hidden && !by}{away} hidden by what you chose to see.{/if}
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
  .title {
    flex: 1 1 320px;
  }
  .buttons {
    gap: 10px;
  }
  .narrow {
    display: none;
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
    border-radius: var(--r-face);
    color: var(--voice);
    font: 700 44px/1 var(--head);
  }
  .follow {
    margin-left: auto;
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
    grid-template-columns: minmax(200px, 420px) 170px;
    justify-content: start;
    gap: 12px;
    margin-top: 16px;
  }
  /* One line that goes on under the finger, so that the pictures stay near. */
  .tags {
    display: flex;
    gap: 8px;
    margin: 0 -28px;
    padding: 12px 28px 6px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .tags > :global(.button) {
    flex: none;
    text-transform: capitalize;
  }
  .ready {
    display: grid;
    gap: 12px;
    margin-top: 18px;
  }
  .feature {
    margin-top: 10px;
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
      grid-template-columns: minmax(0, 1fr) 142px;
      gap: 8px;
    }
    .wide {
      display: none;
    }
    .narrow {
      display: flex;
      margin-top: 16px;
    }
    .tags {
      margin: 0 -16px;
      padding-inline: 16px;
    }
    .seal {
      width: 60px;
      height: 70px;
      font-size: 34px;
    }
  }
</style>
