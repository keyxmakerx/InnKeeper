<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { Inside } from "../../shell/screens";
  import Change from "./Change.svelte";
  import ChangeScene from "./ChangeScene.svelte";

  let props: Inside & { thing: string } = $props();
  const { data, thing } = untrack(() => props);

  /** Undefined until it is known. An address holds only an id. */
  let isScene = $state<boolean>();
  let gone = false;

  async function look() {
    const item = await data.get(thing);
    // The page of one that was deleted says so itself.
    if (!gone) isScene = item ? item.collection === "scene" : (isScene ?? false);
  }
  const looked = () =>
    void look().catch((error: unknown) => {
      if (data.problem !== "closed" && !gone) throw error;
    });
  // On a new device it can arrive while the page is open.
  const forget = data.subscribe((changes) => {
    if (changes.some(({ id }) => id === thing)) looked();
  });
  onDestroy(() => {
    gone = true;
    forget();
  });
  looked();
</script>

{#if isScene}
  <ChangeScene {...props} />
{:else if isScene === false}
  <Change {...props} />
{:else}
  <p class="unseen" role="status">Opening it…</p>
{/if}
