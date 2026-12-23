<script lang="ts">
  import TextField from "../../ui/TextField.svelte";

  type Props = { value?: string; backup?: boolean };

  /** `backup`: a backup code is fine too. */
  let { value = $bindable(""), backup = true }: Props = $props();
</script>

<TextField
  label="Code"
  hint={backup
    ? "Six digits from your authenticator app, or one of your backup codes."
    : "Six digits from your authenticator app."}
  name="one-time-code"
  autocomplete="one-time-code"
  autocapitalize="none"
  spellcheck="false"
  inputmode={backup ? undefined : "numeric"}
  required
  bind:value
/>
