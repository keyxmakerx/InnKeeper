<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { openPiece } from "../../engine";
  import { saveRoleplay } from "../../engine/saved";
  import type { Piece } from "../../protocol/Piece";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Portrait from "../../ui/Portrait.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { Models } from "../ai/mine.svelte";
  import PersonaPicker from "../characters/PersonaPicker.svelte";
  import { Pictures } from "../characters/pictures.svelte";
  import { readable } from "../characters/records";
  import FromCollection from "../characters/story/FromCollection.svelte";
  import type { Data } from "../data";
  import { address } from "../shell/address";
  import { beginOwn } from "./begin";

  type Props = {
    data: Data;
    /** Characters that are in it from the start. */
    having?: readonly Piece[];
    onclose: () => void;
  };
  let { data, having = [], onclose }: Props = $props();

  const pictures = untrack(() => new Pictures(data));
  const models = untrack(() => new Models(data));
  onDestroy(() => {
    pictures.close();
    models.close();
  });

  let open = $state(true);
  let name = $state("");
  let personas = $state.raw<Piece[]>([]);
  let persona = $state<string>();
  let cast = $state.raw(untrack(() => having));
  let bringing = $state(false);
  let busy = $state(false);
  let failed = $state(false);

  $effect(() => {
    for (const { picture } of cast) pictures.want(picture);
  });

  async function load() {
    personas = readable(await data.list("persona"), openPiece).sort((a, b) => a.name.localeCompare(b.name));
    if (personas.length === 1) persona = personas[0]!.id;
  }
  const loading = untrack(load);

  async function addPersona(one: Piece) {
    await data.save({ id: one.id, collection: "persona", parent: null, content: one });
    personas = [...personas, one];
  }

  async function bring(ids: readonly string[]) {
    const items = await Promise.all(ids.map((id) => data.get(id)));
    cast = [...cast, ...readable(items.flatMap((item) => item ?? []), openPiece)];
  }

  /** What it is called until the person has a better idea. */
  const usual = $derived(cast.length === 1 && cast[0]!.name ? `A story with ${cast[0]!.name}` : "A new story");

  async function make() {
    const played = personas.find(({ id }) => id === persona);
    if (!played) return;
    // Whoever leaves meanwhile takes these from the page.
    const [called, people] = [name.trim() || usual, cast];
    busy = true;
    failed = false;
    try {
      const story = beginOwn(called, played, people, await models.directorForNew());
      const content = JSON.parse(saveRoleplay(story)) as unknown;
      await data.save({ id: story.id, collection: "chat", parent: null, content });
      if (!open) return;
      open = false;
      location.hash = address.write(story.id);
    } catch {
      failed = true;
    } finally {
      busy = false;
    }
  }
</script>

<Dialog bind:open title="Write a story of your own" {onclose}>
  <div class="all">
    <TextField
      label="What it is called"
      hint="You can change it at any time."
      placeholder={usual}
      maxlength={200}
      autocomplete="off"
      bind:value={name}
    />
    <section aria-labelledby="new-story-you">
      <h3 id="new-story-you">Who you are</h3>
      {#await loading then}
        <PersonaPicker {personas} bind:value={persona} onadd={addPersona} />
      {:catch}
        <Notice look="problem">Your collection could not be opened. Reload the page to try again.</Notice>
      {/await}
    </section>
    <section aria-labelledby="new-story-cast">
      <h3 id="new-story-cast">Who is in it</h3>
      {#if cast.length}
        <ul aria-labelledby="new-story-cast">
          {#each cast as one (one.id)}
            <li>
              <Portrait
                name={one.name || "?"}
                src={pictures.get(one.picture)}
                accent={one.accent ?? undefined}
                size="small"
              />
              <span>{one.name || "No name"}</span>
              <IconButton
                icon="close"
                label="Leave out {one.name || 'them'}"
                onclick={() => (cast = cast.filter(({ id }) => id !== one.id))}
              />
            </li>
          {/each}
        </ul>
      {:else}
        <p>Nobody yet. You can also make somebody new on the story's page.</p>
      {/if}
      <div><Button icon="add" onclick={() => (bringing = true)}>From your collection</Button></div>
    </section>
    {#if failed}<Notice look="problem">The story could not be saved. Try again.</Notice>{/if}
  </div>
  {#snippet actions()}
    {#if !persona}<span class="first">Say who you are first.</span>{/if}
    <Button onclick={() => (open = false)}>Cancel</Button>
    <Button look="main" {busy} disabled={!persona} onclick={make}>Make the story</Button>
  {/snippet}
</Dialog>
{#if bringing}
  <FromCollection
    {data}
    what="character"
    have={cast.map(({ id }) => id)}
    onclose={() => (bringing = false)}
    onpick={bring}
  />
{/if}

<style>
  .all,
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
  .all {
    gap: 24px;
  }
  h3 {
    font-size: 18px;
  }
  p,
  .first {
    color: var(--mut);
    font-size: 15px;
  }
  /* Above the buttons, which need the width on a phone. */
  .first {
    flex-basis: 100%;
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
    gap: 12px;
    min-height: 56px;
    padding: 6px 0;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  li > span {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
    font-weight: 600;
  }
</style>
