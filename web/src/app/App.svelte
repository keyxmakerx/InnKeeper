<script lang="ts">
  import { Entrance, here } from "./account";
  import Shell from "./shell/Shell.svelte";
</script>

<Entrance>
  {#if here.place.at === "open"}
    <Shell account={here.place.account} vault={here.place.vault} />
  {/if}
</Entrance>
