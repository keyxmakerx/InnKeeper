<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { EngineError } from "../../engine";
  import { offerMaps } from "../../engine/map";
  import type { MapPick } from "../../engine/types/MapPick";
  import type { Kind } from "../../protocol/Kind";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { toast } from "../../ui/toasts.svelte.ts";
  import type { Data } from "../data";
  import { hasOwnMap } from "../characters/whose-map";
  import { address } from "../shell/address";
  import { bookmarks } from "../together/book";
  import { type Into, placeMap } from "./into";
  import IntoStory from "./IntoStory.svelte";
  import { OwnMaps, stillThere, usualPick } from "./own-map.svelte";
  import PickMap from "./PickMap.svelte";
  import { type Draft, draft } from "./publish";
  import { whyNotPublished } from "./words";

  type Props = { data: Data; story: string; map: string; onclose: () => void };
  let { data, story, map, onclose }: Props = $props();

  // One dialog for one map.
  const maps = untrack(() => new OwnMaps(data, story));
  onDestroy(() => maps.close());

  let open = $state(true);
  let pick = $state.raw<MapPick>();
  let made = $state.raw<Draft>();
  let failed = $state("");
  const offer = $derived(maps.whole && offerMaps(maps.whole, map));

  const loading = untrack(async () => {
    await maps.open();
    if (offer) pick = usualPick(offer, map, true, maps.written);
  });

  async function go() {
    const { whole } = maps;
    if (!whole || !pick || !offer) return;
    failed = "";
    try {
      const kinds = (await data.list<Kind>("kind")).flatMap((one) => (one.state === "open" ? [one.content] : []));
      const name = maps.maps.find(({ id }) => id === map)?.name ?? "";
      const content = { id: map, name, summary: "" as const, whole, pick: stillThere(pick, offer), look: maps.lookOf(map) };
      // The same readable copy as for the library, so nobody of this story comes along.
      const all = { characters: [], scenes: [], stories: [], kinds, books: [] };
      made = draft({ kind: "map", content }, all, [], { name });
      open = false;
    } catch (error) {
      if (!(error instanceof EngineError)) throw error;
      failed = whyNotPublished(error.problem);
    }
  }

  /** As long as nobody can say, it may be. */
  async function isByOthers(): Promise<boolean> {
    const saved = maps.saved;
    if (!saved) return true;
    const isShared = (await bookmarks(data)).some(({ now }) => now.role === "host" && now.chat === story);
    return !(await hasOwnMap(data, saved, isShared));
  }

  async function put(into: Into) {
    const { story: item, pictures, beside } = made!;
    const load = (id: string) => data.loadPicture(id).catch(() => undefined);
    const byOthers = await isByOthers();
    const placed = await placeMap(data, item, "", into, (number) => load(pictures[number]!), { ...beside!, byOthers }, load);
    const lost = placed.missing ? " Not all of its pictures could be brought along." : "";
    toast(`The map is in that story now.${lost}`);
    location.hash = address.map(placed.story, placed.map);
  }
</script>

<Dialog bind:open wide title="Use this map in another story" onclose={() => made || onclose()}>
  {#await loading}<p role="status">Opening the map…</p>
  {:then}
    {#if offer && pick}
      <p>
        The other story gets a copy, and this one stays as it is. Who is where and your own signs stay
        here. Sections for no AI stay too.
      </p>
      <PickMap {offer} bind:pick written={maps.written} under />
    {:else}
      <Notice look="problem">{maps.why ?? "This map cannot be opened just now. Reload the page to try again."}</Notice>
    {/if}
  {:catch}
    <Notice look="problem">This map cannot be opened just now. Reload the page to try again.</Notice>
  {/await}
  {#if failed}<Notice look="problem">{failed}</Notice>{/if}
  {#snippet actions()}
    <Button onclick={() => (open = false)}>Cancel</Button>
    <Button look="main" disabled={!offer || !pick} onclick={go}>Pick the story</Button>
  {/snippet}
</Dialog>
{#if made}
  <IntoStory
    {data}
    story={made.story}
    from={story}
    onput={put}
    say={() => "It could not be put there. Nothing was changed. Try again in a moment."}
    {onclose}
  />
{/if}
