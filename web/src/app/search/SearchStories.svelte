<script lang="ts">
  import { onDestroy, type Snippet, untrack } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import SearchField from "../../ui/SearchField.svelte";
  import type { Data } from "../data";
  import { address } from "../shell/address";
  import { goToMessage } from "./going";
  import HitRow from "./HitRow.svelte";
  import { FIRST, type Hits, searchAll, searchOne, type StoryFound, Unlocked } from "./look";
  import { wordsIn } from "./words";

  type Props = {
    data: Data;
    /** Something is searched. Only this part sets it. */
    searching?: boolean;
    /** The stories, while nothing is searched. */
    children: Snippet;
  };
  let { data, searching = $bindable(false), children }: Props = $props();

  /** So long after the last key it begins. */
  const WAIT_MS = 250;

  /** There is something to search. */
  let some = $state(false);
  let typed = $state("");
  let found = $state.raw<readonly StoryFound[]>([]);
  let progress = $state.raw({ done: 0, all: 0 });
  /** Stories that were searched only in part. */
  let partly = $state(0);
  let at = $state<"waiting" | "looking" | "done" | "failed">("waiting");
  /** What was asked for beyond the first few, by the story's id. */
  let whole = $state.raw<ReadonlyMap<string, Hits>>(new Map());

  /** Only while somebody searches. */
  const unlocked = new Unlocked();

  const words = $derived(wordsIn(typed));
  /** Changes only when other words are looked for, and not with every space. */
  const wanted = $derived(JSON.stringify(words));

  $effect(() => {
    searching = words.length > 0;
  });

  function clear() {
    found = [];
    whole = new Map();
    partly = 0;
    progress = { done: 0, all: 0 };
    at = "waiting";
  }

  $effect(() => {
    const words = JSON.parse(wanted) as string[];
    untrack(clear);
    if (words.length === 0) return unlocked.clear();
    let stopped = false;
    const timer = setTimeout(async () => {
      at = "looking";
      try {
        for await (const step of searchAll(data, words, unlocked)) {
          if (stopped) return;
          progress = step;
          if (step.partly) partly++;
          if (step.found) found = [...found, step.found];
        }
        if (!stopped) at = "done";
      } catch {
        if (!stopped) at = "failed";
      }
    }, WAIT_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  });

  async function showAll(id: string) {
    const now = wanted;
    try {
      const all = await searchOne(data, id, words, unlocked);
      if (now === wanted && all) whole = new Map(whole).set(id, all);
    } catch {
      if (now === wanted) at = "failed";
    }
  }

  function look() {
    if (data.problem === "closed") {
      typed = "";
      some = false;
      return;
    }
    data.list("chat").then(
      (chats) => (some = chats.length > 0),
      // It closed, and the page goes with it.
      () => {},
    );
  }
  look();
  const stop = untrack(() => data).subscribe((changes) => {
    for (const { parent } of changes) if (parent) unlocked.forget(parent);
    if (data.problem === "closed" || changes.some(({ collection }) => collection === "chat")) look();
  });
  onDestroy(() => {
    stop();
    typed = "";
    clear();
    unlocked.clear();
  });

  const stories = (count: number) => (count === 1 ? "one story" : `${count} stories`);
  const listOf = (names: readonly string[]) => new Intl.ListFormat("en").format(names);
</script>

{#if some}
  <search><SearchField label="Search in all stories" maxlength={200} bind:value={typed} /></search>
{/if}

{#if words.length > 0}
  <section aria-label="What was found">
    <!-- Only the end is read aloud, not every story on the way. -->
    <p class="line" role="status">
      {#if at === "done"}{found.length ? `Found in ${stories(found.length)}.` : "Nothing found."}
      {:else if at === "failed"}The search stopped. Type again to try once more.{/if}
    </p>
    {#if at === "looking" && progress.all > 0}
      <p class="line">Looked through {progress.done} of {stories(progress.all)}…</p>
    {/if}
    {#each found as { id, name, people, hits, count } (id)}
      {const all = $derived(whole.get(id))}
      <article>
        <h2><a href={address.play(id)}><bdi>{name}</bdi></a></h2>
        {#if people.length > 0}
          <p class="line">With {listOf(people)}</p>
        {/if}
        <ul>
          {#each all?.hits ?? hits as hit (hit.message)}
            <li><HitRow {hit} onclick={() => goToMessage(id, hit.message)} /></li>
          {/each}
        </ul>
        {#if !all && count > FIRST}
          <div><Button small onclick={() => showAll(id)}>Show all {count} in this story</Button></div>
        {/if}
      </article>
    {/each}
    {#if at === "done" && partly > 0}
      <Notice>
        Some of {stories(partly)} has not arrived or cannot be read, and was not searched.
      </Notice>
    {/if}
  </section>
{/if}
<!-- It stays as it was, for when the search is over. -->
<div class="stories" hidden={words.length > 0}>{@render children()}</div>

<style>
  search {
    max-width: 480px;
  }
  section,
  .stories:not([hidden]) {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 26px;
  }
  article {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
    max-width: 760px;
  }
  h2 {
    font-size: 24px;
  }
  h2 a {
    overflow-wrap: anywhere;
  }
  .line {
    color: var(--mut);
  }
  .line:empty {
    display: none;
  }
  ul {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
    margin: 0 -12px;
    padding: 0;
    list-style: none;
  }
  li + li {
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
</style>
