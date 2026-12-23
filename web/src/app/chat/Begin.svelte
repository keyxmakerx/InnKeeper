<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { fillPlaceholders } from "../../engine";
  import type { Piece } from "../../protocol/Piece";
  import type { Scene } from "../../protocol/Scene";
  import type { SceneOpening } from "../../protocol/SceneOpening";
  import Banner from "../../ui/Banner.svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import OptionCards from "../../ui/OptionCards.svelte";
  import Panel from "../../ui/Panel.svelte";
  import Portrait from "../../ui/Portrait.svelte";
  import PersonaPicker from "../characters/PersonaPicker.svelte";
  import Shown from "../characters/Shown.svelte";
  import { shortened } from "../characters/personas";
  import { Models } from "../ai/mine.svelte";
  import type { Data } from "../data";
  import { address } from "../shell/address";
  import { beginFrom, draftsOf, copyPicture, openingText, YOUR_NAME } from "./begin";
  import Excerpt from "./Excerpt.svelte";
  import { Pictures } from "./pictures.svelte";
  import { newSeed } from "./scene";

  let { data, scene: id }: { data: Data; scene: string } = $props();

  let scene = $state.raw<Scene>();
  let cast = $state.raw<Piece[]>([]);
  let personas = $state.raw<Piece[]>([]);
  let persona = $state<string>();
  let opening = $state("");
  /** Known already, because what an opening says can depend on it. */
  const seed = newSeed();
  const played = $derived(personas.find((one) => one.id === persona));
  let busy = $state(false);
  let failed = $state(false);
  let closed = $state(false);
  /** Why there is no scene to show. */
  let missing = $state<"unknown" | "newer" | "damaged" | "gone">("gone");
  const pictures = untrack(() => new Pictures(data));
  const models = untrack(() => new Models(data));

  async function load() {
    let found = await data.get<Scene>(id);
    if (!found) {
      // A new device may not have it yet.
      const asked = await data.sync().then(() => true, () => false);
      found = await data.get<Scene>(id);
      missing = asked ? "gone" : "unknown";
    }
    if (found?.state !== "open") {
      if (found) missing = found.state === "newer" ? "newer" : "damaged";
      return;
    }
    const own = await data.list<Piece>("persona");
    const pieces = await Promise.all(
      found.content.cast.map(({ piece }) => data.get<Piece>(piece)),
    );
    if (closed) return;
    const contents = (items: typeof pieces) =>
      items.flatMap((item) => (item?.state === "open" ? [item.content] : []));
    cast = contents(pieces);
    personas = contents(own).sort((a, b) => a.name.localeCompare(b.name));
    persona = personas.length === 1 ? personas[0]!.id : undefined;
    opening = found.content.openings[0]?.id ?? "";
    scene = found.content;
    pictures.want([scene.picture, ...cast.map(({ picture }) => picture)]);
  }
  const loading = load();

  function close() {
    closed = true;
    scene = undefined;
    cast = personas = [];
  }
  const forget = untrack(() => data).subscribe(() => {
    if (data.problem === "closed") close();
  });
  onDestroy(() => {
    forget();
    close();
    pictures.close();
    models.close();
  });

  async function add(one: Piece) {
    await data.save({ id: one.id, collection: "persona", parent: null, content: one });
    personas = [...personas, one];
  }

  async function begin() {
    // Whoever leaves meanwhile takes these from the page.
    const from = scene;
    const you = played;
    if (!from || !you) return;
    const pieces = new Map(cast.map((one) => [one.id, one]));
    const chosen = from.openings.find((one) => one.id === opening);
    busy = true;
    failed = false;
    try {
      const made = beginFrom(from, you, chosen, pieces, await models.directorForNew(), seed);
      await data.saveAll(draftsOf(made));
      // The story begins with the scene's picture. It is worth a short wait, not a long one.
      if (from.picture) {
        const wait = new AbortController();
        const waited = new Promise((resolve) => setTimeout(resolve, 4000));
        await Promise.race([copyPicture(data, from.picture, made.roleplay, wait.signal), waited]);
        // From here on the story's own page saves it.
        wait.abort();
      }
      // Whoever has left meanwhile stays where they are. The story is in their list.
      if (!closed) location.hash = address.play(made.roleplay.id);
    } catch {
      failed = true;
    } finally {
      busy = false;
    }
  }

  /** As many faces as the page shows before the story has begun. */
  const MOST = 12;
  const LINE = 160;

  /** With names in it, as the narrator is told it. */
  const filled = (text: string) => fillPlaceholders(text, "", played?.name || YOUR_NAME, seed);
  const openingOf = (one: SceneOpening) => openingText({ seed }, one, played, cast).text;
  const written = $derived(scene?.sections.filter(({ text }) => text.trim()) ?? []);
  /** What everybody in the scene may read, and so whoever is about to play too. */
  const situation = $derived(written.filter(({ reader }) => reader === "everyone"));
  const isKeptBack = $derived(situation.length < written.length);
  const ways = $derived(scene?.openings.filter(({ text }) => text.trim()) ?? []);
  const way = $derived(ways.find((one) => one.id === opening));
