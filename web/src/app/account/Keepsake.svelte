<script lang="ts">
  import Button from "../../ui/Button.svelte";

  type Props = {
    label: string;
    /** Shown one by one. */
    parts: string[];
    /** Parts of about twelve letters instead of four. */
    long?: boolean;
    /** What "Copy" copies. */
    text: string;
    file: { name: string; text: string };
  };

  let { label, parts, long = false, text, file }: Props = $props();
  let copied = $state<"yes" | "no">();

  async function copy() {
    copied = await navigator.clipboard.writeText(text).then(
      () => "yes" as const,
      () => "no" as const,
    );
  }

  function download() {
    const address = URL.createObjectURL(new Blob([file.text], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = address;
    link.download = file.name;
    link.click();
    // The browser reads it a moment after the click.
    setTimeout(() => URL.revokeObjectURL(address), 10_000);
  }
</script>

<div>
  <ol class={{ long }} aria-label={label}>
    {#each parts as part, place (place)}<li>{part}</li>{/each}
  </ol>
  <div class="actions">
    <Button icon="copy" onclick={copy}>Copy</Button>
    <Button icon="scroll" onclick={download}>Save as a file</Button>
  </div>
  <p role="status" class="copied">
    {#if copied === "yes"}Copied. Paste it into your password manager or a note only you can read.
    {:else if copied === "no"}Your browser did not allow copying. Save it as a file or write it down.
    {/if}
  </p>
</div>

<style>
  div {
    display: grid;
    gap: 16px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  ol {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .long {
    grid-template-columns: repeat(2, 1fr);
  }
  li {
    padding: 9px 4px;
    border-radius: var(--r);
    background: var(--mark);
    color: var(--onmark);
    font: 600 20px/1.2 ui-monospace, monospace;
    letter-spacing: 0.06em;
    text-align: center;
  }
  .long li {
    font-size: 15px;
    letter-spacing: 0;
  }
  .copied {
    min-height: 1.4em;
    margin-top: -8px;
    color: var(--mut);
    font-size: 14px;
  }
</style>
