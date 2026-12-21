<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";
  import Field from "./Field.svelte";

  type Props = {
    label: string;
    value?: number;
    min: number;
    max: number;
    step?: number;
    /** Turns the number into what is shown and read aloud, such as "8,000 tokens". */
    format?: (value: number) => string;
    /** Also the place to say why a disabled slider is not used. */
    hint?: string;
  } & Omit<HTMLInputAttributes, "value" | "type" | "id" | "class" | "min" | "max" | "step">;

  let {
    label,
    value = $bindable(0),
    min,
    max,
    step = 1,
    format = String,
    hint,
    ...rest
  }: Props = $props();
</script>

<Field {label} {hint}>
  {#snippet beside()}<span class="value" aria-hidden="true">{format(value)}</span>{/snippet}
  {#snippet control(links)}
    <input
      {...rest}
      {...links}
      type="range"
      {min}
      {max}
      {step}
      aria-valuetext={format(value)}
      bind:value
    />
  {/snippet}
</Field>

<style>
  .value {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  input {
    display: block;
    width: 100%;
    height: 32px;
    margin: 0;
    accent-color: var(--acc);
    cursor: pointer;
  }
  input:disabled {
    cursor: not-allowed;
  }
</style>
