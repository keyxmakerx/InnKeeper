<script lang="ts">
  import Button from "../../../ui/Button.svelte";
  import TextField from "../../../ui/TextField.svelte";
  import type { Old } from "./old.svelte";

  /** `of`: from when it is, such as "from then". */
  let { old, of = "from then" }: { old: Old; of?: string } = $props();
</script>

{#if old.by === "code"}
  <TextField
    label="Your recovery code {of}"
    hint="Capital letters and dashes don't matter."
    notLogin
    autocomplete="off"
    autocapitalize="characters"
    spellcheck="false"
    required
    bind:value={old.text}
  />
{:else}
  <!-- Or a password manager would save the old one as the new one. -->
  <TextField
    label="Your password {of}"
    type="password"
    notLogin
    autocomplete="new-password"
    required
    bind:value={old.text}
  />
{/if}
{#if old.passwords.length > 0}
  <div>
    <Button
      small
      onclick={() => {
        old.text = "";
        old.by = old.by === "code" ? "password" : "code";
      }}
    >
      {old.by === "code" ? `Use the password ${of}` : `Use the recovery code ${of}`}
    </Button>
  </div>
{/if}
