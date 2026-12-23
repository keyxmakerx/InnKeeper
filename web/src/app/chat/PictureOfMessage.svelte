<script lang="ts">
  import { untrack } from "svelte";
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { stream } from "../ai";
  import type { Models } from "../ai/mine.svelte";
  import Paint, { type Subject } from "../characters/Paint.svelte";
  import type { Data } from "../data";
  import type { Asks } from "../together/gate";
  import { backgroundModel, mayRead } from "./models";
  import { describeMoment, everybodyIn, keepWithMessage } from "./painting";
  import type { Pictures } from "./pictures.svelte";
  import type { Playing } from "./playing.svelte";

  type Props = {
    data: Data;
    playing: Playing;
    models: Models;
    pictures: Pictures;
    message: SavedMessage;
    /** In a shared story, where everybody has to agree. */
    asks?: Pick<Asks, "stream" | "makePicture">;
    onclose: () => void;
  };
  let { data, playing, models, pictures, message, asks, onclose }: Props = $props();
  const { story } = $derived(playing);

  // A new one stays on its sheet while it is saved with the message.
  let another = $state(untrack(() => !message.picture));
  let deleting = $state(false);
  let busy = $state(false);
  const kept = $derived(another ? null : message.picture);

  const { saved } = $derived(story);
  const writer = $derived(
    saved && backgroundModel(saved, models.choices, models.default, models.wantedFor("background")),
  );
  const describes = $derived(writer && saved && mayRead(saved, writer.ref) ? writer : undefined);
  const subject = $derived<Subject>({
    title: "A picture for this moment",
    shape: "wide",
    describe:
      describes && ((signal) => describeMoment(playing.story, message.id, describes, asks?.stream ?? stream, signal)),
    reads: "the newest messages, what people wear and what everyone may read about them",
    people: everybodyIn(story),
    asksWhatItShows: true,
  });

  async function remove() {
    busy = true;
    if (await story.removePicture(message.id)) onclose();
    busy = false;
    deleting = false;
  }
</script>

{#if kept}
  <Dialog title="Picture" wide bind:open={() => true, (open) => open || onclose()}>
    {const src = $derived(pictures.show(kept.picture))}
    <figure>
      {#if src}<img {src} alt={kept.description || "Picture"} />{:else}<p role="status">Opening…</p>{/if}
      {#if kept.description}<figcaption>{kept.description}</figcaption>{/if}
    </figure>
    {#if story.unsaved}<Notice look="problem">{story.unsaved}</Notice>{/if}
    <div class="do">
      {#if deleting}
        <Button look="danger" {busy} onclick={remove}>Delete it for good</Button>
        <Button onclick={() => (deleting = false)}>Keep it</Button>
      {:else}
        <Button onclick={() => (another = true)}>Use another</Button>
        <Button icon="remove" onclick={() => (deleting = true)}>Delete</Button>
      {/if}
    </div>
  </Dialog>
{:else}
  <Paint
    {subject}
    {models}
    readers={saved?.readers ?? []}
    inStory
    onallow={(service) => story.allow({ service })}
    onkeep={(picture, words) => keepWithMessage(data, story, message.id, picture, words)}
    {onclose}
    isShared={asks !== undefined}
    make={asks?.makePicture}
  >
    {#snippet writes()}
      {#if describes}Goes to {describes.name}, run by {describes.service}.{/if}
    {/snippet}
  </Paint>
{/if}

<style>
  figure {
    margin: 0;
  }
  img {
    display: block;
    max-width: 100%;
    max-height: 65vh;
    margin: 0 auto;
    border-radius: var(--r);
  }
  figcaption {
    margin-top: 10px;
    color: var(--mut);
    font-size: 15px;
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 16px;
  }
</style>
