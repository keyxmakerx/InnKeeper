<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { Piece } from "../../protocol/Piece";
  import type { Scene } from "../../protocol/Scene";
  import Banner from "../../ui/Banner.svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import OptionCards from "../../ui/OptionCards.svelte";
  import Panel from "../../ui/Panel.svelte";
  import Portrait from "../../ui/Portrait.svelte";
  import PersonaPicker from "../characters/PersonaPicker.svelte";
  import { Models } from "../ai/mine.svelte";
  import type { Data } from "../data";
  import { address } from "../shell/address";
  import { beginFrom, draftsOf, copyPicture } from "./begin";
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
    const played = personas.find((one) => one.id === persona);
    if (!from || !played) return;
    const pieces = new Map(cast.map((one) => [one.id, one]));
    const chosen = from.openings.find((one) => one.id === opening);
    busy = true;
    failed = false;
    try {
      // Whether a scene director comes along. Without a connection the story begins without
      // the admin's, and one can be picked there.
      await Promise.race([models.settled(), new Promise((resolve) => setTimeout(resolve, 2000))]);
      const made = beginFrom(from, played, chosen, pieces, models.wantedFor("director"));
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
      <Banner title={scene.name} line={scene.summary} src={pictures.src(scene.picture)} />
      {#if cast.length}
        <Panel title="Who you will meet" icon="people">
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
          {#if cast.length > MOST}<p class="more">And {cast.length - MOST} more.</p>{/if}
        </Panel>
      {/if}
      <Panel title="Who you are" icon="person">
        <PersonaPicker {personas} bind:value={persona} onadd={add} />
      </Panel>
      {#if scene.openings.length > 1}
        <Panel title="How it begins" icon="door">
          <OptionCards
            label="How it begins"
            options={scene.openings.map(({ id, title, text }, index) => ({
              value: id,
              label: title || `Opening ${index + 1}`,
              about: start(text),
            }))}
            bind:value={opening}
          />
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
  li span,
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
