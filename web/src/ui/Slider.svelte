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
  /* The filled part ends under the middle of the mark, which is 14px wide. */
  input {
    --reach: calc(7px + (100% - 14px) * var(--filled));
    display: block;
    appearance: none;
    width: 100%;
    height: 32px;
    margin: 0;
    border-radius: 4px;
    background: none;
    cursor: pointer;
  }
  input::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(var(--acc) 0 0) 0 0 / var(--reach) 100% no-repeat var(--edge);
  }
  input::-moz-range-track {
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(var(--acc) 0 0) 0 0 / var(--reach) 100% no-repeat var(--edge);
  }
  /* The same mark as in the importance picker. */
  input::-webkit-slider-thumb {
    appearance: none;
    width: 14px;
    height: 14px;
    margin-top: -5px;
    border-radius: 2px;
    background: var(--acc);
    rotate: 45deg;
  }
  input::-moz-range-thumb {
    width: 14px;
    height: 14px;
    border: 0;
    border-radius: 2px;
    background: var(--acc);
    rotate: 45deg;
  }
  input:hover:not(:disabled)::-webkit-slider-thumb {
    scale: 1.15;
  }
  input:hover:not(:disabled)::-moz-range-thumb {
    scale: 1.15;
  }
  input:disabled {
    --acc: var(--edge);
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
