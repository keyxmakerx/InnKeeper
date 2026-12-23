<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { Models } from "../ai/mine.svelte";
  import Play from "../chat/Play.svelte";
  import { ApiError } from "../data";
  import type { Inside } from "../shell/screens";
  import { type Bookmark, type HostBook, NoKeys, NotAllTaken } from "./book";
  import HostPlay from "./HostPlay.svelte";
  import { takeBack } from "./keep";
  import { finish, type HostRoom, openAsHost, sharedAs } from "./room.svelte";
  import { why } from "./words";

  let { data, vault, story, under = false }: Inside & { story: string; under?: boolean } = $props();

  let room = $state.raw<HostRoom>();
  let problem = $state("");
  let noKeys = $state(false);
  /** The story has ended, and something in it could not be taken in. */
  let left = $state.raw<Bookmark<HostBook>>();
  let models: Models | undefined;
  /** Counts how often it was opened, so that an earlier time changes nothing any more. */
  let times = 0;
  let known: string | undefined;
  const SEALED = "sealed";

  function close() {
    times++;
    room?.close();
    models?.close();
    room = models = left = undefined;
    problem = "";
    noKeys = false;
  }

  async function open() {
    close();
    const time = times;
    const isGone = () => time !== times;
    let book: Bookmark<HostBook> | undefined;
    try {
      book = await sharedAs(data, story);
    } catch (error) {
      if (isGone()) return;
      known = SEALED;
      noKeys = error instanceof NoKeys;
      problem = why(error);
      return;
    }
    if (isGone()) return;
    known = book?.id;
    if (!book) return;
    const its = (models = new Models(data));
    try {
      const opened = await openAsHost({ data, vault }, book, its);
      if (isGone()) return opened.close();
      if (opened.shared.state !== "ended") return void (room = opened);
      await finish(data, opened);
      known = undefined;
    } catch (error) {
      if (isGone() || data.problem === "closed") return;
      if (error instanceof ApiError && error.code === "not_found") return giveUp(book);
      if (error instanceof NotAllTaken) left = book;
      // Playing on alone would mix up what the others have, so it waits.
      problem = why(error);
    }
  }
  async function giveUp(book: Bookmark<HostBook>) {
    known = undefined;
    await takeBack(data, book);
    left = undefined;
    problem = "";
  }

  let opening = $state.raw(open());
  // Another window or device opens it to others, or ends that. Nothing here may go on
  // without knowing who has agreed to what.
  const forget = untrack(() => data).subscribe(async (changes) => {
    if (!changes.some(({ collection }) => collection === "together")) return;
    // One that does not open is not the same as none.
    const now = await sharedAs(data, story).then((book) => book?.id, () => SEALED);
    if (now !== known) opening = open();
  });
  onDestroy(() => {
    forget();
    close();
  });
</script>

<!-- A story of the person's own, alone or with others. -->
{#await opening}
  <p class="quiet" role="status">Opening…</p>
{:then}
  {#if room}<HostPlay {data} {room} {story} {under} />
  {:else if left}
    <div class="quiet">
      <Notice look="problem" title="Some of what the others wrote could not be taken in">
        <p>The story has ended. Reload the page to try again. If you go on without it, those words are gone for you.</p>
        <Button onclick={() => (opening = giveUp(left!))}>Go on without it</Button>
      </Notice>
    </div>
  {:else if problem}
    <div class="quiet">
      <Notice look="problem" title={noKeys ? "This story is shared, and does not open here" : "This story is shared, and the others cannot be reached"}>
        {problem}{noKeys ? "" : " It opens once there is a connection. Reload the page to try again."}
      </Notice>
    </div>
  {:else}<Play {data} {story} {under} />{/if}
{/await}

<style>
  .quiet {
    max-width: 620px;
    margin: 0 auto;
    padding: 30px 20px;
  }
</style>
