<script lang="ts">
  import { Entrance, here } from "./account";
  import { offerTo } from "./share/link.svelte";
  import Shell from "./shell/Shell.svelte";

  $effect.pre(() => {
    const { place } = here;
    if ("account" in place) offerTo(place.account.user);
  });
</script>

<Entrance>
  {#if here.place.at === "open"}
    <Shell account={here.place.account} vault={here.place.vault} />
  {/if}
</Entrance>
