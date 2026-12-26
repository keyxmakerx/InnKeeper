<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { EngineError, openPiece } from "../../engine";
  import { metPlaces } from "../../engine/map";
  import type { MapPlace } from "../../protocol/MapPlace";
  import type { Piece } from "../../protocol/Piece";
  import type { PublicStory } from "../../protocol/PublicStory";
  import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import SearchField from "../../ui/SearchField.svelte";
  import Segments from "../../ui/Segments.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import PersonaPicker from "../characters/PersonaPicker.svelte";
  import { readable } from "../characters/records";
  import Shown from "../characters/Shown.svelte";
  import { beginOwn } from "../chat/begin";
  import type { Data } from "../data";
  import type { Into } from "./into";
  import { OwnMaps } from "./own-map.svelte";
  import { storiesIn } from "./publish";

  type Props = {
    data: Data;
    /** The item about a map. */
    story: PublicStory;
    /** Not to be offered: the story that the map is from. */
    from?: string;
    /** Puts it there. What it throws shows as `say` has it. */
    onput: (into: Into) => Promise<void>;
    say: (error: unknown) => string;
    onclose: () => void;
  };
  let { data, story, from, onput, say, onclose }: Props = $props();

  const body = $derived(story.body);
  const maps = $derived(body !== "lorebook" && "map" in body ? body.map : undefined);

  let open = $state(true);
  let where = $state<"old" | "new">("old");
  let stories = $state.raw<SavedRoleplay[]>([]);
  let personas = $state.raw<Piece[]>([]);
  let persona = $state<string>();
  let name = $state("");
  let words = $state("");
  let busy = $state(false);
  let failed = $state("");
  let target = $state.raw<OwnMaps>();
  let opening = $state("");
  let same = $state.raw<readonly MapPlace[]>([]);
  onDestroy(() => target?.close());

  const loading = untrack(async () => {
    const [all, people] = await Promise.all([storiesIn(data), data.list("persona")]);
    stories = all.flatMap(({ content }) => (content.id === from ? [] : [content]));
    personas = readable(people, openPiece).sort((a, b) => a.name.localeCompare(b.name));
    if (personas.length === 1) persona = personas[0]!.id;
    if (!stories.length) where = "new";
  });

  const found = $derived(
    stories.filter(({ name }) => name.toLocaleLowerCase().includes(words.trim().toLocaleLowerCase())),
  );
  /** Names that the story has already. Only the user knows whether they mean one place. */
  const met = $derived(
    maps && target ? metPlaces(maps, target.places.filter((one) => one.startsWith("loose:"))) : [],
  );
  const nameOf = (place: MapPlace) => {
    const all = maps?.places.flatMap((one) => ("named" in one ? [one.named] : [])) ?? [];
    const plain = (name: string) => `loose:${name.trim().split(/\s+/).join(" ").toLowerCase()}`;
    return all.find((one) => plain(one) === place) ?? place.slice("loose:".length);
  };

  async function pick(id: string) {
    failed = "";
    same = [];
    opening = id;
    target?.close();
    target = undefined;
    const next = new OwnMaps(data, id);
    try {
      await next.open();
      if (!open || opening !== id || !next.isOpen || !next.canChange) {
        next.close();
        if (opening === id) failed = "The map of that story cannot be opened, so nothing can be put on it.";
        return;
      }
      target = next;
    } catch (error) {
      next.close();
      failed = say(error);
    } finally {
      if (opening === id) opening = "";
    }
  }

  async function addPersona(one: Piece) {
    await data.save({ id: one.id, collection: "persona", parent: null, content: one });
    personas = [...personas, one];
  }

  const usual = $derived(maps?.name || "A new story");
  const played = $derived(personas.find(({ id }) => id === persona));
  async function put() {
    const into: Into | undefined =
      where === "new"
        ? played && { fresh: beginOwn(name.trim() || usual, played, []) }
        : target && {
            story: target.story,
            stored: () => target!.stored,
            places: () => target!.places,
            same: same.filter((one) => met.includes(one)),
          };
    if (!into) return;
    busy = true;
    failed = "";
    try {
      await onput(into);
      open = false;
    } catch (error) {
      failed =
        error instanceof EngineError
          ? "There is no more room for it in that story. A story holds up to 30 maps and 300 places on each."
          : say(error);
    } finally {
      busy = false;
    }
  }
</script>

<Dialog bind:open title="Into which story?" {onclose}>
  <div class="all">
    {#await loading}<p role="status">Looking for your stories…</p>
    {:then}
      {#if stories.length}
        <Segments
          label="Into which story?"
          options={[
            { value: "old", label: "One I have" },
            { value: "new", label: "A new one" },
          ]}
          bind:value={where}
        />
      {/if}
      {#if where === "new"}
        <p>The new story begins with this map.</p>
        <TextField
          label="What it is called"
          hint="You can change it at any time."
          placeholder={usual}
          maxlength={200}
          autocomplete="off"
          bind:value={name}
        />
        <section aria-labelledby="into-you">
          <h3 id="into-you">Who you are</h3>
          <PersonaPicker {personas} bind:value={persona} onadd={addPersona} />
        </section>
      {:else}
        <p>It comes as a map beside those the story has. Nothing that is there moves.</p>
        {#if stories.length > 8}<SearchField label="Search your stories" bind:value={words} />{/if}
        <ul>
          {#each found as { id, name } (id)}
            <li>
              <button type="button" aria-pressed={target?.story === id} onclick={() => pick(id)}>
                {name || "Untitled"}
              </button>
            </li>
          {/each}
        </ul>
        {#if opening}<p role="status">Opening its map…</p>{/if}
        {#if met.length}
          <section aria-labelledby="into-same">
            <h3 id="into-same">{met.length === 1 ? "One name is" : `${met.length} names are`} in both</h3>
            <p>
              Tick what is the same place. It stays where it is in your story. The others come along
              with a number behind their names.
            </p>
            {#each met as place (place)}
              <Switch
                look="box"
                label="{nameOf(place)} is the same place"
                bind:checked={
                  () => same.includes(place),
                  (on) => (same = [...same.filter((one) => one !== place), ...(on ? [place] : [])])
                }
              />
            {/each}
          </section>
        {/if}
      {/if}
    {:catch}
      <Notice look="problem">Your stories could not be opened. Reload the page to try again.</Notice>
    {/await}
    {#if failed}<Notice look="problem"><Shown text={failed} /></Notice>{/if}
  </div>
  {#snippet actions()}
    <Button onclick={() => (open = false)}>Cancel</Button>
    <Button look="main" {busy} disabled={where === "new" ? !played : !target} onclick={put}>Put it there</Button>
  {/snippet}
</Dialog>

<style>
  .all,
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
  .all > :global(fieldset) {
    justify-self: start;
  }
  p,
  h3 {
    margin: 0;
  }
  section p,
  .all > p {
    color: var(--mut);
  }
  ul {
    display: grid;
    gap: 6px;
    max-height: 320px;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }
  button {
    width: 100%;
    min-height: 48px;
    padding: 8px 14px;
    border: 1.5px solid #0000;
    border-radius: var(--r);
    background: var(--knob);
    color: var(--onknob);
    font: inherit;
    text-align: left;
    overflow-wrap: anywhere;
  }
  button:hover {
    background: var(--knob-over);
  }
  button[aria-pressed="true"] {
    border-color: var(--mark);
    background: color-mix(in srgb, var(--mark) 12%, var(--panel));
    font-weight: 600;
  }
</style>
