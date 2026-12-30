<script module lang="ts">
  /** Whether it has said what a suggestion costs, since the app was opened. */
  let told = false;
</script>

<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import StoryNote from "../../ui/StoryNote.svelte";
  import { typedOutOfCharacter } from "../../engine";
  import type { Models } from "../ai/mine.svelte";
  import AllowService from "../chat/AllowService.svelte";
  import type { Playing } from "../chat/playing.svelte";
  import { Suggesting } from "./suggesting.svelte";

  type Props = {
    playing: Playing;
    models: Models;
    /** The button for it, which the message box shows. Undefined while there is none. */
    offer: { label: string; onclick: () => void } | undefined;
    /** Goes back to the message box. */
    onback: () => void;
  };
  let { playing, models, offer = $bindable(), onback }: Props = $props();

  const suggesting = untrack(
    () =>
      new Suggesting({
        playing,
        models: () => models.choices,
        fallback: () => models.default,
        tuningOf: (model) => models.tuningOf(model),
      }),
  );
  onDestroy(() => suggesting.close());

  let telling = $state(false);
  const { asking } = $derived(suggesting);
  /** Somebody else's turn, or nothing for the story. */
  const isOver = $derived(
    playing.stretch !== undefined || typedOutOfCharacter(playing.draft) !== undefined,
  );
  const label = $derived(playing.draft.trim() ? "Write it out" : "Suggest");
  const isFree = $derived(!isOver && !suggesting.busy && !suggesting.canUndo && !telling);
  $effect(() => {
    offer = isFree ? { label, onclick: press } : undefined;
  });

  $effect(() => {
    void playing.draft;
    void playing.story.saved?.playing;
    const over = isOver;
    untrack(() => (over ? suggesting.stop() : suggesting.look()));
  });

  function press() {
    if (told) return void write();
    telling = true;
    onback();
  }
  function goOn() {
    told = true;
    telling = false;
    void write();
  }
  /** Each button here goes away once it is pressed, and with it the place of the
   * keyboard. */
  async function write(another = false) {
    onback();
    await (another ? suggesting.another() : suggesting.suggest());
    // Not if somebody has gone elsewhere meanwhile.
    if (document.activeElement === document.body) onback();
  }
  const then = (what: () => void) => () => {
    what();
    onback();
  };
  async function allow() {
    await suggesting.allow();
    if (document.activeElement === document.body) onback();
  }
</script>

<!-- Stands above the message box. It writes into the box and never sends. -->
{#if !isOver}
  <div class="about" role="status">
    {#if suggesting.busy}
      <StoryNote
        text="Writing a suggestion for you."
        action={{ label: "Stop", onclick: then(() => suggesting.stop()) }}
      />
    {:else if telling}
      <StoryNote
        text="A suggestion goes into your message box and is never sent by itself. Each one costs about as much as a reply."
        action={{ label, onclick: goOn }}
        also={{ label: "Not now", onclick: then(() => (telling = false)) }}
      />
    {:else if suggesting.canUndo}
      <StoryNote
        text="Change what you like, then send it."
        action={{ label: "Undo", onclick: then(() => suggesting.undo()) }}
        also={{ label: "Another", onclick: () => void write(true) }}
      />
    {:else if suggesting.problem}
      <StoryNote text={suggesting.problem} />
    {/if}
  </div>
{/if}

<AllowService {asking} what="Your suggestion" onallow={allow} onclose={() => (suggesting.asking = undefined)} />

<style>
  .about {
    --mut: var(--about);
    --acc: var(--about);
  }
</style>
