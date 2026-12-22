<script lang="ts">
  import CopyButton from "./CopyButton.svelte";

  let { text, what = "Copy" }: { text: string; what?: string } = $props();
</script>

<!-- A line to copy, such as a command or a link. -->
<div>
  <code>{text}</code>
  <CopyButton {text}>{what}</CopyButton>
</div>

<style>
  div {
    display: grid;
    justify-items: start;
    gap: 10px;
  }
  code {
    box-sizing: border-box;
    width: 100%;
    padding: 10px 12px;
    border-radius: var(--r);
    background: var(--soft);
    font-size: 14px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    user-select: all;
  }
</style>
