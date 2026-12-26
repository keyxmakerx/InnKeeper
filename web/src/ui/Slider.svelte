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

  const filled = $derived(max > min ? (Math.min(max, Math.max(min, value)) - min) / (max - min) : 0);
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
      style:--filled={filled}
      bind:value
    />
  {/snippet}
</Field>

<style>
  .value {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  /* The filled part ends under the middle of the mark. */
  input {
    --reach: calc(var(--mark-wide) / 2 + (100% - var(--mark-wide)) * var(--filled));
    display: block;
    appearance: none;
    width: 100%;
    height: 32px;
    margin: 0;
    border-radius: min(var(--r), 4px);
    background: none;
    cursor: pointer;
  }
  input::-webkit-slider-runnable-track {
    height: var(--track);
    border-radius: min(var(--r), 4px);
    background: linear-gradient(var(--fill) 0 0) 0 0 / var(--reach) 100% no-repeat var(--groove);
  }
  input::-moz-range-track {
    height: var(--track);
    border-radius: min(var(--r), 4px);
    background: linear-gradient(var(--fill) 0 0) 0 0 / var(--reach) 100% no-repeat var(--groove);
  }
  input::-webkit-slider-thumb {
    appearance: none;
    width: var(--mark-wide);
    height: 24px;
    margin-top: calc((var(--track) - 24px) / 2);
    border-radius: var(--r-round);
    background: var(--mark-fill);
  }
  input::-moz-range-thumb {
    width: var(--mark-wide);
    height: 24px;
    border: 0;
    border-radius: var(--r-round);
    background: var(--mark-fill);
  }
  input:hover:not(:disabled)::-webkit-slider-thumb {
    scale: 1.1;
  }
  input:hover:not(:disabled)::-moz-range-thumb {
    scale: 1.1;
  }
  input:disabled {
    --fill: var(--edge);
    --mark-fill: var(--edge);
    cursor: not-allowed;
  }
  @media (max-width: 640px) {
    input {
      height: 44px;
    }
  }
  @media (forced-colors: active) {
    input {
      appearance: auto;
    }
  }
</style>
