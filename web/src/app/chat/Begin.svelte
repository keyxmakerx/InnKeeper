<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { Piece } from "../../protocol/Piece";
  import type { Scene } from "../../protocol/Scene";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import OptionCards from "../../ui/OptionCards.svelte";
  import Portrait from "../../ui/Portrait.svelte";
  import PersonaPicker from "../characters/PersonaPicker.svelte";
  import type { Data } from "../data";
  import { address } from "../shell/address";
  import { beginFrom, draftsOf } from "./begin";
  import { Pictures } from "./pictures.svelte";

  let { data, scene: id }: { data: Data; scene: string } = $props();

  let scene = $state.raw<Scene>();
  let cast = $state.raw<Piece[]>([]);
  let personas = $state.raw<Piece[]>([]);
  let persona = $state<string>();
  let opening = $state("");
  let busy = $state(false);
  let failed = $state(false);
  let closed = $state(false);
  /** Why there is no scene to show. */
  let missing = $state<"unknown" | "newer" | "damaged" | "gone">("gone");
  const pictures = untrack(() => new Pictures(data));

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
  });

  async function add(one: Piece) {
    await data.save({ id: one.id, collection: "persona", parent: null, content: one });
    personas = [...personas, one];
  }

  async function begin() {
    const played = personas.find((one) => one.id === persona);
    if (!scene || !played) return;
    busy = true;
    failed = false;
    try {
      const chosen = scene.openings.find((one) => one.id === opening);
      const pieces = new Map(cast.map((one) => [one.id, one]));
      const made = beginFrom(scene, played, chosen, pieces);
      await data.saveAll(draftsOf(made));
      // Whoever has left meanwhile stays where they are. The story is in their list.
      if (!closed) location.hash = address.play(made.roleplay.id);
    } catch {
      failed = true;
    } finally {
      busy = false;
    }
  }

  const LINE = 160;
  function start(text: string): string {
    const line = text.trim().replace(/\s+/g, " ");
    const letters = [...line];
    return letters.length > LINE ? `${letters.slice(0, LINE).join("").trimEnd()}…` : line;
  }
</script>

{#await loading}
  <p role="status">Opening…</p>
{:then}
  {#if scene}
    <div class="begin">
      <header>
        <h1>{scene.name}</h1>
        {#if scene.summary}<p>{scene.summary}</p>{/if}
      </header>
      {#if pictures.src(scene.picture)}<img src={pictures.src(scene.picture)} alt="" />{/if}
      {#if cast.length}
        <section aria-labelledby="cast">
          <h2 id="cast">Who you will meet</h2>
          <ul>
            {#each cast as one (one.id)}
              <li>
                <Portrait
                  name={one.name}
                  src={pictures.src(one.picture)}
                  accent={one.accent ?? undefined}
                  size="small"
                />
                <span><strong>{one.name}</strong><br />{one.summary}</span>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
      <section aria-labelledby="who">
        <h2 id="who">Who you are</h2>
        <PersonaPicker {personas} bind:value={persona} onadd={add} />
      </section>
      {#if scene.openings.length > 1}
        <section aria-labelledby="opening">
          <h2 id="opening">How it begins</h2>
          <OptionCards
            label="How it begins"
            options={scene.openings.map(({ id, title, text }, index) => ({
              value: id,
              label: title || `Opening ${index + 1}`,
              about: start(text),
            }))}
            bind:value={opening}
          />
        </section>
      {/if}
      {#if failed}<Notice look="problem">The story could not be saved. Try again.</Notice>{/if}
      <div>
        <Button look="main" {busy} disabled={!persona} onclick={begin}>Begin the story</Button>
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
  .begin,
  section,
  header {
    display: grid;
    gap: 12px;
  }
  .begin {
    gap: 30px;
    max-width: 760px;
  }
  img {
    width: 100%;
    aspect-ratio: 16 / 7;
    border-radius: 4px;
  }
  ul {
    display: grid;
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    gap: 12px;
    align-items: center;
  }
</style>
