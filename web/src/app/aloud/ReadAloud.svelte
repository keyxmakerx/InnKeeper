<script lang="ts">
  import IconButton from "../../ui/IconButton.svelte";
  import type { Aloud, Line } from "./aloud.svelte";

  let { aloud, line }: { aloud: Aloud; line: Line } = $props();
  const on = $derived(aloud.now === line.id);
</script>

<IconButton
  icon={on ? "stop" : "sound"}
  label={on ? "Stop reading aloud" : "Read aloud"}
  onclick={() => aloud.toggle(line)}
/>
