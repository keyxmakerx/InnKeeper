<script lang="ts" module>
  export type Option = { value: string; label: string; disabled?: boolean };
</script>

<script lang="ts">
  import type { HTMLSelectAttributes } from "svelte/elements";
  import "./control.css";
  import Icon from "./Icon.svelte";

  type Props = {
    options: readonly Option[];
    value?: string;
    /** Sits in a line of text: no box until it is used. */
    quiet?: boolean;
  } & Omit<HTMLSelectAttributes, "value" | "class" | "multiple">;

  let { options, value = $bindable(), quiet = false, ...rest }: Props = $props();
</script>

<!-- A drop-down with no label of its own. `Select` is this with one. -->
<span class={["choice", { quiet }]}>
  <select {...rest} class={{ control: !quiet }} bind:value>
    {#each options as option (option.value)}
      <option value={option.value} disabled={option.disabled}>{option.label}</option>
    {/each}
  </select>
  <Icon name="down" size={quiet ? 13 : 16} />
</span>

<style>
  .choice {
    position: relative;
    display: block;
    min-width: 0;
    color: var(--mut);
  }
  .choice > :global(svg) {
    position: absolute;
    top: 50%;
    right: 11px;
    translate: 0 -50%;
    pointer-events: none;
  }
  select {
    appearance: none;
    padding-right: 34px;
    text-overflow: ellipsis;
    cursor: pointer;
  }
  .control:hover:not(:disabled) {
    border-color: var(--ink);
  }
  option {
    background: var(--panel);
    color: var(--ink);
  }
  .quiet {
    display: inline-block;
    max-width: 100%;
  }
  .quiet > :global(svg) {
    right: 6px;
  }
  .quiet select {
    field-sizing: content;
    max-width: 100%;
    min-height: 28px;
    padding: 0 24px 0 6px;
    border: 0;
    border-radius: min(var(--r), 8px);
    background: none;
    color: var(--mut);
    font-size: 13px;
    font-weight: 600;
  }
  .quiet select:hover {
    background: var(--soft);
    color: var(--ink);
  }
  @media (max-width: 640px) {
    .quiet select {
      min-height: 44px;
      font-size: 16px; /* smaller makes some phones zoom in */
    }
  }
</style>
