<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";
  import Icon from "./Icon.svelte";

  type Props = {
    /** What is searched, such as "Search characters". Also shown while empty. */
    label: string;
    value?: string;
  } & Omit<HTMLInputAttributes, "value" | "type" | "class" | "placeholder">;

  let { label, value = $bindable(""), ...rest }: Props = $props();
  let input: HTMLInputElement;
</script>

<label>
  <Icon name="search" />
  <input
    autocomplete="off"
    {...rest}
    type="search"
    aria-label={label}
    placeholder={label}
    bind:value
    bind:this={input}
  />
  {#if value}
    <button type="button" aria-label="Clear the search" onclick={() => ((value = ""), input.focus())}>
      <Icon name="close" size={15} />
    </button>
  {/if}
</label>

<style>
  label {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
    padding: 0 12px;
    border: var(--box) solid color-mix(in srgb, var(--edge) 55%, var(--field));
    border-bottom: var(--box-foot) solid var(--edge);
    border-radius: var(--r);
    background: var(--field);
    color: var(--mut);
    cursor: text;
  }
  label:hover {
    border-color: var(--ink);
  }
  label:focus-within {
    border-color: var(--acc);
    outline: 1.5px solid var(--acc);
  }
  input::-webkit-search-cancel-button {
    display: none;
  }
  button {
    display: grid;
    flex: none;
    place-items: center;
    width: 32px;
    height: 41px;
    margin-right: -9px;
    border-radius: min(var(--r), 8px);
  }
  button:hover {
    color: var(--ink);
  }
  input {
    flex: 1;
    width: 100%;
    min-width: 0;
    height: 41px;
    padding: 0;
    border: 0;
    outline: 0;
    background: none;
    color: var(--ink);
  }
</style>
