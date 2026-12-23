<script lang="ts">
  import type { HTMLTextareaAttributes } from "svelte/elements";
  import "./control.css";
  import Field from "./Field.svelte";

  type Props = {
    label: string;
    value?: string;
    hint?: string;
    error?: string;
  } & Omit<HTMLTextareaAttributes, "value" | "id" | "class">;

  let { label, value = $bindable(""), hint, error, ...rest }: Props = $props();
</script>

<Field {label} {hint} {error}>
  {#snippet control(links)}
    <textarea autocomplete="off" rows="3" {...rest} {...links} class="control" bind:value></textarea>
  {/snippet}
</Field>

<style>
  /* Grows with the text where the browser can, and drags taller where not. */
  textarea {
    field-sizing: content;
    max-height: 60vh;
    min-height: 84px;
    padding-block: 10px;
    line-height: 1.5;
    resize: vertical;
  }
</style>
