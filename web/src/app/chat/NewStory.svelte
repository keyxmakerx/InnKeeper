<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { openPiece } from "../../engine";
  import type { Piece } from "../../protocol/Piece";
  import Button from "../../ui/Button.svelte";
  import Faces from "../../ui/Faces.svelte";
  import Front from "../../ui/Front.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { showPicture } from "../../ui/picture";
  import Portrait from "../../ui/Portrait.svelte";
  import TextArea from "../../ui/TextArea.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { Models } from "../ai/mine.svelte";
  import { opener } from "../assistant/opener.svelte";
  import PersonaPicker from "../characters/PersonaPicker.svelte";
  import { Pictures } from "../characters/pictures.svelte";
  import { readable } from "../characters/records";
  import FromCollection from "../characters/story/FromCollection.svelte";
  import type { Data } from "../data";
  import { fetchAll } from "../fetch-all";
  import { painted } from "../home/painted";
  import { address } from "../shell/address";
  import { askBeforeLeaving } from "../shell/unsent.svelte";
  import { beginOwn, draftsOf, savePicture, withFirstLine } from "./begin";

  type Props = {
    data: Data;
    /** A character that is in it from the start, by id. */
    having?: string;
  };
  let { data, having }: Props = $props();

  const pictures = untrack(() => new Pictures(data));
  const models = untrack(() => new Models(data));
  let closed = false;
  onDestroy(() => {
    closed = true;
    pictures.close();
    models.close();
    void showPicture(undefined);
  });

  let name = $state("");
  let first = $state("");
  let place = $state(painted[0]!.id);
  let personas = $state.raw<Piece[]>([]);
  let persona = $state<string>();
  let cast = $state.raw<Piece[]>([]);
  let bringing = $state(false);
  let busy = $state<"play" | "write">();
  let failed = $state(false);

  const src = $derived(painted.find(({ id }) => id === place)!.src);
  $effect(() => void showPicture(src));
  $effect(() => {
    for (const { picture } of cast) pictures.want(picture);
  });
  askBeforeLeaving(() => !busy && (name.trim() !== "" || first.trim() !== ""));

  async function load() {
    personas = readable(await data.list("persona"), openPiece).sort((a, b) => a.name.localeCompare(b.name));
    if (personas.length === 1) persona = personas[0]!.id;
    if (having) await bring([having]);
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
  const called = $derived(name.trim() || usual);

  async function make(next: "play" | "write") {
    const played = personas.find(({ id }) => id === persona);
    if (!played || busy) return;
    // Whoever leaves meanwhile takes these from the page.
    const [title, people, said, cover] = [called, cast, first, src];
    busy = next;
    failed = false;
    try {
      const story = beginOwn(title, played, people, await models.directorForNew());
      const made = withFirstLine(story, said, played, people);
      await data.saveAll(draftsOf(made));
      // It begins with its picture. That is worth a short wait, not a long one.
      const wait = new AbortController();
      const waited = new Promise((resolve) => setTimeout(resolve, 4000));
      const bytes = fetchAll(painted.map((one) => one.src)).then((all) => all.get(cover)!);
      await Promise.race([savePicture(data, bytes, made.roleplay, wait.signal), waited]);
      wait.abort();
      if (closed) return;
      location.hash = next === "play" ? address.play(made.roleplay.id) : address.write(made.roleplay.id);
    } catch {
      failed = true;
      busy = undefined;
    }
  }
</script>

<div class="new">
  <Front
    title={called}
    line={called === "A new story" ? "Everything here can be changed later" : "A new story"}
    {src}
    back={{ label: "Home", href: address.start }}
  />
  <TextField
    label="What it is called"
    placeholder={usual}
    maxlength={200}
    autocomplete="off"
    bind:value={name}
  />
  <section aria-labelledby="new-where">
    <h2 id="new-where">Where it begins</h2>
    <Faces label="Where it begins" items={painted} shape="place" choosing bind:value={place} />
  </section>
  <section aria-labelledby="new-who">
    <h2 id="new-who">Who is there</h2>
    {#if cast.length}
      <ul aria-labelledby="new-who">
        {#each cast as one (one.id)}
          <li>
            <Portrait
              name={one.name || "?"}
              src={pictures.get(one.picture)}
              accent={one.accent ?? undefined}
              size="full"
            />
            <span class="name">{one.name || "No name"}</span>
            <div class="out darkroom">
              <IconButton
                icon="close"
                label="Leave out {one.name || 'them'}"
                onclick={() => (cast = cast.filter(({ id }) => id !== one.id))}
              />
            </div>
          </li>
        {/each}
      </ul>
    {:else}
      <p>Nobody yet. Then the narrator plays everybody you meet.</p>
    {/if}
    <div><Button icon="add" onclick={() => (bringing = true)}>Add your people</Button></div>
  </section>
  <section aria-labelledby="new-you">
    <h2 id="new-you">Who you are</h2>
    {#await loading then}
      <PersonaPicker {personas} bind:value={persona} onadd={addPersona} />
    {:catch}
      <Notice look="problem">What is yours could not be opened. Reload the page to try again.</Notice>
    {/await}
  </section>
  <section aria-labelledby="new-first">
    <h2 id="new-first">The first line</h2>
    <TextArea
      label="What the narrator says first"
      hint="You can leave it empty and begin yourself."
      rows={3}
      bind:value={first}
    />
  </section>
  {#if failed}<Notice look="problem">The story could not be saved. Try again.</Notice>{/if}
  <div class="go">
    <Button look="main" icon="play" busy={busy === "play"} disabled={!persona} onclick={() => make("play")}>Begin</Button>
    <Button icon="edit" busy={busy === "write"} disabled={!persona} onclick={() => make("write")}>Set it up first</Button>
    <Button onclick={() => (opener.open = true)}>Let Keeper write it</Button>
    {#if !persona}<span>Say who you are first.</span>{/if}
  </div>
</div>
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
  .new {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 28px;
    max-width: 1080px;
  }
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
  p,
  .go span {
    color: var(--mut);
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(88px, 104px));
    gap: 14px 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    position: relative;
    min-width: 0;
  }
  .name {
    display: block;
    margin-top: 6px;
    font: 500 14px/1.2 var(--ui);
    text-align: center;
    overflow-wrap: anywhere;
  }
  .out {
    position: absolute;
    top: 0;
    right: 0;
    border-radius: var(--r-face);
    background: color-mix(in srgb, var(--night) 80%, #0000);
  }
  .go {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }
  .go span {
    flex-basis: 100%;
    font-size: 15px;
  }
</style>
