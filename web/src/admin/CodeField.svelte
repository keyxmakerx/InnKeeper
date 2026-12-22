<script lang="ts">
  import TextField from "../ui/TextField.svelte";

  let { value = $bindable(""), hint }: { value?: string; hint?: string } = $props();
</script>

<TextField
  label="Code"
  hint={hint ?? "Six digits from your authenticator app."}
  inputmode="numeric"
  autocomplete="one-time-code"
  pattern="\s*(\d\s*){'{6}'}"
  title="Six digits"
  required
  bind:value
/>
