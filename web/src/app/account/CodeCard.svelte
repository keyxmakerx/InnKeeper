<script lang="ts">
  import Keepsake from "./Keepsake.svelte";

  let { code }: { code: string } = $props();

  const file = $derived({
    name: "innkeeper-recovery-code.txt",
    text: `InnKeeper recovery code for ${location.host}\n\n${code}\n\nIt opens your stories if you lose your password. It does not sign you in, so get a link for a new password first: choose “I forgot my password” where you sign in. Then type this code when you are asked for it. Keep it private.\n`,
  });
</script>

<Keepsake label="Recovery code" parts={code.split("-")} text={code} {file} />
