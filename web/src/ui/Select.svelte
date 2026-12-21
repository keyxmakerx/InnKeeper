<script lang="ts">
  import type { HTMLSelectAttributes } from "svelte/elements";
  import Choice from "./Choice.svelte";
  import Field from "./Field.svelte";

  import type { Option } from "./Choice.svelte";

  type Props = {
    label: string;
    options: readonly Option[];
    value?: string;
    hint?: string;
    error?: string;
  } & Omit<HTMLSelectAttributes, "value" | "id" | "class" | "multiple">;

  let { label, options, value = $bindable(), hint, error, ...rest }: Props = $props();
</script>

<Field {label} {hint} {error}>
  {#snippet control(links)}
    <Choice {...rest} {...links} {options} bind:value />
  {/snippet}
</Field>
