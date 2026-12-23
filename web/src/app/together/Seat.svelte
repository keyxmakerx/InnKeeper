<script lang="ts">
  import { onDestroy } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { ApiError } from "../data";
  import { address } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import { type Bookmark, bookmarks, type PlayerBook } from "./book";
  import { openAsPlayer, type PlayerRoom } from "./room.svelte";
  import Table from "./Table.svelte";
  import { why } from "./words";

  let { data, vault, place, map = false }: Inside & { place: string; map?: boolean } = $props();

  let room = $state.raw<PlayerRoom>();
  let problem = $state("");
  let gone = false;
  onDestroy(() => {
    gone = true;
    room?.close();
  });

  async function open() {
    const book = (await bookmarks(data)).find((one) => one.id === place) as Bookmark<PlayerBook> | undefined;
    // That page knows how things stand, and says so.
    if (!book || book.now.state !== "in") return void (location.hash = address.joined(place));
    try {
      const opened = await openAsPlayer({ data, vault }, book);
      if (gone) return opened.close();
      room = opened;
    } catch (error) {
      if (gone || data.problem === "closed") return;
      if (error instanceof ApiError && error.code === "not_found") location.hash = address.joined(place);
      else problem = why(error);
    }
  }
  const opening = open();
</script>

<!-- Playing in a story of somebody else's. -->
{#if room}
  <Table {data} {room} {place} {vault} {map} />
{:else}
  <div class="quiet">
    {#if problem}
      <Notice look="problem" title="This story could not be opened">{problem}</Notice>
      <div><Button href={address.start}>Your stories</Button></div>
    {:else}
      {#await opening}<p role="status">Opening…</p>{/await}
    {/if}
  </div>
{/if}

<style>
  .quiet {
    display: grid;
    gap: 14px;
    max-width: 620px;
    margin: 0 auto;
    padding: 30px 20px;
  }
</style>
