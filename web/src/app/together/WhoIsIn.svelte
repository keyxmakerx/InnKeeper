<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { Company } from "./company.svelte";
  import Everyone from "./Everyone.svelte";
  import type { Room } from "./room.svelte";

  let { room }: { room: Room } = $props();
  const company = untrack(() => new Company(room));
  onDestroy(() => company.close());
</script>

<Everyone {company} />