</script>

{#await loading}
  <p role="status">Opening…</p>
{:then}
  {#if scene}
    <div class="begin">
      <Banner title={scene.name} line={scene.summary} src={pictures.src(scene.picture)} />
      <div class="kept">
        <Button icon="edit" href={address.change(scene.id)}>Change it first</Button>
        <p>
          It is in <a href={address.collection}>your collection</a>, under Scenes. You can begin as many stories from it
          as you like.
        </p>
      </div>
      {#if written.length}
        <Panel title="The situation" icon="book">
          <div class="texts">
            {#each situation as { id, title, text } (id)}
              <section>
                {#if title}<h3><Shown text={title} /></h3>{/if}
                <Excerpt text={filled(text)} what={title || "The situation"} />
              </section>
            {/each}
            {#if isKeptBack}<p class="more">Some of it is kept from whoever plays.</p>{/if}
          </div>
        </Panel>
      {/if}
      {#if cast.length || !scene.cast.length}
        <Panel title="Who you will meet" icon="people">
          {#if !cast.length}
            <p>
              {scene.narrator.style === "none"
                ? "Nobody is in it yet, and it has no narrator either, so nobody would answer you."
                : "Nobody is in it yet. The narrator plays everybody you meet."}
            </p>
            <div class="add"><Button icon="add" href={address.change(scene.id)}>Add people</Button></div>
          {:else}
            <ul>
              {#each cast.slice(0, MOST) as one (one.id)}
                <li>
                  <Portrait
                    name={one.name}
                    src={pictures.src(one.picture)}
                    accent={one.accent ?? undefined}
                    size="full"
                  />
                  <strong>{one.name}</strong>
                  <span>{one.summary}</span>
                </li>
              {/each}
            </ul>
          {/if}
          {#if cast.length > MOST}<p class="more">And {cast.length - MOST} more.</p>{/if}
        </Panel>
      {/if}
      <Panel title="Who you are" icon="person">
        <PersonaPicker {personas} bind:value={persona} onadd={add} />
      </Panel>
      {#if ways.length}
        <Panel title="How it begins" icon="door">
          <div class="texts">
            {#if scene.openings.length > 1}
              <OptionCards
                label="How it begins"
                options={scene.openings.map((one, index) => ({
                  value: one.id,
                  label: one.title || `Opening ${index + 1}`,
                  about: shortened(openingOf(one), LINE),
                }))}
                bind:value={opening}
              />
            {/if}
            {#if way}
              {const text = $derived(openingOf(way))}
              {const isCard = $derived(scene.openings.length > 1)}
              <!-- A short one stands in its card whole. -->
              {#if !isCard || shortened(text, LINE).endsWith("…")}
                {#key way.id}
                  <section>
                    {#if way.title && !isCard}<h3><Shown text={way.title} /></h3>{/if}
                    <Excerpt {text} what={way.title || "How it begins"} folded={isCard} />
                  </section>
                {/key}
              {/if}
            {/if}
          </div>
        </Panel>
      {/if}
      {#if failed}<Notice look="problem">The story could not be saved. Try again.</Notice>{/if}
      <div class="go">
        <Button look="main" icon="play" {busy} disabled={!persona} onclick={begin}>Begin the story</Button>
        {#if !persona}<span>Say who you are first.</span>{/if}
      </div>
    </div>
  {:else if !closed}
    {#if missing === "unknown"}
      <Notice look="warning" title="This scene is not on this device yet">
        The server could not be reached to look for it. Reload the page once you are connected.
      </Notice>
    {:else if missing === "newer"}
      <Notice look="warning" title="This scene needs a newer page">
        It was changed with a newer version of InnKeeper. Reload the page to open it.
      </Notice>
    {:else if missing === "damaged"}
      <Notice look="problem" title="This scene cannot be opened">
        What is stored for it does not open. Nothing was changed.
      </Notice>
    {:else}
      <Notice title="This scene is gone">It was deleted, perhaps on another device.</Notice>
    {/if}
  {/if}
{:catch}
  <Notice look="problem">This scene could not be opened. Reload the page to try again.</Notice>
{/await}

<style>
  .begin {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
    max-width: 900px;
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
    gap: 20px 18px;
  }
  li {
    display: grid;
    align-content: start;
    gap: 2px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  strong {
    margin-top: 8px;
    font: 700 18px/1.12 var(--head);
  }
  .texts {
    display: grid;
    gap: 18px;
    min-width: 0;
  }
  h3 {
    margin: 0 0 6px;
    font: 600 16px/1.4 var(--ui);
    overflow-wrap: anywhere;
  }
  .kept {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 14px;
  }
  .kept p,
  .more {
    flex: 1 1 240px;
    margin: 0;
  }
  .add {
    margin-top: 14px;
  }
  li span,
  .kept,
  .more,
  .go span {
    color: var(--mut);
    font-size: 14px;
    line-height: 1.35;
  }
  .go {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 14px;
    margin-top: 4px;
  }
  @media (max-width: 640px) {
    ul {
      grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
      gap: 16px 12px;
    }
  }
</style>
