<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { toast } from "../../ui/toasts.svelte.ts";
  import Shown from "../characters/Shown.svelte";
  import { address } from "../shell/address";
  import type { Library } from "./library.svelte";
  import { kindNames } from "./words";

  let { library }: { library: Library } = $props();

  const SOME = 5;
  const some = $derived(library.news.slice(0, SOME));
  const more = $derived(library.news.length - some.length);
  let busy = $state(false);

  async function seen() {
    busy = true;
    await library.saw(library.news.map(({ entry }) => entry)).catch(() => toast("This could not be saved. Try again."));
    busy = false;
  }
</script>

<!-- What is new from people the user follows. No pictures: asking for them would tell the
     server whose things come first here. -->
{#if some.length}
  <Notice title="New from people you follow">
    <ul class="news">
      {#each some as { entry, isNew } (entry.id)}
        <li>
          <a href={address.libraryItem(entry.id)}><Shown text={entry.name} /></a>, {isNew
            ? kindNames[entry.kind].toLowerCase()
            : "a newer version"} by <Shown text={entry.creator.name} />
        </li>
      {/each}
      {#if more}<li>And {more} more further down.</li>{/if}
    </ul>
    <Button small {busy} onclick={seen}>I have seen these</Button>
  </Notice>
{/if}

<style>
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    overflow-wrap: anywhere;
  }
  .news {
    display: grid;
    gap: 4px;
    margin-bottom: 10px;
  }
</style>
