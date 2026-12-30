<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Kind } from "../../../protocol/Kind";
  import type { KindRef } from "../../../protocol/KindRef";
  import Button from "../../../ui/Button.svelte";
  import PagePart from "../../../ui/PagePart.svelte";
  import type { PieceLine } from "../../../ui/PieceList.svelte";
  import type { Data } from "../../data";
  import KindChooser from "../kinds/KindChooser.svelte";
  import KindForm from "../kinds/KindForm.svelte";
  import { sortOf } from "../kinds/values";
  import type { ScenePage } from "../scene.svelte";
  import FromCollection from "./FromCollection.svelte";
  import type { StoryPage } from "./page.svelte";
  import type { Surprises } from "./surprises.svelte";

  type Part = "world" | "events" | "rules";
  type Props = {
    data: Data;
    page: StoryPage | ScenePage;
    what: "story" | "scene";
    world: readonly PieceLine[];
    events: readonly PieceLine[];
    rules: readonly PieceLine[];
    /** Draws one of the page's lists, by its name. */
    list: Snippet<[string, readonly PieceLine[]]>;
    back: Snippet<[string, string]>;
    surprises: Surprises;
    onadd: (part: Part, kind: KindRef, name: string) => void;
    /** Somebody of a kind of the user's own. */
    onperson: (name: string, kind: KindRef) => void;
    /** Before the other buttons of the world. */
    first?: Snippet;
  };
  let { data, page, what, world, events, rules, list, back, surprises, onadd, onperson, first }: Props = $props();

  const id = $props.id();
  let bringing = $state(false);
  let choosing = $state(false);
  let making = $state(false);

  function addOwn({ id, name, starts_with }: Kind) {
    const [kind, title] = [{ own: id }, `New ${name}`];
    const sort = sortOf(starts_with);
    if (sort === "speaks") onperson(title, kind);
    else onadd(sort === "happens" ? "events" : "world", kind, title);
  }
</script>

<!-- World, events and rules, and the lorebooks they are in. The same for a story and for a scene. -->
<PagePart id="world" title="World" count={world.length}>
  {#snippet action()}
    {@render back("world", "the world")}
    {@render first?.()}
    <Button small icon="add" onclick={() => onadd("world", { built_in: "place" }, "New place")}>
      New place
    </Button>
    <Button small icon="add" onclick={() => (choosing = true)}>
      Something else
    </Button>
    <Button small icon="book" onclick={() => (bringing = true)}>Add a lorebook</Button>
  {/snippet}
  {@render list("World", world)}
  {#if page.books.length}
    <h3 id="{id}-books">Lorebooks in this {what}</h3>
    <ul aria-labelledby="{id}-books">
      {#each page.books as { book, pieces, own, by } (book.id)}
        <li>
          <span>
            <b>{book.name || "No name"}</b>
            <span class="mut">
              {pieces === 1 ? "1 entry of lore" : `${pieces} entries of lore`}{by ? `, comes with ${by.name}` : ""}
            </span>
          </span>
          {#if page.isForStory(book.id)}
            <Button
              small
              icon="pin"
              aria-label="Keep in Yours: {book.name || 'the lorebook'}"
              onclick={() => void page.standAs(true, book.id).catch(() => (page.failed = true))}>Keep in Yours</Button
            >
          {/if}
          {#if own}
            <Button
              small
              aria-label="Take out: {book.name || 'the lorebook'}"
              onclick={() => page.takeBookOut(book.id)}>Take out</Button
            >
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</PagePart>
<PagePart id="events" title="Events" count={events.length}>
  {#snippet action()}
    {@render back("events", "the events")}
    {#if surprises.count}
      <Button small icon={surprises.looked ? undefined : "show"} aria-expanded={surprises.looked} onclick={() => (surprises.looked = !surprises.looked)}>
        {surprises.looked ? "Cover the surprises" : "Show the surprises"}
      </Button>
    {/if}
    <Button small icon="add" onclick={() => onadd("events", { built_in: "event" }, "New event")}>
      New event
    </Button>
  {/snippet}
  {@render list("Events", events)}
</PagePart>
<PagePart id="rules" title="Rules" count={rules.length}>
  {#snippet action()}
    {@render back("rules", "the rules")}
    <Button small icon="add" onclick={() => onadd("rules", { built_in: "rule" }, "New rule")}>
      New rule
    </Button>
  {/snippet}
  {@render list("Rules", rules)}
</PagePart>
{#if bringing}
  <FromCollection
    {data}
    what="lorebook"
    have={page.bookIds}
    onclose={() => (bringing = false)}
    onpick={(ids) => page.bringIn("lorebook", ids)}
  />
{/if}
{#if choosing}
  <KindChooser
    kinds={page.kinds}
    onclose={() => (choosing = false)}
    onpick={(kind, name) => onadd("world", { built_in: kind }, name)}
    onown={addOwn}
    onnew={() => (making = true)}
  />
{/if}
{#if making}
  <KindForm kinds={page.own} onclose={() => (making = false)} onmade={addOwn} />
{/if}

<style>
  h3 {
    margin-bottom: 2px;
    color: var(--mut);
    font-size: 14px;
    font-weight: 600;
  }
  .mut {
    margin-top: 14px;
    color: var(--mut);
  }
  ul {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding: 8px 0;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
    overflow-wrap: anywhere;
  }
  li > span {
    display: grid;
    min-width: 0;
  }
</style>
