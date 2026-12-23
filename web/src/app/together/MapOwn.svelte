<script lang="ts">
  import Map from "../map/Map.svelte";
  import type { MapOthers } from "../map/page.svelte";
  import type { Inside } from "../shell/screens";
  import { together } from "../vault";
  import { sharedAs } from "./room.svelte";
  import { hostsMap, withPlayers } from "./walk.svelte";

  let { data, vault, story, from, map }: Inside & { story: string; from?: "write"; map?: string } = $props();

  let others = $state.raw<MapOthers>();
  async function look() {
    // If its keys do not open, the story itself says so. Nothing leaves from here.
    const book = await sharedAs(data, story).catch(() => undefined);
    if (!book) return data;
    others = await hostsMap(book, await together.Me.from(book.now.me, book.now.secrets, vault));
    return withPlayers(data, book);
  }
  const looked = look();
</script>

<!-- The map of a story of the person's own, alone or with others. -->
{#await looked then its}
  <Map data={its} {vault} {story} {from} {map} {others} />
{/await}
