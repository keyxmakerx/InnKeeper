<script lang="ts">
  import { askBeforeLeaving } from "./unsent.svelte";

  let { typed }: { typed: () => boolean } = $props();
  // svelte-ignore state_referenced_locally
  askBeforeLeaving(typed);
</script>
