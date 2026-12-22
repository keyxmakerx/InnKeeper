<script lang="ts">
  import Keepsake from "./Keepsake.svelte";

  let { code }: { code: string } = $props();

  const file = $derived({
    name: "innkeeper-recovery-code.txt",
    text: `InnKeeper recovery code for ${location.host}\n\n${code}\n\nIt opens your stories if you lose your password. Keep it private.\n`,
  });
</script>

<Keepsake label="Recovery code" parts={code.split("-")} text={code} {file} />
