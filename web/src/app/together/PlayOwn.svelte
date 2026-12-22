<script lang="ts">
  import { onDestroy } from "svelte";
  import Notice from "../../ui/Notice.svelte";
  import { Models } from "../ai/mine.svelte";
  import Play from "../chat/Play.svelte";
  import { ApiError } from "../data";
  import type { Inside } from "../shell/screens";
  import HostPlay from "./HostPlay.svelte";
  import { takeBack } from "./keep";
  import { type HostRoom, openAsHost, sharedAs } from "./room.svelte";
  import { why } from "./words";

  let { data, vault, story }: Inside & { story: string } = $props();

  let room = $state.raw<HostRoom>();
  let problem = $state("");
  let models: Models | undefined;
  let gone = false;
  onDestroy(() => {
    gone = true;
    room?.close();
    models?.close();
  });

  async function open() {
    const book = await sharedAs(data, story);
    if (!book || gone) return;
    models = new Models(data);
    try {
      const opened = await openAsHost({ data, vault }, book, models);
      if (gone) return opened.close();
      if (opened.shared.state !== "ended") return void (room = opened);
      opened.close();
      await takeBack(data, book);
    } catch (error) {
      if (gone || data.problem === "closed") return;
      if (error instanceof ApiError && error.code === "not_found") return takeBack(data, book);
      // Playing on alone would mix up what the others have, so it waits.
      problem = why(error);
    }
  }
  const opening = open();
</script>

<!-- A story of the person's own, alone or with others. -->
{#await opening}
  <p class="quiet" role="status">Opening…</p>
{:then}
  {#if room}<HostPlay {data} {room} {story} />
  {:else if problem}
    <div class="quiet">
      <Notice look="problem" title="This story is shared, and the others cannot be reached">
        {problem} It opens once there is a connection. Reload the page to try again.
      </Notice>
    </div>
  {:else}<Play {data} {story} />{/if}
{/await}

<style>
  .quiet {
    max-width: 620px;
    margin: 0 auto;
    padding: 30px 20px;
  }
</style>
