<script module lang="ts">
  /** Whether it has said what a suggestion costs, since the app was opened. */
  let told = false;
</script>

<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import StoryNote from "../../ui/StoryNote.svelte";
  import { typedOutOfCharacter } from "../../engine";
  import { stream } from "../ai";
  import type { Models } from "../ai/mine.svelte";
  import type { Playing } from "../chat/playing.svelte";
  import { Suggesting } from "./suggesting.svelte";

  type Props = {
    playing: Playing;
    models: Models;
    /** What stands in the box is said out of character. */
    aside: boolean;
    /** The button for it, which the message box shows. Undefined while there is none. */
    offer: { label: string; onclick: () => void } | undefined;
    /** Goes back to the message box. */
    onback: () => void;
  };
  let { playing, models, aside, offer = $bindable(), onback }: Props = $props();

  const suggesting = untrack(
    () =>
      new Suggesting({
        playing,
        models: () => models.choices,
        fallback: () => models.default,
        tuningOf: (model) => models.tuningOf(model),
        stream,
      }),
  );
  onDestroy(() => suggesting.close());

  let telling = $state(false);
  const { asking } = $derived(suggesting);
  /** Somebody else's turn, or nothing for the story. */
  const isOver = $derived(
    aside || playing.stretch !== undefined || typedOutOfCharacter(playing.draft) !== undefined,
  );
  const label = $derived(playing.draft.trim() ? "Write it out" : "Suggest");
  const isFree = $derived(!isOver && !suggesting.busy && !suggesting.canUndo && !telling);
  $effect(() => {
    offer = isFree ? { label, onclick: press } : undefined;
  });
  let allowing = $state(false);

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
    allowing = true;
    await suggesting.allow();
    allowing = false;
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

<!-- Nothing has been sent yet. -->
<Dialog
  title="May this AI service read the story?"
  bind:open={() => asking !== undefined, (open) => open || (suggesting.asking = undefined)}
>
  {#if asking}
    <p>
      Your suggestion would come from <strong>{asking.name}</strong>, which is run by
      <strong>{asking.service}</strong>.
    </p>
    <p>
      If you allow it, it may be sent anything in this story that an AI may read, also for the
      characters, the narrator and the Ledger. Each time it gets only what is needed. Whoever runs
      it can read what it is sent.
    </p>
  {/if}
  {#snippet actions()}
    <Button onclick={() => (suggesting.asking = undefined)}>Not now</Button>
    <Button look="main" busy={allowing} onclick={allow}>Allow for this story</Button>
  {/snippet}
</Dialog>

<style>
  .about {
    --mut: var(--about);
    --acc: var(--about);
  }
  p + p {
    margin-top: 0.8em;
  }
</style>
