<script lang="ts">
  import Examples from "../../src/app/shell/Examples.svelte";
  import type { Inside } from "../../src/app/shell/screens";

  let inside: Inside = $props();
  // The test saves an AI service through it, which is quicker than the form.
  $effect(() => void Object.assign(window, { data: inside.data }));
</script>

<Examples {...inside} />
