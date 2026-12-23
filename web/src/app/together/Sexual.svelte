<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import type { Data } from "../data";
  import Adults from "./Adults.svelte";
  import type { HostBook } from "./book";
  import type { HostRoom } from "./room.svelte";
  import { listed, why } from "./words";

  type Props = {
    data: Data;
    room: HostRoom;
    book: HostBook;
    people: Parameters<typeof Adults>[1]["people"];
    /** What the book or the ages say has changed. */
    onchange: () => void | Promise<void>;
  };
  let { data, room, book, people, onchange }: Props = $props();

  let sexual = $state<"yes" | "no" | "">("no");
  let adults = $state<Adults>();
  let busy = $state(false);
  let problem = $state("");
  const missing = $derived(book.people.filter(({ gone, agreed }) => !gone && !agreed.explicit).map(({ name }) => name));

  async function say(isSexual: boolean) {
    busy = true;
    problem = "";
    try {
      if (isSexual) {
        await adults!.saveAges();
        // Who has met whom may have changed since these were read.
        await onchange();
        const young = await room.store.withoutAge();
        if (young.length) {
          problem = `Write down an age of 18 or over for ${listed(young)} first.`;
          return;
        }
      }
      await room.store.stateExplicit(isSexual);
      sexual = "no";
      await onchange();
    } catch (error) {
      problem = why(error);
    } finally {
      busy = false;
    }
  }
</script>

<!-- For a story that is already shared: whether it holds sexual content from now on. -->
{#if !book.wants_explicit}
  <Adults bind:this={adults} {data} story={book.chat} {people} bind:sexual />
  {#if sexual === "yes"}
    <div class="row">
      <Button look="main" {busy} disabled={!adults?.isReady()} onclick={() => say(true)}>
        {missing.length ? "Ask everybody" : "Say so from now on"}
      </Button>
    </div>
  {/if}
{:else}
  <p>
    {#if book.explicit}
      You said that this story is sexual. Everybody in it has said that they and whom they play are 18 or older.
    {:else}
      Waiting for {listed(missing) || "the others"} to say that they are 18 or older. Until then nothing sexual
      belongs in this story.
    {/if}
  </p>
  <div class="row"><Button {busy} onclick={() => say(false)}>{book.explicit ? "It no longer is" : "Don’t ask any more"}</Button></div>
{/if}
{#if problem}<div class="row"><Notice look="problem">{problem}</Notice></div>{/if}

<style>
  p {
    margin: 0;
  }
  .row {
    margin-top: 14px;
  }
</style>
