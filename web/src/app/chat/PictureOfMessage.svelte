<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Easel from "../../ui/Easel.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Select from "../../ui/Select.svelte";
  import TextArea from "../../ui/TextArea.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { makePicture, pictureWords, stream } from "../ai";
  import type { Models } from "../ai/mine.svelte";
  import type { Data } from "../data";
  import { modelKey } from "./models";
  import { Painting } from "./painting.svelte";
  import type { Pictures } from "./pictures.svelte";
  import type { Playing } from "./playing.svelte";

  type Props = {
    data: Data;
    playing: Playing;
    models: Models;
    pictures: Pictures;
    message: SavedMessage;
    onclose: () => void;
  };
  let { data, playing, models, pictures, message, onclose }: Props = $props();
  const { story } = $derived(playing);

  let another = $state(false);
  let deleting = $state(false);
  let busy = $state(false);
  const kept = $derived(another ? null : message.picture);

  const painting = untrack(
    () =>
      new Painting({
        data,
        story: playing.story,
        id: message.id,
        models: () => models.choices,
        fallback: () => models.default,
        background: () => models.wantedFor("background"),
        stream,
        makePicture,
      }),
  );
  onDestroy(() => painting.close());

  let key = $state<string>();
  // One that was picked and is gone is not replaced by another.
  const usual = $derived(models.wantedFor("pictures") ? models.forJob("pictures") : models.painters[0]);
  const painter = $derived(
    models.painters.find(({ ref }) => modelKey(ref) === key) ?? usual,
  );
  const { writer } = $derived(painting);
  let ownWords = $state("");
  const names = new Intl.ListFormat("en");
  function naming(people: readonly (string | null)[]): string {
    const known = people.filter((name) => name !== null);
    return known.length < people.length ? "This holds somebody’s name" : `This names ${names.format(known)}`;
  }
  const always = pictureWords(false);

  function again() {
    if (painter && painting.allowed(painter) && painting.words.trim()) void painting.paint(painter);
    else painting.problem = "There is nothing to paint from yet. Write what it shows, or use one of your own.";
  }
  async function keep() {
    const words = painting.now?.own ? ownWords : undefined;
    if (await painting.keep(words)) onclose();
  }
  async function remove() {
    busy = true;
    if (await story.removePicture(message.id)) onclose();
    busy = false;
    deleting = false;
  }
</script>

<Dialog title={kept ? "Picture" : "A picture for this moment"} wide bind:open={() => true, (open) => open || onclose()}>
  {#if kept}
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
  {:else}
    <div class="cols">
      <Easel
        shape="wide"
        made={painting.made.map(({ src }) => src)}
        shown={painting.shown}
        working={painting.busy === "painting" || painting.busy === "keeping" ? "waiting" : undefined}
        onshow={(src) => (painting.shown = src)}
        onstop={() => painting.stop()}
        onkeep={keep}
        onagain={again}
        onfile={(file) => painting.bring(file)}
      />
      <div class="words">
        {#if painting.now?.own}
          <TextField
            label="What it shows"
            hint="Read aloud to someone who cannot see it. You can leave this empty. No AI gets it."
            autocomplete="off"
            maxlength={1000}
            bind:value={ownWords}
          />
        {/if}
        {#if painter}
          <TextArea
            label="What {painter.name} is told"
            hint="Nothing else of the story goes to it."
            rows={6}
            bind:value={painting.words}
          />
          {#if painting.named.length > 0}
            <Notice title={naming(painting.named)}>
              <p>
                {painter.service} would see that when {painter.name} paints. Say how they look instead,
                have it described again, or leave it if you do not mind.
              </p>
            </Notice>
          {/if}
          {#if writer && painting.allowed(writer)}
            <div>
              <Button
                small
                busy={painting.busy === "describing"}
                disabled={painting.busy !== undefined}
                onclick={() => painting.describe()}>Have {writer.name} describe this moment</Button
              >
            </div>
          {/if}
          {#if models.painters.length > 1}
            <Select
              label="Painted by"
              options={models.painters.map(({ ref, name, service }) => ({
                value: modelKey(ref),
                label: `${name}, run by ${service}`,
              }))}
              bind:value={() => modelKey(painter.ref), (to) => (key = to)}
            />
          {/if}
          {#await always then words}<p class="mut">Always added: “{words}”</p>{/await}
          {#if !painting.allowed(painter)}
            <Notice title="New for this story">
              <p>
                {painter.name}, run by {painter.service}, gets what is written above and nothing else
                when it paints.
              </p>
              <p>
                Allowing it puts {painter.service} on the list of services that may read this story. If
                you ever choose an AI of {painter.service} to write here, it may then read the story,
                and InnKeeper does not ask you again.
              </p>
              <Button onclick={() => story.allow(painter.ref)}>Allow for this story</Button>
            </Notice>
          {:else if !painting.now || painting.now.own}
            <div>
              <Button
                look={painting.now ? undefined : "main"}
                busy={painting.busy === "painting"}
                disabled={!painting.words.trim() || painting.busy !== undefined}
                onclick={() => painting.paint(painter)}>Paint it</Button
              >
            </div>
          {/if}
        {:else if models.painters.length > 0}
          <Select
            label="Painted by"
            hint="The one that usually paints is not there. Nothing goes to another by itself."
            options={[
              { value: "", label: "Pick another", disabled: true },
              ...models.painters.map(({ ref, name, service }) => ({
                value: modelKey(ref),
                label: `${name}, run by ${service}`,
              })),
            ]}
            bind:value={() => "", (to) => (key = to)}
          />
        {:else}
          <p class="mut">
            No AI service here makes pictures yet. You can add one with your AI services, and use a
            picture of your own without any.
          </p>
        {/if}
        {#if painting.problem}
          <Notice look="problem">
            <p>{painting.problem}</p>
            {#if painting.keepsRecord && painter && "own" in painter.target}
              <Button onclick={() => painting.paint(painter, true)}>Paint it anyway</Button>
            {/if}
          </Notice>
        {/if}
      </div>
    </div>
  {/if}
</Dialog>

<style>
  figure {
    margin: 0;
  }
  img {
    display: block;
    max-width: 100%;
    max-height: 65vh;
    margin: 0 auto;
    border-radius: 6px;
  }
  figcaption,
  .mut {
    color: var(--mut);
    font-size: 15px;
  }
  figcaption {
    margin-top: 10px;
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 16px;
  }
  .cols {
    display: grid;
    grid-template-columns: minmax(0, 1.25fr) minmax(260px, 1fr);
    gap: 28px;
    align-items: start;
  }
  .words {
    display: grid;
    gap: 16px;
  }
  @media (max-width: 760px) {
    .cols {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
