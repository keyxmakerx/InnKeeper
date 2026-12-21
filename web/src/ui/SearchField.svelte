<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";
  import Icon from "./Icon.svelte";

  type Props = {
    /** What is searched, such as "Search characters". Also shown while empty. */
    label: string;
    value?: string;
  } & Omit<HTMLInputAttributes, "value" | "type" | "class" | "placeholder">;

  let { label, value = $bindable(""), ...rest }: Props = $props();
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
  />
</label>

<style>
  label {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
    padding: 0 12px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r);
    background: var(--panel);
    color: var(--mut);
    cursor: text;
  }
  label:focus-within {
    border-color: var(--acc);
    outline: 1.5px solid var(--acc);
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
