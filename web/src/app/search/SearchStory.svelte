<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import SearchField from "../../ui/SearchField.svelte";
  import { toast, toasts } from "../../ui/toasts.svelte";
  import type { Story } from "../chat/story.svelte";
  import type { Data } from "../data";
  import { openedFor } from "./going";
  import HitRow from "./HitRow.svelte";
  import { openStory, type OpenStory, searchIn } from "./look";
  import { wordsIn } from "./words";

  type Props = {
    data: Data;
    story: Story;
    open?: boolean;
    /** Shows a message of the branch that is on screen by now. */
    onshow: (message: SavedMessage) => void;
    /** Puts another version on screen. Without it only what is on screen is searched. */
    onflip?: (message: SavedMessage, at: number) => Promise<void>;
    /** What happened without whom this person plays. */
    covered?: (message: SavedMessage) => boolean;
    /** Others are in the story, and are wherever it is. */
    shared?: boolean;
  };
  let { data, story, open = $bindable(false), onshow, onflip, covered, shared = false }: Props = $props();

  const STEP = 50;
  let typed = $state("");
  let most = $state(STEP);
  let texts = $state.raw<OpenStory>();
  let failed = $state(false);

  const words = $derived(wordsIn(typed));
  const result = $derived(
    texts && words.length > 0
      ? searchIn(texts, words, { most, nameOf: (from) => story.nameOf(from), covered, onlyHere: !onflip })
      : undefined,
  );

  // The story is read when the search opens, and let go when it closes.
  let reading = 0;
  async function read() {
    const now = ++reading;
    const saved = story.saved;
    if (!saved) return;
    try {
      const found = await openStory(data, saved);
      if (now === reading) texts = found;
    } catch {
      // It locks: the story closes, and this with it.
      if (now === reading) failed = !story.isClosed();
    }
  }
  function forget() {
    reading++;
    texts = undefined;
    typed = "";
    most = STEP;
    failed = false;
  }
  $effect(() => {
    if (!open) return untrack(forget);
    // Each change to the story renews one of the two.
    void story.saved;
    void story.branch;
    untrack(() => void read());
  });
  $effect(() => {
    if (story.state !== "closed") return;
    open = false;
    asking = undefined;
  });
  /** What was said last about another branch, while its Undo still counts. */
  let told: number | undefined;
  onDestroy(() => {
    forget();
    // Undo would change a story that nobody sees any more.
    if (told !== undefined && toasts.now?.id === told) toasts.now = undefined;
  });

  /** The message of another branch that would take everybody along. */
  let asking = $state<string>();

  async function show(id: string, isAgreed = !shared) {
    const message = story.find(id);
    const isHere = () => story.branch.some((one) => one.id === id);
    if (message && !isHere() && !isAgreed) return void (asking = id);
    asking = undefined;
    open = false;
    if (!message) return toast("This message is gone");
    if (!isHere()) {
      const before = story.branch.at(-1)?.id;
      const versions = story.versions(message);
      const beside = versions.some((one) => story.branch.some(({ id }) => id === one.id));
      await onflip?.(message, versions.findIndex((one) => one.id === id) + 1);
      // If it could not be saved, the story says so.
      if (!isHere()) return;
      toast(
        beside
          ? "This is another version. The story goes on from it now"
          : "This is on another branch. The story goes on there now",
        () => {
          if (before) void story.goTo(before);
        },
      );
      told = toasts.now?.id;
    }
    onshow(message);
  }

  // From the list of all stories.
  let arrived = false;
  $effect(() => {
    if (arrived || story.state !== "open") return;
    arrived = true;
    const id = openedFor(story.id);
    if (id) untrack(() => void show(id));
  });
</script>

<Dialog title="Search this story" wide bind:open>
  <SearchField
    label="Words in this story"
    maxlength={200}
    bind:value={() => typed, (to) => ((typed = to), (most = STEP))}
  />
  <p class="line" role="status">
    {#if failed}The story could not be read. Close this and try again.
    {:else if words.length === 0}All the words have to be there. Put them “in quotes” to find them together.
    {:else if !result}Looking…
    {:else if result.count === 0}{result.covered ? "" : "Nothing found."}
    {:else if result.count === 1}Found once.
    {:else}Found {result.count} times, the newest first.{/if}
  </p>
  {#if result?.covered}<p class="line">Something that is covered for you has this too.</p>{/if}
  {#if texts?.partly && words.length > 0}
    <Notice>Some of this story has not arrived or cannot be read, and was not searched.</Notice>
  {/if}
  {#if result && result.hits.length > 0}
    <ul>
      {#each result.hits as hit (hit.message)}
        <li><HitRow {hit} onclick={() => void show(hit.message)} /></li>
      {/each}
    </ul>
    {#if result.count > most}
      <div><Button onclick={() => (most += STEP)}>Show more</Button></div>
    {/if}
  {/if}
</Dialog>
<Dialog
  title="Go there with everybody?"
  bind:open={() => asking !== undefined, (to) => to || (asking = undefined)}
>
  <p>
    This is not in the story as it goes now. Everybody in the story goes there with you, and it goes
    on from there.
  </p>
  {#snippet actions()}
    <Button onclick={() => (asking = undefined)}>Stay here</Button>
    <Button look="main" onclick={() => void show(asking!, true)}>Go there</Button>
  {/snippet}
</Dialog>

<style>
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
