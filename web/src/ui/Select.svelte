<script lang="ts">
  import type { HTMLSelectAttributes } from "svelte/elements";
  import "./control.css";
  import Field from "./Field.svelte";

  type Props = {
    label: string;
    options: readonly { value: string; label: string; disabled?: boolean }[];
    value?: string;
    hint?: string;
    error?: string;
  } & Omit<HTMLSelectAttributes, "value" | "id" | "class" | "multiple">;

  let { label, options, value = $bindable(), hint, error, ...rest }: Props = $props();
</script>

<Field {label} {hint} {error}>
  {#snippet control(links)}
    <select {...rest} {...links} class="control" bind:value>
      {#each options as option (option.value)}
        <option value={option.value} disabled={option.disabled}>{option.label}</option>
      {/each}
    </select>
  {/snippet}
</Field>

<style>
  option {
    background: var(--panel);
    color: var(--ink);
  }
</style>
